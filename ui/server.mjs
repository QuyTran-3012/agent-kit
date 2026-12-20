import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { KitError } from '../cli/lib/result.mjs';
import { guard, isSecretPath, normalizeRoots, resolveProject } from './security.mjs';

const securityHeaders = {
  'Content-Security-Policy': "default-src 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8' };
const bodyLimit = 1024 * 1024;

async function readBody(req) {
  const chunks = [];
  let size = 0;
  await new Promise((resolve, reject) => {
    let oversized = false;
    req.on('data', (chunk) => {
      if (oversized) return;
      size += chunk.length;
      if (size > bodyLimit) {
        oversized = true;
        chunks.length = 0;
        reject(new KitError('error', 'body-too-large', 'Request body exceeds 1 MiB'));
      } else chunks.push(chunk);
    });
    req.once('end', resolve);
    req.once('error', reject);
    req.once('aborted', () => reject(new KitError('error', 'request-aborted', 'Request body was interrupted')));
  });
  if (!size) return undefined;
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new KitError('error', 'invalid-json', 'Request body must be JSON');
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {
    throw new KitError('error', 'invalid-json', 'Malformed JSON request body');
  }
}

export async function startServer({ port = 0, roots = [], token = randomBytes(24).toString('hex'),
  env = process.env, staticDir = fileURLToPath(new URL('./public/', import.meta.url)),
  apiDir = fileURLToPath(new URL('./api/', import.meta.url)) } = {}) {
  roots = normalizeRoots(roots);
  const routes = [];
  const route = (method, pathname, handler) => {
    routes.push({ method: method.toUpperCase(), parts: pathname.split('/'), handler });
  };
  const ctx = { roots, env, token };
  const version = (await readFile(new URL('../VERSION', import.meta.url), 'utf8')).trim();
  route('GET', '/api/ping', () => ({ status: 'ok', version }));
  route('GET', '/api/roots', () => ({ roots }));
  let modules;
  try { modules = await readdir(apiDir, { withFileTypes: true }); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    modules = [];
  }
  for (const entry of modules.filter((entry) => entry.isFile() && entry.name.endsWith('.mjs')).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    const api = await import(pathToFileURL(path.join(apiDir, entry.name)).href);
    if (typeof api.register === 'function') await api.register(route, ctx);
  }
  function send(res, status, body) {
    if (res.writableEnded) return;
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  }
  const server = createServer(async (req, res) => {
    for (const [name, value] of Object.entries(securityHeaders)) res.setHeader(name, value);
    try {
      const allowed = guard(req, { port: server.address().port, token });
      if (allowed !== 200) { send(res, allowed, { status: 'error', error: { code: allowed === 403 ? 'forbidden' : 'not-found', message: allowed === 403 ? 'Forbidden' : 'Not found' } }); return; }
      const rawPath = req.url.split('?')[0];
      let pathname;
      try { pathname = decodeURIComponent(rawPath); } catch { pathname = ''; }
      if (!pathname.startsWith('/') || pathname.includes('\\') || pathname.includes('\0') || pathname.split('/').includes('..')) {
        send(res, 404, { status: 'missing', error: { code: 'not-found', message: 'Not found' } }); return;
      }
      if (pathname.startsWith('/api/')) {
        const parts = pathname.split('/');
        for (const candidate of routes) {
          if (candidate.method !== req.method || candidate.parts.length !== parts.length) continue;
          const params = {};
          if (!candidate.parts.every((part, i) => {
            if (part.startsWith(':')) { params[part.slice(1)] = parts[i]; return true; }
            return part === parts[i];
          })) continue;
          const query = new URLSearchParams(req.url.includes('?') ? req.url.slice(req.url.indexOf('?') + 1) : '');
          const body = await readBody(req);
          const result = await candidate.handler({ params, query, body, req, res, ...ctx });
          if (result !== undefined) {
            const wrapped = Number.isInteger(result?.status) && Object.hasOwn(result, 'body');
            send(res, wrapped ? result.status : 200, wrapped ? result.body : result);
          }
          return;
        }
      } else if (req.method === 'GET') {
        const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
        if (!isSecretPath(rel)) {
          try {
            const file = resolveProject([path.resolve(staticDir)], path.resolve(staticDir, rel));
            if (!isSecretPath(file) && (await stat(file)).isFile()) {
              const content = await readFile(file);
              res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' });
              res.end(content);
              return;
            }
          } catch (error) {
            if (!(error instanceof KitError) && !['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
          }
        }
      }
      send(res, 404, { status: 'missing', error: { code: 'not-found', message: 'Not found' } });
    } catch (error) {
      if (res.headersSent) { res.destroy(); return; }
      const known = error instanceof KitError;
      send(res, known ? ({ error: 400, missing: 404, conflict: 409 }[error.status] ?? 400) : 500,
        { status: known ? error.status : 'error', error: { code: known ? error.code : 'internal-error', message: known ? error.message : 'Internal server error' } });
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
  });
  const actualPort = server.address().port;
  return { url: `http://127.0.0.1:${actualPort}/#token=${token}`, port: actualPort, token, server, route,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())) };
}
