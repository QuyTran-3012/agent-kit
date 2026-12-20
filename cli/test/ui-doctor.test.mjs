import test from 'node:test';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { request } from 'node:http';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { run as init } from '../lib/commands/init.mjs';
import { startServer } from '../../ui/server.mjs';
import { createRunner } from '../../ui/runner.mjs';
import { installCommand } from '../../ui/api/doctor.mjs';
import { assert, git, makeKit, testEnv, tmpDir, trySymlink } from './helpers.mjs';

function call(app, target, { method = 'GET', body, headers = {}, onData } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: app.port, path: target, method,
      headers: { authorization: `Bearer ${app.token}`, 'content-type': 'application/json', ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (chunk) => { text += chunk; onData?.(chunk, res); });
      res.once('error', reject);
      res.once('end', () => resolve({ status: res.statusCode, headers: res.headers, text,
        body: res.headers['content-type']?.startsWith('application/json') ? JSON.parse(text) : undefined }));
    });
    req.once('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

async function fixture(t, script = "console.log('ok'); console.error('err')", suffix = '') {
  const project = tmpDir(t);
  const display = `"${process.execPath}" -e "${script}"${suffix}`;
  const check = { cmd: 'agent-kit-nonexistent-fixture-tool', args: [], pattern: '(\\d+)', min: '1' };
  const kit = makeKit(t, { files: { 'tools/tools.json': JSON.stringify({ schemaVersion: 1, tools: {
    'cli:fake': { check, install: { [process.platform]: display } },
    'cli:git': { check: { cmd: process.execPath, args: ['--version'], pattern: '(\\d+)', min: '1' } },
  } }) } });
  const env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  git(project, 'init', '-q');
  assert.equal((await init({ cwd: project, env, opts: { packs: 'core,extra' } })).status, 'ok');
  const app = await startServer({ roots: [project], env });
  t.after(() => app.close());
  const install = (overrides = {}) => call(app, '/api/doctor/install', { method: 'POST',
    body: { project, id: 'cli:fake', confirm: display, ...overrides } });
  return { project, display, app, install };
}

function events(text) {
  return text.trim().split('\n\n').map((block) => {
    const [event, data] = block.split('\n');
    return { event: event.slice(7), data: JSON.parse(data.slice(6)) };
  });
}

test('doctor exposes exact commands and refuses unconfirmed or unlisted installs', async (t) => {
  const { app, project, display, install } = await fixture(t, "require('fs').writeFileSync('marker', 'bad')");
  const result = await call(app, `/api/doctor?project=${encodeURIComponent(project)}`);
  assert.equal(result.status, 200);
  assert.equal(result.body.command, 'doctor');
  const tool = result.body.tools.find((tool) => tool.id === 'cli:fake');
  assert.deepEqual(tool.installCommand, { id: tool.id, display, cmd: process.execPath,
    args: ['-e', "require('fs').writeFileSync('marker', 'bad')"] });
  for (const confirm of [undefined, '', `${display} `]) {
    const rejected = await install({ confirm });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.body.error.code, 'confirm-mismatch');
  }
  for (const id of ['cli:git', 'unknown']) {
    const rejected = await install({ id });
    assert.equal(rejected.status, 403);
    assert.equal(rejected.body.error.code, 'not-allowed');
  }
  assert.equal(existsSync(join(project, 'marker')), false);
});

test('shell syntax is displayed but never runnable', async (t) => {
  const { app, project, display, install } = await fixture(t, "require('fs').writeFileSync('marker', 'bad')", ' ; echo bad');
  const result = await call(app, `/api/doctor?project=${encodeURIComponent(project)}`);
  assert.deepEqual(result.body.tools.find((tool) => tool.id === 'cli:fake').installCommand,
    { id: 'cli:fake', display, runnable: false, reason: 'shell-syntax' });
  const rejected = await install();
  assert.equal(rejected.status, 400);
  assert.equal(rejected.body.error.code, 'not-runnable');
  assert.equal(existsSync(join(project, 'marker')), false);
});

test('SSE follows output, closes at exit, replays to late subscribers, and blocks concurrent installs', async (t) => {
  const { app, install } = await fixture(t, "setTimeout(() => { console.log('ok'); console.error('err'); }, 800)");
  const started = await install();
  assert.equal(started.status, 200);
  assert.match(started.body.jobId, /^[a-f0-9-]{36}$/);
  const target = `/api/doctor/log/${started.body.jobId}`;
  await new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: app.port, path: target,
      headers: { authorization: `Bearer ${app.token}` } }, (res) => {
      assert.equal(res.statusCode, 200);
      res.destroy();
      resolve();
    });
    req.once('error', reject);
    req.end();
  });
  const stream = call(app, target);
  const duplicate = await install();
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'already-running');
  const result = await stream;
  assert.equal(result.status, 200);
  assert.match(result.headers['content-type'], /^text\/event-stream/);
  assert.equal(result.headers['cache-control'], 'no-store');
  assert.equal(result.headers['content-security-policy'], "default-src 'self'");
  const output = events(result.text);
  assert.ok(output.some((item) => item.event === 'data' && item.data.stream === 'stdout' && item.data.text.includes('ok')));
  assert.ok(output.some((item) => item.event === 'data' && item.data.stream === 'stderr' && item.data.text.includes('err')));
  assert.deepEqual(output.at(-1), { event: 'exit', data: { code: 0, signal: null } });
  assert.equal((await call(app, target)).text, result.text);
  assert.equal((await call(app, '/api/doctor/log/unknown')).status, 404);
});

