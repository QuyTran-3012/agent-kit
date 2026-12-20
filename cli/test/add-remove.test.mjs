import test from 'node:test';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, makeKit, pluginKit, testEnv, tmpDir } from './helpers.mjs';

async function fixture(t) {
  const kit = makeKit(t), cwd = tmpDir(t), env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  const f = { kit, cwd, env };
  assert.equal((await cmd(f, 'init', '--packs', 'core')).code, 0);
  return f;
}
const cmd = async (f, command, ...args) => {
  const { run } = await import(`../lib/commands/${command}.mjs`);
  const opts = {};
  const positionals = [];
  let dryRun = false, planId;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--packs') opts.packs = args[++i];
    else if (args[i] === '--allow-archived') opts['allow-archived'] = true;
    else if (args[i] === '--dry-run') dryRun = true;
    else if (args[i] === '--plan') planId = args[++i];
    else positionals.push(args[i]);
  }
  const json = await run({ ...f, args: positionals, opts, json: true, dryRun, planId });
  return { json, code: { ok: 0, error: 1, missing: 2, conflict: 3 }[json.status], stdout: JSON.stringify(json) };
};
const read = (f, path) => readFileSync(join(f.cwd, path), 'utf8');
const lock = (f) => JSON.parse(read(f, '.agent-kit/lock.json'));
const skill = '.claude/skills/beta/SKILL.md';

test('shared pack and direct reasons are removed independently', async (t) => {
  const f = await fixture(t);
  let r = await cmd(f, 'add', 'extra', 'web', 'skill:beta');
  assert.equal(r.code, 0, r.stdout);
  assert.ok(r.json.items.find((x) => x.id === 'skill:beta').agents);
  assert.deepEqual(lock(f).items['skill:beta'].reasons, ['direct', 'pack:extra', 'pack:web']);
  assert.equal((await cmd(f, 'remove', 'extra', 'web')).code, 0);
  assert.deepEqual(lock(f).items['skill:beta'].reasons, ['direct']);
  assert.equal((await cmd(f, 'remove', 'skill:beta')).code, 0);
  assert.equal(existsSync(join(f.cwd, skill)), false);
});

test('ambiguous bare name reports candidates', async (t) => {
  const f = await fixture(t), r = await cmd(f, 'add', 'alpha');
  assert.equal(r.code, 2); assert.deepEqual(r.json.error.details.candidates, ['plugin:alpha', 'skill:alpha']);
});

test('core and pack-provided items cannot be removed directly', async (t) => {
  const f = await fixture(t);
  let r = await cmd(f, 'remove', 'core'); assert.equal(r.code, 2); assert.equal(r.json.error.code, 'core-required');
  r = await cmd(f, 'remove', 'skill:alpha'); assert.equal(r.code, 2); assert.equal(r.json.error.code, 'provided-by-pack');
  assert.deepEqual(r.json.error.details.packs, ['core']);
});

test('removal preserves edited and untracked skill files and warns', async (t) => {
  const f = await fixture(t); await cmd(f, 'add', 'skill:beta');
  writeFileSync(join(f.cwd, skill), 'Edited\n');
  const notes = '.claude/skills/beta/notes.md'; writeFileSync(join(f.cwd, notes), 'Notes\n');
  const r = await cmd(f, 'remove', 'skill:beta'); assert.equal(r.code, 0, r.stdout);
  assert.equal(read(f, skill), 'Edited\n'); assert.equal(read(f, notes), 'Notes\n');
  assert.ok(r.json.warnings.some((x) => x.includes(skill))); assert.ok(r.json.warnings.some((x) => x.includes(notes)));
  assert.ok(!lock(f).entries.some((x) => x.id === 'skill:beta' && x.path.endsWith('LICENSE')));
});

test('router reports missing and keeps edits', async (t) => {
  const f = await fixture(t), path = '.agent-kit/ROUTER.md';
  rmSync(join(f.cwd, path)); let r = await cmd(f, 'router');
  assert.equal(r.code, 0, r.stdout); assert.equal(r.json.items.find((x) => x.id === 'core:router').status, 'missing');
  assert.equal(existsSync(join(f.cwd, path)), false);
  writeFileSync(join(f.cwd, path), 'Edited router\n'); r = await cmd(f, 'router');
  assert.equal(r.code, 0, r.stdout); assert.equal(r.json.items.find((x) => x.id === 'core:router').status, 'modified');
  assert.equal(read(f, path), 'Edited router\n');
});

