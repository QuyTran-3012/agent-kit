import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { request } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../../ui/server.mjs';
import { hashContent } from '../../lib/hash.mjs';
import { assert, git, makeKit, run, testEnv, tmpDir } from '../helpers.mjs';

export const repo = fileURLToPath(new URL('../../../', import.meta.url));
export const cli = path.join(repo, 'cli/agent-kit.mjs');
export const query = (values) => new URLSearchParams(values).toString();

export function call(app, target, { method = 'GET', body, raw, headers = {}, auth = true, onSent } = {}) {
  const data = raw ?? (body === undefined ? undefined : JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: app.port, path: target, method,
      headers: { ...(auth ? { authorization: `Bearer ${app.token}` } : {}),
        ...(data === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) }), ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (chunk) => { text += chunk; });
      res.once('error', reject);
      res.once('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, text,
            body: res.headers['content-type']?.startsWith('application/json') ? JSON.parse(text) : undefined });
        } catch (error) { reject(error); }
      });
    });
    req.setTimeout(15000, () => req.destroy(new Error(`Request timed out: ${target}`)));
    req.once('error', reject);
    if (onSent) req.once('finish', onSent);
    req.end(data);
  });
}

export async function fixture(t, { files, initialized = false } = {}) {
  const kit = makeKit(t, { files });
  const root = tmpDir(t), project = path.join(root, 'project');
  mkdirSync(project);
  git(project, 'init', '-q');
  const env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  if (initialized) await cliOk(['init', '--packs', 'core'], { cwd: project, env });
  const app = await startServer({ roots: [root], env });
  t.after(() => app.close());
  return { kit, root, project, env, app };
}

export async function cliOk(args, options) {
  const result = await run([...args, '--json'], options);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return result.json;
}

// Include every project file, including local state; only Git internals are excluded.
// Junction targets are normalized relative to their link for Windows parity.
export function tree(root) {
  const rows = {};
  function visit(dir, prefix = '') {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!prefix && entry.name === '.git') continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const file = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        const target = readlinkSync(file);
        rows[rel] = `link:${path.relative(path.dirname(file), path.resolve(path.dirname(file), target)).split(path.sep).join('/')}`;
      } else if (entry.isDirectory()) visit(file, rel);
      else if (entry.isFile()) rows[rel] = hashContent(readFileSync(file));
    }
  }
  visit(root);
  return rows;
}

export async function startChild(t, { cwd, env, entry = cli }) {
  const child = spawn(process.execPath, [entry, 'ui', '--no-open', '--port', '0'], {
    cwd, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(child, 'close');
  // Register immediately so a failed startup still reaps the child before temp cleanup.
  async function stop(signal = 'SIGTERM') {
    if (child.exitCode === null && child.signalCode === null) child.kill(signal);
    await closed;
  }
  t.after(() => stop());
  let output = '', errors = '';
  child.stderr.setEncoding('utf8').on('data', (chunk) => { errors += chunk; });
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`UI startup timed out: ${errors}`)), 15000);
    const fail = (error) => { clearTimeout(timer); reject(error); };
    child.once('error', fail);
    child.once('exit', () => fail(new Error(`UI exited before startup: ${errors}`)));
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      output += chunk;
      if (!output.includes('\n')) return;
      clearTimeout(timer);
      try { resolve(new URL(output.split('\n')[0].trim())); } catch (error) { reject(error); }
    });
  });
  const token = new URLSearchParams(url.hash.slice(1)).get('token');
  assert.equal(url.hostname, '127.0.0.1');
  assert.match(token, /^[a-f0-9]{48}$/);
  return { child, stop, port: Number(url.port), token };
}
