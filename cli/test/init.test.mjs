import test from 'node:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, git, makeKit, run, snapshot, testEnv, tmpDir } from './helpers.mjs';

function fixture(t) {
  const kit = makeKit(t);
  const env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  return { kit, root: tmpDir(t, 'init-project-'), env };
}
const init = (f, extra = []) => run(['init', '--packs', 'core', '--json', ...extra], f);
const read = (root, path) => readFileSync(join(root, path), 'utf8');
const lock = (root) => JSON.parse(read(root, '.agent-kit/lock.json'));

test('empty non-git directory initializes and is idempotent', async (t) => {
  const f = fixture(t); f.cwd = f.root;
  const first = await init(f);
  assert.equal(first.code, 0, first.stdout);
  for (const path of ['AGENTS.md', 'CLAUDE.md', 'memory.md', '.agent-kit/lock.json', '.agent-kit/ROUTER.md', '.claude/skills/alpha/SKILL.md', '.claude/settings.json', '.claude/hooks/scan-staged.sh', '.githooks/pre-commit']) assert.ok(existsSync(join(f.root, path)), path);
  assert.ok(first.json.todo.some((x) => x.code === 'git-missing'));
  assert.equal(existsSync(join(f.root, '.git')), false);
  const before = snapshot(f.root);
  const second = await init(f);
  assert.equal(second.code, 0, second.stdout);
  assert.deepEqual(second.json.changes, []);
  assert.deepEqual(snapshot(f.root), before);
});

test('spaces and Vietnamese characters work at a Git root', async (t) => {
  const f = fixture(t); f.cwd = join(f.root, 'my app', 'dự án'); mkdirSync(f.cwd, { recursive: true });
  git(f.cwd, 'init', '-q');
  const result = await init(f);
  assert.equal(result.code, 0, result.stdout);
  assert.equal(git(f.cwd, 'config', '--local', 'core.hooksPath'), '.githooks');
});

test('CRLF checkout is not a hand edit', async (t) => {
  const f = fixture(t); f.cwd = f.root; assert.equal((await init(f)).code, 0);
  for (const path of Object.keys(snapshot(f.root))) {
    if (path === '.agent-kit/local.json' || path.startsWith('.agents/')) continue;
    writeFileSync(join(f.root, path), read(f.root, path).replace(/\r?\n/g, '\r\n'));
  }
  const before = snapshot(f.root), result = await init(f);
  assert.equal(result.code, 0, result.stdout); assert.deepEqual(result.json.changes, []);
  assert.deepEqual(snapshot(f.root), before);
});

test('dry-run leaves project, Git config and machine state untouched', async (t) => {
  const f = fixture(t); f.cwd = f.root; git(f.root, 'init', '-q');
  mkdirSync(f.env.AGENT_KIT_STATE, { recursive: true });
  const before = snapshot(f.root), state = snapshot(f.env.AGENT_KIT_STATE), config = git(f.root, 'config', '--local', '--list');
  const result = await init(f, ['--dry-run']);
  assert.equal(result.code, 0, result.stdout); assert.match(result.json.planId, /^p-[0-9a-f]{16}$/);
  assert.deepEqual(snapshot(f.root), before); assert.deepEqual(snapshot(f.env.AGENT_KIT_STATE), state);
  assert.equal(git(f.root, 'config', '--local', '--list'), config);
});

test('stale plan is refused before writes', async (t) => {
  const f = fixture(t); f.cwd = f.root;
  const preview = await init(f, ['--dry-run']);
  writeFileSync(join(f.root, 'AGENTS.md'), 'User rules\n');
  const before = snapshot(f.root), result = await init(f, ['--plan', preview.json.planId]);
  assert.equal(result.code, 3); assert.equal(result.json.error.code, 'plan-changed'); assert.deepEqual(snapshot(f.root), before);
});

test('non-TTY missing packs reports choices and suggestions', async (t) => {
  const f = fixture(t); f.cwd = f.root; writeFileSync(join(f.root, 'package.json'), '{}');
  const result = await run(['init', '--json'], f);
  assert.equal(result.code, 2); assert.equal(result.json.error.code, 'packs-required');
  assert.ok(result.json.error.details.packs.includes('extra'));
  assert.ok(result.json.error.details.suggestions.includes('extra'));
});

test('user project text and unrelated settings are preserved', async (t) => {
  const f = fixture(t); f.cwd = f.root;
  writeFileSync(join(f.root, 'AGENTS.md'), 'User rules\n');
  mkdirSync(join(f.root, '.claude')); writeFileSync(join(f.root, '.claude/settings.json'), '{"custom":true}');
  const result = await init(f); assert.equal(result.code, 0, result.stdout);
  assert.ok(read(f.root, 'AGENTS.md').startsWith('User rules\n'));
  assert.match(read(f.root, 'AGENTS.md'), /agent-kit:begin base v0\.1\.0/);
  assert.equal(JSON.parse(read(f.root, '.claude/settings.json')).custom, true);
});

