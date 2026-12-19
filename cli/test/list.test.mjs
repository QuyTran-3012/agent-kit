import test from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, tmpDir } from './helpers.mjs';
import { hashContent } from '../lib/hash.mjs';
import { detectSkills } from '../lib/detect.mjs';
import { listRows } from '../lib/commands/list.mjs';

test('list marks installed, modified, global, local, not-installed, unsupported', (t) => {
  const root = tmpDir(t), home = tmpDir(t);
  for (const [base, name, content] of [[root, 'alpha', 'alpha'], [root, 'beta', 'edited'], [root, 'mine', 'mine'], [home, 'delta', 'delta'], [home, 'beta-copy', 'copy']]) {
    const dir = join(base, '.claude/skills', name); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'SKILL.md'), content);
  }
  const items = new Map(['alpha', 'beta', 'gamma', 'delta', 'epsilon'].map((name) => [`skill:${name}`, { id: `skill:${name}`, kind: 'skill', name, status: name === 'gamma' ? 'pending' : 'active', when: '', license: 'MIT', agents: ['claude'] }]));
  items.set('plugin:alpha', { id: 'plugin:alpha', kind: 'plugin', name: 'alpha', status: 'active', agents: [] });
  const lock = { items: { 'skill:alpha': { kind: 'skill', reasons: ['direct'] }, 'skill:beta': { kind: 'skill', reasons: [] } }, entries: ['alpha', 'beta'].map((name) => ({ id: `skill:${name}`, type: 'file', path: `.claude/skills/${name}/SKILL.md`, hash: hashContent(name), owner: 'kit' })) };
  const rows = listRows({ root, catalog: { items, packs: new Map() }, lock, detected: detectSkills({ root, home }) });
  assert.deepEqual(Object.fromEntries(rows.map(({ id, status }) => [id, status])), { 'skill:alpha': 'installed', 'skill:beta': 'modified', 'skill:delta': 'global', 'skill:epsilon': 'not-installed', 'plugin:alpha': 'unsupported', 'local:mine': 'local' });
});

