import { test } from 'node:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, git, makeKit, snapshot, testEnv, tmpDir } from './helpers.mjs';
import { run as command } from '../lib/commands/kit-promote.mjs';
import { emit, exitCodeFor } from '../lib/result.mjs';
import { parseArgs } from 'node:util';

async function run(argv, { cwd, env }) {
  const parsed = parseArgs({ args: argv, options: { json: { type: 'boolean' }, 'dry-run': { type: 'boolean' } }, allowPositionals: true, strict: false });
  const result = await command({ cwd, env, args: parsed.positionals.slice(1), opts: parsed.values, dryRun: Boolean(parsed.values['dry-run']) });
  let stdout = '';
  emit(result, { json: Boolean(parsed.values.json), stdout: { write: (text) => { stdout += text; } } });
  return { code: exitCodeFor(result.status), stdout, json: parsed.values.json ? result : undefined };
}

function fixture(t, text = '## 2026-01-01: Build\n- Keep the build reproducible.\n\n## 2026-01-02: Review\n- Review changes carefully.\n') {
  const kit = makeKit(t), project = tmpDir(t), env = testEnv(t);
  delete env.NODE_TEST_CONTEXT;
  writeFileSync(join(project, 'memory.md'), text);
  writeFileSync(join(project, 'other.txt'), 'unchanged');
  return { kit, project, env };
}

const invoke = (f, ...args) => run(['kit-promote', `from=${f.project}`, ...args, '--json'], { cwd: f.kit.home, env: f.env });

test('lists lessons without writing and supports forwarded flags', async (t) => {
  const f = fixture(t), before = snapshot(f.project), kitBefore = snapshot(f.kit.home);
  const result = await run(['kit-promote', '--from', f.project, '--list', '--json'], { cwd: f.kit.home, env: f.env });
  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.deepEqual(result.json.items.map((item) => item.number), [1, 2]);
  assert.match(result.json.items[0].text, /reproducible/);
  assert.deepEqual(snapshot(f.project), before);
  assert.deepEqual(snapshot(f.kit.home), kitBefore);
  const plain = await run(['kit-promote', `from=${f.project}`, 'list'], { cwd: f.kit.home, env: f.env });
  assert.match(plain.stdout, /1.*Build/);
});

test('promotes selected lessons, dry-runs, and skips duplicates', async (t) => {
  const f = fixture(t), before = snapshot(f.project), path = join(f.kit.home, 'memory/template.md');
  const initial = readFileSync(path, 'utf8');
  const dry = await invoke(f, '2', '--dry-run');
  assert.equal(dry.code, 0, dry.stderr || dry.stdout);
  assert.match(JSON.stringify(dry.json), /Review changes carefully/);
  assert.equal(readFileSync(path, 'utf8'), initial);
  const result = await invoke(f, '2');
  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.match(readFileSync(path, 'utf8'), /## 2026-01-02: Review\n- Review changes carefully\./);
  assert.deepEqual(snapshot(f.project), before);
  git(f.kit.home, 'add', 'memory/template.md');
  git(f.kit.home, '-c', 'core.hooksPath=', 'commit', '-qm', 'Promote fixture');
  const promoted = readFileSync(path, 'utf8');
  const duplicate = await invoke(f, '2');
  assert.equal(duplicate.code, 0);
  assert.deepEqual(duplicate.json.changes, []);
  assert.equal(readFileSync(path, 'utf8'), promoted);
});

test('blocks private data before writing', async (t) => {
  for (const secret of [['person', 'private-domain.net'].join('@'), ['', 'home', 'person', 'private', ''].join('/'), 'restricted phrase']) {
    const f = fixture(t, `## 2026-01-01: Lesson\n- ${secret}\n`);
    mkdirSync(f.env.AGENT_KIT_STATE, { recursive: true });
    writeFileSync(join(f.env.AGENT_KIT_STATE, 'private-terms.txt'), 'restricted phrase\n');
    const kitBefore = snapshot(f.kit.home), projectBefore = snapshot(f.project);
    const result = await invoke(f, '1');
    assert.equal(result.code, 3, result.stderr || result.stdout);
    assert.equal(result.json.error.code, 'private-data');
    assert.ok(result.json.error.details.findings.length);
    assert.deepEqual(snapshot(f.kit.home), kitBefore);
    assert.deepEqual(snapshot(f.project), projectBefore);
  }
});

test('refuses dirty kits and invalid lesson numbers', async (t) => {
  const f = fixture(t);
  const invalid = await invoke(f, '3');
  assert.equal(invalid.code, 1);
  writeFileSync(join(f.kit.home, 'dirty'), 'change');
  const result = await invoke(f, '1');
  assert.equal(result.code, 3, result.stderr || result.stdout);
  assert.equal(result.json.error.code, 'kit-dirty');
});