test('pending, archived and unsupported items are refused appropriately', async (t) => {
  const f = await fixture(t);
  for (const [id, code] of [['skill:gamma', 'item-pending'], ['skill:delta', 'item-archived'], ['plugin:alpha', 'unsupported-kind']]) {
    const r = await cmd(f, 'add', id); assert.equal(r.code, 2, r.stdout); assert.equal(r.json.error.code, code);
  }
  assert.equal((await cmd(f, 'add', 'skill:delta', '--allow-archived')).code, 0);
});

test('edited base block is kept until the target changes', async (t) => {
  const f = await fixture(t), path = 'AGENTS.md';
  writeFileSync(join(f.cwd, path), read(f, path).replace('<!-- agent-kit:end base -->', 'User edit\n<!-- agent-kit:end base -->'));
  const before = read(f, path); let r = await cmd(f, 'add', 'extra');
  assert.equal(r.code, 0, r.stdout); assert.equal(r.json.items.find((x) => x.id === 'core:rules').status, 'modified');
  assert.equal((await cmd(f, 'remove', 'extra')).code, 0); assert.equal(read(f, path), before);
  const sha = f.kit.commit({ 'rules/base.md': 'Changed target\n' });
  const l = lock(f); l.kit.sha = sha; writeFileSync(join(f.cwd, '.agent-kit/lock.json'), JSON.stringify(l));
  r = await cmd(f, 'add', 'web'); assert.equal(r.code, 3, r.stdout);
  assert.equal(r.json.items.find((x) => x.id === 'core:rules').status, 'conflict');
  assert.equal(read(f, path), before); assert.ok(existsSync(join(f.cwd, skill)));
});

test('a removed permission element remains absent', async (t) => {
  const f = await fixture(t), path = '.claude/settings.json';
  const settings = JSON.parse(read(f, path)); const removed = settings.permissions.deny.shift();
  writeFileSync(join(f.cwd, path), JSON.stringify(settings));
  assert.equal((await cmd(f, 'add', 'extra')).code, 0);
  assert.equal((await cmd(f, 'remove', 'extra')).code, 0);
  assert.ok(!JSON.parse(read(f, path)).permissions.deny.includes(removed));
});


test('requires a lock and validates a preview before writing', async (t) => {
  const kit = makeKit(t), cwd = tmpDir(t), env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  const f = { kit, cwd, env };
  let r = await cmd(f, 'add', 'web'); assert.equal(r.code, 2); assert.equal(r.json.error.code, 'not-initialized');
  await cmd(f, 'init', '--packs', 'core');
  r = await cmd(f, 'add', 'web', '--dry-run'); assert.equal(r.code, 0); assert.equal(existsSync(join(cwd, skill)), false);
  const planId = r.json.planId;
  writeFileSync(join(cwd, '.agent-kit/ROUTER.md'), 'Changed after preview\n');
  r = await cmd(f, 'add', 'web', '--plan', planId); assert.equal(r.code, 3); assert.equal(r.json.error.code, 'plan-changed');
  assert.equal(existsSync(join(cwd, skill)), false);
});

test('router conflicts when both the target and router changed', async (t) => {
  const f = await fixture(t), path = '.agent-kit/ROUTER.md';
  writeFileSync(join(f.cwd, path), 'Edited router\n');
  const catalog = JSON.parse(readFileSync(join(f.kit.home, 'catalog.json'), 'utf8'));
  catalog.items.find((item) => item.id === 'skill:alpha').when = 'Changed guidance';
  const sha = f.kit.commit({ 'catalog.json': JSON.stringify(catalog) });
  const l = lock(f); l.kit.sha = sha; writeFileSync(join(f.cwd, '.agent-kit/lock.json'), JSON.stringify(l));
  const r = await cmd(f, 'router');
  assert.equal(r.code, 3, r.stdout); assert.equal(r.json.items.find((x) => x.id === 'core:router').status, 'conflict');
  assert.equal(read(f, path), 'Edited router\n');
});

test('add works when a selected pack contains a plugin that was not requested', async (t) => {
  const kit = pluginKit(t), cwd = tmpDir(t), env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  const f = { kit, cwd, env };
  assert.equal((await cmd(f, 'init', '--packs', 'core')).code, 0);
  const l = lock(f); delete l.items['plugin:alpha']; writeFileSync(join(cwd, '.agent-kit/lock.json'), JSON.stringify(l));
  assert.equal((await cmd(f, 'add', 'plugin:alpha', '--dry-run')).json.error.code, 'unsupported-kind');
  const r = await cmd(f, 'add', 'skill:beta'); assert.equal(r.code, 0, r.stdout);
});
