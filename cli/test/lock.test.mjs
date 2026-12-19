import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { LOCK_PATH, readLock, renderLock } from '../lib/lock.mjs';
import { assert, tmpDir } from './helpers.mjs';

const lock = () => ({ schemaVersion: 1, kit: { version: '0.1.0', tag: 'v0.1.0', sha: 'a'.repeat(40) },
  selection: { packs: ['core'], ids: [] }, items: {}, entries: [] });
function writeLock(t, raw) {
  const root = tmpDir(t);
  const path = join(root, LOCK_PATH);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, raw);
  return { root, path };
}

test('readLock returns null when missing and reads the parsed lock', (t) => {
  assert.equal(LOCK_PATH, '.agent-kit/lock.json');
  assert.equal(readLock(tmpDir(t)), null);
  const value = lock();
  const { root } = writeLock(t, JSON.stringify(value));
  assert.deepEqual(readLock(root), value);
});

test('readLock refuses conflict markers before any write', (t) => {
  const raw = '{\n<<<<<<< HEAD\n"private-value": true\n=======\n>>>>>>> other\n}\n';
  const { root, path } = writeLock(t, raw);
  assert.throws(() => readLock(root), (e) => e.code === 'merge-conflict' && e.status === 'error'
    && /line 2/.test(e.message) && !e.message.includes('private-value'));
  assert.equal(readFileSync(path, 'utf8'), raw);
});

test('readLock refuses malformed JSON without exposing its contents', (t) => {
  const raw = '{\n"private-value": ,\n}';
  const { root, path } = writeLock(t, raw);
  assert.throws(() => readLock(root), (e) => e.code === 'invalid-json' && e.status === 'error'
    && /line 2/.test(e.message) && !e.message.includes('private-value'));
  assert.equal(readFileSync(path, 'utf8'), raw);
});

test('readLock rejects a newer schema', (t) => {
  const { root } = writeLock(t, JSON.stringify({ ...lock(), schemaVersion: 2 }));
  assert.throws(() => readLock(root), (e) => e.code === 'schema-too-new' && e.status === 'missing');
});

test('renderLock is byte-stable and sorts entries by path then key without mutation', () => {
  const value = lock();
  value.entries = [
    { id: 'core:rules', type: 'block', path: 'z.md', key: 'z', hash: 'h1', owner: 'kit' },
    { id: 'skill:a', type: 'file', path: 'a.md', hash: null, owner: 'user', conflict: true },
    { id: 'core:rules', type: 'block', path: 'z.md', key: 'a', hash: 'h2', owner: 'kit', conflict: true },
  ];
  const before = structuredClone(value);
  const rendered = renderLock(value);
  assert.equal(renderLock(value), rendered);
  assert.equal(renderLock({ ...value, entries: [...value.entries].reverse() }), rendered);
  assert.deepEqual(JSON.parse(rendered).entries.map((e) => [e.path, e.key]),
    [['a.md', undefined], ['z.md', 'a'], ['z.md', 'z']]);
  assert.deepEqual(JSON.parse(rendered).entries[0], value.entries[1]);
  assert.deepEqual(value, before);
  assert.ok(rendered.endsWith('\n'));
});
