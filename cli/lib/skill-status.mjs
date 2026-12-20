import { hashFile } from './hash.mjs';
import { stableStringify } from './json-file.mjs';
import { resolveInside } from './paths.mjs';

export function skillStatus({ root, catalog, lock, detected, target = null, plugins = new Map() }) {
  const rows = [];
  const locked = lock?.items ?? {};
  for (const [id, item] of catalog.items) {
    if (item.status === 'pending') continue;
    const entries = (lock?.entries ?? []).filter((entry) => entry.id === id);
    const conflicts = entries.filter((entry) => entry.conflict).map((entry) => entry.path).sort();
    const matching = detected.filter((d) => d.name === item.name);
    let status;
    if (item.kind === 'plugin') status = 'plugin';
    else if (item.kind === 'platform') status = 'platform';
    else if (!['skill', 'remote-skill', 'cli', 'mcp'].includes(item.kind)) status = 'unsupported';
    else if (locked[id] && item.kind === 'mcp') status = entries.some((entry) => entry.conflict) ? 'modified' : 'installed';
    else if (locked[id]) status = entries.some((entry) => entry.conflict || entry.type !== 'file' || hashFile(resolveInside(root, entry.path)) !== entry.hash) ? 'modified' : 'installed';
    if (status === 'installed' && target?.items.has(id)) {
      const source = target.items.get(id).source;
      if (stableStringify(source) !== stableStringify(locked[id].source) || (item.kind === 'remote-skill' && source?.commit !== locked[id].appliedCommit)) status = 'stale';
    }
    if (!status && ['skill', 'remote-skill'].includes(item.kind) && matching.some((d) => d.scope === 'user')) status = 'global';
    else if (!status) status = 'not-installed';
    rows.push({ id, kind: item.kind, name: item.name, when: item.when ?? '', license: item.license ?? '',
      packs: [...catalog.packs].filter(([, pack]) => pack.items.includes(id)).map(([name]) => name).sort(), status,
      reasons: [...(locked[id]?.reasons ?? [])].sort(), agents: [...(item.agents ?? [])], conflicts,
      ...(item.kind === 'plugin' ? { pluginState: plugins.get(id) ?? 'unknown', installCommand: item.install?.claude?.command ?? '' } : {}) });
  }
  const lockedNames = new Set(Object.keys(locked).filter((id) => ['skill', 'remote-skill'].includes(locked[id].kind)).map((id) => id.slice(id.indexOf(':') + 1)));
  for (const item of detected.filter((d) => d.agent === 'claude' && d.scope === 'project' && d.name && !lockedNames.has(d.name))) {
    rows.push({ id: `local:${item.name}`, kind: 'skill', name: item.name, when: '', license: '', packs: [], status: 'local', reasons: [], agents: ['claude'], conflicts: [] });
  }
  return rows;
}

