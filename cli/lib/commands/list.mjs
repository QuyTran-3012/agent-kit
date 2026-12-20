import { homedir } from 'node:os';
import { loadCatalog } from '../catalog.mjs';
import { detectSkills, suggestPacks } from '../detect.mjs';
import { openKit } from '../kit-source.mjs';
import { readLock } from '../lock.mjs';
import { kitHome } from '../paths.mjs';
import { latestStable } from '../kit-tags.mjs';
import { skillStatus } from '../skill-status.mjs';
import { makeResult } from '../result.mjs';

export function listRows(options) {
  return skillStatus(options);
}

export async function run({ cwd, env = process.env, dryRun = false }) {
  const lock = readLock(cwd);
  const kit = openKit({ home: kitHome(env), ref: lock?.kit?.sha ?? 'HEAD' });
  const catalog = loadCatalog(kit);
  const tag = latestStable(kitHome(env));
  const target = tag ? loadCatalog(openKit({ home: kitHome(env), ref: tag })) : null;
  const home = env.HOME || env.USERPROFILE || homedir();
  const result = makeResult('list', { dryRun });
  result.items = listRows({ root: cwd, catalog, lock, target, detected: detectSkills({ root: cwd, home }) });
  result.suggestions = suggestPacks(cwd, catalog);
  result.packs = [...catalog.packs].map(([name, pack]) => ({ name, description: pack.description, items: pack.items })).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  result.warnings.push(...kit.warnings);
  return result;
}
