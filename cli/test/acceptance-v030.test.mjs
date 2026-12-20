import test from 'node:test';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { assert, git, makeKit, snapshot, testEnv, tmpDir } from './helpers.mjs';
import { kitAdd } from '../lib/maintain/add-plan.mjs';
import { addItemToKit, readKitFiles } from '../lib/maintain/catalog-write.mjs';
import { readLock } from '../lib/lock.mjs';
import { emit, exitCodeFor } from '../lib/result.mjs';
import { run as kitAddCommand } from '../lib/commands/kit-add.mjs';
import { run as kitCheck } from '../lib/commands/kit-check.mjs';
import { run as kitSync } from '../lib/commands/kit-sync.mjs';
import { run as kitPromote } from '../lib/commands/kit-promote.mjs';
import { run as kitRelease } from '../lib/commands/kit-release.mjs';
import { run as validate } from '../lib/commands/validate.mjs';
import { run as init } from '../lib/commands/init.mjs';
import { run as add } from '../lib/commands/add.mjs';

const pinned = 'a'.repeat(40), newer = 'b'.repeat(40);
const read = (root, path) => readFileSync(join(root, path), 'utf8');
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const skillText = (name, body = 'Original guidance') => `---\nname: ${name}\ndescription: Acceptance fixture\n---\n${body}\n`;
const files = (name, body, licensed = true) => [
  { path: 'SKILL.md', content: skillText(name, body) },
  ...(licensed ? [{ path: 'LICENSE', content: 'MIT License\n' }] : []),
];
const source = (name, extra = {}) => ({ type: 'upstream', repo: 'https://github.com/example/skills',
  path: `skills/${name}`, commit: pinned, modified: false, note: '', ...extra });

// All upstream access must use an injected transport, including failure paths.
function offline(t) {
  t.mock.method(https, 'get', () => { assert.fail('Unexpected HTTPS request'); });
  t.mock.method(globalThis, 'fetch', async () => { assert.fail('Unexpected fetch request'); });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
}

function resultJson(result, status = 'ok') {
  let output = '';
  emit(result, { json: true, stdout: { write: (chunk) => { output += chunk; } } });
  const parsed = JSON.parse(output);
  assert.equal(parsed.schemaVersion, 1);
  assert.equal(parsed.status, status, output);
  assert.equal(exitCodeFor(parsed.status), { ok: 0, error: 1, missing: 2, conflict: 3 }[status]);
  return parsed;
}

function fixture(t) {
  offline(t);
  const kit = makeKit(t, { files: { 'CHANGELOG.md': '# Changelog\n\nExisting notes\n' } });
  return { kit, cwd: kit.home, env: testEnv(t) };
}

function localSkill(t, name = 'sample') {
  const dir = tmpDir(t);
  for (const file of files(name)) writeFileSync(join(dir, file.path), file.content);
  return dir;
}

// The command does not forward transport/search injections. Exercise its shared
// planner and writer directly for synthetic GitHub and skills.sh selections.
async function importFake(f, { name = 'sample', input = 'https://github.com/example/skills', provenance = source(name), licensed = true, findSkills } = {}) {
  const calls = [];
  const plan = await kitAdd({ home: f.cwd, env: f.env, input, pack: 'extra', when: 'Use fixture guidance', agents: ['claude', 'codex', 'antigravity'],
    ...(findSkills ? { findSkills } : {}),
    fetchSource: async (selected) => {
      calls.push(selected);
      return { source: provenance, files: files(name, undefined, licensed) };
    } });
  addItemToKit(f.cwd, plan);
  return { plan, calls };
}

function archive(name, content = skillText(name)) {
  const chunks = [];
  for (const [path, text] of [[`root/skills/${name}/SKILL.md`, content], ['root/unrelated.txt', 'Excluded content']]) {
    const body = Buffer.from(text), header = Buffer.alloc(512);
    header.write(path, 0, 100);
    header.write(body.length.toString(8).padStart(11, '0') + '\0', 124);
    header.fill(32, 148, 156);
    header.write('0', 156);
    header.write('ustar\0', 257);
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148);
    chunks.push(header, body, Buffer.alloc((512 - body.length % 512) % 512));
  }
  return gzipSync(Buffer.concat([...chunks, Buffer.alloc(1024)]));
}

