import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { assert, run } from './helpers.mjs';

test('every core skill only calls CLI commands that exist in this version', () => {
  const supported = ['list', 'add', 'remove', 'restore', 'doctor', 'validate', 'router', 'init'];
  for (const name of ['agent-kit-add', 'agent-kit-remove', 'agent-kit-doctor']) {
    const text = readFileSync(`skills/${name}/SKILL.md`, 'utf8');
    assert.match(text, new RegExp(`^---\\nname: ${name}\\n`));
    for (const [, cmd] of text.matchAll(/agent-kit ([a-z-]+)/g)) assert.ok(supported.includes(cmd), `${name}: ${cmd}`);
    assert.match(text, /--plan/);
  }
});

test('core pack lists the three skills and validate passes', async () => {
  const packs = JSON.parse(readFileSync('packs.json', 'utf8'));
  for (const name of ['agent-kit-add', 'agent-kit-remove', 'agent-kit-doctor']) assert.ok(packs.packs.core.items.includes(`skill:${name}`));
  const result = await run(['validate', '--kit', '.', '--json']);
  assert.equal(result.code, 0);
});
