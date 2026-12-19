import test from 'node:test';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, git, makeKit, snapshot, testEnv, tmpDir } from './helpers.mjs';
import { run as init } from '../lib/commands/init.mjs';
import { run as diff } from '../lib/commands/diff.mjs';
import { run as update } from '../lib/commands/update.mjs';
import { run as check } from '../lib/commands/check.mjs';
import { run as remove } from '../lib/commands/remove.mjs';
import { kitState } from '../lib/kit-state.mjs';

const read = (root, path) => readFileSync(join(root, path), 'utf8');
const lock = (f) => JSON.parse(read(f.cwd, '.agent-kit/lock.json'));
async function fixture(t) {
  const kit = makeKit(t), cwd = tmpDir(t), env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  const f = { kit, cwd, env, opts: { offline: true } };
  assert.equal((await init({ ...f, opts: { packs: 'core,extra' }, json: true })).status, 'ok');
  return f;
}
function release(f, files = {}, tag = 'v0.2.0') {
  return f.kit.commit({ VERSION: `${tag.slice(1)}\n`, ...files }, { tag });
}

test('diff shows target operations and SHA without changing project, kit or state', async (t) => {
  const f = await fixture(t);
  const sha = release(f, { 'skills/alpha/SKILL.md': 'New guidance\n', 'skills/beta/scripts/run.sh': null, 'skills/alpha/notes.md': 'New file\n' });
  const before = [snapshot(f.cwd), snapshot(f.kit.home), snapshot(f.env.HOME)];
  const result = await diff(f);
  assert.equal(result.status, 'ok'); assert.equal(result.kit.sha, sha);
  assert.ok(result.changes.some((a) => a.op === 'edit' && a.path.endsWith('alpha/SKILL.md')));
  assert.ok(result.changes.some((a) => a.op === 'delete' && a.path.endsWith('run.sh')));
  assert.ok(result.changes.some((a) => a.op === 'add' && a.path.endsWith('notes.md')));
  assert.ok(result.changes.some((a) => a.op === 'keep'));
  assert.deepEqual([snapshot(f.cwd), snapshot(f.kit.home), snapshot(f.env.HOME)], before);
  const dry = await update({ ...f, dryRun: true, planId: result.planId });
  assert.equal(dry.status, 'ok'); assert.equal(dry.planId, result.planId);
  assert.deepEqual([snapshot(f.cwd), snapshot(f.kit.home), snapshot(f.env.HOME)], before);
  const applied = await update({ ...f, planId: result.planId });
  assert.equal(applied.status, 'ok'); assert.equal(lock(f).kit.sha, sha);
});

test('update rejects stale project and moved-tag previews', async (t) => {
  const f = await fixture(t); release(f, { 'skills/alpha/SKILL.md': 'New\n' });
  const preview = await diff(f);
  writeFileSync(join(f.cwd, '.claude/skills/alpha/SKILL.md'), 'Manual\n');
  const before = snapshot(f.cwd);
  assert.equal((await update({ ...f, planId: preview.planId })).error.code, 'plan-changed');
  assert.deepEqual(snapshot(f.cwd), before);
  const next = await diff(f);
  f.kit.commit({ 'skills/alpha/SKILL.md': 'Another target\n' });
  git(f.kit.home, 'tag', '-f', 'v0.2.0');
  assert.equal((await update({ ...f, planId: next.planId })).error.code, 'plan-changed');
});

test('two updates and pack removal preserve edited rules and their original base hash', async (t) => {
  const f = await fixture(t), path = 'AGENTS.md';
  const original = lock(f).entries.find((e) => e.id === 'core:rules' && e.path === path).hash;
  writeFileSync(join(f.cwd, path), read(f.cwd, path).replace('<!-- agent-kit:end base -->', 'Manual addition\n<!-- agent-kit:end base -->'));
  const edited = read(f.cwd, path); release(f, { 'rules/base.md': 'New base\n' });
  for (let i = 0; i < 2; i++) {
    assert.equal((await update(f)).status, 'conflict');
    assert.equal(lock(f).entries.find((e) => e.id === 'core:rules' && e.path === path).hash, original);
  }
  await remove({ ...f, args: ['extra'] });
  assert.equal(read(f.cwd, path), edited);
  assert.equal(lock(f).entries.find((e) => e.id === 'core:rules' && e.path === path).hash, original);
});