test('18 v0.3.0: local kit-add writes catalog, pack, docs, license and notice; duplicates cannot write', async (t) => {
  const f = fixture(t), input = localSkill(t), original = snapshot(input), before = snapshot(f.cwd);
  const args = [input, '--pack', 'extra', '--when', 'Use fixture guidance', '--agents', 'codex'];
  resultJson(await kitAddCommand({ ...f, args, dryRun: true }));
  assert.deepEqual(snapshot(f.cwd), before);
  const added = resultJson(await kitAddCommand({ ...f, args }));
  const item = added.items[0];
  assert.equal(item.id, 'skill:sample');
  assert.equal(item.status, 'active');
  assert.equal(item.source.type, 'local');
  assert.deepEqual(item.agents, ['codex']);
  const stored = readKitFiles(f.cwd);
  assert.deepEqual(stored.catalog.items.find((entry) => entry.id === item.id), item);
  assert.ok(stored.packs.packs.extra.items.includes(item.id));
  assert.equal(read(f.cwd, 'skills/sample/LICENSE'), 'MIT License\n');
  assert.match(read(f.cwd, 'skills/sample/NOTICE'), /License: MIT/);
  assert.match(read(f.cwd, 'docs/skills/sample.md'), /Use fixture guidance/);
  assert.deepEqual(snapshot(input), original);
  f.kit.commit({});
  for (const duplicate of [input, localSkill(t, 'git')]) {
    const clean = snapshot(f.cwd);
    const result = resultJson(await kitAddCommand({ ...f, args: [duplicate, 'pack=extra', 'when=Use fixture guidance'] }), 'conflict');
    assert.equal(result.error.code, 'duplicate-name');
    assert.deepEqual(snapshot(f.cwd), clean);
  }
});

test('18 v0.3.0: GitHub and keyword inputs pin verified sources; missing provenance stays pending outside packs', async (t) => {
  const f = fixture(t);
  const linked = await importFake(f);
  assert.deepEqual(linked.calls, ['https://github.com/example/skills']);
  assert.equal(linked.plan.item.kind, 'skill');
  assert.deepEqual(linked.plan.item.source, source('sample'));
  assert.equal(read(f.cwd, 'skills/sample/SKILL.md'), skillText('sample'));
  f.kit.commit({});
  let searches = 0;
  const keyword = await importFake(f, { name: 'discovered', input: 'fixture search', findSkills: async (query) => {
    searches++;
    assert.equal(query, 'fixture search');
    return 'https://github.com/example/skills/tree/main/skills/discovered';
  } });
  assert.equal(searches, 1);
  assert.deepEqual(keyword.calls, ['https://github.com/example/skills/tree/main/skills/discovered']);
  assert.equal(keyword.plan.item.status, 'active');
  f.kit.commit({});
  const pending = await importFake(f, { name: 'unverified', provenance: null });
  assert.equal(pending.plan.item.source.type, 'unknown');
  assert.equal(pending.plan.item.status, 'pending');
  const { catalog, packs } = readKitFiles(f.cwd);
  assert.equal(catalog.items.find((item) => item.name === 'unverified').status, 'pending');
  assert.ok(Object.values(packs.packs).every((pack) => !pack.items.includes(pending.plan.item.id)));
  resultJson(await validate({ ...f, args: [], opts: { kit: '.' } }));
});

