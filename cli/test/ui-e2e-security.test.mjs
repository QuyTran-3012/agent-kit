import test from 'node:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { startServer } from '../../ui/server.mjs';
import { assert, snapshot, testEnv, tmpDir, trySymlink } from './helpers.mjs';
import { call, cliOk, fixture, query } from './helpers/ui-fixture.mjs';

function securityHeaders(response) {
  assert.equal(response.headers['content-security-policy'], "default-src 'self'");
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.equal(response.headers['cache-control'], 'no-store');
}

test('token, Host and Origin protect API data while static files need only Host', async (t) => {
  const { app } = await fixture(t);
  assert.equal(app.server.address().address, '127.0.0.1');
  assert.equal(app.server.address().family, 'IPv4');
  for (const options of [{ auth: false }, { headers: { authorization: 'Bearer wrong' } },
    { headers: { host: 'evil.example' } }, { headers: { origin: 'http://evil.example' } },
    { auth: false, headers: { origin: 'http://evil.example' } },
    { headers: { host: `localhost:${app.port + 1}` } }]) {
    const response = await call(app, '/api/roots', options);
    assert.ok([401, 403].includes(response.status), response.text);
    assert.equal(response.body.roots, undefined, 'Cross-origin simple requests must not read data');
    securityHeaders(response);
  }
  for (const host of [`127.0.0.1:${app.port}`, `localhost:${app.port}`]) {
    const response = await call(app, '/api/roots', { headers: { host, origin: `http://${host}` } });
    assert.equal(response.status, 200, response.text); securityHeaders(response);
  }
  for (const file of ['/', '/app.js', '/lib.js', '/style.css']) {
    const response = await call(app, file, { auth: false });
    assert.equal(response.status, 200, file);
    assert.equal(response.text.includes(app.token), false, 'Token must never be embedded in static assets');
    securityHeaders(response);
    assert.equal((await call(app, file, { auth: false, headers: { host: 'evil.example' } })).status, 403);
  }
  const other = await startServer({ roots: [], env: testEnv(t) });
  try { assert.notEqual(other.token, app.token, 'Each server run needs a fresh token'); } finally { await other.close(); }
});

async function rejectProjects(app, candidates) {
  for (const project of candidates) {
    for (const route of ['init', 'add', 'remove', 'update', 'list', 'view', 'doctor', 'update-info', 'doctor/install']) {
      const post = ['init', 'add', 'remove', 'update', 'doctor/install'].includes(route);
      const result = await call(app, `/api/${route}${post ? '' : `?${query({ project, file: '.agent-kit/lock.json' })}`}`, post
        ? { method: 'POST', body: { project, packs: ['core'], ids: ['skill:beta'], dryRun: true, id: 'cli:fake', confirm: 'invalid' } } : {});
      assert.equal(result.status, 400, `${route}: ${project}: ${result.text}`);
      assert.equal(result.body.error.code, 'path-escape', `${route}: ${result.text}`);
    }
  }
}

test('every project route rejects traversal and absolute paths outside allowed roots', async (t) => {
  const { app, root } = await fixture(t);
  await rejectProjects(app, [tmpDir(t), `${root}${path.sep}..${path.sep}escape`]);
});

test('every project route rejects symlinks both inside and outside the project', async (t) => {
  const { app, root, project, env } = await fixture(t, { initialized: true });
  const outside = tmpDir(t), inside = path.join(project, 'inside'); mkdirSync(inside);
  const aliases = [path.join(project, 'inside-alias'), path.join(project, 'outside-alias')];
  if (!trySymlink(inside, aliases[0], t) || !trySymlink(outside, aliases[1], t)) return;
  await rejectProjects(app, [...aliases, ...aliases.map((alias) => path.join(alias, 'child'))]);
  for (const alias of aliases) {
    const file = `${path.basename(alias)}/secret.txt`;
    writeFileSync(path.join(alias, 'secret.txt'), 'fixture-symlink-secret');
    // Make the candidate managed, so the symlink check itself is exercised.
    const lockFile = path.join(project, '.agent-kit/lock.json');
    const lock = JSON.parse(readFileSync(lockFile, 'utf8'));
    lock.entries.push({ id: 'skill:alpha', type: 'file', path: file, hash: 'unused' });
    writeFileSync(lockFile, JSON.stringify(lock));
    const result = await call(app, `/api/view?${query({ project, file })}`);
    assert.equal(result.status, 400, result.text);
    assert.equal(result.body.error.code, 'path-escape');
    assert.equal(result.text.includes('fixture-symlink-secret'), false);
  }
  const rootAlias = path.join(root, 'root-alias');
  if (!trySymlink(outside, rootAlias, t)) return;
  await assert.rejects(startServer({ roots: [rootAlias], env }), (error) => error.code === 'root-symlink');
  const added = await call(app, '/api/roots', { method: 'POST', body: { path: rootAlias } });
  assert.equal(added.status, 400); assert.equal(added.body.error.code, 'root-symlink');
});

