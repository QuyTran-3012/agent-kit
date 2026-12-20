import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { KitError } from '../lib/result.mjs';
import { start } from '../lib/commands/ui.mjs';
import { startServer } from '../../ui/server.mjs';
import { guard, isSecretPath, normalizeRoots, resolveProject } from '../../ui/security.mjs';
import { assert, run, testEnv, tmpDir, trySymlink } from './helpers.mjs';

function call(app, target, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: app.port, path: target, method,
      headers: { authorization: `Bearer ${app.token}`, ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function fixture(t, options = {}) {
  const root = tmpDir(t);
  const staticDir = path.join(root, 'public');
  mkdirSync(staticDir);
  writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><title>Fixture</title>');
  const app = await startServer({ roots: [root], env: testEnv(t), staticDir, ...options });
  t.after(() => app.close());
  return { app, root, staticDir };
}

test('loopback server authenticates API requests and checks Host and Origin', async (t) => {
  const { app, root } = await fixture(t);
  assert.equal(app.server.address().address, '127.0.0.1');
  assert.equal(app.url, `http://127.0.0.1:${app.port}/#token=${app.token}`);
  for (const headers of [{ authorization: '' }, { authorization: 'Bearer wrong' },
    { host: 'evil.com' }, { origin: 'http://evil.com' }, { host: `localhost:${app.port + 1}` }]) {
    assert.equal((await call(app, '/api/ping', { headers })).status, 403);
  }
  for (const origin of [undefined, `http://127.0.0.1:${app.port}`, `http://localhost:${app.port}`]) {
    const res = await call(app, '/api/ping', { headers: origin ? { origin } : {} });
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(res.text), { status: 'ok', version: readFileSync(new URL('../../VERSION', import.meta.url), 'utf8').trim() });
    assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
  }
  assert.deepEqual(JSON.parse((await call(app, '/api/roots')).text), { roots: [root] });
  assert.equal(guard({ headers: { host: `127.0.0.1:${app.port}` }, url: '/api/ping' }, app), 403);
});

test('roots must exist, be directories, and are deduplicated', (t) => {
  const root = tmpDir(t);
  assert.throws(() => normalizeRoots([path.join(root, 'missing')]), (e) => e instanceof KitError && e.code === 'root-missing' && /exist|missing/i.test(e.message));
  const file = path.join(root, 'file');
  writeFileSync(file, 'x');
  assert.throws(() => normalizeRoots([file]), KitError);
  assert.deepEqual(normalizeRoots([root, path.join(root, '.')]), [root]);
});

test('symlink roots are rejected', (t) => {
  const root = tmpDir(t);
  const link = path.join(root, 'link');
  if (!trySymlink(root, link, t)) return;
  assert.throws(() => normalizeRoots([link]), (e) => e.code === 'root-symlink');
});

test('project resolution rejects traversal and paths outside roots', (t) => {
  const root = tmpDir(t), outside = tmpDir(t);
  mkdirSync(path.join(root, 'project'));
  assert.equal(resolveProject([root], path.join(root, 'project')), path.join(root, 'project'));
  assert.equal(resolveProject([root], root), root);
  for (const candidate of ['../../etc', outside, `${root}/../elsewhere`]) {
    assert.throws(() => resolveProject([root], candidate), (e) => e.code === 'path-escape');
  }
});

test('project resolution rejects symlink components even within a root', (t) => {
  const root = tmpDir(t), outside = tmpDir(t);
  if (!trySymlink(outside, path.join(root, 'escape'), t)) return;
  assert.throws(() => resolveProject([root], path.join(root, 'escape')), (e) => e.code === 'path-escape');
  if (!trySymlink(root, path.join(root, 'alias'), t)) return;
  assert.throws(() => resolveProject([root], path.join(root, 'alias')), (e) => e.code === 'path-escape');
});

test('secret paths cover credentials and account files', () => {
  for (const name of ['.env', '.env.local', 'project/.env.production', '.ssh/config', 'x/id_rsa.pub',
    'id_ed25519', 'cert.pem', 'private.key', '.gemini/settings.json', '.agy-profiles/accounts',
    'google_accounts.json', 'antigravity-oauth-token', '.npmrc', '.netrc',
    '.agent-kit-state/credentials.json', path.join(homedir(), '.claude/settings.json'),
    'project\\.ssh\\config']) assert.equal(isSecretPath(name), true, name);
  for (const name of ['index.html', 'environment.json', '.env-example', 'project/.claude/settings.json', 'project/settings.json']) {
    assert.equal(isSecretPath(name), false, name);
  }
});

test('static files require Host but no token and carry security headers', async (t) => {
  const { app, staticDir } = await fixture(t);
  const res = await call(app, '/', { headers: { authorization: '' } });
  assert.equal(res.status, 200);
  assert.match(res.text, /Fixture/);
  assert.equal(res.headers['content-security-policy'], "default-src 'self'");
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.match(res.headers['content-type'], /^text\/html/);
  assert.equal((await call(app, '/', { headers: { host: 'evil.com' } })).status, 403);
  writeFileSync(path.join(staticDir, '.env'), 'secret');
  for (const target of ['/..%2f..%2fpackage.json', '/%2e%2e/package.json', '/%5cpackage.json', '/%00', '/%zz', '/.env', '/missing']) {
    assert.equal((await call(app, target)).status, 404, target);
  }
});

test('API modules register parameter routes and safely map errors and JSON bodies', async (t) => {
  const apiDir = tmpDir(t);
  writeFileSync(path.join(apiDir, 'routes.mjs'), `
    import { KitError } from ${JSON.stringify(pathToFileURL(path.resolve('cli/lib/result.mjs')).href)};
    export function register(route, ctx) {
      route('POST', '/api/echo/:id', ({ params, query, body, roots, env, token }) =>
        ({ params, query: query.get('q'), body, context: roots === ctx.roots && env === ctx.env && token === ctx.token }));
      route('GET', '/api/conflict', () => { throw new KitError('conflict', 'changed', 'Changed'); });
      route('GET', '/api/missing', () => { throw new KitError('missing', 'gone', 'Gone'); });
      route('GET', '/api/crash', () => { throw new Error('private path and stack'); });
      route('GET', '/api/custom', () => ({ status: 201, body: { created: true } }));
      route('GET', '/api/stream', ({ res }) => { res.end('stream'); });
    }
  `);
  const { app } = await fixture(t, { apiDir });
  const echo = await call(app, '/api/echo/hello%20world?q=value', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"x":1}' });
  assert.equal(echo.status, 200);
  assert.deepEqual(JSON.parse(echo.text), { params: { id: 'hello world' }, query: 'value', body: { x: 1 }, context: true });
  const conflict = await call(app, '/api/conflict');
  assert.equal(conflict.status, 409);
  assert.deepEqual(JSON.parse(conflict.text), { status: 'conflict', error: { code: 'changed', message: 'Changed' } });
  assert.equal((await call(app, '/api/missing')).status, 404);
  const crash = await call(app, '/api/crash');
  assert.equal(crash.status, 500);
  assert.doesNotMatch(crash.text, /private|stack|\.mjs|at /);
  assert.equal((await call(app, '/api/custom')).status, 201);
  assert.equal((await call(app, '/api/stream')).text, 'stream');
  for (const [body, type] of [['{', 'application/json'], ['{}', 'text/plain']]) {
    assert.equal((await call(app, '/api/echo/id', { method: 'POST', headers: { 'content-type': type }, body })).status, 400);
  }
  const large = await call(app, '/api/echo/id', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify('x'.repeat(1024 * 1024)) });
  assert.ok([400, 413].includes(large.status));
  assert.equal((await call(app, '/api/unknown')).status, 404);
});