test('prereleases are refused and downgrades require an explicit compatible tag', async (t) => {
  const f = await fixture(t); release(f); release(f, {}, 'v0.3.0-rc.1');
  assert.equal((await update({ ...f, opts: { version: 'v0.3.0-rc.1' } })).error.code, 'prerelease-not-allowed');
  assert.equal((await update(f)).status, 'ok');
  assert.equal(lock(f).kit.version, '0.2.0');
  git(f.kit.home, 'tag', '-d', 'v0.2.0');
  assert.equal((await update(f)).error.code, 'explicit-version-required');
  assert.equal((await update({ ...f, opts: { version: 'v0.1.0' } })).status, 'ok');
  const catalog = JSON.parse(read(f.kit.home, 'catalog.json')); catalog.schemaVersion = 2;
  release(f, { 'catalog.json': JSON.stringify(catalog) }, 'v0.0.9');
  assert.equal((await update({ ...f, opts: { version: 'v0.0.9' } })).error.code, 'schema-too-new');
});

test('offline check checks local hashes and links without writes or network failures', async (t) => {
  const f = await fixture(t), before = snapshot(f.cwd);
  const state = kitState({ root: f.cwd, env: f.env, offline: true });
  assert.equal(state.remote.reachable, false); assert.equal(state.local.version, '0.1.0');
  const result = await check(f); assert.equal(result.status, 'ok'); assert.ok(result.warnings.length);
  assert.deepEqual(snapshot(f.cwd), before);
  writeFileSync(join(f.cwd, '.claude/skills/alpha/SKILL.md'), 'Manual\n');
  rmSync(join(f.cwd, '.agents/skills'), { recursive: true });
  const changed = await check(f);
  assert.ok(changed.items.some((i) => i.code === 'entry-modified'));
  assert.ok(changed.items.some((i) => i.code === 'agents-skills-missing'));
});

test('missing IDs are kept and potential replacements are deferred', async (t) => {
  const f = await fixture(t), catalog = JSON.parse(read(f.kit.home, 'catalog.json'));
  const item = catalog.items.find((i) => i.id === 'skill:alpha'); item.id = 'skill:renamed'; item.name = 'renamed';
  const packs = JSON.parse(read(f.kit.home, 'packs.json')); packs.packs.core.items[0] = item.id;
  release(f, { 'catalog.json': JSON.stringify(catalog), 'packs.json': JSON.stringify(packs), 'skills/renamed/SKILL.md': 'Renamed\n', 'skills/renamed/LICENSE': 'MIT\n', 'skills/alpha/SKILL.md': null });
  const preview = await diff(f);
  assert.equal(preview.status, 'ok');
  assert.ok(preview.changes.some((a) => a.id === 'skill:alpha' && a.op === 'keep'));
  assert.ok(!preview.changes.some((a) => a.id === 'skill:renamed' && a.op === 'add'));
  assert.ok((await check(f)).items.some((i) => i.id === 'skill:alpha' && i.code === 'catalog-item-missing'));
  assert.equal((await update(f)).status, 'ok'); assert.ok(lock(f).items['skill:alpha']);
});

test('check reports missing plugins and duplicate skill names', async (t) => {
  const f = await fixture(t), current = lock(f);
  current.items['plugin:alpha'] = { kind: 'plugin', manager: 'plugin', reasons: ['direct'] };
  writeFileSync(join(f.cwd, '.agent-kit/lock.json'), JSON.stringify(current));
  const dir = join(f.env.HOME, '.agents/skills/alpha'); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), 'Global\n');
  const result = await check({ ...f, env: { ...f.env, PATH: '' } });
  assert.ok(result.items.some((i) => i.code === 'plugin-missing'));
  assert.ok(result.items.some((i) => i.code === 'duplicate-skill-name'));
});


test('incompatible minimum CLI and mismatched tag metadata fail before writes', async (t) => {
  const f = await fixture(t), catalog = JSON.parse(read(f.kit.home, 'catalog.json'));
  catalog.cli = { minVersion: '999.0.0' };
  release(f, { 'catalog.json': JSON.stringify(catalog) });
  const before = snapshot(f.cwd);
  const incompatible = await update(f);
  assert.equal(incompatible.error.code, 'cli-too-old');
  assert.equal(incompatible.error.details.command, 'agent-kit self-update --version v0.2.0');
  assert.deepEqual(snapshot(f.cwd), before);
  f.kit.commit({ VERSION: '0.2.1\n' }, { tag: 'v0.3.0' });
  assert.equal((await diff(f)).error.code, 'version-mismatch');
  assert.deepEqual(snapshot(f.cwd), before);
});
