import test from 'node:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, makeKit, testEnv, tmpDir, snapshot } from './helpers.mjs';
import { elementKey, addElement, removeElement, hasElement } from '../lib/elements.mjs';
import { openKit } from '../lib/kit-source.mjs';
import { planChange, executeChange } from '../lib/change.mjs';
import { run as init } from '../lib/commands/init.mjs';
import { run as add } from '../lib/commands/add.mjs';
import { run as remove } from '../lib/commands/remove.mjs';
import { run as restore } from '../lib/commands/restore.mjs';

async function fixture(t) {
  const kit = makeKit(t), cwd = tmpDir(t), env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  const catalog = JSON.parse(readFileSync(join(kit.home, 'catalog.json'), 'utf8'));
  for (const name of ['context7', 'prisma']) catalog.items.push({ id: `mcp:${name}`, name, kind: 'mcp', manager: 'kit', status: 'active', agents: ['claude', 'codex', 'antigravity'], source: { type: 'local' }, requires: [] });
  const servers = { schemaVersion: 1, servers: Object.fromEntries(['context7', 'prisma'].map((name) => [`mcp:${name}`, { command: 'npx', args: ['-y', `${name}@1`], env: name === 'context7' ? ['API_TOKEN'] : [], agents: name === 'context7' ? ['claude', 'codex'] : ['claude', 'codex', 'antigravity'], scope: 'project' }])) };
  kit.commit({ 'catalog.json': JSON.stringify(catalog), 'mcp/servers.json': JSON.stringify(servers) });
  assert.equal((await init({ cwd, env, opts: { packs: 'core' } })).status, 'ok');
  return { kit, cwd, env, servers };
}
const read = (f, path) => readFileSync(join(f.cwd, path), 'utf8');
const lock = (f) => JSON.parse(read(f, '.agent-kit/lock.json'));

test('JSON object elements preserve other keys, are idempotent and keep edited values on removal', () => {
  const key = elementKey({ format: 'jsonkey', pointer: '/mcpServers', key: 'example', value: { command: 'example' } });
  const source = '{"mcpServers":{"user":{"command":"user"}},"other":false}';
  const out = addElement(source, key);
  assert.equal(hasElement(out, key), true);
  assert.equal(addElement(out, key), out);
  assert.deepEqual(JSON.parse(out).mcpServers.user, { command: 'user' });
  const edited = out.replace('"command": "example"', '"command": "edited"');
  assert.equal(removeElement(edited, key), edited);
  assert.deepEqual(JSON.parse(removeElement(out, key)), JSON.parse(source));
  assert.throws(() => addElement('{"mcpServers":false}', key), { status: 'conflict' });
});

test('MCP is opt-in, supports each agent, dry-run and repeated add do not change files', async (t) => {
  const f = await fixture(t);
  assert.ok(!lock(f).items['mcp:prisma']);
  writeFileSync(join(f.cwd, '.mcp.json'), '{"mcpServers":{"user":{"command":"user"}},"other":false}\n');
  mkdirSync(join(f.cwd, '.codex'), { recursive: true });
  const toml = '# personal settings\r\n[features]\r\nflag = false\r\n';
  writeFileSync(join(f.cwd, '.codex/config.toml'), toml);
  const before = snapshot(f.cwd);
  assert.equal((await add({ ...f, args: ['mcp:context7'], dryRun: true })).status, 'ok');
  assert.deepEqual(snapshot(f.cwd), before);
  assert.equal((await add({ ...f, args: ['mcp:context7'] })).status, 'ok');
  assert.deepEqual(JSON.parse(read(f, '.mcp.json')).mcpServers.user, { command: 'user' });
  assert.equal(JSON.parse(read(f, '.mcp.json')).mcpServers.context7.env.API_TOKEN, '${API_TOKEN}');
  assert.match(read(f, '.codex/config.toml'), /env_vars = \["API_TOKEN"\]/);
  assert.ok(read(f, '.codex/config.toml').startsWith(toml));
  const after = snapshot(f.cwd);
  assert.equal((await add({ ...f, args: ['mcp:context7'] })).status, 'ok');
  assert.deepEqual(snapshot(f.cwd), after);
  assert.ok(!lock(f).items['mcp:prisma']);
  assert.equal((await add({ ...f, args: ['mcp:prisma'] })).status, 'ok');
  assert.ok(lock(f).items['mcp:prisma']);
  assert.ok(JSON.parse(read(f, '.agents/mcp_config.json')).mcpServers.prisma);
});

test('changed MCP server conflicts on update and restore reports edits; removal keeps edits', async (t) => {
  const f = await fixture(t);
  await add({ ...f, args: ['mcp:context7'] });
  const path = '.mcp.json', original = read(f, path);
  writeFileSync(join(f.cwd, path), original.replace('context7@1', 'user-edit'));
  const edited = read(f, path), baseHash = lock(f).entries.find((entry) => entry.path === path).hash;
  assert.equal((await restore({ ...f, dryRun: true })).items.find((item) => item.id === 'mcp:context7').status, 'modified');
  f.servers.servers['mcp:context7'].args = ['-y', 'context7@2'];
  const sha = f.kit.commit({ 'mcp/servers.json': JSON.stringify(f.servers) });
  for (let i = 0; i < 2; i += 1) {
    const plan = planChange({ root: f.cwd, kit: openKit({ home: f.kit.home, ref: sha }), selection: lock(f).selection, mode: 'update' });
    assert.equal(executeChange({ root: f.cwd, plan, env: f.env }).status, 'conflict');
    assert.equal(read(f, path), edited);
    assert.equal(lock(f).entries.find((entry) => entry.path === path).hash, baseHash);
  }
  assert.equal((await remove({ ...f, args: ['mcp:context7'] })).status, 'ok');
  assert.equal(read(f, path), edited);
});

