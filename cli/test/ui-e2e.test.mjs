import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assert, git, testEnv, tmpDir } from './helpers.mjs';
import { hashContent } from '../lib/hash.mjs';
import { call, cliOk, fixture, query, repo, startChild, tree } from './helpers/ui-fixture.mjs';

for (const command of ['init', 'add', 'remove', 'update']) {
  test(`${command}: UI preview and applied file tree match the CLI`, { timeout: 30000 }, async (t) => {
    const { app, project, root, env, kit } = await fixture(t, { initialized: command !== 'init' });
    const twin = path.join(root, 'cli project');
    mkdirSync(twin); git(twin, 'init', '-q');
    const twinOptions = { cwd: twin, env };
    if (command !== 'init') await cliOk(['init', '--packs', 'core'], twinOptions);
    if (command === 'remove') {
      await cliOk(['add', 'skill:beta'], { cwd: project, env });
      await cliOk(['add', 'skill:beta'], twinOptions);
    }
    if (command === 'update') kit.commit({ VERSION: '0.2.0\n', 'skills/alpha/SKILL.md': '# Updated alpha\n' }, { tag: 'v0.2.0' });
    const selection = command === 'init' ? { packs: ['core'] } : ['add', 'remove'].includes(command) ? { ids: ['skill:beta'] } : {};
    const args = command === 'init' ? ['init', '--packs', 'core'] : [command, ...(selection.ids ?? [])];
    const before = tree(project);
    const preview = await call(app, `/api/${command}`, { method: 'POST', body: { project, ...selection, dryRun: true } });
    const expected = await cliOk([...args, '--dry-run'], { cwd: project, env });
    assert.equal(preview.status, 200, preview.text);
    assert.equal(preview.body.planId, expected.planId);
    assert.deepEqual(preview.body.changes, expected.changes);
    assert.ok(preview.body.changes.length, 'Fixture must exercise actual writes');
    assert.deepEqual(tree(project), before, 'Preview must not write');
    const applied = await call(app, `/api/${command}`, { method: 'POST', body: { project, ...selection, planId: preview.body.planId } });
    assert.equal(applied.status, 200, applied.text);
    assert.equal(applied.body.status, 'ok');
    const twinPreview = await cliOk([...args, '--dry-run'], twinOptions);
    assert.equal(twinPreview.planId, preview.body.planId);
    await cliOk([...args, '--plan', twinPreview.planId], twinOptions);
    assert.deepEqual(tree(project), tree(twin));
  });
}

test('a stale plan returns plan-changed without writing any files', async (t) => {
  const { app, project } = await fixture(t, { initialized: true });
  const preview = await call(app, '/api/add', { method: 'POST', body: { project, ids: ['skill:beta'], dryRun: true } });
  assert.equal(preview.status, 200, preview.text);
  writeFileSync(path.join(project, '.claude/skills/alpha/SKILL.md'), '# User edit\n');
  const before = tree(project);
  const result = await call(app, '/api/add', { method: 'POST', body: { project, ids: ['skill:beta'], planId: preview.body.planId } });
  assert.equal(result.status, 409, result.text);
  assert.equal(result.body.error.code, 'plan-changed');
  assert.deepEqual(tree(project), before);
});

