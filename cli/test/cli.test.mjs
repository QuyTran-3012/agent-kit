import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { exitCodeFor } from '../lib/result.mjs';
import { assert, run } from './helpers.mjs';

test('--version --json reports VERSION', async () => {
  const r = await run(['--version', '--json']);
  assert.equal(r.code, 0);
  assert.equal(r.json.schemaVersion, 1);
  assert.equal(r.json.status, 'ok');
  assert.equal(r.json.version, readFileSync(new URL('../../VERSION', import.meta.url), 'utf8').trim());
});

test('unknown command exits 2 with status missing', async () => {
  const r = await run(['nope', '--json']);
  assert.equal(r.code, 2);
  assert.equal(r.json.status, 'missing');
  assert.equal(r.json.error.code, 'unknown-command');
});

test('later-version commands say when they arrive', async () => {
  for (const command of ['self-update', 'check', 'diff', 'update', 'export', 'ui']) {
    const r = await run([command, '--json']);
    assert.equal(r.code, 2);
    assert.match(r.json.error.message, /v0\.[234]\.0/);
  }
});

test('exitCodeFor maps statuses', () => {
  assert.deepEqual(['ok', 'error', 'missing', 'conflict'].map(exitCodeFor), [0, 1, 2, 3]);
});

test('uncaught exception exits 1 with status error, no stack in --json', async () => {
  const r = await run(['__throw', '--json'], { env: { ...process.env, AGENT_KIT_TEST: '1' } });
  assert.equal(r.code, 1);
  assert.equal(r.json.status, 'error');
  assert.doesNotMatch(r.stdout, /at .*\.mjs:\d+/);
});