test('view hides secrets even if managed, unmanaged files, and file traversal', async (t) => {
  const { app, project } = await fixture(t, { initialized: true });
  const secret = 'fixture-private-content-never-returned';
  const files = ['.env', '.env.production', 'id_ed25519', '.ssh/id_ed25519', '.gemini/google_accounts.json',
    '.agy-profiles/accounts', 'google_accounts.json', '.npmrc', 'private.key', 'unmanaged.txt'];
  const lockFile = path.join(project, '.agent-kit/lock.json');
  const lock = JSON.parse(readFileSync(lockFile, 'utf8'));
  for (const file of files) {
    mkdirSync(path.dirname(path.join(project, file)), { recursive: true });
    writeFileSync(path.join(project, file), secret);
    if (file !== 'unmanaged.txt') lock.entries.push({ id: 'skill:alpha', type: 'file', path: file, hash: 'unused' });
  }
  writeFileSync(lockFile, JSON.stringify(lock));
  const allowed = await call(app, `/api/view?${query({ project, file: '.claude/skills/alpha/SKILL.md' })}`);
  assert.equal(allowed.status, 200, allowed.text);
  for (const file of [...files, '../secret', '.ssh/../id_ed25519', path.join(project, '.env'), 'inside\\secret']) {
    const response = await call(app, `/api/view?${query({ project, file })}`);
    assert.ok([403, 404].includes(response.status), `${file}: ${response.text}`);
    assert.equal(response.text.includes(secret), false, file);
  }
});

test('malformed JSON and bodies above one MiB are rejected without writes', async (t) => {
  const { app, project } = await fixture(t);
  const before = snapshot(project);
  for (const [raw, code] of [['{', 'invalid-json'], [JSON.stringify({ project, padding: 'x'.repeat(1024 * 1024) }), 'body-too-large']]) {
    const result = await call(app, '/api/init', { method: 'POST', raw });
    assert.ok([400, 413].includes(result.status), result.text);
    assert.equal(result.body.error.code, code);
  }
  assert.deepEqual(snapshot(project), before);
});

async function installerFixture(t) {
  // Forward slashes also work in Windows executable paths and avoid shell escaping.
  const node = process.execPath.split(path.sep).join('/');
  const script = "require('node:fs').writeFileSync('installer-marker', 'ran'); console.log('fixture installed')";
  const display = `"${node}" -e "${script}"`;
  const check = { cmd: 'agent-kit-absent-e2e-tool', args: [], pattern: '(\\d+)', min: '1' };
  const tools = { schemaVersion: 1, tools: {
    'cli:fake': { check, install: { [process.platform]: display } },
    'cli:jq': { check, install: { [process.platform]: `${display} ; echo rejected` } },
    'cli:git': { check: { cmd: process.execPath, args: ['--version'], pattern: '(\\d+)', min: '1' } },
  } };
  const data = await fixture(t, { files: { 'tools/tools.json': JSON.stringify(tools) } });
  await cliOk(['init', '--packs', 'core,extra'], { cwd: data.project, env: data.env });
  return { ...data, display };
}

test('doctor rejects missing, altered and non-runnable confirmations without running installers', async (t) => {
  const { app, project, display } = await installerFixture(t);
  const inspected = await call(app, `/api/doctor?${query({ project })}`);
  const unsafe = inspected.body.tools.find((tool) => tool.id === 'cli:jq').installCommand;
  assert.equal(unsafe.runnable, false);
  for (const [id, confirm, code] of [['cli:fake', undefined, 'confirm-mismatch'],
    ['cli:fake', `${display.slice(0, -1)}x`, 'confirm-mismatch'], ['cli:jq', unsafe.display, 'not-runnable'],
    ['cli:unknown', display, 'not-allowed']]) {
    const result = await call(app, '/api/doctor/install', { method: 'POST', body: { project, id, confirm } });
    assert.ok([400, 403].includes(result.status), result.text);
    assert.equal(result.body.error.code, code);
    assert.equal(existsSync(path.join(project, 'installer-marker')), false);
  }
});