test('SIGKILL during apply recovers to a complete old or new tree', {
  timeout: 60000, skip: process.platform === 'win32' ? 'Windows has no POSIX SIGKILL timing semantics' : false,
}, async (t) => {
  const { project, env } = await fixture(t, { initialized: true });
  const original = tree(project);
  await cliOk(['add', 'skill:beta'], { cwd: project, env });
  const updated = tree(project);
  await cliOk(['remove', 'skill:beta'], { cwd: project, env });
  assert.deepEqual(tree(project), original);
  for (const delay of [0, 2, 10]) {
    const app = await startChild(t, { cwd: project, env });
    const preview = await call(app, '/api/add', { method: 'POST', body: { project, ids: ['skill:beta'], dryRun: true } });
    assert.equal(preview.status, 200, preview.text);
    let kill;
    const sent = new Promise((resolve) => { kill = resolve; });
    // Attach rejection handling before killing the socket's server.
    const response = call(app, '/api/add', { method: 'POST',
      body: { project, ids: ['skill:beta'], planId: preview.body.planId }, onSent: kill }).catch((error) => error);
    await sent;
    await new Promise((resolve) => setTimeout(resolve, delay));
    await app.stop('SIGKILL');
    await response;
    await cliOk(['restore', '--offline'], { cwd: project, env });
    const actual = tree(project);
    assert.ok(JSON.stringify(actual) === JSON.stringify(original) || JSON.stringify(actual) === JSON.stringify(updated), `Partial tree after ${delay} ms`);
    const checked = await cliOk(['check', '--offline'], { cwd: project, env });
    assert.deepEqual(checked.items, [], 'Lock hashes must agree with every managed file');
    assert.equal(existsSync(path.join(project, '.agent-kit/txn')), false);
    if (JSON.stringify(actual) === JSON.stringify(updated)) await cliOk(['remove', 'skill:beta'], { cwd: project, env });
  }
});

test('killing before apply leaves the tree untouched; restore repairs an applied file', { timeout: 30000 }, async (t) => {
  const { project, env } = await fixture(t, { initialized: true });
  const original = tree(project);
  const app = await startChild(t, { cwd: project, env });
  await app.stop(process.platform === 'win32' ? 'SIGTERM' : 'SIGKILL');
  assert.deepEqual(tree(project), original);
  await assert.rejects(call(app, '/api/ping'), (error) => error.code === 'ECONNREFUSED');
  rmSync(path.join(project, '.claude/skills/alpha/SKILL.md'));
  await cliOk(['restore', '--offline', '--repair', 'skill:alpha'], { cwd: project, env });
  assert.deepEqual(tree(project), original);
});

test('list exposes all eight skill states and each has a UI label', async (t) => {
  const { app, project, env, kit } = await fixture(t);
  const catalog = JSON.parse(readFileSync(path.join(kit.home, 'catalog.json'), 'utf8'));
  const template = catalog.items.find((item) => item.id === 'skill:alpha');
  for (const name of ['installed', 'modified', 'stale', 'global', 'missing']) catalog.items.push({ ...template, id: `skill:${name}`, name });
  catalog.items.push({ id: 'platform:builtin', kind: 'platform', name: 'builtin', status: 'active', manager: 'platform', requires: [], source: {} });
  const sha = kit.commit({ 'catalog.json': JSON.stringify(catalog) });
  const items = {}, entries = [];
  for (const name of ['installed', 'modified', 'stale']) {
    writeFileSync(path.join(project, name), name === 'modified' ? 'edited' : name);
    items[`skill:${name}`] = { kind: 'skill', source: template.source, reasons: ['direct'] };
    entries.push({ id: `skill:${name}`, type: 'file', path: name, hash: hashContent(name) });
  }
  mkdirSync(path.join(project, '.agent-kit'));
  writeFileSync(path.join(project, '.agent-kit/lock.json'), JSON.stringify({ schemaVersion: 1, kit: { sha }, items, entries }));
  for (const [base, name] of [[env.HOME, 'global'], [project, 'personal']]) {
    const dir = path.join(base, '.claude/skills', name); mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'SKILL.md'), '# Fixture\n');
  }
  catalog.items.find((item) => item.id === 'skill:stale').source = { ...template.source, note: 'changed' };
  kit.commit({ VERSION: '0.2.0\n', 'catalog.json': JSON.stringify(catalog) }, { tag: 'v0.2.0' });
  const listed = await call(app, `/api/list?${query({ project })}`);
  assert.equal(listed.status, 200, listed.text);
  const states = { installed: 'skill:installed', modified: 'skill:modified', stale: 'skill:stale', global: 'skill:global',
    plugin: 'plugin:alpha', platform: 'platform:builtin', local: 'local:personal', 'not-installed': 'skill:missing' };
  const source = readFileSync(path.join(repo, 'ui/public/screens/skills.js'), 'utf8');
  const labels = source.match(/const labels\s*=\s*\{([^}]+)\}/)?.[1];
  assert.ok(labels, 'Skills screen has a label map');
  for (const [status, id] of Object.entries(states)) {
    assert.equal(listed.body.items.find((row) => row.id === id)?.status, status, id);
    const label = labels.match(new RegExp(`(?:'${status}'|\\b${status})\\s*:\\s*'([^']+)'`))?.[1];
    assert.ok(label?.trim(), `Missing Vietnamese UI label for ${status}`);
  }
});

