import test from 'node:test';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { assert, makeKit, snapshot, testEnv, tmpDir } from './helpers.mjs';
import { fetchRemoteSkill, prefetchRemoteSkills } from '../lib/remote-skill.mjs';
import { loadCatalog } from '../lib/catalog.mjs';
import { openKit, openKitWorktree } from '../lib/kit-source.mjs';
import { readLock } from '../lib/lock.mjs';
import { validateKit } from '../lib/validate-kit.mjs';
import { run as init } from '../lib/commands/init.mjs';
import { run as add } from '../lib/commands/add.mjs';
import { run as restore } from '../lib/commands/restore.mjs';
import { listRows } from '../lib/commands/list.mjs';

const commit = 'a'.repeat(40);
const source = { type: 'upstream', repo: 'example/skills', path: 'skills/remote', commit };
const item = { id: 'remote-skill:remote', kind: 'remote-skill', name: 'remote', manager: 'kit', status: 'active',
  source, license: 'UNKNOWN', when: 'Use remote', agents: ['claude', 'codex'], requires: [], optional: [], provides: [] };

function archive(entries = [['root/skills/remote/SKILL.md', '---\nname: remote\n---\n'], ['root/other/file', 'excluded']]) {
  const chunks = [];
  for (const [name, text, type = '0'] of entries) {
    const content = Buffer.from(text), header = Buffer.alloc(512);
    header.write(name, 0, 100);
    header.write('0000644\0', 100);
    header.write(content.length.toString(8).padStart(11, '0') + '\0', 124);
    header.fill(32, 148, 156);
    header.write(type, 156);
    header.write('ustar\0', 257);
    const sum = header.reduce((total, byte) => total + byte, 0);
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    chunks.push(header, content, Buffer.alloc((512 - content.length % 512) % 512));
  }
  return gzipSync(Buffer.concat([...chunks, Buffer.alloc(1024)]));
}

function fixture(t) {
  const kit = makeKit(t);
  const catalog = JSON.parse(readFileSync(join(kit.home, 'catalog.json')));
  catalog.items.push(item);
  kit.sha = kit.commit({ 'catalog.json': JSON.stringify(catalog), 'docs/skills/remote.md': '# Remote\n' });
  return { kit, cwd: tmpDir(t), env: testEnv(t, { AGENT_KIT_HOME: kit.home }) };
}

test('fetch pins the exact commit and hashes a sorted selected file list', async () => {
  let url;
  const result = await fetchRemoteSkill({ source, fetch: async (value) => { url = String(value); return archive(); } });
  assert.equal(url, `https://codeload.github.com/example/skills/tar.gz/${commit}`);
  assert.ok(!url.includes('HEAD'));
  assert.deepEqual(result.files.map((file) => file.path), ['SKILL.md']);
  assert.ok(Buffer.isBuffer(result.files[0].content));
  const reversed = await fetchRemoteSkill({ source, fetch: async () => archive([['root/other/file', 'excluded'], ['root/skills/remote/SKILL.md', '---\nname: remote\n---\n']]) });
  assert.equal(result.hash, reversed.hash);
});

test('repository license is added, outside links are skipped and source.only filters files', async () => {
  const entries = [['root/LICENSE', 'MIT text'], ['root/skills/remote/SKILL.md', '---\nname: remote\n---\n'], ['root/skills/remote/extra.md', 'extra'], ['root/other/link', '', '2']];
  const result = await fetchRemoteSkill({ source, fetch: async () => archive(entries) });
  assert.deepEqual(result.files.map((file) => file.path), ['LICENSE', 'SKILL.md', 'extra.md']);
  const own = await fetchRemoteSkill({ source, fetch: async () => archive([...entries, ['root/skills/remote/LICENSE.txt', 'own']]) });
  assert.deepEqual(own.files.map((file) => file.path), ['LICENSE.txt', 'SKILL.md', 'extra.md']);
  const only = await fetchRemoteSkill({ source: { ...source, only: ['SKILL.md'] }, fetch: async () => archive(entries) });
  assert.deepEqual(only.files.map((file) => file.path), ['LICENSE', 'SKILL.md']);
  await assert.rejects(fetchRemoteSkill({ source: { ...source, only: ['../x'] }, fetch: async () => archive(entries) }), { code: 'source-incomplete' });
  await assert.rejects(fetchRemoteSkill({ source, fetch: async () => archive([...entries, ['root/skills/remote/link', '', '2']]) }), { code: 'invalid-remote-archive' });
});

