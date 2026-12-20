import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { inspectAgentPlugins } from '../../cli/lib/agents.mjs';
import { loadCatalog } from '../../cli/lib/catalog.mjs';
import { detectSkills } from '../../cli/lib/detect.mjs';
import { openKit } from '../../cli/lib/kit-source.mjs';
import { latestStable } from '../../cli/lib/kit-tags.mjs';
import { readLock } from '../../cli/lib/lock.mjs';
import { kitHome } from '../../cli/lib/paths.mjs';
import { KitError } from '../../cli/lib/result.mjs';
import { checkTool } from '../../cli/lib/tools.mjs';
import { isSecretPath, resolveProject } from '../security.mjs';

export function register(route, ctx) {
  function kitCatalog() {
    const kit = openKit({ home: kitHome(ctx.env), ref: 'HEAD' });
    return { kit, catalog: loadCatalog(kit) };
  }
  route('GET', '/api/catalog', () => {
    const { kit, catalog } = kitCatalog();
    return { version: kit.version, packs: [...catalog.packs.values()].map(({ name, description, items }) => ({ name, description, items })),
      items: [...catalog.items.values()].map(({ id, kind, name, when, license, requires, status }) => ({ id, kind, name, when, license, requires, status })) };
  });
  route('GET', '/api/machine', () => {
    const { catalog } = kitCatalog();
    const home = ctx.env.HOME || ctx.env.USERPROFILE || homedir();
    const skills = detectSkills({ root: home, home }).filter((item) => item.scope === 'user');
    let plugins;
    try { plugins = inspectAgentPlugins({ cwd: home, env: ctx.env, catalog, lock: { items: {} }, offline: true }).agents; }
    catch { plugins = { state: 'unknown' }; }
    return { skills, plugins, tools: [...catalog.tools].map(([id, def]) => checkTool(id, def, { env: ctx.env })) };
  });
  route('GET', '/api/update-info', ({ query }) => {
    const project = resolveProject(ctx.roots, query.get('project'));
    const { kit } = kitCatalog();
    return { machineVersion: kit.version, latestStable: latestStable(kitHome(ctx.env)), lockedVersion: readLock(project)?.kit?.version ?? null };
  });
  route('GET', '/api/view', ({ query }) => {
    const project = resolveProject(ctx.roots, query.get('project'));
    const file = query.get('file');
    const forbidden = () => ({ status: 403, body: { status: 'error', error: { code: 'forbidden', message: 'Forbidden' } } });
    if (!file || path.isAbsolute(file) || file.includes('\\') || file.split('/').some((part) => part === '..' || part === '.') || isSecretPath(file)) return forbidden();
    const lock = readLock(project);
    if (!['.agent-kit/lock.json', '.agent-kit/ROUTER.md'].includes(file) && !lock?.entries?.some((entry) => entry.path === file)) return forbidden();
    const target = resolveProject(ctx.roots, path.join(project, file));
    if (isSecretPath(target)) return forbidden();
    try {
      const stat = statSync(target);
      if (!stat.isFile() || stat.size > 512 * 1024) throw new KitError('error', 'file-too-large', 'File is not readable or exceeds 512 KiB');
      return { file, content: readFileSync(target, 'utf8') };
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw new KitError('missing', 'file-not-found', 'File not found');
      throw error;
    }
  });
}
