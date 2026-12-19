import { lstatSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { KitError } from './result.mjs';

export function toPosix(p) {
  return p.replaceAll('\\', '/');
}

export function resolveInside(root, rel) {
  const parts = toPosix(rel).split('/');
  const escape = () => new KitError('error', 'path-escape', 'Path escapes the allowed root');
  if (path.isAbsolute(rel) || path.win32.isAbsolute(rel) || parts.includes('..')) throw escape();
  const base = path.resolve(root);
  const realRoot = realpathSync.native(base);
  let current = base;
  for (const part of parts) {
    if (!part || part === '.') continue;
    current = path.join(current, part);
    try {
      lstatSync(current);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    const real = realpathSync.native(current);
    const relative = path.relative(realRoot, real);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw escape();
  }
  return path.join(base, ...parts);
}

export function kitHome(env = process.env) {
  return env.AGENT_KIT_HOME || path.join(env.HOME || env.USERPROFILE || homedir(), '.agent-kit');
}

export function stateHome(env = process.env) {
  return env.AGENT_KIT_STATE || path.join(env.HOME || env.USERPROFILE || homedir(), '.agent-kit-state');
}
