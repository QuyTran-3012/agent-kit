import { timingSafeEqual } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { resolveInside, toPosix } from '../cli/lib/paths.mjs';
import { KitError } from '../cli/lib/result.mjs';

export function guard({ headers, url }, { port, token }) {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!hosts.includes(headers.host)) return 403;
  let pathname;
  try { pathname = decodeURIComponent(url.split('?')[0]); } catch { return 404; }
  if (pathname.startsWith('/api/')) {
    if (headers.origin !== undefined && !hosts.map((host) => `http://${host}`).includes(headers.origin)) return 403;
    const actual = Buffer.from(typeof headers.authorization === 'string' ? headers.authorization : '');
    const expected = Buffer.from(`Bearer ${token}`);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return 403;
  }
  return 200;
}

export function normalizeRoots(list) {
  const roots = list.map((root) => {
    const absolute = path.resolve(root);
    let stat;
    try { stat = lstatSync(absolute); } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes(error.code)) throw new KitError('error', 'root-missing', 'Allowed root does not exist');
      throw error;
    }
    if (stat.isSymbolicLink()) throw new KitError('error', 'root-symlink', 'Allowed root must not be a symlink or junction');
    if (!stat.isDirectory()) throw new KitError('error', 'root-not-directory', 'Allowed root must be a directory');
    return realpathSync.native(absolute);
  });
  return [...new Set(roots)];
}

export function resolveProject(roots, absolutePath) {
  const escape = () => new KitError('error', 'path-escape', 'Path escapes the allowed roots or contains a symlink');
  if (typeof absolutePath !== 'string' || !path.isAbsolute(absolutePath)
      || toPosix(absolutePath).split('/').includes('..') || absolutePath.includes('\0')) throw escape();
  for (const root of roots) {
    const realRoot = realpathSync.native(root);
    const rel = path.relative(realRoot, absolutePath);
    if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) continue;
    const resolved = resolveInside(realRoot, rel);
    let current = realRoot;
    for (const part of rel.split(path.sep).filter(Boolean)) {
      current = path.join(current, part);
      try {
        if (lstatSync(current).isSymbolicLink()) throw escape();
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    return resolved;
  }
  throw escape();
}

export function isSecretPath(relOrAbs) {
  const normalized = toPosix(relOrAbs);
  const parts = normalized.split('/').filter(Boolean);
  if (parts.some((part) => ['.ssh', '.gemini', '.agy-profiles', '.agent-kit-state'].includes(part))) return true;
  if (parts.some((part) => /^\.env(?:\.|$)|^id_rsa|^id_ed25519|\.(?:pem|key)$/i.test(part)
      || ['google_accounts.json', 'antigravity-oauth-token', '.npmrc', '.netrc', '.credentials.json'].includes(part))) return true;
  return path.isAbsolute(relOrAbs) && path.resolve(relOrAbs) === path.join(homedir(), '.claude', 'settings.json');
}