test('all doctor routes require tokens and reject unsafe projects', async (t) => {
  const { app, project, display } = await fixture(t);
  for (const [target, method] of [[`/api/doctor?project=${encodeURIComponent(project)}`, 'GET'],
    ['/api/doctor/install', 'POST'], ['/api/doctor/log/unknown', 'GET']]) {
    for (const headers of [{ authorization: '' }, { authorization: 'Bearer invalid' },
      { host: 'evil.test' }, { origin: 'http://evil.test' }]) {
      assert.equal((await call(app, target, { method, headers, body: method === 'POST' ? { project, id: 'cli:fake', confirm: display } : undefined })).status, 403);
    }
  }
  const outside = tmpDir(t);
  const candidates = [outside, `${project}/../escape`];
  if (trySymlink(outside, join(project, 'alias'), t)) candidates.push(join(project, 'alias'));
  for (const candidate of candidates) {
    for (const result of [await call(app, `/api/doctor?project=${encodeURIComponent(candidate)}`),
      await call(app, '/api/doctor/install', { method: 'POST', body: { project: candidate, id: 'cli:fake', confirm: display } })]) {
      assert.equal(result.status, 400);
      assert.equal(result.body.error.code, 'path-escape');
    }
  }
});

function fakeChild() {
  return Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill() { this.killed = true; } });
}

test('runner uses shell false, unsubscribes, waits for close, and kills running children', () => {
  const children = [], calls = [];
  const runner = createRunner({ spawn: (...args) => { calls.push(args); const child = fakeChild(); children.push(child); return child; } });
  const jobId = runner.start({ id: 'cli:fake', cmd: 'fixture', args: ['quoted value'], cwd: '.', env: {} });
  assert.deepEqual(calls[0], ['fixture', ['quoted value'], { shell: false, cwd: '.', env: {}, windowsHide: true }]);
  const output = [];
  const unsubscribe = runner.subscribe(jobId, (event, data) => output.push({ event, data }));
  children[0].stdout.write('first');
  unsubscribe();
  children[0].stdout.write('second');
  assert.equal(output.length, 1);
  children[0].emit('exit', 0, null);
  assert.equal(runner.get(jobId).exit, null);
  children[0].emit('close', 0, null);
  const late = [];
  runner.subscribe(jobId, (event) => late.push(event));
  assert.deepEqual(late, ['data', 'data', 'exit']);
  runner.start({ id: 'cli:other', cmd: 'fixture', args: [], cwd: '.', env: {} });
  runner.stopAll();
  assert.equal(children[0].killed, undefined);
  assert.equal(children[1].killed, true);
});

test('runner caps output and finished jobs and handles spawn errors', () => {
  const children = [];
  const runner = createRunner({ spawn: () => { const child = fakeChild(); children.push(child); return child; } });
  const ids = [];
  for (let i = 0; i < 22; i += 1) {
    const id = runner.start({ id: `tool:${i}`, cmd: 'fixture', args: [], cwd: '.', env: {} });
    ids.push(id);
    children[i].stdout.write('x'.repeat(2 * 1024 * 1024));
    children[i].emit('close', 0, null);
  }
  assert.equal(runner.get(ids[0]), undefined);
  assert.equal(runner.get(ids[1]), undefined);
  let bytes = 0;
  runner.subscribe(ids.at(-1), (event, data) => { if (event === 'data') bytes += Buffer.byteLength(JSON.stringify(data)); });
  assert.ok(bytes <= 1024 * 1024);
  const id = runner.start({ id: 'broken', cmd: 'fixture', args: [], cwd: '.', env: {} });
  children.at(-1).emit('error', Object.assign(new Error('Unavailable'), { code: 'ENOENT' }));
  children.at(-1).emit('close', -2, null);
  const output = [];
  runner.subscribe(id, (event) => output.push(event));
  assert.deepEqual(output, ['data', 'exit']);
});


test('tokenizer preserves quoted arguments and rejects shell operators and malformed quotes', () => {
  const display = `node -e "console.log('ok'); console.log('$HOME | &')" '' prefix"two words"`;
  assert.deepEqual(installCommand('fixture', display), { id: 'fixture', display, cmd: 'node',
    args: ['-e', "console.log('ok'); console.log('$HOME | &')", '', 'prefixtwo words'] });
  assert.deepEqual(installCommand('fixture', "node 'two words'"), {
    id: 'fixture', display: "node 'two words'", cmd: 'node', args: ['two words'],
  });
  for (const char of ['|', '&', ';', '<', '>', '$', '`', '(', ')', '{', '}', '*', '?', '!', '\\', '\n', '\r', '\0']) {
    const command = `node ${char} other`;
    assert.deepEqual(installCommand('fixture', command), {
      id: 'fixture', display: command, runnable: false, reason: 'shell-syntax',
    });
  }
  for (const command of ['', '  ', "''", 'node "unfinished', "node 'unfinished"]) {
    assert.equal(installCommand('fixture', command).runnable, false);
  }
});