test('CLI start validates ports and resolves repeated roots relative to cwd', async (t) => {
  const cwd = tmpDir(t), env = testEnv(t);
  mkdirSync(path.join(cwd, 'one'));
  mkdirSync(path.join(cwd, 'two'));
  for (const port of ['-1', '65536', '1.5', 'abc', '', '1e2']) {
    await assert.rejects(start({ cwd, env, opts: { port } }), (e) => e.code === 'invalid-port');
  }
  const app = await start({ cwd, env, opts: { port: '0', root: ['one', 'two'], 'no-open': true } });
  t.after(() => app.close());
  assert.deepEqual(JSON.parse((await call(app, '/api/roots')).text), { roots: ['one', 'two'].map((name) => path.join(cwd, name)) });
  const result = await run(['ui', '--port', 'invalid', '--json'], { cwd, env });
  assert.equal(result.code, 1);
  assert.equal(result.json.error.code, 'invalid-port');
});


test('CLI prints its token URL, parses repeated roots, and closes on SIGTERM', { timeout: 10000 }, async (t) => {
  const cwd = tmpDir(t), env = testEnv(t);
  for (const name of ['one', 'two']) mkdirSync(path.join(cwd, name));
  const child = spawn(process.execPath, [fileURLToPath(new URL('../agent-kit.mjs', import.meta.url)),
    'ui', '--port', '0', '--root', 'one', '--root', 'two', '--no-open'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  let output = '';
  const url = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', () => reject(new Error('UI exited before printing its URL')));
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      output += chunk;
      if (output.includes('\n')) resolve(new URL(output.split('\n')[0]));
    });
  });
  const app = { port: Number(url.port), token: new URLSearchParams(url.hash.slice(1)).get('token') };
  assert.match(app.token, /^[a-f0-9]{48}$/);
  assert.deepEqual(JSON.parse((await call(app, '/api/roots')).text), { roots: ['one', 'two'].map((name) => path.join(cwd, name)) });
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  assert.deepEqual(await exited, [0, null]);
  await assert.rejects(call(app, '/api/ping'), (error) => error.code === 'ECONNREFUSED');
});
