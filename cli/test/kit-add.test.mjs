import test from 'node:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { assert, git, makeKit, run as cli, snapshot, testEnv, tmpDir } from './helpers.mjs';
import { classifySource, decideKind } from '../lib/maintain/classify.mjs';
import { kitAdd, fetchSource } from '../lib/maintain/add-plan.mjs';
import { addItemToKit, readKitFiles } from '../lib/maintain/catalog-write.mjs';
import { scanPrivate, readPrivateTerms } from '../lib/maintain/privacy.mjs';
import { run } from '../lib/commands/kit-add.mjs';

function source(t, { name = 'sample', license = true, body = '' } = {}) {
  const dir = tmpDir(t);
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: Fixture\n---\n${body}\n`);
  if (license) writeFileSync(join(dir, 'LICENSE'), 'MIT License\n');
  return dir;
}

function options(t, home, input, extra = {}) {
  return { home, input, pack: 'extra', when: 'Đọc dữ liệu mẫu', agents: ['codex'], env: testEnv(t), ...extra };
}

const upstream = { type: 'upstream', repo: 'https://github.com/example/skills', path: 'sample', commit: 'a'.repeat(40) };
function fetched(extra = {}) {
  return { name: 'sample', source: upstream, license: 'MIT', files: [
    { path: 'SKILL.md', content: '---\nname: sample\n---\n' },
    { path: 'LICENSE', content: 'MIT License\n' },
  ], ...extra };
}

test('classifies GitHub links, shorthand, keywords and directories', (t) => {
  for (const input of ['https://github.com/example/skills/tree/main/sample', 'example/skills']) assert.equal(classifySource(input), 'github');
  for (const input of [source(t), './sample', '~/sample']) assert.equal(classifySource(input), 'path');
  assert.equal(classifySource('find spreadsheets'), 'keyword');
  assert.equal(decideKind({ license: 'MIT' }), 'skill');
  assert.equal(decideKind({ license: 'Proprietary' }), 'remote-skill');
  assert.equal(decideKind({}), 'pending');
});

test('local path creates skill, catalog, pack, docs, license and notice without changing source', async (t) => {
  const { home } = makeKit(t, { files: { 'cli/agent-kit.mjs': '// Fixture entry point\n' } }), input = source(t), before = snapshot(input);
  const plan = await kitAdd(options(t, home, input));
  addItemToKit(home, plan, { dryRun: false });
  const { catalog, packs } = readKitFiles(home);
  const item = catalog.items.find((entry) => entry.id === 'skill:sample');
  assert.equal(item.license, 'MIT');
  assert.equal(item.source.type, 'local');
  assert.ok(packs.packs.extra.items.includes(item.id));
  assert.equal(readFileSync(join(home, 'skills/sample/LICENSE'), 'utf8'), 'MIT License\n');
  assert.ok(existsSync(join(home, 'skills/sample/NOTICE')));
  assert.match(readFileSync(join(home, 'docs/skills/sample.md'), 'utf8'), /Đọc dữ liệu mẫu/);
  assert.deepEqual(snapshot(input), before);
});

test('duplicate name across kinds is blocked before writing', async (t) => {
  const { home } = makeKit(t, { files: { 'cli/agent-kit.mjs': '// Fixture entry point\n' } }), before = snapshot(home);
  await assert.rejects(kitAdd(options(t, home, source(t, { name: 'git' }))), { code: 'duplicate-name' });
  assert.deepEqual(snapshot(home), before);
});

test('no license is remote-skill with docs and no copied directory', async (t) => {
  const { home } = makeKit(t, { files: { 'cli/agent-kit.mjs': '// Fixture entry point\n' } });
  const plan = await kitAdd(options(t, home, 'example/skills', { fetchSource: async () => fetched({ license: null, files: fetched().files.slice(0, 1) }) }));
  assert.equal(plan.item.kind, 'remote-skill');
  addItemToKit(home, plan, {});
  assert.ok(!existsSync(join(home, 'skills/sample')));
  assert.ok(existsSync(join(home, 'docs/skills/sample.md')));
});

test('missing provenance stays pending outside packs; keyword search is injectable', async (t) => {
  const { home } = makeKit(t, { files: { 'cli/agent-kit.mjs': '// Fixture entry point\n' } });
  const plan = await kitAdd(options(t, home, 'sample search', {
    findSkills: async (query) => { assert.equal(query, 'sample search'); return 'example/skills'; },
    fetchSource: async () => fetched({ source: null }),
  }));
  assert.equal(plan.item.status, 'pending');
  addItemToKit(home, plan, {});
  assert.ok(!Object.values(readKitFiles(home).packs.packs).some((pack) => pack.items.includes(plan.item.id)));
});

test('private source data blocks all writes', async (t) => {
  for (const body of ['owner' + '@' + 'mail.net', '/ho' + 'me/x/file']) {
    const { home } = makeKit(t, { files: { 'cli/agent-kit.mjs': '// Fixture entry point\n' } }), before = snapshot(home);
    await assert.rejects(kitAdd(options(t, home, source(t, { body }))), { code: 'private-data' });
    assert.deepEqual(snapshot(home), before);
  }
});

test('dirty tree is refused before reading source', async (t) => {
  const { home } = makeKit(t, { files: { 'cli/agent-kit.mjs': '// Fixture entry point\n' } });
  writeFileSync(join(home, 'unrelated.txt'), 'dirty');
  let called = false;
  await assert.rejects(kitAdd(options(t, home, 'example/skills', { fetchSource: async () => { called = true; } })), { code: 'kit-dirty' });
  assert.equal(called, false);
});

test('dry run and positional option fallback leave the kit untouched', async (t) => {
  const { home } = makeKit(t, { files: { 'cli/agent-kit.mjs': '// Fixture entry point\n' } }), input = source(t), before = snapshot(home), env = testEnv(t);
  const result = await run({ cwd: home, env, args: [input, 'pack=extra', 'when=Đọc mẫu', 'agents=codex'], opts: {}, dryRun: true });
  assert.equal(result.status, 'ok', JSON.stringify(result));
  assert.equal(result.plan.item.name, 'sample');
  assert.deepEqual(snapshot(home), before);
  const probe = spawnSync(process.execPath, ['-e', ''], { encoding: 'utf8' });
  if (probe.error?.code === 'EPERM') { t.diagnostic('Spawned CLI check unavailable: sandbox blocks child Node processes (EPERM)'); return; }
  const spawned = await cli(['kit-add', input, '--pack', 'extra', '--when', 'Đọc mẫu', '--agents', 'codex', '--dry-run', '--json'], { cwd: home, env });
  assert.equal(spawned.code, 0, spawned.stdout + spawned.stderr);
  assert.equal(spawned.json.dryRun, true);
  assert.deepEqual(snapshot(home), before);
});

test('frontmatter mismatch, excluded maintenance names and escaping files are refused', async (t) => {
  for (const value of [fetched({ name: 'other' }), fetched({ name: 'paperclip' }), fetched({ files: [...fetched().files, { path: '../escape', content: 'x' }] })]) {
    const { home } = makeKit(t, { files: { 'cli/agent-kit.mjs': '// Fixture entry point\n' } }), before = snapshot(home);
    await assert.rejects(kitAdd(options(t, home, 'example/skills', { fetchSource: async () => value })));
    assert.deepEqual(snapshot(home), before);
  }
});

test('privacy rules match the CI scanner and honor optional private terms', (t) => {
  const dir = tmpDir(t), env = testEnv(t);
  git(dir, 'init', '-q');
  const lines = ['owner' + '@' + 'mail.net', '/ho' + 'me/x/file', 'C' + ':\\' + 'Users\\fixture', 'D' + ':\\' + 'data', 'git@host' + '-1:repo', 'ExampleSecret', 'noreply@example.org'];
  const content = lines.join('\n');
  writeFileSync(join(dir, 'fixture.md'), content);
  mkdirSync(env.AGENT_KIT_STATE, { recursive: true });
  const termsPath = join(env.AGENT_KIT_STATE, 'private-terms.txt');
  writeFileSync(termsPath, '\nexamples ecret\nExampleSecret\n');
  const terms = readPrivateTerms(env);
  assert.ok(terms.includes('ExampleSecret'));
  git(dir, 'add', '.');
  const scanned = spawnSync(process.execPath, [new URL('../../scripts/privacy-scan.mjs', import.meta.url).pathname, '--all', '--terms', termsPath], { cwd: dir, env, encoding: 'utf8' });
  const findings = scanPrivate([{ path: 'fixture.md', content }], { terms });
  assert.deepEqual(findings.map(({ rule }) => rule), ['email', 'home-path', 'windows-drive', 'windows-drive', 'ssh-alias', 'private-term']);
  assert.deepEqual(readPrivateTerms(testEnv(t)), []);
  if (scanned.error?.code === 'EPERM') { t.diagnostic('CI scanner comparison unavailable: sandbox blocks child Node processes (EPERM)'); return; }
  assert.equal(scanned.status, 1, scanned.stderr);
  assert.deepEqual(findings.map((f) => `${f.path}:${f.line}: ${f.rule}`).sort(), scanned.stdout.trim().split('\n').sort());
  assert.deepEqual(readPrivateTerms(testEnv(t)), []);
});


test('unknown packs, missing agents, installed clones and nested roots cannot write', async (t) => {
  const { home } = makeKit(t, { files: { 'cli/agent-kit.mjs': '// Fixture entry point\n' } }), input = source(t), before = snapshot(home);
  for (const [extra, code] of [[{ pack: 'missing' }, 'unknown-pack'], [{ agents: [] }, 'agents-required'], [{ env: testEnv(t, { AGENT_KIT_HOME: home }) }, 'installed-kit']]) {
    await assert.rejects(kitAdd(options(t, home, input, extra)), { code });
    assert.deepEqual(snapshot(home), before);
  }
  await assert.rejects(kitAdd(options(t, join(home, 'skills'), input)), { code: 'not-kit-root' });
});

test('direct writer validates every destination before creating any file', (t) => {
  const { home } = makeKit(t, { files: { 'cli/agent-kit.mjs': '// Fixture entry point\n' } }), before = snapshot(home);
  const plan = { item: { id: 'skill:sample', kind: 'skill', name: 'sample', status: 'active', when: 'Fixture' }, pack: 'extra', files: [{ path: 'SKILL.md', content: 'fixture' }, { path: '../escape', content: 'bad' }] };
  assert.throws(() => addItemToKit(home, plan), { code: 'path-escape' });
  assert.deepEqual(snapshot(home), before);
});

test('source changes to the kit during fetch cannot be overwritten', async (t) => {
  const { home } = makeKit(t, { files: { 'cli/agent-kit.mjs': '// Fixture entry point\n' } });
  await assert.rejects(kitAdd(options(t, home, 'example/skills', { fetchSource: async () => {
    writeFileSync(join(home, 'unrelated.txt'), 'concurrent change');
    return fetched();
  } })), { code: 'kit-dirty' });
  assert.ok(!existsSync(join(home, 'skills/sample')));
});


test('command accepts opts values and boolean flags in parser order', async (t) => {
  const { home } = makeKit(t), input = source(t), env = testEnv(t), before = snapshot(home);
  for (const value of [
    { args: [input], opts: { pack: 'extra', when: 'Đọc mẫu' } },
    { args: [input, 'Đọc mẫu', 'extra'], opts: { when: true, pack: true } },
    { args: [input, '--pack', 'extra', '--when', 'Đọc mẫu', '--agents=codex'], opts: {} },
  ]) {
    const result = await run({ cwd: home, env, ...value, dryRun: true });
    assert.equal(result.status, 'ok', JSON.stringify(result));
    assert.ok(result.todo.some((entry) => entry.code === 'planned-write'));
  }
  assert.deepEqual(snapshot(home), before);
});


test('default GitHub fetch pins commits, reads tarballs and distinguishes HTTP failures without network', async (t) => {
  function tarEntry(path, content) {
    const header = Buffer.alloc(512), body = Buffer.from(content);
    header.write(path);
    header.write(body.length.toString(8).padStart(11, '0'), 124);
    header.write('0', 156);
    return Buffer.concat([header, body, Buffer.alloc((512 - body.length % 512) % 512)]);
  }
  const archive = gzipSync(Buffer.concat([
    tarEntry('repo-root/sample/SKILL.md', '---\nname: sample\n---\n'),
    tarEntry('repo-root/LICENSE', 'MIT License\n'),
    Buffer.alloc(1024),
  ]));
  const calls = [];
  let failure;
  t.mock.method(https, 'get', (url, options, callback) => {
    calls.push(url.href);
    const req = new EventEmitter();
    req.setTimeout = () => req;
    req.destroy = (error) => req.emit('error', error);
    queueMicrotask(() => {
      const response = new PassThrough();
      response.statusCode = failure?.status ?? 200;
      response.headers = failure?.headers ?? {};
      callback(response);
      response.end(url.hostname === 'api.github.com' ? Buffer.from(JSON.stringify({ sha: 'a'.repeat(40) })) : archive);
    });
    return req;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const data = await fetchSource('https://github.com/example/skills/tree/main/sample', { env: testEnv(t) });
  assert.equal(data.source.commit, 'a'.repeat(40));
  assert.equal(data.source.path, 'sample');
  assert.deepEqual(data.files.map(({ path }) => path), ['SKILL.md', 'LICENSE']);
  assert.ok(calls[1].endsWith('/' + 'a'.repeat(40)));
  for (const [status, headers, code] of [
    [404, {}, 'source-not-found-or-private'], [403, {}, 'source-permission'],
    [403, { 'x-ratelimit-remaining': '0' }, 'source-rate-limit'], [429, {}, 'source-rate-limit'],
  ]) {
    failure = { status, headers };
    await assert.rejects(fetchSource('example/skills', { env: testEnv(t) }), { code });
  }
});


test('kit maintenance skill directories cannot become catalog entries', async (t) => {
  const { home } = makeKit(t, { files: {
    '.claude/skills/maintenance/SKILL.md': '---\nname: maintenance\n---\n',
    '.claude/skills/maintenance/LICENSE': 'MIT License\n',
  } }), before = snapshot(home);
  await assert.rejects(kitAdd(options(t, home, './.claude/skills/maintenance')), { code: 'maintenance-source' });
  assert.deepEqual(snapshot(home), before);
});
