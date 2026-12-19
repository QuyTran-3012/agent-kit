import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, makeKit, run, snapshot, testEnv, tmpDir } from './helpers.mjs';

const lock = (root) => JSON.parse(readFileSync(join(root, '.agent-kit/lock.json'), 'utf8'));

test('export and init from file preserve selections without machine paths', async (t) => {
  const kit = makeKit(t), env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  const source = tmpDir(t), target = tmpDir(t), input = join(tmpDir(t), 'export.json');
  assert.equal((await run(['init', '--packs', 'core,extra', '--json'], { cwd: source, env })).code, 0);
  assert.equal((await run(['add', 'skill:alpha', '--json'], { cwd: source, env })).code, 0);
  const exported = await run(['export', '--json'], { cwd: source, env });
  assert.equal(exported.code, 0, exported.stdout);
  assert.equal(exported.stdout.includes('/home/'), false);
  assert.deepEqual(exported.json.packs, lock(source).selection.packs);
  assert.deepEqual(exported.json.ids, lock(source).selection.ids);
  writeFileSync(input, exported.stdout);
  const before = snapshot(target);
  const preview = await run(['init', '--from', input, '--dry-run', '--json'], { cwd: target, env });
  assert.equal(preview.code, 0, preview.stdout);
  assert.deepEqual(snapshot(target), before);
  const result = await run(['init', '--from', input, '--plan', preview.json.planId, '--json'], { cwd: target, env });
  assert.equal(result.code, 0, result.stdout);
  assert.deepEqual(lock(target).selection, lock(source).selection);
});

test('incompatible exports and conflicting options fail before writing', async (t) => {
  const kit = makeKit(t), env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  const cwd = tmpDir(t), input = join(tmpDir(t), 'export.json');
  for (const value of [
    { schemaVersion: 2, kit: { version: '0.1.0' }, packs: ['core'], ids: [], selections: {} },
    { schemaVersion: 1, kit: { version: '9.0.0' }, packs: ['core'], ids: [], selections: {} },
  ]) {
    writeFileSync(input, JSON.stringify(value));
    const before = snapshot(cwd), result = await run(['init', '--from', input, '--json'], { cwd, env });
    assert.equal(result.code, 2, result.stdout);
    assert.equal(result.json.error.code, 'export-incompatible');
    assert.deepEqual(snapshot(cwd), before);
  }
  const conflict = await run(['init', '--from', input, '--packs', 'core', '--json'], { cwd, env });
  assert.equal(conflict.code, 2, conflict.stdout);
  assert.match(conflict.json.error.message, /--from.*--packs/);
});
