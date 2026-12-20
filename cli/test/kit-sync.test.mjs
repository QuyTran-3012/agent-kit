import test from 'node:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, makeKit, snapshot, testEnv } from './helpers.mjs';
import { syncKit } from '../lib/maintain/sync-plan.mjs';
import { threeWay } from '../lib/maintain/three-way.mjs';
import { run } from '../lib/commands/kit-sync.mjs';

const oldCommit = 'a'.repeat(40), newCommit = 'b'.repeat(40);
const file = (content) => [{ path: 'SKILL.md', content }];
function fixture(t, { modified = false, remote = false, content = 'one\ntwo\nthree\n' } = {}) {
  const kit = makeKit(t);
  const catalog = JSON.parse(readFileSync(join(kit.home, 'catalog.json'), 'utf8'));
  const item = catalog.items.find((entry) => entry.id === 'skill:alpha');
  item.source = { type: 'upstream', repo: 'https://github.com/example/skills', path: 'alpha', commit: oldCommit, modified };
  if (remote) { item.kind = 'remote-skill'; item.id = 'remote-skill:alpha'; }
  kit.commit({ 'catalog.json': JSON.stringify(catalog, null, 2) + '\n', 'skills/alpha/SKILL.md': content });
  return { ...kit, id: item.id, env: testEnv(t) };
}
function fetcher({ old = 'one\ntwo\nthree\n', next = 'one\ntwo\nnew\n', status = 200, headers } = {}) {
  return async (item, { ref }) => ({ status, headers, body: { commit: ref === 'HEAD' ? newCommit : oldCommit,
    files: ref === 'HEAD' ? file(next) : old === null ? undefined : file(old) } });
}
const readItem = (home) => JSON.parse(readFileSync(join(home, 'catalog.json'), 'utf8')).items.find((entry) => entry.name === 'alpha' && entry.manager === 'kit');

test('404, permission and rate limit failures never archive or write', async (t) => {
  for (const status of [404, 403, 429]) {
    const kit = fixture(t), before = snapshot(kit.home);
    const plan = await syncKit({ ...kit, ids: [kit.id], fetch: fetcher({ status }) });
    assert.equal(readItem(kit.home).status, 'active');
    assert.deepEqual(snapshot(kit.home), before);
    assert.equal(plan.items[0].state, status === 429 ? 'rate-limited' : 'forbidden-or-missing');
  }
});

test('modified skills report a diff and preserve the kit copy, including clean independent edits', async (t) => {
  for (const [content, expected] of [['one\nlocal\nthree\n', 'needs-review'], ['one\ntwo\nlocal\n', 'conflict']]) {
    const kit = fixture(t, { modified: true, content }), before = snapshot(kit.home);
    const plan = await syncKit({ ...kit, ids: [kit.id], fetch: fetcher() });
    assert.equal(plan.items[0].status, expected);
    assert.match(plan.changes[0].diff, /new/);
    assert.deepEqual(snapshot(kit.home), before);
    assert.equal(existsSync(join(kit.home, '.agent-kit/sync/alpha.diff')), false);
  }
});

test('missing old upstream copy leaves the skill and pin unchanged for review', async (t) => {
  const kit = fixture(t, { modified: true }), before = snapshot(kit.home);
  const plan = await syncKit({ ...kit, ids: [kit.id], fetch: fetcher({ old: null }) });
  assert.equal(plan.items[0].status, 'needs-review');
  assert.deepEqual(snapshot(kit.home), before);
});

test('remote skill sync changes only its pinned commit', async (t) => {
  const kit = fixture(t, { remote: true }), before = snapshot(kit.home);
  await syncKit({ ...kit, ids: [kit.id], fetch: fetcher() });
  assert.equal(readItem(kit.home).source.commit, newCommit);
  const after = snapshot(kit.home);
  delete before['catalog.json']; delete after['catalog.json'];
  assert.deepEqual(after, before);
});