test('identical skill is user-owned; different skill blocks its entire group', async (t) => {
  for (const identical of [true, false]) {
    const f = fixture(t); f.cwd = f.root;
    mkdirSync(join(f.root, '.claude/skills/alpha'), { recursive: true });
    const content = identical ? read(f.kit.home, 'skills/alpha/SKILL.md') : 'User skill\n';
    writeFileSync(join(f.root, '.claude/skills/alpha/SKILL.md'), content);
    const result = await init(f); assert.equal(result.code, identical ? 0 : 3, result.stdout);
    assert.equal(read(f.root, '.claude/skills/alpha/SKILL.md'), content);
    const entry = lock(f.root).entries.find((x) => x.path === '.claude/skills/alpha/SKILL.md');
    assert.equal(entry.owner, 'user');
    if (!identical) {
      assert.equal(entry.hash, null); assert.equal(entry.conflict, true);
      assert.equal(existsSync(join(f.root, '.claude/skills/alpha/LICENSE')), false);
      assert.ok(existsSync(join(f.root, 'AGENTS.md')));
      const again = await init(f);
      assert.equal(again.code, 3, again.stdout);
      assert.equal(existsSync(join(f.root, '.claude/skills/alpha/LICENSE')), false);
    }
  }
});

test('different packs require add/remove', async (t) => {
  const f = fixture(t); f.cwd = f.root; await init(f);
  const result = await run(['init', '--packs', 'extra', '--json'], f);
  assert.equal(result.code, 2); assert.equal(result.json.error.code, 'use-add-remove');
});

test('initialization below a Git root preserves parent config', async (t) => {
  const f = fixture(t); git(f.root, 'init', '-q'); f.cwd = join(f.root, 'child'); mkdirSync(f.cwd);
  const before = read(f.root, '.git/config'), result = await init(f);
  assert.equal(result.code, 0, result.stdout); assert.equal(read(f.root, '.git/config'), before);
  assert.ok(result.json.todo.some((x) => x.code === 'hooks-not-root'));
});

test('version selects an available tag and subsequent init stays pinned', async (t) => {
  const f = fixture(t); f.cwd = f.root;
  f.kit.commit({ VERSION: '0.2.0\n' }, { tag: 'v0.2.0' });
  assert.equal((await init(f, ['--version', 'v0.1.0'])).code, 0);
  assert.equal(lock(f.root).kit.sha, f.kit.sha);
  assert.equal((await init(f)).code, 0); assert.equal(lock(f.root).kit.sha, f.kit.sha);
  const other = fixture(t); other.cwd = other.root;
  const unavailable = await init(other, ['--version', 'v9.0.0']);
  assert.equal(unavailable.code, 2); assert.equal(unavailable.json.error.code, 'version-unavailable');
  const branch = await init(other, ['--version', 'HEAD']);
  assert.equal(branch.code, 2); assert.equal(branch.json.error.code, 'version-unavailable');
});

test('broken lock and markers stop without writes', async (t) => {
  for (const broken of ['lock', 'marker']) {
    const f = fixture(t); f.cwd = f.root; await init(f);
    writeFileSync(join(f.root, broken === 'lock' ? '.agent-kit/lock.json' : 'AGENTS.md'), broken === 'lock' ? '<<<<<<< branch\n' : '<!-- agent-kit:begin base v0.1.0 -->\n');
    const before = snapshot(f.root), result = await init(f);
    assert.equal(result.code, broken === 'lock' ? 1 : 3); assert.deepEqual(snapshot(f.root), before);
  }
});


test('external licenses and binary skill files come from the committed kit', async (t) => {
  const f = fixture(t); f.cwd = f.root;
  const catalog = JSON.parse(read(f.kit.home, 'catalog.json'));
  catalog.items.find((item) => item.id === 'skill:alpha').licenseFiles.push('licenses/alpha.txt');
  f.kit.commit({
    'catalog.json': JSON.stringify(catalog),
    'licenses/alpha.txt': 'External license\n',
    'skills/alpha/asset.bin': Buffer.from([0, 255, 13, 10, 128]),
  });
  writeFileSync(join(f.kit.home, 'skills/alpha/SKILL.md'), 'Uncommitted source change\n');
  const result = await init(f);
  assert.equal(result.code, 0, result.stdout);
  assert.equal(read(f.root, '.agent-kit/licenses/alpha.txt'), 'External license\n');
  assert.deepEqual(readFileSync(join(f.root, '.claude/skills/alpha/asset.bin')), Buffer.from([0, 255, 13, 10, 128]));
  assert.notEqual(read(f.root, '.claude/skills/alpha/SKILL.md'), 'Uncommitted source change\n');
});
