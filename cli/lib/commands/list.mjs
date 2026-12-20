import { homedir } from 'node:os';
import { loadCatalog } from '../catalog.mjs';
import { detectSkills, suggestPacks } from '../detect.mjs';
import { hashFile } from '../hash.mjs';
import { openKit } from '../kit-source.mjs';
import { readLock } from '../lock.mjs';
import { kitHome, resolveInside } from '../paths.mjs';
import { makeResult } from '../result.mjs';

export function listRows({ root, catalog, lock, detected }) {
  const rows = [];
  const locked = lock?.items ?? {};
  for (const [id, item] of catalog.items) {
    if (item.status === 'pending') continue;
    const entries = (lock?.entries ?? []).filter((entry) => entry.id === id);
    const conflicts = entries.filter((entry) => entry.conflict).map((entry) => entry.path).sort();
    const matching = detected.filter((d) => d.name === item.name);
    let status;
    if (!['skill', 'remote-skill', 'cli'].includes(item.kind)) status = 'unsupported';
    else if (locked[id]) status = entries.some((entry) => entry.conflict || entry.type !== 'file' || hashFile(resolveInside(root, entry.path)) !== entry.hash) ? 'modified' : 'installed';
    else if (['skill', 'remote-skill'].includes(item.kind) && matching.some((d) => d.scope === 'user')) status = 'global';
    else status = 'not-installed';
    rows.push({ id, kind: item.kind, name: item.name, when: item.when ?? '', license: item.license ?? '',
      packs: [...catalog.packs].filter(([, pack]) => pack.items.includes(id)).map(([name]) => name).sort(), status,
      reasons: [...(locked[id]?.reasons ?? [])].sort(), agents: [...(item.agents ?? [])], conflicts });
  }
  const lockedNames = new Set(Object.keys(locked).filter((id) => ['skill', 'remote-skill'].includes(locked[id].kind)).map((id) => id.slice(id.indexOf(':') + 1)));
  for (const item of detected.filter((d) => d.agent === 'claude' && d.scope === 'project' && d.name && !lockedNames.has(d.name))) {
    rows.push({ id: `local:${item.name}`, kind: 'skill', name: item.name, when: '', license: '', packs: [], status: 'local', reasons: [], agents: ['claude'], conflicts: [] });
  }
  return rows;
}

export async function run({ cwd, env = process.env, dryRun = false }) {
  const lock = readLock(cwd);
  const kit = openKit({ home: kitHome(env), ref: lock?.kit?.sha ?? 'HEAD' });
  const catalog = loadCatalog(kit);
  const home = env.HOME || env.USERPROFILE || homedir();
  const result = makeResult('list', { dryRun });
  result.items = listRows({ root: cwd, catalog, lock, detected: detectSkills({ root: cwd, home }) });
  result.suggestions = suggestPacks(cwd, catalog);
  result.packs = [...catalog.packs].map(([name, pack]) => ({ name, description: pack.description, items: pack.items })).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  result.warnings.push(...kit.warnings);
  return result;
}
