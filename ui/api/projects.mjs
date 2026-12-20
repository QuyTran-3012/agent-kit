import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { readLock } from '../../cli/lib/lock.mjs';
import { KitError } from '../../cli/lib/result.mjs';
import { normalizeRoots, resolveProject } from '../security.mjs';
import { loadRoots, saveRoots } from '../projects-store.mjs';

export function register(route, ctx) {
  const persisted = loadRoots(ctx.env);
  ctx.roots.push(...persisted.filter((root) => !ctx.roots.includes(root)));
  function changeRoot(body, add) {
    if (typeof body?.path !== 'string' || !path.isAbsolute(body.path)) throw new KitError('error', 'root-invalid', 'Root must be an absolute path');
    const [root] = normalizeRoots([body.path]);
    const saved = loadRoots(ctx.env).filter((item) => item !== root);
    if (add) saved.push(root);
    saveRoots(ctx.env, saved);
    if (add && !ctx.roots.includes(root)) ctx.roots.push(root);
    if (!add) { const index = ctx.roots.indexOf(root); if (index !== -1) ctx.roots.splice(index, 1); }
    return { roots: ctx.roots };
  }
  route('POST', '/api/roots', ({ body }) => changeRoot(body, true));
  route('DELETE', '/api/roots', ({ body }) => changeRoot(body, false));
  route('GET', '/api/projects', () => {
    const projects = new Map();
    for (const root of ctx.roots) {
      let children;
      try { children = readdirSync(root, { withFileTypes: true }); } catch { continue; }
      for (const candidate of [root, ...children.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink()).map((entry) => path.join(root, entry.name))]) {
        try {
          resolveProject(ctx.roots, candidate);
          if (!existsSync(path.join(candidate, '.git')) && !existsSync(path.join(candidate, '.agent-kit/lock.json'))) continue;
          const lock = readLock(candidate);
          projects.set(candidate, { path: candidate, name: path.basename(candidate), state: lock ? 'initialized' : 'not-initialized',
            ...(lock ? { kitVersion: lock.kit?.version, selection: lock.selection } : {}) });
        } catch { /* Skip inaccessible or invalid projects. */ }
      }
    }
    return { projects: [...projects.values()].sort((a, b) => a.path.localeCompare(b.path)) };
  });
}
