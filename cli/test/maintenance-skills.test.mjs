import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { validateKit } from '../lib/validate-kit.mjs';
import { openKitWorktree } from '../lib/kit-source.mjs';
import { assert } from './helpers.mjs';

const root = new URL('../../', import.meta.url).pathname;
const names = ['agent-kit-new', 'agent-kit-sync', 'agent-kit-promote'];

test('maintenance skills stay private and validate with the kit', () => {
  const catalog = JSON.parse(readFileSync(join(root, 'catalog.json'), 'utf8'));
  const skillDirs = readdirSync(join(root, 'skills'), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  for (const name of names) {
    const content = readFileSync(join(root, '.claude', 'skills', name, 'SKILL.md'), 'utf8');
    assert.match(content, new RegExp(`^---\\r?\\nname: ${name}\\r?\\n`, 'm'));
    assert.equal(catalog.items.some((item) => item.name === name || item.id.endsWith(`:${name}`)), false);
    assert.equal(skillDirs.includes(name), false);
  }
  assert.deepEqual(validateKit(openKitWorktree(root)), []);
});
