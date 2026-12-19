import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { applyPlan, recoverIfNeeded } from '../lib/apply.mjs';
import { renderPath } from '../lib/render-path.mjs';
import { hashContent } from '../lib/hash.mjs';
import { renderLock } from '../lib/lock.mjs';
import { assert, tmpDir } from './helpers.mjs';


const lockNext = { schemaVersion: 1, entries: [] };
const failure = { AGENT_KIT_TEST: '1', AGENT_KIT_TEST_FAIL_AFTER: '1', AGENT_KIT_TEST_FAIL_MODE: 'throw' };
const action = (path, content, old = null, extra = {}) => ({
  op: content === null ? 'delete' : old === null ? 'create' : 'update',
  entry: { id: 'skill:fixture', type: 'file', path, content, hash: hashContent(content ?? old), ...extra },
  currentHash: old === null ? null : hashContent(old), reason: 'fixture',
});
function put(root, path, content) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}
const read = (root, path) => readFileSync(join(root, path), 'utf8');
function crash(root, actions, count = 1) {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { applyPlan } from ${JSON.stringify(new URL('../lib/apply.mjs', import.meta.url).href)};
     applyPlan(${JSON.stringify({ root, actions, lockNext })});`], {
    env: { ...process.env, NODE_TEST_CONTEXT: undefined, ...failure,
      AGENT_KIT_TEST_FAIL_AFTER: String(count), AGENT_KIT_TEST_FAIL_MODE: 'exit' },
    encoding: 'utf8',
  });
  assert.equal(child.status, 9, child.stderr);
  assert.ok(existsSync(join(root, '.agent-kit/txn/journal.json')));
}

test('writes files then the lock last; txn dir removed', (t) => {
  const actions = [action('a.md', 'a'), action('b.md', 'b')];
  const root = tmpDir(t);
  put(root, '.agent-kit/lock.json', 'old lock');
  crash(root, actions, 2);
  assert.equal(read(root, '.agent-kit/lock.json'), 'old lock');
  assert.equal(read(root, 'a.md'), 'a');
  assert.equal(read(root, 'b.md'), 'b');
  const result = applyPlan({ root, actions, lockNext });
  assert.equal(read(root, '.agent-kit/lock.json'), renderLock(lockNext));
  assert.deepEqual(result.changes.map((change) => change.path), ['a.md', 'b.md']);
  assert.ok(!existsSync(join(root, '.agent-kit/txn')));
});

test('throw after first write rolls back and leaves the old lock', (t) => {
  const root = tmpDir(t);
  put(root, 'a.md', 'old');
  put(root, '.agent-kit/lock.json', 'old lock\r\n');
  assert.throws(() => applyPlan({ root, actions: [action('a.md', 'new', 'old'), action('b.md', 'b')],
    lockNext, env: failure }), { code: 'test-failure' });
  assert.equal(read(root, 'a.md'), 'old');
  assert.ok(!existsSync(join(root, 'b.md')));
  assert.equal(read(root, '.agent-kit/lock.json'), 'old lock\r\n');
  assert.ok(!existsSync(join(root, '.agent-kit/txn')));
});

test('interrupted run is recovered by the next run', (t) => {
  const root = tmpDir(t);
  put(root, 'a.md', 'old');
  const actions = [action('a.md', 'new', 'old'), action('b.md', 'b')];
  crash(root, actions);
  assert.deepEqual(recoverIfNeeded(root), { restored: ['a.md'], skipped: [] });
  assert.equal(read(root, 'a.md'), 'old');
  applyPlan({ root, actions, lockNext });
  assert.equal(read(root, 'a.md'), 'new');
});

test('recovery keeps a file the user edited after the crash and warns on the next apply', (t) => {
  const root = tmpDir(t);
  put(root, 'a.md', 'old');
  const actions = [action('a.md', 'new', 'old')];
  crash(root, actions);
  put(root, 'a.md', 'mine');
  assert.deepEqual(recoverIfNeeded(root), { restored: [], skipped: ['a.md'] });
  assert.equal(read(root, 'a.md'), 'mine');
  put(root, 'a.md', 'old');
  crash(root, actions);
  put(root, 'a.md', 'mine');
  const result = applyPlan({ root, actions: [], lockNext });
  assert.ok(result.warnings.some((warning) => warning.includes('a.md')));
  assert.equal(read(root, 'a.md'), 'mine');
});

test('second concurrent run is refused with conflict', (t) => {
  const root = tmpDir(t);
  put(root, '.agent-kit/txn/LOCK', String(process.pid));
  for (const run of [() => applyPlan({ root, actions: [], lockNext }), () => recoverIfNeeded(root)]) {
    assert.throws(run, { code: 'busy', status: 'conflict' });
  }
  assert.equal(read(root, '.agent-kit/txn/LOCK'), String(process.pid));
});

test('delete never removes a directory holding user files', (t) => {
  const root = tmpDir(t);
  put(root, 'skills/fixture/SKILL.md', 'old');
  put(root, 'skills/fixture/notes.md', 'mine');
  applyPlan({ root, actions: [action('skills/fixture/SKILL.md', null, 'old')], lockNext });
  assert.ok(!existsSync(join(root, 'skills/fixture/SKILL.md')));
  assert.equal(read(root, 'skills/fixture/notes.md'), 'mine');
});

test('recovery restores deletions, binary bytes, and original permissions', (t) => {
  const root = tmpDir(t);
  const bytes = Buffer.from([0, 1, 255]);
  put(root, 'a.bin', bytes);
  const mode = statSync(join(root, 'a.bin')).mode & 0o777;
  crash(root, [action('a.bin', null, bytes)]);
  assert.deepEqual(recoverIfNeeded(root), { restored: ['a.bin'], skipped: [] });
  assert.deepEqual(readFileSync(join(root, 'a.bin')), bytes);
  assert.equal(statSync(join(root, 'a.bin')).mode & 0o777, mode);
});

test('renderPath handles files, blocks and elements', () => {
  const bytes = Buffer.from([0, 255]);
  assert.deepEqual(renderPath('a', null, [action('a', bytes, null, { mode: 0o755 })]),
    { content: bytes, mode: 0o755 });
  assert.deepEqual(renderPath('a', 'old', [action('a', null, 'old')]), { content: null });
  assert.throws(() => renderPath('a', null, [action('a', 'new', null, { type: 'unknown' })]), { code: 'not-implemented' });
});

test('stale actions and escaping paths fail before any content writes', (t) => {
  const root = tmpDir(t);
  put(root, 'b.md', 'mine');
  assert.throws(() => applyPlan({ root, actions: [action('a.md', 'a'), action('b.md', 'b')], lockNext }),
    { status: 'conflict' });
  assert.ok(!existsSync(join(root, 'a.md')));
  assert.equal(read(root, 'b.md'), 'mine');
  assert.throws(() => applyPlan({ root, actions: [action('../escape.md', 'a')], lockNext }), { code: 'path-escape' });
});

test('failure injection requires the explicit test environment flag', (t) => {
  const root = tmpDir(t);
  applyPlan({ root, actions: [action('a.md', 'a')], lockNext, env: { ...failure, AGENT_KIT_TEST: '0' } });
  assert.equal(read(root, 'a.md'), 'a');
});

test('recovery failure preserves the journal and backups for a later retry', (t) => {
  const root = tmpDir(t);
  put(root, '.agent-kit/txn/journal.json', '{invalid');
  put(root, '.agent-kit/txn/backup/0', 'original');
  assert.throws(() => applyPlan({ root, actions: [], lockNext }), { code: 'invalid-journal' });
  assert.equal(read(root, '.agent-kit/txn/journal.json'), '{invalid');
  assert.equal(read(root, '.agent-kit/txn/backup/0'), 'original');
});

test('an orphaned journal temporary file does not block the next transaction', (t) => {
  const root = tmpDir(t);
  put(root, '.agent-kit/txn/journal.json', '[]');
  put(root, '.agent-kit/txn/journal.tmp', 'interrupted journal write');
  applyPlan({ root, actions: [action('a.md', 'a')], lockNext });
  assert.equal(read(root, 'a.md'), 'a');
  assert.ok(!existsSync(join(root, '.agent-kit/txn')));
});

test('a failure after writing the lock rolls back the lock and all files', (t) => {
  const root = tmpDir(t);
  put(root, '.agent-kit/lock.json', 'old lock');
  assert.throws(() => applyPlan({ root, actions: [action('a.md', 'a')], lockNext,
    env: { ...failure, AGENT_KIT_TEST_FAIL_AFTER: '2' } }), { code: 'test-failure' });
  assert.equal(read(root, '.agent-kit/lock.json'), 'old lock');
  assert.ok(!existsSync(join(root, 'a.md')));
});

test('binary writes preserve bytes and executable modes are applied', (t) => {
  const root = tmpDir(t);
  const bytes = Buffer.from([0, 255, 13, 10]);
  applyPlan({ root, actions: [action('a.bin', bytes), action('run.sh', '#!/bin/sh\n', null, { mode: 0o755 })], lockNext });
  assert.deepEqual(readFileSync(join(root, 'a.bin')), bytes);
  if (process.platform !== 'win32') assert.equal(statSync(join(root, 'run.sh')).mode & 0o777, 0o755);
});
