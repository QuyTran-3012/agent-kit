import test from 'node:test';
import { request } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../ui/server.mjs';
import { assert, testEnv, tmpDir } from './helpers.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../ui/public');
const files = ['screens/skills.js', 'screens/update.js', 'screens/doctor.js', 'screens/view.js', 'screens/catalog.js', 'screens/machine.js', 'style.css'];
function get(port, file) {
  return new Promise((resolveGet, reject) => {
    request({ hostname: '127.0.0.1', port, path: `/${file}` }, (res) => {
      res.resume(); res.on('end', () => resolveGet(res));
    }).on('error', reject).end();
  });
}
test('screens are served with safe static assets and valid imports', async (t) => {
  const app = await startServer({ roots: [tmpDir(t)], env: testEnv(t) });
  t.after(() => app.close());
  for (const file of files) {
    const res = await get(app.port, file);
    assert.equal(res.statusCode, 200, file);
    assert.match(res.headers['content-type'], file.endsWith('.css') ? /^text\/css/ : /(?:javascript)/);
    const source = readFileSync(resolve(root, file), 'utf8');
    assert.doesNotMatch(source, /https?:\/\//);
    assert.doesNotMatch(source, /style\s*=\s*["']/);
    if (file.endsWith('.js')) {
      execFileSync(process.execPath, ['--check', resolve(root, file)]);
      for (const match of source.matchAll(/(?:from\s*|import\s*\()\s*['"](\.[^'"]+)['"]/g)) assert.ok(existsSync(resolve(dirname(resolve(root, file)), match[1])), match[1]);
    }
  }
});
test('contract classes and screen capabilities are present', () => {
  const css = readFileSync(resolve(root, 'style.css'), 'utf8');
  for (const name of ['app', 'nav', 'page', 'card', 'table', 'btn', 'btn-primary', 'btn-danger', 'badge', 'badge-ok', 'badge-warn', 'badge-bad', 'badge-muted', 'row', 'stack', 'muted', 'error', 'mono', 'log']) assert.match(css, new RegExp(`\\.${name}(?![\\w-])`));
  const skills = readFileSync(resolve(root, 'screens/skills.js'), 'utf8');
  for (const status of ['installed', 'modified', 'stale', 'global', 'plugin', 'platform', 'local', 'not-installed', 'unsupported']) assert.ok(skills.includes(status), status);
  const doctor = readFileSync(resolve(root, 'screens/doctor.js'), 'utf8');
  assert.match(doctor, /confirm/); assert.match(doctor, /stream\s*\(/);
});
