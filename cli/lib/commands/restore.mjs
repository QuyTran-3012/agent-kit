import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { inspectAgentPlugins } from '../agents.mjs';
import { ensureAgentsSkills } from '../agents-link.mjs';
import { applyPlan, recoverIfNeeded } from '../apply.mjs';
import { parseBlocks } from '../blocks.mjs';
import { loadCatalog } from '../catalog.mjs';
import { elementState } from '../elements.mjs';
import { enableHooksPath } from '../git-hooks.mjs';
import { hashContent } from '../hash.mjs';
import { openKit } from '../kit-source.mjs';
import { readLocal, writeLocal } from '../local-state.mjs';
import { LOCK_PATH, readLock } from '../lock.mjs';
import { kitHome, resolveInside } from '../paths.mjs';
import { computePlanId, entryKey, planEntries } from '../planner.mjs';
import { prefetchRemoteSkills } from '../remote-skill.mjs';
import { KitError, makeResult } from '../result.mjs';
import { buildTarget } from '../target.mjs';

function read(root, path) {
  try { return readFileSync(resolveInside(root, path)); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function run({ cwd, env = process.env, opts = {}, args = [], dryRun = false, planId, fetch }) {
  const result = makeResult('restore', { dryRun });
  try {
    if (!dryRun) {
      const recovered = recoverIfNeeded(cwd);
      result.warnings.push(...recovered.skipped.map((path) => `${path}: kept changes made after interruption`));
    }
    const lock = readLock(cwd);
    if (!lock) throw new KitError('missing', 'lock-missing', 'Initialize the project before running restore.');
    const repair = new Set(opts.repair === undefined ? [] : [
      ...(opts.repair === true ? [] : [opts.repair]), ...args,
    ]);
    if (opts.repair !== undefined && repair.size === 0) {
      throw new KitError('missing', 'repair-required', 'Choose IDs with --repair.');
    }
    const home = kitHome(env);
    let kit;
    try { kit = openKit({ home, ref: lock.kit.sha }); } catch (error) {
      if (!(error instanceof KitError) || error.code !== 'kit-not-found') throw error;
      if (!opts.offline && !dryRun) {
        try {
          execFileSync('git', ['-C', home, 'fetch', '--tags', '--quiet', 'origin'], {
            env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
          });
        } catch { /* Continue with local restoration when fetching is unavailable. */ }
        try { kit = openKit({ home, ref: lock.kit.sha }); } catch (retry) {
          if (!(retry instanceof KitError) || retry.code !== 'kit-not-found') throw retry;
        }
      }
    }
    if (!kit) {
      result.status = 'missing';
      result.todo.push({ code: 'kit-sha-unavailable',
        message: `Locked kit SHA ${lock.kit.sha} is unavailable. Fetch the locked version and run restore again.`,
        command: 'git -C "$AGENT_KIT_HOME" fetch --tags --quiet origin',
      });
    } else result.warnings.push(...kit.warnings);

    const catalog = kit ? loadCatalog(kit) : null;
    if (catalog) for (const [id, item] of catalog.items) {
      const locked = lock.items[id];
      if (item.kind === 'remote-skill' && locked?.appliedCommit) {
        catalog.items.set(id, { ...item, source: { ...locked.source, commit: locked.appliedCommit } });
      }
    }
    const diagnostics = inspectAgentPlugins({ cwd, env, catalog, lock, offline: Boolean(opts.offline) });
    result.agents = diagnostics.agents;
    result.todo.push(...diagnostics.todo);
    const remoteSkills = kit ? await prefetchRemoteSkills({ root: cwd, kit, catalog, selection: lock.selection, lock, fetch, offline: Boolean(opts.offline) }) : new Map();
    const available = kit ? new Map(buildTarget({ kit, catalog, selection: lock.selection, root: cwd, allowArchived: true, remoteSkills })
      .entries.map((entry) => [entryKey(entry), entry])) : new Map();
    // Restrict targets to the lock, including its applied hashes and ownership.
    const target = lock.entries.map((entry) => {
      const source = available.get(entryKey(entry));
      return source?.hash === entry.hash ? { ...source, ...entry } : entry;
    });
    const hashes = new Map();
    for (const entry of lock.entries) {
      const raw = read(cwd, entry.path);
      let hash;
      if (entry.type === 'file') hash = raw === null ? null : hashContent(raw);
      else if (entry.type === 'block') {
        const block = parseBlocks(raw?.toString('utf8') ?? '').get(entry.key);
        hash = block ? hashContent(block.body) : null;
      } else hash = elementState(raw?.toString('utf8') ?? null, entry.key, entry.hash);
      hashes.set(entryKey(entry), hash);
    }
    const actions = planEntries({ base: lock.entries, target,
      current: (entry) => hashes.get(entryKey(entry)), mode: 'restore', repair: kit ? repair : new Set() });
    // A missing source must never turn a repair into an unpinned write.
    for (const action of actions) {
      if (action.op === 'create' && action.entry.content === undefined) {
        action.op = 'missing';
        action.reason = 'locked-content-unavailable';
      }
    }
    result.planId = computePlanId({ kitSha: lock.kit.sha, selection: lock.selection,
      lockRaw: read(cwd, LOCK_PATH), actions });
    if (planId !== undefined && planId !== result.planId) {
      throw new KitError('conflict', 'plan-changed', 'Project changed since planning');
    }
    const ids = [...new Set([...Object.keys(lock.items), ...lock.entries.map((entry) => entry.id)])].sort();
    result.items = ids.map((id) => {
      const entries = lock.entries.filter((entry) => entry.id === id);
      const missing = entries.some((entry) => hashes.get(entryKey(entry)) === null);
      const modified = entries.some((entry) => {
        const current = hashes.get(entryKey(entry));
        return current !== null && current !== entry.hash;
      });
      return { id, status: modified ? 'modified' : missing ? 'missing' : 'ok' };
    });
    const writes = actions.filter((action) => action.op === 'create' && repair.has(action.entry.id)
      && action.base?.owner === 'kit');
    result.changes = writes.map(({ entry, reason }) => ({ op: 'create', path: entry.path,
      ...(entry.key === undefined ? {} : { key: entry.key }), id: entry.id, reason }));
    if (!dryRun && writes.length) {
      result.warnings.push(...applyPlan({ root: cwd, actions: writes, lockNext: lock, env }).warnings);
    }

    const names = Object.keys(lock.items).filter((id) => (id.startsWith('skill:') && lock.items[id].manager === 'kit' || id.startsWith('remote-skill:'))
      && existsSync(resolveInside(cwd, `.claude/skills/${id.slice(id.indexOf(':') + 1)}`))).map((id) => id.slice(id.indexOf(':') + 1));
    const links = ensureAgentsSkills(cwd, names, { dryRun });
    if (links.todo) result.todo.push(links.todo);
    result.warnings.push(...(links.warnings ?? []));
    for (const entry of lock.entries) {
      if (entry.id === 'core:hooks' && entry.type === 'file' && entry.owner === 'kit'
          && !dryRun && existsSync(resolveInside(cwd, entry.path))) {
        chmodSync(resolveInside(cwd, entry.path), 0o755);
      }
    }
    const hooks = enableHooksPath(cwd, { dryRun });
    if (hooks.todo) result.todo.push(hooks.todo);
    writeLocal(cwd, readLocal(cwd), { dryRun });
    return result;
  } catch (error) {
    if (!(error instanceof KitError)) throw error;
    result.status = error.status;
    result.error = { code: error.code, message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }) };
    return result;
  }
}