test('broken TOML returns conflict without writing any project file', async (t) => {
  const f = await fixture(t);
  mkdirSync(join(f.cwd, '.codex'), { recursive: true });
  writeFileSync(join(f.cwd, '.codex/config.toml'), '[broken\n');
  const before = snapshot(f.cwd);
  const result = await add({ ...f, args: ['mcp:context7'] });
  assert.equal(result.status, 'conflict');
  assert.equal(result.error.code, 'toml-unreadable');
  assert.deepEqual(snapshot(f.cwd), before);
});

test('unowned or disabled MCP configuration is never adopted or enabled by add', async (t) => {
  const f = await fixture(t);
  writeFileSync(join(f.cwd, '.mcp.json'), '{"mcpServers":{"context7":{"command":"user","enabled":false}}}\n');
  const source = read(f, '.mcp.json');
  assert.equal((await add({ ...f, args: ['mcp:context7'] })).status, 'conflict');
  assert.equal(read(f, '.mcp.json'), source);
});

test('unchanged update target still reports an edited MCP server as conflict', async (t) => {
  const f = await fixture(t);
  await add({ ...f, args: ['mcp:context7'] });
  writeFileSync(join(f.cwd, '.codex/config.toml'), read(f, '.codex/config.toml').replace('context7@1', 'edited'));
  const plan = planChange({ root: f.cwd, kit: openKit({ home: f.kit.home }), selection: lock(f).selection, mode: 'update' });
  assert.equal(executeChange({ root: f.cwd, plan, env: f.env, dryRun: true }).status, 'conflict');
});

test('unverified Antigravity secret expansion requires private configuration and writes nothing', async (t) => {
  const f = await fixture(t);
  f.servers.servers['mcp:context7'].agents.push('antigravity');
  const sha = f.kit.commit({ 'mcp/servers.json': JSON.stringify(f.servers) });
  const before = snapshot(f.cwd);
  assert.throws(() => planChange({ root: f.cwd, kit: openKit({ home: f.kit.home, ref: sha }), selection: { packs: ['core'], ids: ['mcp:context7'] }, mode: 'add' }), { status: 'missing', code: 'mcp-env-manual' });
  assert.deepEqual(snapshot(f.cwd), before);
});

test('MCP updates replace only kit-owned keys and stale previews are refused', async (t) => {
  const f = await fixture(t);
  await add({ ...f, args: ['mcp:context7'] });
  const key = '.codex/config.toml';
  writeFileSync(join(f.cwd, key), '# user comment\n' + read(f, key) + '[unrelated]\nflag = false # keep\n');
  f.servers.servers['mcp:context7'].args = ['-y', 'context7@2'];
  const sha = f.kit.commit({ 'mcp/servers.json': JSON.stringify(f.servers) });
  const kit = openKit({ home: f.kit.home, ref: sha });
  const plan = planChange({ root: f.cwd, kit, selection: lock(f).selection, mode: 'update' });
  writeFileSync(join(f.cwd, key), read(f, key).replace('context7@1', 'edited'));
  const before = snapshot(f.cwd);
  assert.throws(() => executeChange({ root: f.cwd, plan, env: f.env, planId: plan.planId }), { code: 'plan-changed' });
  assert.deepEqual(snapshot(f.cwd), before);
  writeFileSync(join(f.cwd, key), read(f, key).replace('edited', 'context7@1'));
  const fresh = planChange({ root: f.cwd, kit, selection: lock(f).selection, mode: 'update' });
  assert.equal(executeChange({ root: f.cwd, plan: fresh, env: f.env }).status, 'ok');
  assert.match(read(f, key), /context7@2/);
  assert.ok(read(f, key).startsWith('# user comment\n'));
  assert.ok(read(f, key).endsWith('[unrelated]\nflag = false # keep\n'));
  assert.match(read(f, '.mcp.json'), /context7@2/);
});

test('shipped MCP definitions are project scoped and only enter explicitly selected MCP packs', () => {
  const catalog = JSON.parse(readFileSync(new URL('../../catalog.json', import.meta.url), 'utf8'));
  const packs = JSON.parse(readFileSync(new URL('../../packs.json', import.meta.url), 'utf8'));
  const definitions = JSON.parse(readFileSync(new URL('../../mcp/servers.json', import.meta.url), 'utf8'));
  assert.equal(definitions.schemaVersion, 1);
  for (const item of catalog.items.filter((item) => item.kind === 'mcp')) {
    assert.ok(definitions.servers[item.id]);
    assert.equal(definitions.servers[item.id].scope, 'project');
    assert.ok(Array.isArray(definitions.servers[item.id].env));
  }
  for (const [name, pack] of Object.entries(packs.packs)) {
    assert.ok(!pack.items.includes('mcp:prisma'));
    if (!name.startsWith('mcp-')) assert.ok(!pack.items.some((id) => id.startsWith('mcp:')));
  }
});
