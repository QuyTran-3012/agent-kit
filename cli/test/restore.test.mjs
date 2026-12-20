import test from 'node:test';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, git, makeKit, run, snapshot, testEnv, tmpDir } from './helpers.mjs';

const read = (root, path) => readFileSync(join(root, path), 'utf8');
const restore = (f, args = []) => run(['restore', '--json', ...args], f);
const item = (result, id) => result.json.items.find((entry) => entry.id === id);

async function fixture(t) {
  const kit = makeKit(t);
  const env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  const cwd = tmpDir(t, 'restore-project-');
  git(cwd, 'init', '-q');
  const f = { kit, env, cwd };
  const result = await run(['init', '--packs', 'core,extra', '--json'], f);
  assert.equal(result.code, 0, result.stdout);
  return f;
}

function clone(t, f) {
  git(f.cwd, 'add', '-A');
  git(f.cwd, '-c', 'core.hooksPath=', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.noreply', 'commit', '-qm', 'Fixture');
  const cwd = join(tmpDir(t, 'restore-clone-'), 'my app', 'dự án');
  git(f.cwd, 'clone', '-q', f.cwd, cwd);
  const env = testEnv(t, { AGENT_KIT_HOME: f.kit.home });
  return { ...f, cwd, env };
}

test('clone on a clean machine restores links and hooks with no git diff', async (t) => {
  const a = await fixture(t);
  mkdirSync(join(a.env.HOME, '.claude/skills/alpha'), { recursive: true });
  writeFileSync(join(a.env.HOME, '.claude/skills/alpha/SKILL.md'), 'Global skill\n');
  const b = clone(t, a);
  assert.equal(existsSync(join(b.env.HOME, '.claude')), false);
  const result = await restore(b);
  assert.equal(result.code, 0, result.stdout);
  assert.equal(realpathSync(join(b.cwd, '.agents/skills')), realpathSync(join(b.cwd, '.claude/skills')));
  assert.equal(git(b.cwd, 'config', '--local', 'core.hooksPath'), '.githooks');
  assert.equal(git(b.cwd, 'status', '--porcelain'), '');
  for (const path of ['.agent-kit/lock.json', '.agent-kit/ROUTER.md']) assert.equal(read(b.cwd, path).replace(/\r\n/g, '\n'), read(a.cwd, path).replace(/\r\n/g, '\n'));
  assert.ok(result.json.items.every((entry) => entry.status === 'ok'));
});

test('deleted tracked file is reported, restored only with --repair', async (t) => {
  const f = clone(t, await fixture(t));
  const path = '.claude/skills/beta/SKILL.md';
  rmSync(join(f.cwd, path));
  const lock = read(f.cwd, '.agent-kit/lock.json');
  const result = await restore(f);
  assert.equal(result.code, 0, result.stdout);
  assert.equal(item(result, 'skill:beta').status, 'missing');
  assert.equal(existsSync(join(f.cwd, path)), false);
  const repaired = await restore(f, ['--repair', 'skill:beta']);
  assert.equal(repaired.code, 0, repaired.stdout);
  assert.equal(read(f.cwd, path), read(f.kit.home, 'skills/beta/SKILL.md'));
  assert.equal(read(f.cwd, '.agent-kit/lock.json'), lock);
  assert.deepEqual(repaired.json.changes.map((entry) => entry.path), [path]);
});

test('hand-edited file is reported and left alone', async (t) => {
  const f = await fixture(t);
  const path = '.claude/skills/alpha/SKILL.md';
  writeFileSync(join(f.cwd, path), 'Edited skill\n');
  const before = snapshot(f.cwd);
  const result = await restore(f, ['--repair', 'skill:alpha']);
  assert.equal(result.code, 0, result.stdout);
  assert.equal(item(result, 'skill:alpha').status, 'modified');
  assert.deepEqual(snapshot(f.cwd), before);
});

test('locked SHA missing and offline -> blocked, local parts still done, no newer version used', async (t) => {
  const f = clone(t, await fixture(t));
  const other = makeKit(t, { files: { VERSION: '0.2.0\n', 'skills/alpha/SKILL.md': 'Newer skill\n' } });
  other.commit({ VERSION: '0.3.0\n' });
  f.env.AGENT_KIT_HOME = other.home;
  const lock = read(f.cwd, '.agent-kit/lock.json');
  const skill = read(f.cwd, '.claude/skills/alpha/SKILL.md');
  rmSync(join(f.cwd, '.claude/skills/beta/SKILL.md'));
  const result = await restore(f, ['--offline', '--repair', 'skill:beta']);
  assert.equal(result.code, 2, result.stdout);
  const todo = result.json.todo.find((entry) => entry.code === 'kit-sha-unavailable');
  assert.ok(todo.message.includes(f.kit.sha));
  assert.ok(todo.command);
  assert.ok(existsSync(join(f.cwd, '.agents/skills')));
  assert.equal(git(f.cwd, 'config', '--local', 'core.hooksPath'), '.githooks');
  assert.equal(item(result, 'skill:beta').status, 'missing');
  assert.equal(existsSync(join(f.cwd, '.claude/skills/beta/SKILL.md')), false);
  assert.equal(read(f.cwd, '.claude/skills/alpha/SKILL.md'), skill);
  assert.equal(read(f.cwd, '.agent-kit/lock.json'), lock);
});

test('restore --dry-run writes nothing', async (t) => {
  const f = clone(t, await fixture(t));
  rmSync(join(f.cwd, '.claude/skills/beta/SKILL.md'));
  const before = snapshot(f.cwd), config = git(f.cwd, 'config', '--local', '--list');
  const result = await restore(f, ['--dry-run', '--repair', 'skill:beta']);
  assert.equal(result.code, 0, result.stdout);
  assert.match(result.json.planId, /^p-[0-9a-f]{16}$/);
  assert.deepEqual(snapshot(f.cwd), before);
  assert.equal(git(f.cwd, 'config', '--local', '--list'), config);
  assert.equal(existsSync(f.env.AGENT_KIT_STATE), false);
});

test('restore repairs multiple IDs and rejects a stale plan before local writes', async (t) => {
  const f = clone(t, await fixture(t));
  for (const name of ['alpha', 'beta']) rmSync(join(f.cwd, `.claude/skills/${name}/SKILL.md`));
  const args = ['--repair', 'skill:alpha', 'skill:beta'];
  const preview = await restore(f, [...args, '--dry-run']);
  assert.equal(preview.code, 0, preview.stdout);
  writeFileSync(join(f.cwd, '.claude/skills/alpha/SKILL.md'), 'Hand edit\n');
  const before = snapshot(f.cwd);
  const stale = await restore(f, [...args, '--plan', preview.json.planId]);
  assert.equal(stale.code, 3, stale.stdout);
  assert.equal(stale.json.error.code, 'plan-changed');
  assert.deepEqual(snapshot(f.cwd), before);
  const repaired = await restore(f, args);
  assert.equal(repaired.code, 0, repaired.stdout);
  assert.equal(read(f.cwd, '.claude/skills/alpha/SKILL.md'), 'Hand edit\n');
  assert.ok(existsSync(join(f.cwd, '.claude/skills/beta/SKILL.md')));
});

test('restore restores executable modes only for kit-owned hooks', async (t) => {
  const f = await fixture(t);
  const path = '.githooks/pre-commit';
  chmodSync(join(f.cwd, path), 0o644);
  const result = await restore(f);
  assert.equal(result.code, 0, result.stdout);
  if (process.platform !== 'win32') assert.equal(statSync(join(f.cwd, path)).mode & 0o777, 0o755);
});

test('restore fetches an unavailable locked commit from origin and stays pinned', async (t) => {
  const f = clone(t, await fixture(t));
  const other = makeKit(t, { files: { VERSION: '0.2.0\n' } });
  git(other.home, 'tag', '-d', 'v0.1.0');
  git(other.home, 'remote', 'add', 'origin', f.kit.home);
  f.env.AGENT_KIT_HOME = other.home;
  const lock = read(f.cwd, '.agent-kit/lock.json');
  rmSync(join(f.cwd, '.claude/skills/beta/SKILL.md'));
  const result = await restore(f, ['--repair', 'skill:beta']);
  assert.equal(result.code, 0, result.stdout);
  assert.equal(git(other.home, 'rev-parse', `${f.kit.sha}^{commit}`), f.kit.sha);
  assert.equal(read(f.cwd, '.claude/skills/beta/SKILL.md'), read(f.kit.home, 'skills/beta/SKILL.md'));
  assert.equal(read(f.cwd, '.agent-kit/lock.json'), lock);
});

test('restore never repairs user-owned files or changes their hook modes', async (t) => {
  const f = await fixture(t);
  const path = '.githooks/pre-commit';
  const lock = JSON.parse(read(f.cwd, '.agent-kit/lock.json'));
  for (const entry of lock.entries) {
    if (entry.path === path || entry.id === 'skill:alpha') entry.owner = 'user';
  }
  writeFileSync(join(f.cwd, '.agent-kit/lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
  chmodSync(join(f.cwd, path), 0o644);
  rmSync(join(f.cwd, '.claude/skills/alpha/SKILL.md'));
  const before = snapshot(f.cwd);
  const result = await restore(f, ['--repair', 'skill:alpha', 'core:hooks']);
  assert.equal(result.code, 0, result.stdout);
  assert.equal(item(result, 'skill:alpha').status, 'missing');
  assert.deepEqual(snapshot(f.cwd), before);
  if (process.platform !== 'win32') assert.equal(statSync(join(f.cwd, path)).mode & 0o777, 0o644);
});

test('missing lock and malformed lock stop before local writes', async (t) => {
  const f = clone(t, await fixture(t));
  writeFileSync(join(f.cwd, '.agent-kit/lock.json'), '<<<<<<< branch\n');
  const before = snapshot(f.cwd), broken = await restore(f);
  assert.equal(broken.code, 1, broken.stdout);
  assert.deepEqual(snapshot(f.cwd), before);
  rmSync(join(f.cwd, '.agent-kit/lock.json'));
  const absent = snapshot(f.cwd), missing = await restore(f);
  assert.equal(missing.code, 2, missing.stdout);
  assert.deepEqual(snapshot(f.cwd), absent);
});