test('unsafe tar paths, links and truncated archives are rejected', async () => {
  for (const entries of [[['root/skills/remote/../escape', 'bad']], [['root/skills/remote/link', '', '2']], [['/absolute', 'bad']]]) {
    await assert.rejects(fetchRemoteSkill({ source, fetch: async () => archive(entries) }), { code: 'invalid-remote-archive' });
  }
  await assert.rejects(fetchRemoteSkill({ source, fetch: async () => gzipSync(Buffer.alloc(20)) }), { code: 'invalid-remote-archive' });
});

test('unreachable add leaves the project untouched', async (t) => {
  const ctx = fixture(t);
  assert.equal((await init({ ...ctx, opts: { packs: 'core' } })).status, 'ok');
  const before = snapshot(ctx.cwd);
  const result = await add({ ...ctx, args: [item.id], fetch: async () => { throw new Error('offline'); } });
  assert.equal(result.status, 'missing');
  assert.equal(result.error.code, 'source-unreachable');
  assert.deepEqual(snapshot(ctx.cwd), before);
});

test('add locks content and offline restore reuses it without fetch', async (t) => {
  const ctx = fixture(t);
  await init({ ...ctx, opts: { packs: 'core' } });
  let calls = 0;
  const result = await add({ ...ctx, args: [item.id], fetch: async () => { calls++; return archive(); } });
  assert.equal(result.status, 'ok');
  assert.equal(calls, 1, 'execution reuses the prefetch');
  const lock = readLock(ctx.cwd);
  assert.equal(lock.items[item.id].appliedCommit, commit);
  assert.match(lock.items[item.id].contentHash, /^sha256:/);
  assert.match(readFileSync(join(ctx.cwd, '.agent-kit/ROUTER.md'), 'utf8'), /remote.*UNKNOWN/);
  const rows = listRows({ root: ctx.cwd, catalog: loadCatalog(openKitWorktree(ctx.kit.home)), lock, detected: [{ name: 'remote', agent: 'claude', scope: 'project' }] });
  assert.equal(rows.find((row) => row.id === item.id).status, 'installed');
  assert.equal(rows.find((row) => row.id === item.id).license, 'UNKNOWN');
  assert.ok(!rows.some((row) => row.id === 'local:remote'));
  const before = snapshot(ctx.cwd);
  const restored = await restore({ ...ctx, opts: { offline: true }, fetch: async () => { throw new Error('must not fetch'); } });
  assert.equal(restored.status, 'ok');
  assert.deepEqual(snapshot(ctx.cwd), before);
});

test('fresh content inconsistent with the same locked commit conflicts', async (t) => {
  const ctx = fixture(t);
  await init({ ...ctx, opts: { packs: 'core' } });
  await add({ ...ctx, args: [item.id], fetch: async () => archive() });
  const lock = readLock(ctx.cwd);
  rmSync(join(ctx.cwd, '.claude/skills/remote/SKILL.md'));
  const kit = openKit({ home: ctx.kit.home });
  await assert.rejects(prefetchRemoteSkills({ root: ctx.cwd, kit, catalog: loadCatalog(kit), selection: lock.selection, lock,
    fetch: async () => archive([['root/skills/remote/SKILL.md', 'changed']]) }), { status: 'conflict', code: 'source-changed' });
});

test('validation accepts remote metadata, rejects incomplete sources and kit copies', (t) => {
  const ctx = fixture(t), kit = openKitWorktree(ctx.kit.home);
  assert.deepEqual(validateKit(kit), []);
  const path = join(ctx.kit.home, 'catalog.json');
  const catalog = JSON.parse(readFileSync(path));
  delete catalog.items.at(-1).source.commit;
  writeFileSync(path, JSON.stringify(catalog));
  assert.ok(validateKit(kit).some((issue) => issue.code === 'source-incomplete'));
  catalog.items.at(-1).source = source;
  writeFileSync(path, JSON.stringify(catalog));
  const skillPath = join(ctx.kit.home, 'skills/remote/SKILL.md');
  mkdirSync(dirname(skillPath), { recursive: true }); writeFileSync(skillPath, 'copy');
  assert.ok(validateKit(kit).some((issue) => issue.code === 'remote-skill-content'));
});

test('remote pack initialization supports dry-run without project writes', async (t) => {
  const ctx = fixture(t);
  const packs = JSON.parse(readFileSync(join(ctx.kit.home, 'packs.json')));
  packs.packs.remote = { items: [item.id] };
  ctx.kit.commit({ 'packs.json': JSON.stringify(packs) });
  const before = snapshot(ctx.cwd);
  const preview = await init({ ...ctx, opts: { packs: 'remote' }, dryRun: true, fetch: async () => archive() });
  assert.equal(preview.status, 'ok');
  assert.deepEqual(snapshot(ctx.cwd), before);
  const installed = await init({ ...ctx, opts: { packs: 'remote' }, fetch: async () => archive() });
  assert.equal(installed.status, 'ok');
  assert.equal(readLock(ctx.cwd).items[item.id].appliedCommit, commit);
});