test('unmodified skills require a matching old copy before replacing the tree', async (t) => {
  const original = '---\nname: alpha\n---\none\ntwo\nthree\n';
  const kit = fixture(t, { content: original });
  kit.commit({ 'skills/alpha/obsolete.md': 'old\n' });
  const old = [...file(original), { path: 'LICENSE', content: 'MIT License\n' }, { path: 'obsolete.md', content: 'old\n' }];
  const next = [...file(original.replace('three', 'new')), { path: 'LICENSE', content: 'MIT License\n' }, { path: 'extra.md', content: 'added\n' }];
  const fetch = async (item, { ref }) => ({ status: 200, body: { commit: ref === 'HEAD' ? newCommit : oldCommit, files: ref === 'HEAD' ? next : old } });
  const before = snapshot(kit.home);
  await syncKit({ ...kit, ids: [kit.id], fetch, dryRun: true });
  assert.deepEqual(snapshot(kit.home), before);
  await syncKit({ ...kit, ids: [kit.id], fetch });
  assert.equal(readItem(kit.home).source.commit, newCommit);
  assert.equal(readFileSync(join(kit.home, 'skills/alpha/extra.md'), 'utf8'), 'added\n');
  assert.equal(existsSync(join(kit.home, 'skills/alpha/obsolete.md')), false);
  const mismatch = fixture(t, { content: 'unexpected local edit\n' }), unchanged = snapshot(mismatch.home);
  const plan = await syncKit({ ...mismatch, ids: [mismatch.id], fetch });
  assert.equal(plan.items[0].status, 'needs-review');
  assert.deepEqual(snapshot(mismatch.home), unchanged);
});

test('dirty tree and private upstream data block all writes', async (t) => {
  const kit = fixture(t);
  writeFileSync(join(kit.home, 'unrelated.txt'), 'dirty');
  await assert.rejects(syncKit({ ...kit, ids: [kit.id], fetch: fetcher() }), { code: 'kit-dirty' });
  const clean = fixture(t), before = snapshot(clean.home);
  await assert.rejects(syncKit({ ...clean, ids: [clean.id], fetch: fetcher({ next: 'owner' + '@' + 'mail.net' }) }), { code: 'private-data' });
  assert.deepEqual(snapshot(clean.home), before);
});

test('archiving requires explicit confirmation and preserves stored content', async (t) => {
  const kit = fixture(t);
  const result = await run({ cwd: kit.home, env: kit.env, args: [kit.id, kit.id], opts: { 'confirm-gone': true }, dryRun: true });
  assert.equal(result.status, 'ok');
  assert.equal(readItem(kit.home).status, 'active');
  await syncKit({ ...kit, ids: [kit.id], confirmGone: [kit.id], fetch: fetcher({ status: 404 }) });
  assert.equal(readItem(kit.home).status, 'archived');
  assert.equal(readFileSync(join(kit.home, 'skills/alpha/SKILL.md'), 'utf8'), 'one\ntwo\nthree\n');
});

test('three-way detects overlapping edits and keeps independent local patches in its preview', () => {
  assert.equal(threeWay('a\nb\nc\n', 'a\nlocal\nc\n', 'a\nb\nnew\n').merged, 'a\nlocal\nnew\n');
  assert.equal(threeWay('a\nb\n', 'a\nlocal\n', 'a\nnew\n').conflict, true);
});

test('unsafe paths and concurrent edits are rejected before writes', async (t) => {
  for (const path of ['../escape', '/absolute', 'nested/../../escape', 'nested\\escape', '.git/config', 'SKILL.md']) {
    const kit = fixture(t), before = snapshot(kit.home);
    const files = [...file('new\n'), { path, content: 'unsafe\n' }];
    await assert.rejects(syncKit({ ...kit, ids: [kit.id], fetch: async () => ({ status: 200, body: { commit: newCommit, files, oldFiles: file('old\n') } }) }), { code: 'source-path' });
    assert.deepEqual(snapshot(kit.home), before);
  }
  const kit = fixture(t);
  await assert.rejects(syncKit({ ...kit, ids: [kit.id], fetch: async (item, options) => {
    writeFileSync(join(kit.home, 'unrelated.txt'), 'concurrent edit\n');
    return fetcher()(item, options);
  } }), { code: 'kit-dirty' });
  assert.equal(readItem(kit.home).source.commit, oldCommit);
});