test('18 v0.3.0: no-license import holds metadata only; add fetches the exact commit and locks its hash', async (t) => {
  const f = fixture(t);
  const { plan } = await importFake(f, { name: 'remote', licensed: false });
  assert.equal(plan.item.id, 'remote-skill:remote');
  assert.equal(plan.item.status, 'active');
  assert.equal(plan.item.license, 'none');
  assert.deepEqual(plan.files, []);
  assert.equal(existsSync(join(f.cwd, 'skills/remote')), false);
  assert.match(read(f.cwd, 'docs/skills/remote.md'), /none/);
  f.kit.commit({});
  const project = tmpDir(t), env = testEnv(t, { AGENT_KIT_HOME: f.cwd });
  assert.deepEqual(snapshot(project), {});
  resultJson(await init({ cwd: project, env, opts: { packs: 'core' }, json: true }));
  const before = snapshot(project), kitBefore = snapshot(f.cwd), calls = [];
  const fetch = async (url) => { calls.push(url); return archive('remote'); };
  resultJson(await add({ cwd: project, env, args: [plan.item.id], fetch, dryRun: true }));
  assert.deepEqual(snapshot(project), before);
  calls.length = 0;
  resultJson(await add({ cwd: project, env, args: [plan.item.id], fetch }));
  assert.deepEqual(calls, [`https://codeload.github.com/example/skills/tar.gz/${pinned}`]);
  assert.equal(read(project, '.claude/skills/remote/SKILL.md'), skillText('remote'));
  assert.equal(existsSync(join(project, '.claude/skills/remote/unrelated.txt')), false);
  const lock = readLock(project);
  assert.equal(lock.items[plan.item.id].appliedCommit, pinned);
  assert.match(lock.items[plan.item.id].contentHash, /^sha256:/);
  assert.equal(lock.items[plan.item.id].license, 'none');
  assert.ok(lock.entries.some((entry) => entry.id === plan.item.id && entry.hash.startsWith('sha256:')));
  assert.match(read(project, '.agent-kit/ROUTER.md'), /remote.*none/);
  assert.deepEqual(snapshot(f.cwd), kitBefore);
});

test('18 v0.3.0: an unreachable pinned source leaves the initialized project byte-for-byte unchanged', async (t) => {
  const f = fixture(t), { plan } = await importFake(f, { name: 'remote', licensed: false });
  f.kit.commit({});
  const project = tmpDir(t), env = testEnv(t, { AGENT_KIT_HOME: f.cwd });
  resultJson(await init({ cwd: project, env, opts: { packs: 'core' }, json: true }));
  const before = snapshot(project), kitBefore = snapshot(f.cwd);
  let calls = 0;
  const result = resultJson(await add({ cwd: project, env, args: [plan.item.id], fetch: async (url) => {
    calls++;
    assert.equal(url, `https://codeload.github.com/example/skills/tar.gz/${pinned}`);
    throw new Error('Fixture source offline');
  } }), 'missing');
  assert.equal(result.error.code, 'source-unreachable');
  assert.equal(calls, 1);
  assert.deepEqual(snapshot(project), before);
  assert.deepEqual(snapshot(f.cwd), kitBefore);
});

test('18 v0.3.0: kit-promote blocks private lessons before writing and never modifies the source project', async (t) => {
  const f = fixture(t), project = tmpDir(t);
  mkdirSync(f.env.AGENT_KIT_STATE, { recursive: true });
  writeFileSync(join(f.env.AGENT_KIT_STATE, 'private-terms.txt'), 'restricted fixture phrase\n');
  const values = [
    ['fixture-person', 'private-domain.net'].join('@'),
    ['', 'home', 'fixture-person', 'private'].join('/'),
    'restricted fixture phrase',
  ];
  for (const value of values) {
    writeFileSync(join(project, 'memory.md'), `## 2026-01-01: Fixture lesson\n- ${value}\n`);
    writeFileSync(join(project, 'untouched.txt'), 'Keep source content\n');
    const before = snapshot(project), kitBefore = snapshot(f.cwd);
    const result = resultJson(await kitPromote({ ...f, args: ['--from', project, '1'] }), 'conflict');
    assert.equal(result.error.code, 'private-data');
    assert.ok(result.error.details.findings.length);
    assert.deepEqual(snapshot(project), before);
    assert.deepEqual(snapshot(f.cwd), kitBefore);
  }
  writeFileSync(join(project, 'memory.md'), '## 2026-01-01: Fixture lesson\n- Review generated changes.\n');
  const before = snapshot(project);
  resultJson(await kitPromote({ ...f, args: ['--from', project, '1'] }));
  assert.match(read(f.cwd, 'memory/template.md'), /Review generated changes/);
  assert.deepEqual(snapshot(project), before);
});

