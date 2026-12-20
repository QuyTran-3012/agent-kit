import { readdirSync } from 'node:fs';
import { recoverIfNeeded } from '../apply.mjs';
import { loadCatalog, resolveName, resolveSelection } from '../catalog.mjs';
import { planChange, executeChange } from '../change.mjs';
import { openKit } from '../kit-source.mjs';
import { readLock } from '../lock.mjs';
import { kitHome, resolveInside } from '../paths.mjs';
import { prefetchRemoteSkills } from '../remote-skill.mjs';
import { KitError, makeResult } from '../result.mjs';

const unsupported = new Set(['plugin', 'global-skill', 'platform']);

export function context({ cwd, env, dryRun }) {
  if (!dryRun) recoverIfNeeded(cwd);
  const lock = readLock(cwd);
  if (!lock) throw new KitError('missing', 'not-initialized', 'Initialize the project first');
  const kit = openKit({ home: kitHome(env), ref: lock.kit.sha });
  return { lock, kit, catalog: loadCatalog(kit) };
}

export function failure(command, dryRun, error) {
  if (!(error instanceof KitError)) throw error;
  return { ...makeResult(command, { dryRun }), status: error.status,
    error: { code: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) } };
}

export function finish({ cwd, env, dryRun, planId, plan, catalog, added = new Set() }) {
  const result = executeChange({ root: cwd, plan, dryRun, planId, env });
  const ids = new Set([...result.items.map((item) => item.id), ...plan.actions.map((a) => a.entry.id)]);
  result.items = [...ids].sort().map((id) => {
    const actions = plan.actions.filter((a) => a.entry.id === id);
    const status = actions.some((a) => a.op === 'conflict') ? 'conflict'
      : actions.some((a) => a.op === 'missing') ? 'missing'
        : actions.some((a) => a.op === 'keep' && a.reason === 'modified') ? 'modified' : 'ok';
    const item = { id, status };
    if (added.has(id)) item.agents = Object.fromEntries((catalog.items.get(id)?.agents ?? []).map((agent) => [agent, status]));
    return item;
  });
  return result;
}

export function retainedFiles(root, plan, removed) {
  const warnings = new Set();
  for (const action of plan.actions) {
    if (removed.has(action.entry.id) && (action.op === 'keep' || (action.op === 'noop' && action.reason === 'not-kit-owned')) && action.currentHash !== null) warnings.add(`${action.entry.path}: kept modified file`);
  }
  for (const id of removed) {
    if (!id.startsWith('skill:') && !id.startsWith('remote-skill:')) continue;
    const prefix = `.claude/skills/${id.slice(id.indexOf(':') + 1)}`;
    const known = new Set(plan.actions.filter((a) => a.entry.id === id).map((a) => a.entry.path));
    function visit(path) {
      let entries;
      try { entries = readdirSync(resolveInside(root, path), { withFileTypes: true }); } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return;
        throw error;
      }
      for (const entry of entries) {
        const child = `${path}/${entry.name}`;
        if (entry.isDirectory()) visit(child);
        else if (!known.has(child)) warnings.add(`${child}: kept user file`);
      }
    }
    visit(prefix);
  }
  return [...warnings].sort();
}

export async function run({ cwd, env = process.env, opts = {}, args = [], dryRun = false, planId, fetch }) {
  try {
    const { lock, kit, catalog } = context({ cwd, env, dryRun });
    if (!args.length) throw new KitError('missing', 'selection-required', 'Choose at least one pack or ID');
    const selection = { packs: [...lock.selection.packs], ids: [...lock.selection.ids] };
    const requested = new Set();
    for (const name of args) {
      const resolved = resolveName(catalog, name);
      if (resolved.type !== 'pack') requested.add(resolved.id);
      const list = resolved.type === 'pack' ? selection.packs : selection.ids;
      if (!list.includes(resolved.id)) list.push(resolved.id);
    }
    selection.packs.sort(); selection.ids.sort();
    const selected = resolveSelection(catalog, selection, { allowArchived: true });
    for (const [id, { item }] of selected) {
      if (!lock.items[id] && requested.has(id) && unsupported.has(item.kind)) throw new KitError('missing', 'unsupported-kind', `${item.kind} cannot be installed by agent-kit; install it with the agent's own command (see agent-kit doctor)`);
      if (!lock.items[id] && item.status === 'archived' && !opts['allow-archived']) throw new KitError('missing', 'item-archived', `Item is archived: ${id}`);
    }
    const remoteSkills = await prefetchRemoteSkills({ root: cwd, kit, catalog, selection, lock, fetch });
    const plan = planChange({ root: cwd, kit, selection, remoteSkills, mode: 'add', allowArchived: Boolean(opts['allow-archived']) || [...selected].some(([id, value]) => lock.items[id] && value.item.status === 'archived') });
    return finish({ cwd, env, dryRun, planId, plan, catalog, added: new Set([...selected].filter(([id, value]) => !lock.items[id] || value.reasons.some((reason) => !lock.items[id].reasons.includes(reason))).map(([id]) => id)) });
  } catch (error) { return failure('add', dryRun, error); }
}
