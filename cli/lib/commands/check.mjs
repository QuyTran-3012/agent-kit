import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { ensureAgentsSkills, inspectAgentsSkills } from '../agents-link.mjs';
import { parseBlocks } from '../blocks.mjs';
import { loadCatalog } from '../catalog.mjs';
import { detectSkills } from '../detect.mjs';
import { elementState } from '../elements.mjs';
import { hashContent } from '../hash.mjs';
import { openKit } from '../kit-source.mjs';
import { compareStable, kitState } from '../kit-state.mjs';
import { latestStable } from '../kit-tags.mjs';
import { kitHome, resolveInside } from '../paths.mjs';
import { KitError, makeResult } from '../result.mjs';
import { failure } from './add.mjs';

function pluginStates({ root, env, item }) {
  const agents = item.agents?.length ? item.agents : ['claude'];
  return agents.map((agent) => {
    const command = { claude: 'claude', codex: 'codex', antigravity: 'agy' }[agent];
    if (!command) return { agent, state: 'unknown' };
    const probe = spawnSync(command, ['plugin', 'list', '--json'], {
      cwd: root, env, encoding: 'utf8', timeout: 5000, windowsHide: true,
    });
    if (probe.error?.code === 'ENOENT') return { agent, state: 'missing' };
    if (probe.error || probe.status !== 0) return { agent, state: 'unknown' };
    let rows;
    try {
      const value = JSON.parse(probe.stdout);
      rows = Array.isArray(value) ? value : value.installed;
      if (!Array.isArray(rows)) return { agent, state: 'unknown' };
    } catch { return { agent, state: 'unknown' }; }
    const name = item.name ?? item.id.slice(7);
    const matches = rows.filter((row) => (row.pluginId ?? row.id ?? row.name)?.split('@')[0] === name);
    if (!matches.length) return { agent, state: 'missing' };
    if (matches.every((row) => row.enabled === false || row.projectEnabled === false)) return { agent, state: 'disabled' };
    // Installed scope and source must be verified before calling a plugin ready.
    return { agent, state: 'unverified' };
  });
}

export async function run({ cwd, env = process.env, opts = {} }) {
  try {
    const state = kitState({ root: cwd, env, offline: Boolean(opts.offline) });
    if (!state.lock) throw new KitError('missing', 'not-initialized', 'Initialize the project first');
    const result = makeResult('check');
    result.kit = { local: state.local, remote: state.remote };
    const { lock } = state;
    const tag = latestStable(kitHome(env));
    const kit = openKit({ home: kitHome(env), ref: tag ? `refs/tags/${tag}` : state.local.sha });
    const catalog = loadCatalog(kit);
    if (!state.remote.reachable) result.warnings.push('Remote unavailable; local checks completed');
    if (state.remote.latest && (!tag || compareStable(state.remote.latest, tag) > 0)) result.warnings.push(`New kit release ${state.remote.latest}; run agent-kit self-update`);
    if (compareStable(kit.version, lock.kit.version) > 0) result.warnings.push(`Project update available: ${kit.tag}`);
    for (const id of Object.keys(lock.items)) if (!catalog.items.has(id)) result.items.push({ code: 'catalog-item-missing', id, status: 'missing' });
    for (const entry of lock.entries) {
      if (entry.owner !== 'kit' || !entry.hash) continue;
      let raw;
      try { raw = readFileSync(resolveInside(cwd, entry.path)); } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        raw = null;
      }
      let actual;
      if (entry.type === 'file') actual = raw === null ? null : hashContent(raw);
      else if (entry.type === 'block') {
        const block = parseBlocks(raw?.toString('utf8') ?? '').get(entry.key);
        actual = block ? hashContent(block.body) : null;
      } else actual = elementState(raw?.toString('utf8') ?? null, entry.key, entry.hash);
      if (actual !== entry.hash) result.items.push({ code: actual === null ? 'entry-missing' : 'entry-modified', id: entry.id, path: entry.path, status: actual === null ? 'missing' : 'conflict' });
    }
    const names = Object.keys(lock.items).filter((id) => id.startsWith('skill:') && lock.items[id].manager === 'kit').map((id) => id.slice(6));
    result.link = inspectAgentsSkills(cwd);
    if (['absent', 'link-wrong', 'tracked-text'].includes(result.link.state)) result.items.push({ code: 'agents-skills-missing', path: '.agents/skills', status: 'missing' });
    else {
      const preview = ensureAgentsSkills(cwd, names, { dryRun: true });
      for (const name of preview.conflicts) result.items.push({ code: 'agents-skills-conflict', id: `skill:${name}`, status: 'conflict' });
      for (const name of preview.created) result.items.push({ code: 'agents-skills-missing', id: `skill:${name}`, status: 'missing' });
      result.warnings.push(...(preview.warnings ?? []));
      if (preview.warnings?.length) result.items.push({ code: 'agents-skills-modified', path: '.agents/skills', status: 'conflict' });
    }
    const detected = detectSkills({ root: cwd, home: env.HOME || env.USERPROFILE || homedir() });
    const seen = new Map();
    for (const skill of detected) {
      if (!skill.name) continue;
      const key = `${skill.agent}:${skill.name}`;
      seen.set(key, [...(seen.get(key) ?? []), skill]);
    }
    for (const skills of seen.values()) if (skills.length > 1) result.items.push({ code: 'duplicate-skill-name', id: `skill:${skills[0].name}`, agent: skills[0].agent, status: 'conflict' });
    for (const [id, locked] of Object.entries(lock.items)) if (locked.kind === 'plugin') {
      const item = catalog.items.get(id) ?? { id, ...locked };
      for (const { agent, state: pluginState } of pluginStates({ root: cwd, env, item })) result.items.push({ code: `plugin-${pluginState}`, id, agent, status: 'missing' });
    }
    if (result.items.some((item) => item.status === 'conflict')) result.status = 'conflict';
    else if (result.items.some((item) => item.status === 'missing')) result.status = 'missing';
    return result;
  } catch (error) { return failure('check', false, error); }
}
