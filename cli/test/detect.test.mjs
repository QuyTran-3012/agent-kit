import test from 'node:test';
import { mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { assert, tmpDir, git } from './helpers.mjs';
import { detectSkills, suggestPacks } from '../lib/detect.mjs';

test('detect never reads ~/.gemini and finds shared skills up to the Git root', (t) => {
  const root = tmpDir(t), home = tmpDir(t);
  git(root, 'init', '-q');
  const child = join(root, 'child');
  mkdirSync(join(root, '.agents/skills/alpha'), { recursive: true });
  mkdirSync(join(home, '.gemini/skills/hidden'), { recursive: true });
  mkdirSync(child);
  writeFileSync(join(root, '.agents/skills/alpha/SKILL.md'), 'alpha');
  writeFileSync(join(home, '.gemini/skills/hidden/SKILL.md'), 'hidden');
  if (process.platform !== 'win32') chmodSync(join(home, '.gemini'), 0);
  const found = detectSkills({ root: child, home });
  if (process.platform !== 'win32') chmodSync(join(home, '.gemini'), 0o700);
  assert.deepEqual(found.map(({ agent, name }) => [agent, name]), [['codex', 'alpha'], ['antigravity', 'alpha']]);
  assert.ok(found.every((item) => item.scope === 'project' && item.state === 'ok' && item.hash));
});

test('suggestPacks picks extra when package.json exists', (t) => {
  const root = tmpDir(t);
  writeFileSync(join(root, 'package.json'), '{}');
  assert.deepEqual(suggestPacks(root, { packs: new Map([['extra', { signals: ['package.json'] }], ['other', { signals: ['missing'] }]]) }), ['extra']);
});