function upstreamFixture(t, { modified = false } = {}) {
  const f = fixture(t), { catalog } = readKitFiles(f.cwd);
  const item = catalog.items.find((entry) => entry.id === 'skill:alpha');
  item.source = source('alpha', { modified, note: modified ? 'Reviewed local patch' : '' });
  const original = files('alpha'), next = files('alpha', 'Upstream guidance');
  f.kit.commit({ 'catalog.json': json(catalog), 'skills/alpha/SKILL.md': skillText('alpha', modified ? 'Local patch' : undefined) });
  const fetch = async (selected, { ref }) => {
    assert.equal(selected.id, item.id);
    assert.ok(['HEAD', pinned].includes(ref));
    return { status: 200, body: { commit: ref === 'HEAD' ? newer : pinned, files: ref === 'HEAD' ? next : original } };
  };
  return { ...f, id: item.id, original, next, fetch };
}

test('18 v0.3.0: check distinguishes newer selected content from unrelated commits; sync updates the verified tree', async (t) => {
  const f = upstreamFixture(t), before = snapshot(f.cwd);
  const checked = resultJson(await kitCheck({ ...f, args: [f.id] }));
  assert.equal(checked.items[0].state, 'newer');
  assert.deepEqual(snapshot(f.cwd), before);
  const unrelated = resultJson(await kitCheck({ ...f, args: [f.id], fetch: async () => ({
    status: 200, body: { commit: newer, files: f.original, oldFiles: f.original },
  }) }));
  assert.equal(unrelated.items[0].state, 'up-to-date');
  resultJson(await kitSync({ ...f, args: [f.id], dryRun: true }));
  assert.deepEqual(snapshot(f.cwd), before);
  const synced = resultJson(await kitSync({ ...f, args: [f.id] }));
  assert.equal(synced.items[0].status, 'updated');
  assert.equal(read(f.cwd, 'skills/alpha/SKILL.md'), skillText('alpha', 'Upstream guidance'));
  const item = readKitFiles(f.cwd).catalog.items.find((entry) => entry.id === f.id);
  assert.equal(item.source.commit, newer);
  assert.equal(item.status, 'active');
});

for (const [label, response, state] of [
  ['404 with unavailable permissions', { status: 404 }, 'forbidden-or-missing'],
  ['forbidden', { status: 403 }, 'forbidden-or-missing'],
  ['renamed repository', { status: 301, headers: { location: 'https://github.com/example/renamed' } }, 'moved'],
  ['rate limit', { status: 429 }, 'rate-limited'],
  ['API quota exhausted', { status: 403, headers: { 'x-ratelimit-remaining': '0' } }, 'rate-limited'],
  ['network error', null, 'network'],
]) {
  test(`18 v0.3.0: ${label} is distinguished and never automatically archives or writes`, async (t) => {
    const f = upstreamFixture(t), before = snapshot(f.cwd);
    const fetch = async () => { if (!response) throw new Error('Fixture network error'); return response; };
    const checked = resultJson(await kitCheck({ ...f, args: [f.id], fetch }));
    assert.equal(checked.items[0].state, state);
    const synced = resultJson(await kitSync({ ...f, args: [f.id], fetch }), 'missing');
    assert.equal(synced.items[0].state, state);
    assert.equal(synced.items[0].status, 'unchanged');
    assert.deepEqual(synced.changes, []);
    assert.equal(readKitFiles(f.cwd).catalog.items.find((item) => item.id === f.id).status, 'active');
    assert.deepEqual(snapshot(f.cwd), before);
  });
}

