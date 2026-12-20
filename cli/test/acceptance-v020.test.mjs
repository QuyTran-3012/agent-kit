import test from 'node:test';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, git, makeKit, snapshot, testEnv, tmpDir } from './helpers.mjs';
import { probeAgent } from '../lib/agents.mjs';
import { tomlGet } from '../lib/toml-element.mjs';
import { emit, exitCodeFor } from '../lib/result.mjs';
import { run as init } from '../lib/commands/init.mjs';
import { run as add } from '../lib/commands/add.mjs';
import { run as remove } from '../lib/commands/remove.mjs';
import { run as restore } from '../lib/commands/restore.mjs';
import { run as doctor } from '../lib/commands/doctor.mjs';
import { run as check } from '../lib/commands/check.mjs';
import { run as diff } from '../lib/commands/diff.mjs';
import { run as update } from '../lib/commands/update.mjs';
import { run as exportSelection } from '../lib/commands/export.mjs';
import { run as selfUpdate } from '../lib/commands/self-update.mjs';

const managers = ['agent-kit-add', 'agent-kit-remove', 'agent-kit-doctor', 'agent-kit-update'];
const agents = ['claude', 'codex', 'antigravity'];
const read = (root, path) => readFileSync(join(root, path), 'utf8');
const lock = (root) => JSON.parse(read(root, '.agent-kit/lock.json'));
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const realExec = childProcess.execFileSync;
const realSpawn = childProcess.spawnSync;