test('command accepts explicit confirmation forms and rejects unknown selections', async (t) => {
  for (const input of [
    { args: ['skill:alpha', '--confirm-gone', 'skill:alpha'], opts: {} },
    { args: ['skill:alpha', '--confirm-gone=skill:alpha'], opts: {} },
    { args: ['skill:alpha'], opts: { 'confirm-gone': 'skill:alpha' } },
  ]) {
    const kit = fixture(t), before = snapshot(kit.home);
    const result = await run({ cwd: kit.home, env: kit.env, ...input, dryRun: true });
    assert.equal(result.status, 'ok', JSON.stringify(result));
    assert.deepEqual(snapshot(kit.home), before);
  }
  const kit = fixture(t);
  const result = await run({ cwd: kit.home, env: kit.env, args: ['skill:unknown'] });
  assert.equal(result.status, 'missing');
  assert.equal(result.error.code, 'unknown-item');
});

test('three-way covers unchanged sides, identical edits and competing insertions', () => {
  assert.equal(threeWay('a\n', 'a\n', 'b\n').merged, 'b\n');
  assert.equal(threeWay('a\n', 'b\n', 'b\n').merged, 'b\n');
  assert.equal(threeWay('a\n', 'local\n', 'a\n').merged, 'local\n');
  assert.equal(threeWay('a\nb\n', 'a\ninsert\nb\n', 'a\nother\nb\n').conflict, true);
});

test('overlapping upstream paths cannot leave a partial write', async (t) => {
  const kit = fixture(t), before = snapshot(kit.home);
  const files = [{ path: 'nested', content: 'file\n' }, { path: 'nested/child', content: 'child\n' }];
  await assert.rejects(syncKit({ ...kit, ids: [kit.id], fetch: async () => ({ status: 200, body: { commit: newCommit, files, oldFiles: file('old\n') } }) }), { code: 'source-path' });
  assert.deepEqual(snapshot(kit.home), before);
});

test('boolean confirmation parsing identifies the repeated ID regardless of flag position', async (t) => {
  const kit = fixture(t), before = snapshot(kit.home);
  const result = await run({ cwd: kit.home, env: kit.env, args: [kit.id, kit.id, 'skill:beta'], opts: { 'confirm-gone': true }, dryRun: true });
  assert.equal(result.items.find((entry) => entry.id === kit.id).status, 'archived');
  assert.equal(result.items.find((entry) => entry.id === 'skill:beta').status, 'unchanged');
  assert.deepEqual(snapshot(kit.home), before);
});

test('spawned CLI returns JSON and handles confirmation without network', async (t) => {
  const { spawnSync } = await import('node:child_process');
  const { run: cli } = await import('./helpers.mjs');
  const probe = spawnSync(process.execPath, ['-e', ''], { encoding: 'utf8' });
  if (probe.error?.code === 'EPERM') { t.skip('Spawned CLI unavailable: sandbox blocks child Node processes (EPERM)'); return; }
  const kit = fixture(t), before = snapshot(kit.home);
  const checked = await cli(['kit-check', 'skill:beta', '--json'], { cwd: kit.home, env: kit.env });
  assert.equal(checked.code, 0, checked.stdout + checked.stderr);
  assert.equal(checked.json.items[0].state, 'forbidden-or-missing');
  const synced = await cli(['kit-sync', kit.id, '--confirm-gone', kit.id, '--dry-run', '--json'], { cwd: kit.home, env: kit.env });
  assert.equal(synced.code, 0, synced.stdout + synced.stderr);
  assert.equal(synced.json.dryRun, true);
  assert.equal(synced.json.items[0].status, 'archived');
  assert.deepEqual(snapshot(kit.home), before);
});