test('18 v0.3.0: confirmed-gone requires explicit selection, preserves content and removes released pack membership', async (t) => {
  const f = upstreamFixture(t), before = snapshot(f.cwd);
  const fetch = async () => ({ status: 404 });
  resultJson(await kitSync({ ...f, args: [f.id], fetch }), 'missing');
  assert.deepEqual(snapshot(f.cwd), before);
  const args = [f.id, '--confirm-gone', f.id];
  const preview = resultJson(await kitSync({ ...f, args, fetch, dryRun: true }));
  assert.equal(preview.items[0].state, 'gone-confirmed');
  assert.deepEqual(snapshot(f.cwd), before);
  const archived = resultJson(await kitSync({ ...f, args, fetch }));
  assert.equal(archived.items[0].status, 'archived');
  const { catalog, packs } = readKitFiles(f.cwd);
  assert.equal(catalog.items.find((item) => item.id === f.id).status, 'archived');
  assert.ok(Object.values(packs.packs).every((pack) => !pack.items.includes(f.id)));
  const after = snapshot(f.cwd);
  for (const path of ['catalog.json', 'packs.json']) { delete before[path]; delete after[path]; }
  assert.deepEqual(after, before);
});

test('18 v0.3.0: modified skills retain their local patch and pinned commit when sync reports a conflict', async (t) => {
  const f = upstreamFixture(t, { modified: true }), before = snapshot(f.cwd);
  const result = resultJson(await kitSync({ ...f, args: [f.id] }), 'conflict');
  assert.equal(result.items[0].state, 'newer');
  assert.equal(result.items[0].status, 'conflict');
  assert.ok(result.changes.some((change) => change.path === 'skills/alpha/SKILL.md' && /Upstream guidance/.test(change.diff)));
  assert.ok(result.todo.some((todo) => todo.code === 'review-diff'));
  assert.equal(read(f.cwd, 'skills/alpha/SKILL.md'), skillText('alpha', 'Local patch'));
  assert.equal(readKitFiles(f.cwd).catalog.items.find((item) => item.id === f.id).source.commit, pinned);
  assert.deepEqual(snapshot(f.cwd), before);
});

test('18 v0.3.0: trial release adds, validates and bumps minor; only a manual commit and tag create the release ref', async (t) => {
  const f = fixture(t), input = localSkill(t, 'release-fixture');
  assert.equal(git(f.cwd, 'status', '--porcelain'), '');
  assert.equal(git(f.cwd, 'remote'), '');
  resultJson(await kitAddCommand({ ...f, args: [input, 'pack=extra', 'when=Use release fixture'] }));
  resultJson(await validate({ ...f, args: [], opts: { kit: '.' } }));
  // Maintenance commands start on a clean tree; review and commit the import
  // before starting the separate release operation.
  f.kit.commit({});
  const head = git(f.cwd, 'rev-parse', 'HEAD'), tags = git(f.cwd, 'tag', '--list'), before = snapshot(f.cwd);
  resultJson(await kitRelease({ ...f, args: ['minor'], dryRun: true }));
  assert.deepEqual(snapshot(f.cwd), before);
  const released = resultJson(await kitRelease({ ...f, args: ['minor'] }));
  assert.equal(released.items[0].version, '0.2.0');
  assert.ok(released.items[0].added.includes('skill:release-fixture'));
  assert.equal(read(f.cwd, 'VERSION'), '0.2.0\n');
  assert.match(read(f.cwd, 'CHANGELOG.md'), /## 0\.2\.0 - \d{4}-\d{2}-\d{2}/);
  assert.match(read(f.cwd, 'CHANGELOG.md'), /Added skill:release-fixture/);
  assert.equal(git(f.cwd, 'rev-parse', 'HEAD'), head);
  assert.equal(git(f.cwd, 'tag', '--list'), tags);
  assert.deepEqual(git(f.cwd, 'diff', '--name-only').split('\n').sort(), ['CHANGELOG.md', 'VERSION']);
  resultJson(await validate({ ...f, args: [], opts: { kit: '.' } }));
  const commit = f.kit.commit({});
  assert.notEqual(commit, head);
  git(f.cwd, 'tag', 'v0.2.0', commit);
  assert.equal(git(f.cwd, 'rev-parse', 'v0.2.0^{commit}'), commit);
  assert.equal(git(f.cwd, 'show', 'v0.2.0:VERSION'), '0.2.0');
  assert.equal(git(f.cwd, 'status', '--porcelain'), '');
  assert.equal(git(f.cwd, 'remote'), '');
});
