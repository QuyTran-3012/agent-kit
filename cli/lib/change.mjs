import { readFileSync } from 'node:fs';
import { applyPlan, recoverIfNeeded } from './apply.mjs';
import { ensureAgentsSkills } from './agents-link.mjs';
import { parseBlocks } from './blocks.mjs';
import { loadCatalog } from './catalog.mjs';
import { elementState } from './elements.mjs';
import { enableHooksPath } from './git-hooks.mjs';
import { hashContent } from './hash.mjs';
import { LOCK_PATH, readLock, renderLock } from './lock.mjs';
import { resolveInside } from './paths.mjs';
import { computePlanId, planEntries } from './planner.mjs';
import { prefetchRemoteSkills } from './remote-skill.mjs';
import { KitError, makeResult } from './result.mjs';
import { buildTarget } from './target.mjs';

function read(root, path) {
  try { return readFileSync(resolveInside(root, path)); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function targetContext({ root, kit, selection, mode = 'init' }) {
  const previous = readLock(root);
  const catalog = loadCatalog(kit);
  const retained = new Set(), updateWarnings = [];
  let targetSelection = selection;
  if (mode === 'update' && previous) {
    for (const [id, item] of Object.entries(previous.items)) {
      if (!catalog.items.has(id) || item.reasons.some((reason) => reason.startsWith('pack:') && !catalog.packs.has(reason.slice(5)))) retained.add(id);
    }
    if (retained.size) {
      // Missing IDs have no verified rename mapping. Defer new IDs as potential replacements.
      for (const id of catalog.items.keys()) if (!previous.items[id]) catalog.items.delete(id);
      let changed;
      do {
        changed = false;
        for (const [id, item] of catalog.items) if (!retained.has(id) && (item.requires ?? []).some((dependency) => retained.has(dependency) || !catalog.items.has(dependency))) {
          retained.add(id); changed = true;
        }
      } while (changed);
      for (const id of retained) catalog.items.delete(id);
      for (const [name, pack] of catalog.packs) catalog.packs.set(name, { ...pack, items: pack.items.filter((id) => catalog.items.has(id)) });
      targetSelection = { packs: selection.packs.filter((name) => catalog.packs.has(name)), ids: selection.ids.filter((id) => catalog.items.has(id)) };
      for (const id of retained) updateWarnings.push(`${id}: kept locked item; no verified replacement mapping`);
      updateWarnings.push('New IDs deferred until missing items are resolved');
    }
  }
  return { previous, catalog, retained, updateWarnings, targetSelection };
}

export async function prepareChange(options) {
  const { previous, catalog, targetSelection } = targetContext(options);
  const remoteSkills = await prefetchRemoteSkills({ root: options.root, kit: options.kit, catalog, selection: targetSelection, lock: previous, fetch: options.fetch, allowArchived: options.allowArchived });
  return planChange({ ...options, remoteSkills });
}

export function planChange({ root, kit, selection, mode = 'init', repair = new Set(), allowArchived = false, only = null, remoteSkills = new Map() }) {
  const { previous, catalog, retained, updateWarnings, targetSelection } = targetContext({ root, kit, selection, mode });
  const target = buildTarget({ kit, catalog, selection: targetSelection, root, allowArchived, remoteSkills });
  if (mode === 'update' && retained.size) {
    for (const id of retained) if (previous.items[id]) target.items[id] = previous.items[id];
    // Keep the router describing retained IDs until their replacement is explicitly resolved.
    retained.add('core:router');
  }
  const base = previous?.entries ?? [];
  for (const entry of base) resolveInside(root, entry.path);
  const current = (entry) => {
    const raw = read(root, entry.path);
    if (entry.type === 'file') return raw === null ? null : hashContent(raw);
    if (entry.type === 'block') {
      const block = parseBlocks(raw?.toString('utf8') ?? '').get(entry.key);
      if (!block && base.some((e) => e.type === 'block' && e.path === entry.path && e.key === entry.key)) {
        throw new KitError('conflict', 'marker-missing', `${entry.path}: managed block is missing`);
      }
      return block ? hashContent(block.body) : null;
    }
    return elementState(raw?.toString('utf8') ?? null, entry.key, entry.hash);
  };
  const actions = planEntries({ base: base.filter((entry) => !(entry.conflict && entry.hash === null)), target: target.entries, current, mode, repair });
  if (mode === 'update') for (const action of actions) if (retained.has(action.entry.id)) {
    action.op = 'keep'; action.reason = 'unverified-replacement';
  }
  // `only` limits changes to the listed item ids; every other action is kept as locked.
  if (only) for (const action of actions) if (!only.includes(action.entry.id) && ['create', 'update', 'delete', 'conflict', 'missing'].includes(action.op)) action.op = 'keep';
  // Seed files are user-owned after creation, even while their managed blocks remain kit-owned.
  for (const action of actions) if (action.entry.createOnly && action.op === 'create') action.entry = { ...action.entry, owner: 'user' };
  const entries = [];
  for (const action of actions) {
    const { op, entry, base: old } = action;
    if (op === 'delete') continue;
    let next;
    if (op === 'conflict') next = { ...(old ?? entry), hash: old?.hash ?? null, owner: old?.owner ?? 'user', conflict: true };
    else if (['keep', 'missing'].includes(op)) {
      if (old) next = old;
      else continue;
    } else next = { ...entry, owner: entry.owner ?? old?.owner ?? 'kit' };
    const { content, version, ...metadata } = next;
    entries.push(metadata);
  }
  if (mode === 'update' && previous) for (const [id, item] of Object.entries(target.items)) {
    if (previous.items[id] && actions.some((action) => action.entry.id === id
        && (['conflict', 'missing'].includes(action.op) || (action.op === 'keep' && action.reason !== 'target-matches')))) {
      item.appliedVersion = previous.items[id].appliedVersion;
      if (item.kind === 'remote-skill') {
        item.appliedCommit = previous.items[id].appliedCommit;
        item.contentHash = previous.items[id].contentHash;
        item.source = previous.items[id].source;
      }
    }
  }
  const lockNext = { schemaVersion: 1, kit: { version: kit.version, tag: kit.tag, sha: kit.sha }, selection, items: target.items, entries };
  const planId = computePlanId({ kitSha: kit.sha, selection, lockRaw: read(root, LOCK_PATH), actions });
  return { actions, planId, lockNext, updateWarnings, todo: [], root, kit, selection, mode, repair, allowArchived, only, remoteSkills };
}

export function executeChange({ root, plan, dryRun = false, planId, env = process.env }) {
  if (!dryRun) recoverIfNeeded(root);
  const fresh = planChange({ root, kit: plan.kit, selection: plan.selection, mode: plan.mode, repair: plan.repair, allowArchived: plan.allowArchived, only: plan.only, remoteSkills: plan.remoteSkills });
  if (fresh.planId !== (planId ?? plan.planId)) throw new KitError('conflict', 'plan-changed', 'Project changed since planning');
  const result = makeResult(plan.mode ?? 'init', { dryRun });
  result.planId = fresh.planId;
  result.warnings.push(...plan.kit.warnings);
  result.todo.push(...fresh.todo);
  const conflicts = fresh.actions.filter((a) => a.op === 'conflict');
  if (conflicts.length) result.status = 'conflict';
  result.items = Object.keys(fresh.lockNext.items).map((id) => ({ id,
    status: fresh.actions.some((a) => a.entry.id === id && ['conflict', 'missing'].includes(a.op)) ? 'conflict' : 'ok' }));
  result.changes = fresh.actions.filter((a) => ['create', 'update', 'delete'].includes(a.op)).map(({ op, entry, reason }) => ({
    op, path: entry.path, ...(entry.key === undefined ? {} : { key: entry.key }), id: entry.id, reason,
  }));
  if (!dryRun && (result.changes.length || hashContent(read(root, LOCK_PATH) ?? '') !== hashContent(renderLock(fresh.lockNext)))) {
    result.warnings.push(...applyPlan({ root, actions: fresh.actions, lockNext: fresh.lockNext, env }).warnings);
  }
  const names = Object.keys(fresh.lockNext.items).filter((id) => (id.startsWith('skill:') && fresh.lockNext.items[id].manager === 'kit' || id.startsWith('remote-skill:'))
    && !fresh.actions.some((a) => a.entry.id === id && ['conflict', 'missing'].includes(a.op))).map((id) => id.slice(id.indexOf(':') + 1));
  const links = ensureAgentsSkills(root, names, { dryRun });
  if (links.todo) result.todo.push(links.todo);
  if (links.warnings) result.warnings.push(...links.warnings);
  const hooks = enableHooksPath(root, { dryRun });
  if (hooks.todo) result.todo.push(hooks.todo);
  return result;
}