test('clean checkout serves all browser modules without node_modules or a build', { timeout: 45000 }, async (t) => {
  const copy = tmpDir(t), env = testEnv(t);
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: repo, encoding: 'utf8' }).split('\0').filter(Boolean);
  for (const rel of tracked) {
    if (rel.split('/').some((part) => ['node_modules', '.git', '.delegate'].includes(part))) continue;
    const dest = path.join(copy, rel); mkdirSync(path.dirname(dest), { recursive: true });
    cpSync(path.join(repo, rel), dest, { recursive: true, dereference: false });
  }
  assert.equal(existsSync(path.join(copy, 'node_modules')), false);
  const app = await startChild(t, { cwd: copy, env, entry: path.join(copy, 'cli/agent-kit.mjs') });
  try {
    const publicDir = path.join(copy, 'ui/public');
    function visit(dir) {
      return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory()
        ? visit(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
    }
    const files = visit(publicDir).filter((file) => /\.(?:js|mjs|html|css)$/.test(file));
    for (const file of files) {
      const rel = path.relative(publicDir, file).split(path.sep).join('/');
      const response = await call(app, rel === 'index.html' ? '/' : `/${rel}`, { auth: false });
      assert.equal(response.status, 200, rel);
      const type = /\.(?:js|mjs)$/.test(file) ? 'javascript' : file.endsWith('.css') ? 'css' : 'html';
      assert.match(response.headers['content-type'], new RegExp(`^text/${type}(?:;|$)`), rel);
      assert.equal(response.text.includes(app.token), false, rel);
      const source = readFileSync(file, 'utf8');
      // Vendored Preact uses inert W3C namespace identifiers, not network URLs.
      if (!rel.startsWith('vendor/')) assert.doesNotMatch(source, /https?:\/\//, rel);
      assert.doesNotMatch(source, /\bstyle\s*=\s*["']/, rel);
      assert.doesNotMatch(source, /<script\b(?![^>]*\bsrc\s*=)/i, rel);
      if (!/\.(?:js|mjs)$/.test(file)) continue;
      execFileSync(process.execPath, ['--check', file], { stdio: ['ignore', 'pipe', 'pipe'] });
      for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["']([^"']+)["']/g)) {
        assert.match(match[1], /^\.{1,2}\//, `${rel}: bare or URL import ${match[1]}`);
        assert.ok(existsSync(path.resolve(path.dirname(file), match[1])), `${rel}: missing ${match[1]}`);
      }
      // The shell's dynamic import is a finite screen allowlist.
      if (rel === 'app.js') for (const name of ['projects', 'init', 'skills', 'update', 'doctor', 'view', 'catalog', 'machine']) {
        assert.ok(existsSync(path.join(publicDir, 'screens', `${name}.js`)), name);
      }
    }
    for (const rel of ['app.js', 'lib.js', 'vendor/preact.mjs', 'vendor/hooks.mjs', 'vendor/htm.mjs', 'style.css']) {
      assert.ok(files.includes(path.join(publicDir, rel)), rel);
    }
  } finally { await app.stop(); }
});
