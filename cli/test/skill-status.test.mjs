import test from 'node:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, tmpDir } from './helpers.mjs';
import { hashContent } from '../lib/hash.mjs';
import { skillStatus } from '../lib/skill-status.mjs';

test('reports skill states and compares target sources', (t) => {
  const root = tmpDir(t);
  const definitions = [
    ['installed', 'skill'], ['modified', 'skill'], ['stale', 'skill'], ['remote', 'remote-skill'],
    ['ordered', 'skill'], ['global', 'skill'], ['plugin', 'plugin'], ['platform', 'platform'],
    ['missing', 'cli'], ['other', 'other'],
  ];
  const items = new Map(definitions.map(([name, kind]) => [`${kind}:${name}`, { name, kind, source: { commit: 'old', nested: { a: 1, b: 2 } } }]));
  const lockedNames = ['installed', 'modified', 'stale', 'remote', 'ordered'];
  const lock = { items: {}, entries: [] };
  for (const name of lockedNames) {
    const kind = name === 'remote' ? 'remote-skill' : 'skill';
    const id = `${kind}:${name}`;
    writeFileSync(join(root, name), name === 'modified' ? 'edited' : name);
    lock.items[id] = { kind, source: { nested: { b: 2, a: 1 }, commit: 'old' }, reasons: ['direct'] };
    lock.entries.push({ id, type: 'file', path: name, hash: hashContent(name) });
  }
  lock.items['remote-skill:remote'].appliedCommit = 'older';
  const target = { items: new Map([...items].map(([id, item]) => [id, { ...item, source: { ...item.source } }])) };
  for (const id of ['skill:stale', 'skill:modified']) target.items.get(id).source.commit = 'new';
  const detected = [{ name: 'global', scope: 'user', agent: 'claude' }, { name: 'mine', scope: 'project', agent: 'claude' }];
  const params = { root, catalog: { items, packs: new Map() }, lock, detected };
  const rows = skillStatus({ ...params, target, plugins: new Map([['plugin:plugin', 'enabled']]) });
  assert.deepEqual(Object.fromEntries(rows.map(({ id, status }) => [id, status])), {
    'skill:installed': 'installed', 'skill:modified': 'modified', 'skill:stale': 'stale',
    'remote-skill:remote': 'stale', 'skill:ordered': 'installed', 'skill:global': 'global',
    'plugin:plugin': 'plugin', 'platform:platform': 'platform', 'cli:missing': 'not-installed',
    'other:other': 'unsupported', 'local:mine': 'local',
  });
  assert.equal(rows.find((row) => row.id === 'plugin:plugin').pluginState, 'enabled');
  const withoutTarget = skillStatus(params);
  assert.equal(withoutTarget.find((row) => row.id === 'skill:stale').status, 'installed');
  assert.equal(withoutTarget.find((row) => row.id === 'remote-skill:remote').status, 'installed');
  assert.equal(withoutTarget.find((row) => row.id === 'plugin:plugin').pluginState, 'unknown');
});

test('list uses the newest local stable tag and works without tags', async (t) => {
  const { makeKit, testEnv, run, git } = await import('./helpers.mjs');
  const kit = makeKit(t);
  const root = tmpDir(t);
  const env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  const catalog = JSON.parse(readFileSync(join(kit.home, 'catalog.json'), 'utf8'));
  const alpha = catalog.items.find((item) => item.id === 'skill:alpha');
  alpha.source.note = 'new source';
  kit.commit({ 'catalog.json': JSON.stringify(catalog) }, { tag: 'v0.2.0' });
  mkdirSync(join(root, '.agent-kit'), { recursive: true });
  writeFileSync(join(root, 'alpha'), 'alpha');
  const lock = { kit: { sha: kit.sha }, items: { 'skill:alpha': { kind: 'skill', source: { ...alpha.source, note: '' } } },
    entries: [{ id: 'skill:alpha', type: 'file', path: 'alpha', hash: hashContent('alpha') }] };
  writeFileSync(join(root, '.agent-kit/lock.json'), JSON.stringify(lock));
  const listed = await run(['list', '--json'], { cwd: root, env });
  assert.equal(listed.code, 0);
  assert.equal(listed.json.items.find((item) => item.id === 'skill:alpha').status, 'stale');
  git(kit.home, 'tag', '-d', 'v0.1.0', 'v0.2.0');
  const untagged = await run(['list', '--json'], { cwd: root, env });
  assert.equal(untagged.code, 0);
  assert.equal(untagged.json.items.find((item) => item.id === 'skill:alpha').status, 'installed');
});

test('mcp servers are installable: not-installed, installed or modified', (t) => {
  const root = tmpDir(t);
  const items = new Map([['mcp:a', { name: 'a', kind: 'mcp' }], ['mcp:b', { name: 'b', kind: 'mcp' }], ['mcp:c', { name: 'c', kind: 'mcp' }]]);
  const lock = { items: { 'mcp:b': { kind: 'mcp', reasons: ['direct'] }, 'mcp:c': { kind: 'mcp', reasons: ['direct'] } },
    entries: [{ id: 'mcp:b', type: 'jsonkey', path: '.mcp.json' }, { id: 'mcp:c', type: 'jsonkey', path: '.mcp.json', conflict: true }] };
  const rows = skillStatus({ root, catalog: { items, packs: new Map() }, lock, detected: [] });
  assert.deepEqual(Object.fromEntries(rows.map(({ id, status }) => [id, status])), { 'mcp:a': 'not-installed', 'mcp:b': 'installed', 'mcp:c': 'modified' });
});
