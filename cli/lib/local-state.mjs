import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readJsonFile, stableStringify } from './json-file.mjs';
import { resolveInside } from './paths.mjs';

export function readLocal(root) {
  const file = resolveInside(root, '.agent-kit/local.json');
  return readJsonFile(file, { label: '.agent-kit/local.json', maxSchema: 1 })?.value ?? { schemaVersion: 1, links: { copies: {} }, git: {} };
}

export function writeLocal(root, state, { dryRun = false } = {}) {
  if (dryRun) return;
  const file = resolveInside(root, '.agent-kit/local.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, stableStringify(state));
}
