import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { stableStringify } from '../cli/lib/json-file.mjs';
import { stateHome } from '../cli/lib/paths.mjs';
import { normalizeRoots } from './security.mjs';

export function loadRoots(env) {
  try {
    const data = JSON.parse(readFileSync(path.join(stateHome(env), 'projects.json'), 'utf8'));
    if (data.schemaVersion !== 1 || !Array.isArray(data.roots)) return [];
    return data.roots.flatMap((root) => {
      try { return typeof root === 'string' ? normalizeRoots([root]) : []; } catch { return []; }
    });
  } catch { return []; }
}
export function saveRoots(env, roots) {
  const dir = stateHome(env);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'projects.json'), stableStringify({ schemaVersion: 1, roots }));
}
