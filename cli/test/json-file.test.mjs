import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readJsonFile } from '../lib/json-file.mjs';
import { assert, tmpDir } from './helpers.mjs';

test('merge conflict markers are reported with line number', (t) => {
  const f = join(tmpDir(t, 'j'), 'lock.json');
  writeFileSync(f, '{\n<<<<<<< HEAD\n  "a": 1\n=======\n  "a": 2\n>>>>>>> x\n}\n');
  assert.throws(() => readJsonFile(f, { label: 'lock.json', maxSchema: 1 }),
    (e) => e.code === 'merge-conflict' && e.status === 'error' && /line 2/.test(e.message));
});
test('invalid JSON reports line and column without source content', (t) => {
  const f = join(tmpDir(t, 'j'), 'lock.json'); writeFileSync(f, '{\n "a": ,\n}');
  assert.throws(() => readJsonFile(f, { label: 'lock.json', maxSchema: 1 }),
    (e) => e.code === 'invalid-json' && /line 2, column \d+/.test(e.message) && !e.message.includes('"a"'));
});
test('newer schemaVersion stops with status missing', (t) => {
  const f = join(tmpDir(t, 'j'), 'lock.json'); writeFileSync(f, '{"schemaVersion":2}');
  assert.throws(() => readJsonFile(f, { label: 'lock.json', maxSchema: 1 }),
    (e) => e.code === 'schema-too-new' && e.status === 'missing');
});
test('reads raw and parsed JSON or returns null if missing', (t) => {
  const f = join(tmpDir(t, 'j'), 'lock.json');
  assert.equal(readJsonFile(f, { label: 'lock.json', maxSchema: 1 }), null);
  const raw = '{"schemaVersion":1}\n'; writeFileSync(f, raw);
  assert.deepEqual(readJsonFile(f, { label: 'lock.json', maxSchema: 1 }), { value: { schemaVersion: 1 }, raw });
});