test('doctor exact confirmation runs the fixture installer and SSE terminates with exit', async (t) => {
  const { app, project, display } = await installerFixture(t);
  const result = await call(app, '/api/doctor/install', { method: 'POST', body: { project, id: 'cli:fake', confirm: display } });
  assert.equal(result.status, 200, result.text);
  const log = await call(app, `/api/doctor/log/${result.body.jobId}`);
  assert.equal(log.status, 200, log.text);
  assert.match(log.headers['content-type'], /^text\/event-stream/); securityHeaders(log);
  const events = log.text.trim().split('\n\n').map((block) => {
    const [event, data] = block.split('\n');
    return { event: event.slice(7), data: JSON.parse(data.slice(6)) };
  });
  assert.ok(events.some(({ event, data }) => event === 'data' && data.stream === 'stdout' && data.text.includes('fixture installed')));
  assert.deepEqual(events.at(-1), { event: 'exit', data: { code: 0, signal: null } });
  assert.equal(readFileSync(path.join(project, 'installer-marker'), 'utf8'), 'ran');
});

test('all routes except self-update leave the kit tree unchanged and maintenance routes do not exist', { timeout: 45000 }, async (t) => {
  const { app, project, root, kit, display } = await installerFixture(t);
  const before = snapshot(kit.home);
  const other = tmpDir(t);
  const requests = [
    ['/api/ping'], ['/api/projects'], ['/api/roots'], ['/api/catalog'], ['/api/machine'],
    ['/api/roots', 'POST', { path: other }], ['/api/roots', 'POST', { path: 'relative' }],
    ['/api/roots', 'DELETE', { path: other }], ['/api/roots', 'DELETE', {}],
    [`/api/list?${query({ project })}`], ['/api/list'],
    [`/api/view?${query({ project, file: '.agent-kit/lock.json' })}`], [`/api/view?${query({ project, file: '.env' })}`],
    [`/api/doctor?${query({ project })}`], ['/api/doctor'],
    [`/api/update-info?${query({ project })}`], ['/api/update-info'],
    ['/api/doctor/install', 'POST', { project, id: 'cli:fake', confirm: 'wrong' }],
    ['/api/doctor/log/missing'],
  ];
  for (const [target, method = 'GET', body] of requests) {
    const result = await call(app, target, { method, body });
    assert.ok(result.status < 500, `${target}: ${result.text}`);
  }
  // Exercise a successful job and its log as well as the rejected install above.
  const job = await call(app, '/api/doctor/install', { method: 'POST', body: { project, id: 'cli:fake', confirm: display } });
  assert.equal(job.status, 200, job.text);
  assert.equal((await call(app, `/api/doctor/log/${job.body.jobId}`)).status, 200);
  for (const [command, selection] of [['init', { packs: ['core', 'extra'] }], ['remove', { packs: ['extra'] }],
    ['add', { ids: ['skill:beta'] }], ['update', {}]]) {
    const preview = await call(app, `/api/${command}`, { method: 'POST', body: { project, ...selection, dryRun: true } });
    assert.equal(preview.status, 200, preview.text);
    const applied = await call(app, `/api/${command}`, { method: 'POST', body: { project, ...selection, planId: preview.body.planId } });
    assert.equal(applied.status, 200, applied.text);
    const invalid = await call(app, `/api/${command}`, { method: 'POST', body: { project, ids: 1, dryRun: true } });
    assert.equal(invalid.status, 400, invalid.text);
    const protectedProject = await call(app, `/api/${command}`, { method: 'POST', body: { project: kit.home, dryRun: true } });
    assert.equal(protectedProject.status, 400, protectedProject.text);
  }
  for (const command of ['validate', 'kit-add', 'classify', 'release', 'kit-sync', 'kit-promote', 'kit-release', 'commit', 'push']) {
    for (const method of ['GET', 'POST']) {
      assert.equal((await call(app, `/api/${command}`, { method, body: method === 'POST' ? { project: root } : undefined })).status, 404, command);
    }
  }
  assert.deepEqual(snapshot(kit.home), before, 'No route may modify the kit, including its Git internals');
});
