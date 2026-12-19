import { readJsonFile, stableStringify } from './json-file.mjs';
import { resolveInside } from './paths.mjs';

export const LOCK_PATH = '.agent-kit/lock.json';

export function readLock(root) {
  const result = readJsonFile(resolveInside(root, LOCK_PATH), { label: LOCK_PATH, maxSchema: 1 });
  return result?.value ?? null;
}

export function renderLock(lock) {
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const entries = [...lock.entries].sort((a, b) =>
    compare(a.path, b.path) || compare(a.key ?? '', b.key ?? '') || compare(a.type, b.type));
  return stableStringify({ ...lock, entries });
}
