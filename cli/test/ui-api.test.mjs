import { request } from 'node:http';
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { startServer } from '../../ui/server.mjs';
import { assert, git, makeKit, run, snapshot, testEnv, tmpDir, trySymlink } from './helpers.mjs';

function call(app, url, method = 'GET', body) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: app.port, path: url, method,
      headers: { authorization: `Bearer ${app.token}`, 'content-type': 'application/json', ...(body === undefined ? {} : { 'content-length': Buffer.byteLength(JSON.stringify(body)) }) } }, (res) => {
      let text = ''; res.setEncoding('utf8').on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
    });
    req.on('error', reject); req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const query = (values) => new URLSearchParams(values).toString();

test('project API previews and applies the CLI plan, and limits file access', async (t) => {
  const kit = makeKit(t), root = tmpDir(t), outside = tmpDir(t);
  const env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  const project = path.join(root, 'project'); mkdirSync(project); git(project, 'init', '-q');
  const app = await startServer({ roots: [root], env }); t.after(() => app.close());
  const projects = await call(app, '/api/projects');
  assert.equal(projects.body.projects.find((p) => p.path === project).state, 'not-initialized');
  const preview = await call(app, '/api/init', 'POST', { project, packs: ['core'], dryRun: true });
  const cli = await run(['init', '--packs', 'core', '--dry-run', '--json'], { cwd: project, env });
  assert.equal(preview.body.planId, cli.json.planId);
  assert.equal((await call(app, '/api/init', 'POST', { project, packs: ['core'] })).body.error.code, 'plan-required');
  assert.equal((await call(app, '/api/init', 'POST', { project, packs: ['core'], planId: 'stale' })).status, 409);
  assert.equal((await call(app, '/api/init', 'POST', { project, packs: ['core'], planId: preview.body.planId })).body.status, 'ok');
  const tree = snapshot(project);
  for (const name of readdirSync(project)) if (name !== '.git') rmSync(path.join(project, name), { recursive: true, force: true });
  const cliApply = await run(['init', '--packs', 'core', '--plan-id', preview.body.planId, '--json'], { cwd: project, env });
  assert.equal(cliApply.json.status, 'ok');
  const cliTree = snapshot(project);
  delete tree['.agent-kit/local.json']; delete cliTree['.agent-kit/local.json'];
  assert.deepEqual(cliTree, tree);
  assert.equal((await call(app, '/api/projects')).body.projects.find((p) => p.path === project).state, 'initialized');
  const list = await call(app, `/api/list?${query({ project })}`); assert.ok(list.body.items.length);
  const lock = JSON.parse(readFileSync(path.join(project, '.agent-kit/lock.json'), 'utf8'));
  const file = lock.entries.find((entry) => entry.path && !entry.path.includes('..')).path;
  assert.equal((await call(app, `/api/view?${query({ project, file })}`)).status, 200);
  for (const forbidden of ['.env', 'unmanaged.txt']) assert.equal((await call(app, `/api/view?${query({ project, file: forbidden })}`)).status, 403);
  for (const bad of [outside, `${root}/../elsewhere`]) assert.equal((await call(app, '/api/init', 'POST', { project: bad, dryRun: true })).body.error.code, 'path-escape');
  if (trySymlink(outside, path.join(root, 'link'), t)) assert.equal((await call(app, '/api/init', 'POST', { project: path.join(root, 'link'), dryRun: true })).body.error.code, 'path-escape');
  const catalog = (await call(app, '/api/catalog')).body; assert.ok(Array.isArray(catalog.packs) && Array.isArray(catalog.items));
  const machine = (await call(app, '/api/machine')).body; assert.ok(Array.isArray(machine.skills) && machine.plugins && Array.isArray(machine.tools));
});

test('roots are persisted and loaded by a new server', async (t) => {
  const root = tmpDir(t), other = tmpDir(t), env = testEnv(t);
  const app = await startServer({ roots: [root], env });
  assert.equal((await call(app, '/api/roots', 'POST', { path: other })).status, 200);
  assert.deepEqual(JSON.parse(readFileSync(path.join(env.AGENT_KIT_STATE, 'projects.json'), 'utf8')).roots, [other]);
  await app.close();
  const next = await startServer({ roots: [root], env }); t.after(() => next.close());
  assert.deepEqual((await call(next, '/api/roots')).body.roots, [root, other]);
  await call(next, '/api/roots', 'DELETE', { path: other });
  assert.deepEqual((await call(next, '/api/roots')).body.roots, [root]);
});