// Keep agent probes deterministic and prohibit real network access. Only the fetch
// transport is redirected; self-update still resolves tags and checks out real Git objects.
function processes(t, { plugins = [], absent = false, remote } = {}) {
  const calls = [];
  t.mock.method(childProcess, 'spawnSync', (command, args = [], options) => {
    calls.push([command, ...args]);
    if (['claude', 'codex', 'agy'].includes(command)) {
      if (absent) return { error: { code: 'ENOENT' }, status: null };
      if (args.length === 1 && args[0] === '--version') return { status: 0, stdout: '1.2.3\n' };
      assert.deepEqual(args, ['plugin', 'list', '--json'], 'Agent probes must never install software');
      return { status: 0, stdout: json(plugins) };
    }
    if (command === 'git' || command === process.execPath) return realSpawn(command, args, options);
    return { error: { code: 'ENOENT' }, status: null };
  });
  t.mock.method(childProcess, 'execFileSync', (command, args = [], options) => {
    const io = { stdio: ['ignore', 'pipe', 'pipe'], ...options };
    calls.push([command, ...args]);
    assert.equal(command, 'git', 'No authentication or installation commands are allowed');
    assert.ok(!args.includes('ls-remote'), 'Acceptance checks must not contact a real remote');
    if (args.includes('fetch')) {
      assert.ok(remote, 'Unexpected network fetch');
      assert.deepEqual(args, ['-C', remote.home, '-c', 'credential.interactive=never', 'fetch', '--tags', '--', 'origin']);
      return realExec('git', ['-C', remote.home, 'fetch', '--tags', '--', remote.source], io);
    }
    return realExec(command, args, io);
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  return calls;
}

function fixture(t) {
  const kit = makeKit(t);
  const catalog = JSON.parse(read(kit.home, 'catalog.json'));
  const packs = JSON.parse(read(kit.home, 'packs.json'));
  const template = catalog.items.find((item) => item.id === 'skill:alpha');
  const files = {
    '.claude/skills/agent-kit-promote/SKILL.md': '# Private maintenance fixture\n',
    'skills/agent-kit-promote/SKILL.md': '# Unselected maintenance fixture\n',
    'skills/agent-kit-promote/LICENSE': 'MIT License\n',
  };
  for (const name of managers) {
    catalog.items.push({ ...template, id: `skill:${name}`, name });
    for (const file of ['SKILL.md', 'LICENSE']) {
      files[`skills/${name}/${file}`] = readFileSync(new URL(`../../skills/${name}/${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    }
  }
  const plugin = catalog.items.find((item) => item.id === 'plugin:alpha');
  plugin.agents = agents;
  plugin.install = Object.fromEntries(agents.map((agent) => [agent, { target: 'alpha@fixture', scope: 'project' }]));
  for (const name of ['docs', 'ui']) catalog.items.push({
    id: `mcp:${name}`, name, kind: 'mcp', manager: 'kit', status: 'active',
    source: { type: 'local' }, agents, requires: [],
  });
  packs.packs.core.items.push(...managers.map((name) => `skill:${name}`));
  packs.packs.frontend = { items: ['skill:beta', 'plugin:alpha', 'mcp:docs', 'mcp:ui'] };
  const servers = { schemaVersion: 1, servers: Object.fromEntries(['docs', 'ui'].map((name) => [
    `mcp:${name}`, { command: 'fixture-mcp', args: [`${name}@1`], env: [], agents, scope: 'project' },
  ])) };
  const sha = kit.commit({ ...files, 'catalog.json': json(catalog), 'packs.json': json(packs), 'mcp/servers.json': json(servers) });
  // The fixture starts on a stable release containing its complete catalog.
  git(kit.home, 'tag', '-f', 'v0.1.0', sha);
  return { kit, cwd: tmpDir(t), env: testEnv(t, { AGENT_KIT_HOME: kit.home }), catalog, packs, servers };
}

async function initialized(t) {
  const f = fixture(t);
  assert.equal((await init({ ...f, opts: { packs: 'core,frontend' } })).status, 'ok');
  return f;
}

function release(f, files = {}) {
  return f.kit.commit({ VERSION: '0.2.0\n', ...files }, { tag: 'v0.2.0' });
}

function resultJson(result, status) {
  let output = '';
  emit(result, { json: true, stdout: { write: (chunk) => { output += chunk; } } });
  const parsed = JSON.parse(output);
  assert.equal(parsed.schemaVersion, 1);
  assert.equal(parsed.status, status);
  assert.equal(exitCodeFor(parsed.status), { ok: 0, error: 1, missing: 2, conflict: 3 }[status]);
  return parsed;
}

function assertMcp(root, name, version) {
  for (const path of ['.mcp.json', '.agents/mcp_config.json']) {
    assert.deepEqual(JSON.parse(read(root, path)).mcpServers[name].args, [`${name}@${version}`]);
  }
  assert.deepEqual(tomlGet(read(root, '.codex/config.toml'), 'mcp_servers', name).args, [`${name}@${version}`]);
}

test('18.2.1: core/frontend init and restore after clone preserve files and report fixture agents', async (t) => {
  const calls = processes(t, { plugins: [{ id: 'alpha@fixture', state: 'downloaded' }] });
  const f = fixture(t);
  const before = [snapshot(f.cwd), snapshot(f.kit.home), snapshot(f.env.HOME)];
  const preview = resultJson(await init({ ...f, opts: { packs: 'core,frontend' }, dryRun: true }), 'ok');
  assert.deepEqual([snapshot(f.cwd), snapshot(f.kit.home), snapshot(f.env.HOME)], before);
  resultJson(await init({ ...f, opts: { packs: 'core,frontend' }, planId: preview.planId }), 'ok');
  assertMcp(f.cwd, 'docs', 1);
  git(f.cwd, 'init', '-q');
  git(f.cwd, 'add', '.');
  git(f.cwd, '-c', 'user.name=Fixture', '-c', 'user.email=fixture', '-c', 'core.hooksPath=', 'commit', '-qm', 'Fixture');
  const clone = tmpDir(t);
  git(clone, 'clone', '-q', '--no-hardlinks', f.cwd, '.');
  const env = testEnv(t, { AGENT_KIT_HOME: f.kit.home });
  const originalLock = read(clone, '.agent-kit/lock.json');
  const kitBefore = snapshot(f.kit.home);
  assert.equal(existsSync(join(clone, '.agents/skills')), false);
  const restored = resultJson(await restore({ cwd: clone, env }), 'ok');
  assert.deepEqual(restored.agents.map((agent) => agent.agent), agents);
  assert.ok(restored.agents.every((agent) => agent.cli.state === 'enabled'));
  assert.equal(restored.agents[0].plugins[0].state, 'downloaded');
  assert.ok(restored.todo.some((item) => item.code === 'plugin-downloaded'));
  assert.ok(restored.agents.every((agent) => agent.plugins[0].state === 'downloaded'));
  assert.ok(restored.items.some((item) => item.id === 'mcp:docs' && item.status === 'ok'));
  assertMcp(clone, 'docs', 1);
  assert.equal(read(clone, '.agent-kit/lock.json'), originalLock);
  assert.equal(git(clone, 'status', '--porcelain'), '');
  assert.deepEqual(snapshot(f.kit.home), kitBefore);
  const diagnosed = await doctor({ cwd: clone, env });
  assert.ok(diagnosed.tools.some((tool) => tool.id === 'cli:git'));
  assert.deepEqual(diagnosed.agents, restored.agents);
  assert.ok(!calls.some((call) => call.includes('install')));
  // Other agents cannot yet verify plugin installation; do not claim readiness.
  for (const state of ['enabled', 'downloaded', 'disabled', 'no-permission', 'not-logged-in', 'missing']) {
    const probe = probeAgent('claude', { cwd: clone, env, run: (command, args) => ({
      status: 0, stdout: args[0] === '--version' ? '1.2.3' : json([{ id: 'alpha@fixture', state }]),
    }) });
    assert.equal(probe.plugins[0].state, state);
  }
});

test('18.2.2: offline check detects old releases, missing items, hash edits and missing plugins without writes', async (t) => {
  const calls = processes(t, { absent: true });
  const f = await initialized(t);
  writeFileSync(join(f.cwd, '.claude/skills/alpha/SKILL.md'), 'Manual guidance\n');
  rmSync(join(f.cwd, '.claude/skills/beta/scripts/run.sh'));
  f.catalog.items = f.catalog.items.filter((item) => item.id !== 'skill:beta');
  release(f, { 'catalog.json': json(f.catalog) });
  const before = [snapshot(f.cwd), snapshot(f.kit.home), snapshot(f.env.HOME)];
  const environment = { ...process.env };
  const result = resultJson(await check({ ...f, opts: { offline: true } }), 'conflict');
  assert.equal(result.kit.remote.reachable, false);
  assert.ok(result.warnings.some((warning) => warning.includes('Project update available')));
  for (const [code, id] of [
    ['catalog-item-missing', 'skill:beta'], ['entry-modified', 'skill:alpha'],
    ['entry-missing', 'skill:beta'], ['plugin-missing', 'plugin:alpha'],
  ]) assert.ok(result.items.some((item) => item.code === code && item.id === id), `${code}: ${id}`);
  assert.deepEqual([snapshot(f.cwd), snapshot(f.kit.home), snapshot(f.env.HOME)], before);
  assert.deepEqual({ ...process.env }, environment);
  assert.ok(!calls.some((call) => call.includes('fetch') || call.includes('ls-remote')));
});

test('18.2.2: export then init preserves packs, direct IDs and empty optional selections', async (t) => {
  processes(t);
  const f = await initialized(t);
  resultJson(await add({ ...f, args: ['skill:alpha'] }), 'ok');
  const before = [snapshot(f.cwd), snapshot(f.kit.home), snapshot(f.env.HOME)];
  const exported = resultJson(await exportSelection(f), 'ok');
  assert.deepEqual(exported.packs, ['core', 'frontend']);
  assert.deepEqual(exported.ids, ['skill:alpha']);
  assert.deepEqual(exported.selections, {});
  const serialized = json(exported);
  for (const value of [f.cwd, f.kit.home, f.env.HOME]) assert.ok(!serialized.includes(value));
  for (const key of ['entries', 'owner', 'sha']) assert.ok(!Object.hasOwn(exported, key));
  assert.deepEqual([snapshot(f.cwd), snapshot(f.kit.home), snapshot(f.env.HOME)], before);
  const input = join(tmpDir(t), 'selection.json');
  writeFileSync(input, serialized);
  const cwd = tmpDir(t), empty = snapshot(cwd);
  const preview = resultJson(await init({ cwd, env: f.env, opts: { from: input }, dryRun: true }), 'ok');
  assert.deepEqual(snapshot(cwd), empty);
  resultJson(await init({ cwd, env: f.env, opts: { from: input }, planId: preview.planId }), 'ok');
  assert.deepEqual(lock(cwd).selection, lock(f.cwd).selection);
  assert.deepEqual(Object.keys(lock(cwd).items), Object.keys(lock(f.cwd).items));
  assertMcp(cwd, 'docs', 1);
});

test('18.2.3: changed files and moved tags invalidate previews; a fresh update uses the approved SHA', async (t) => {
  processes(t);
  const f = await initialized(t);
  const original = read(f.cwd, '.claude/skills/alpha/SKILL.md');
  release(f, { 'skills/alpha/SKILL.md': 'Release guidance\n' });
  const beforePreview = [snapshot(f.cwd), snapshot(f.kit.home), snapshot(f.env.HOME)];
  const preview = resultJson(await diff(f), 'ok');
  resultJson(await update({ ...f, dryRun: true, planId: preview.planId }), 'ok');
  assert.deepEqual([snapshot(f.cwd), snapshot(f.kit.home), snapshot(f.env.HOME)], beforePreview);
  writeFileSync(join(f.cwd, '.claude/skills/alpha/SKILL.md'), 'Manual guidance\n');
  const changed = snapshot(f.cwd);
  assert.equal(resultJson(await update({ ...f, planId: preview.planId }), 'conflict').error.code, 'plan-changed');
  assert.deepEqual(snapshot(f.cwd), changed);
  writeFileSync(join(f.cwd, '.claude/skills/alpha/SKILL.md'), original);
  const next = await diff(f);
  const sha = f.kit.commit({ 'skills/alpha/SKILL.md': 'Moved release guidance\n' });
  git(f.kit.home, 'tag', '-f', 'v0.2.0', sha);
  const beforeMoved = snapshot(f.cwd);
  assert.equal(resultJson(await update({ ...f, planId: next.planId }), 'conflict').error.code, 'plan-changed');
  assert.deepEqual(snapshot(f.cwd), beforeMoved);
  const fresh = resultJson(await diff(f), 'ok');
  assert.equal(fresh.kit.sha, sha);
  resultJson(await update({ ...f, planId: fresh.planId }), 'ok');
  assert.equal(lock(f.cwd).kit.sha, fresh.kit.sha);
  assert.equal(read(f.cwd, '.claude/skills/alpha/SKILL.md'), 'Moved release guidance\n');
});

test('18.2.3: two updates and removal preserve edited skills and their original base hashes', async (t) => {
  processes(t);
  const f = await initialized(t), path = '.claude/skills/beta/SKILL.md';
  const original = lock(f.cwd).entries.find((entry) => entry.path === path).hash;
  writeFileSync(join(f.cwd, path), 'Manual frontend guidance\n');
  writeFileSync(join(f.cwd, '.claude/skills/beta/notes.md'), 'User notes\n');
  release(f, { 'skills/beta/SKILL.md': 'New frontend guidance\n', 'skills/beta/scripts/run.sh': 'New companion\n' });
  for (let i = 0; i < 2; i += 1) {
    resultJson(await update(f), 'conflict');
    assert.equal(read(f.cwd, path), 'Manual frontend guidance\n');
    assert.equal(read(f.cwd, '.claude/skills/beta/scripts/run.sh'), '#!/bin/sh\n');
    assert.equal(lock(f.cwd).entries.find((entry) => entry.path === path).hash, original);
    assert.equal(lock(f.cwd).items['skill:beta'].appliedVersion, '0.1.0');
  }
  const removed = resultJson(await remove({ ...f, args: ['pack:frontend'] }), 'ok');
  assert.ok(removed.warnings.some((warning) => warning.includes(path)));
  assert.equal(read(f.cwd, path), 'Manual frontend guidance\n');
  assert.equal(read(f.cwd, '.claude/skills/beta/notes.md'), 'User notes\n');
  assert.equal(lock(f.cwd).entries.find((entry) => entry.path === path).hash, original);
});

test('18.2.4: MCP edits, disabled plugins and added permissions survive update and removal for all agents', async (t) => {
  const calls = processes(t, { plugins: [{ id: 'alpha@fixture', state: 'enabled' }] });
  const f = await initialized(t);
  for (const path of ['.mcp.json', '.agents/mcp_config.json', '.codex/config.toml']) {
    writeFileSync(join(f.cwd, path), read(f.cwd, path).replace('docs@1', 'user-docs'));
  }
  const settings = JSON.parse(read(f.cwd, '.claude/settings.json'));
  settings.enabledPlugins = { 'alpha@fixture': false, 'user@fixture': false };
  settings.permissions.allow = ['Read(./user-notes/**)'];
  settings.permissions.deny.push('Read(./user-private/**)');
  writeFileSync(join(f.cwd, '.claude/settings.json'), json(settings));
  const permissionFile = JSON.parse(read(f.kit.home, 'hooks/permissions.json'));
  permissionFile.elements = permissionFile.elements.filter((entry) => entry.value !== 'Read(./.env.*)');
  for (const server of Object.values(f.servers.servers)) server.args[0] = server.args[0].replace('@1', '@2');
  release(f, { 'mcp/servers.json': json(f.servers), 'hooks/permissions.json': json(permissionFile) });
  resultJson(await update(f), 'conflict');
  assertMcp(f.cwd, 'ui', 2);
  const after = JSON.parse(read(f.cwd, '.claude/settings.json'));
  assert.deepEqual(after.enabledPlugins, settings.enabledPlugins);
  assert.deepEqual(after.permissions.allow, settings.permissions.allow);
  assert.ok(after.permissions.deny.includes('Read(./user-private/**)'));
  assert.ok(!after.permissions.deny.includes('Read(./.env.*)'));
  assert.equal((await restore({ ...f, dryRun: true })).agents[0].plugins[0].state, 'disabled');
  resultJson(await remove({ ...f, args: ['pack:frontend'] }), 'ok');
  for (const path of ['.mcp.json', '.agents/mcp_config.json']) {
    const servers = JSON.parse(read(f.cwd, path)).mcpServers;
    assert.deepEqual(servers.docs.args, ['user-docs']);
    assert.equal(servers.ui, undefined);
  }
  const toml = read(f.cwd, '.codex/config.toml');
  assert.deepEqual(tomlGet(toml, 'mcp_servers', 'docs').args, ['user-docs']);
  assert.equal(tomlGet(toml, 'mcp_servers', 'ui'), undefined);
  assert.deepEqual(JSON.parse(read(f.cwd, '.claude/settings.json')), after);
  assert.ok(!calls.some((call) => call.includes('install') || call.includes('uninstall')));
});

test('18.2.5: add previews mixed pack/ID selection and shipped skills require approval before applying', async (t) => {
  processes(t);
  const f = fixture(t);
  resultJson(await init({ ...f, opts: { packs: 'core' } }), 'ok');
  const args = ['pack:extra', 'skill:beta'];
  const before = [snapshot(f.cwd), snapshot(f.kit.home), snapshot(f.env.HOME)];
  const preview = resultJson(await add({ ...f, args, dryRun: true }), 'ok');
  assert.ok(preview.changes.some((change) => change.id === 'skill:beta'));
  assert.deepEqual([snapshot(f.cwd), snapshot(f.kit.home), snapshot(f.env.HOME)], before);
  resultJson(await add({ ...f, args, planId: preview.planId }), 'ok');
  assert.deepEqual(lock(f.cwd).selection, { packs: ['core', 'extra'], ids: ['skill:beta'] });
  resultJson(await remove({ ...f, args: ['pack:extra'] }), 'ok');
  assert.ok(existsSync(join(f.cwd, '.claude/skills/beta/SKILL.md')));
  assert.deepEqual(lock(f.cwd).items['skill:beta'].reasons, ['direct']);
  const addSkill = readFileSync(new URL('../../skills/agent-kit-add/SKILL.md', import.meta.url), 'utf8');
  for (const text of ['agent-kit list --json', 'pack', 'individual', '--dry-run --json', 'approve', '--plan <planId>']) {
    assert.ok(addSkill.includes(text), text);
  }
  const updateSkill = readFileSync(new URL('../../skills/agent-kit-update/SKILL.md', import.meta.url), 'utf8');
  const review = updateSkill.indexOf('agent-kit diff --json');
  const approval = updateSkill.indexOf('Ask the user to approve applying');
  const apply = updateSkill.indexOf('agent-kit update --plan <planId> --json');
  assert.ok(review >= 0 && approval > review && apply > approval);
  assert.match(updateSkill, /Do not update before approval/);
});

test('18.2.6: an unauthenticated reader gets all four core skills, no maintenance skills, and local self-update', async (t) => {
  const remote = {};
  const calls = processes(t, { absent: true, remote });
  const f = fixture(t);
  remote.source = f.kit.home;
  remote.home = tmpDir(t);
  git(remote.home, 'clone', '-q', '--no-hardlinks', remote.source, '.');
  git(remote.home, 'remote', 'set-url', 'origin', 'https://example.invalid/fixture.git');
  const env = testEnv(t, { AGENT_KIT_HOME: remote.home, PATH: '', GH_TOKEN: '', GITHUB_TOKEN: '' });
  resultJson(await init({ cwd: f.cwd, env, opts: { packs: 'core' } }), 'ok');
  const installed = readdirSync(join(f.cwd, '.claude/skills')).sort();
  assert.deepEqual(installed, ['alpha', ...managers].sort());
  for (const name of managers) {
    assert.equal(read(f.cwd, `.claude/skills/${name}/SKILL.md`).replace(/\r\n/g, '\n'), read(remote.home, `skills/${name}/SKILL.md`).replace(/\r\n/g, '\n'));
    assert.equal(read(f.cwd, `.agents/skills/${name}/SKILL.md`).replace(/\r\n/g, '\n'), read(remote.home, `skills/${name}/SKILL.md`).replace(/\r\n/g, '\n'));
  }
  const router = read(f.cwd, '.agent-kit/ROUTER.md');
  for (const name of managers) assert.ok(router.includes(name));
  for (const name of ['agent-kit-new', 'agent-kit-sync', 'agent-kit-promote', 'agent-kit-release']) {
    assert.ok(!installed.includes(name));
    assert.ok(!router.includes(name));
  }
  // The published core pack must also expose all four real management skills.
  const published = JSON.parse(readFileSync(new URL('../../packs.json', import.meta.url), 'utf8'));
  for (const name of managers) assert.ok(published.packs.core.items.includes(`skill:${name}`));
  assert.deepEqual(published.packs.frontend.items, ['plugin:vercel', 'remote-skill:ui-ux-pro-max', 'remote-skill:frontend-design', 'remote-skill:vercel-react-best-practices', 'remote-skill:web-design-guidelines', 'remote-skill:shadcn', 'remote-skill:design-system-patterns', 'cli:vercel']);
  assert.deepEqual(published.packs.core.items.filter((id) => id.startsWith('plugin:')).sort(),
    ['plugin:claude-code-setup', 'plugin:ponytail', 'plugin:superpowers']);
  const catalog = JSON.parse(readFileSync(new URL('../../catalog.json', import.meta.url), 'utf8'));
  assert.ok(!catalog.items.some((item) => ['agent-kit-new', 'agent-kit-sync', 'agent-kit-promote', 'agent-kit-release'].includes(item.name)));
  const before = snapshot(f.cwd);
  const sha = release(f);
  git(remote.home, 'checkout', '-q', '--detach', 'v0.1.0');
  const preview = resultJson(await selfUpdate({ env, dryRun: true }), 'ok');
  resultJson(await selfUpdate({ env, planId: preview.planId }), 'conflict');
  assert.equal(git(remote.home, 'rev-parse', 'HEAD'), lock(f.cwd).kit.sha);
  const fresh = resultJson(await selfUpdate({ env, dryRun: true }), 'ok');
  resultJson(await selfUpdate({ env, planId: fresh.planId }), 'ok');
  assert.equal(git(remote.home, 'rev-parse', 'HEAD'), sha);
  assert.deepEqual(snapshot(f.cwd), before);
  assert.ok(!calls.some((call) => call[0] === 'gh' || call.includes('login') || call.includes('install')));
});

test('18.2.6: self-update refuses a dirty kit before fetching or changing any project', async (t) => {
  const calls = processes(t);
  const f = await initialized(t);
  release(f);
  writeFileSync(join(f.kit.home, 'VERSION'), 'Manual version edit\n');
  const before = [snapshot(f.cwd), snapshot(f.kit.home), snapshot(f.env.HOME)];
  const start = calls.length;
  for (const dryRun of [true, false]) {
    const result = resultJson(await selfUpdate({ env: f.env, dryRun }), 'conflict');
    assert.equal(result.error.code, 'kit-dirty');
    assert.ok(result.error.details.command);
  }
  assert.deepEqual([snapshot(f.cwd), snapshot(f.kit.home), snapshot(f.env.HOME)], before);
  assert.ok(!calls.slice(start).some((call) => ['fetch', 'checkout', 'stash', 'reset', 'clean'].some((arg) => call.includes(arg))));
});