test('restore repairs missing remote files with verified pinned content', async (t) => {
  const ctx = fixture(t);
  await init({ ...ctx, opts: { packs: 'core' } });
  await add({ ...ctx, args: [item.id], fetch: async () => archive() });
  const path = join(ctx.cwd, '.claude/skills/remote/SKILL.md');
  const expected = readFileSync(path);
  rmSync(path);
  let calls = 0;
  const result = await restore({ ...ctx, opts: { repair: item.id }, fetch: async (url) => {
    calls++; assert.ok(url.endsWith(commit)); return archive();
  } });
  assert.equal(result.status, 'ok');
  assert.equal(calls, 1);
  assert.deepEqual(readFileSync(path), expected);
});

test('update prefetches a changed remote commit once and restore uses the lock source', async (t) => {
  const { run: update } = await import('../lib/commands/update.mjs');
  const ctx = fixture(t);
  await init({ ...ctx, opts: { packs: 'core' } });
  await add({ ...ctx, args: [item.id], fetch: async () => archive() });
  const catalog = JSON.parse(readFileSync(join(ctx.kit.home, 'catalog.json')));
  const nextCommit = 'b'.repeat(40);
  catalog.items.at(-1).source.commit = nextCommit;
  ctx.kit.commit({ 'catalog.json': JSON.stringify(catalog), VERSION: '0.2.0\n' }, { tag: 'v0.2.0' });
  let calls = 0;
  const updated = await update({ ...ctx, fetch: async (url) => {
    calls++; assert.ok(url.endsWith(nextCommit)); return archive([['root/skills/remote/SKILL.md', 'new content']]);
  } });
  assert.equal(updated.status, 'ok');
  assert.equal(calls, 1);
  assert.equal(readLock(ctx.cwd).items[item.id].appliedCommit, nextCommit);
  // The lock is authoritative if the kit revision contains a different source pin.
  const lock = readLock(ctx.cwd);
  lock.items[item.id].source.commit = commit;
  lock.items[item.id].appliedCommit = commit;
  writeFileSync(join(ctx.cwd, '.agent-kit/lock.json'), JSON.stringify(lock));
  const restored = await restore({ ...ctx, opts: { offline: true }, fetch: async () => { assert.fail('offline fetch'); } });
  assert.equal(restored.status, 'ok');
});

test('validation rejects missing license, docs, non-upstream sources and empty kit directories', (t) => {
  const ctx = fixture(t), kit = openKitWorktree(ctx.kit.home);
  const path = join(ctx.kit.home, 'catalog.json');
  const catalog = JSON.parse(readFileSync(path));
  const remote = catalog.items.at(-1);
  delete remote.license;
  remote.source.type = 'unknown';
  writeFileSync(path, JSON.stringify(catalog));
  rmSync(join(ctx.kit.home, 'docs/skills/remote.md'));
  mkdirSync(join(ctx.kit.home, 'skills/remote'), { recursive: true });
  const codes = validateKit(kit).map((issue) => issue.code);
  for (const code of ['license-missing', 'docs-missing', 'source-incomplete', 'remote-skill-content']) assert.ok(codes.includes(code));
});

test('tar extraction rejects duplicate files and files used as parent directories', async () => {
  for (const entries of [
    [['root/skills/remote/file', 'one'], ['root/skills/remote/file', 'two']],
    [['root/skills/remote/file', 'one'], ['root/skills/remote/file/child', 'two']],
  ]) {
    await assert.rejects(fetchRemoteSkill({ source, fetch: async () => archive(entries) }), { code: 'invalid-remote-archive' });
  }
});

test('GitHub PAX metadata is supported and archive checksums are verified', async () => {
  const result = await fetchRemoteSkill({ source, fetch: async () => archive([
    ['pax_global_header', '19 comment=example\n', 'g'],
    ['root/skills/remote/SKILL.md', 'content'],
  ]) });
  assert.equal(result.files[0].content.toString(), 'content');
  const { gunzipSync } = await import('node:zlib');
  const tar = gunzipSync(archive());
  tar[0] ^= 1;
  await assert.rejects(fetchRemoteSkill({ source, fetch: async () => gzipSync(tar) }), { code: 'invalid-remote-archive' });
});
