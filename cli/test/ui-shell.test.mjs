import { request } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { startServer } from '../../ui/server.mjs';
import { assert, testEnv } from './helpers.mjs';

const files = ['index.html', 'app.js', 'screens/projects.js', 'screens/init.js'];
const root = new URL('../../ui/public/', import.meta.url);
function get(app, file) {
  return new Promise((resolve, reject) => {
    request({ hostname: '127.0.0.1', port: app.port, path: `/${file}` }, (res) => {
      let body = ''; res.setEncoding('utf8').on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body }));
    }).on('error', reject).end();
  });
}
test('shell files are served and obey the static content contract', async (t) => {
  const app = await startServer({ env: testEnv(t) }); t.after(() => app.close());
  for (const file of files) {
    const response = await get(app, file);
    assert.equal(response.status, 200, file);
    assert.match(response.type, file.endsWith('.html') ? /^text\/html/ : /^text\/javascript/);
    assert.doesNotMatch(response.body, /https?:\/\//);
    assert.doesNotMatch(response.body, /\bstyle\s*=/i);
    if (file.endsWith('.html')) assert.doesNotMatch(response.body, /<script\b(?![^>]*\bsrc\s*=)/i);
    else {
      const filename = new URL(file, root);
      const check = spawnSync(process.execPath, ['--check', filename.pathname], { encoding: 'utf8' });
      assert.equal(check.status, 0, check.stderr);
      for (const match of response.body.matchAll(/(?:from\s*|import\s*\()\s*['"](\.[^'"]+)['"]/g)) {
        assert.ok(existsSync(new URL(match[1], filename)), `${file}: ${match[1]}`);
      }
    }
  }
  const index = readFileSync(new URL('index.html', root), 'utf8');
  assert.match(index, /src="\/app\.js"/); assert.match(index, /href="\/style\.css"/);
  const appSource = readFileSync(new URL('app.js', root), 'utf8');
  for (const screen of ['projects', 'init', 'skills', 'update', 'doctor', 'view', 'catalog', 'machine']) assert.match(appSource, new RegExp(`\\b${screen}\\b`));
});
