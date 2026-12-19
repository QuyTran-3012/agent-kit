import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, makeKit, run } from './helpers.mjs';
import { openKit } from '../lib/kit-source.mjs';
import { validateKit } from '../lib/validate-kit.mjs';

const cases = [
  ['duplicate-id', (c) => c.items.push({ ...c.items[0] })],
  ['bad-id', (c) => { c.items[0].kind = 'plugin'; }],
  ['missing-skill-file', (_, p, f) => { f['skills/alpha/SKILL.md'] = null; }],
  ['frontmatter-name', (_, p, f) => { f['skills/alpha/SKILL.md'] = '---\nname: alfa\n---\n'; }],
  ['license-missing', (c) => { c.items[0].licenseFiles = ['missing']; }],
  ['license-not-redistributable', (c) => { c.items[0].license = 'GPL-3.0'; }],
  ['license-not-redistributable', (c) => { c.items[0].license = 'unknown'; }],
  ['docs-missing', (_, p, f) => { f['docs/skills/beta.md'] = null; }],
  ['unknown-ref', (c) => { c.items[0].requires = ['cli:nope']; }],
  ['pack-inactive-item', (_, p) => { p.packs.core.items.push('skill:gamma'); }],
  ['bad-manager', (c) => { c.items[0].manager = 'x'; }],
  ['bad-agent', (c) => { c.items[0].agents = ['cursor']; }],
  ['provides-conflict', (c, p) => { c.items[0].provides = ['shared']; c.items[1].provides = ['shared']; p.packs.core.items.push('skill:beta'); }],
  ['tool-missing', (_, p, f, tools) => { delete tools.tools['cli:fake']; }],
  ['source-incomplete', (c) => { c.items[0].source = { type: 'upstream', repo: 'example', path: 'skill', modified: false }; }],
  ['modified-without-note', (c) => { c.items[0].source.modified = true; }],
];
for (const [code, mutate] of cases) test(`validate reports ${code}`, (t) => {
  const k = makeKit(t);
  const read = (p) => JSON.parse(readFileSync(join(k.home, p), 'utf8'));
  const c = read('catalog.json'), p = read('packs.json'), tools = read('tools/tools.json'), files = {};
  mutate(c, p, files, tools);
  k.commit({ 'catalog.json': JSON.stringify(c), 'packs.json': JSON.stringify(p), 'tools/tools.json': JSON.stringify(tools), ...files });
  assert.deepEqual(validateKit(openKit({ home: k.home })).map((issue) => issue.code), [code]);
});

test('validate CLI accepts a valid worktree', async (t) => {
  const k = makeKit(t);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = await run(['validate', '--kit', k.home, '--json'], { env });
  assert.equal(result.code, 0);
  assert.deepEqual(result.json.items, []);
});

test('validate does not require files or a license for a pending skill', (t) => {
  const k = makeKit(t);
  const c = JSON.parse(readFileSync(join(k.home, 'catalog.json'), 'utf8'));
  const gamma = c.items.find((item) => item.id === 'skill:gamma');
  gamma.license = 'unknown'; gamma.licenseFiles = [];
  k.commit({ 'catalog.json': JSON.stringify(c), 'skills/gamma/SKILL.md': null, 'docs/skills/gamma.md': null });
  assert.deepEqual(validateKit(openKit({ home: k.home })), []);
});
