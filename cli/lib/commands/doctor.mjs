import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { inspectAgentsSkills } from '../agents-link.mjs';
import { loadCatalog } from '../catalog.mjs';
import { inspectGitHooks } from '../git-hooks.mjs';
import { openKit } from '../kit-source.mjs';
import { readLock } from '../lock.mjs';
import { kitHome, resolveInside } from '../paths.mjs';
import { KitError, makeResult } from '../result.mjs';
import { checkTool } from '../tools.mjs';
import { validateProject } from '../validate-project.mjs';

export async function run({ cwd, env = process.env, opts = {}, args = [], json = false, dryRun = false }) {
  const result = makeResult('doctor', { dryRun });
  try {
    const lock = readLock(cwd);
    if (!lock) throw new KitError('missing', 'lock-missing', 'Initialize the project before running doctor.');
    const kit = openKit({ home: kitHome(env), ref: lock.kit.sha }), catalog = loadCatalog(kit);
    const ids = new Set(['cli:git', 'cli:node', 'cli:jq', 'cli:gitleaks']);
    for (const id of Object.keys(lock.items)) {
      if (id.startsWith('cli:')) ids.add(id);
      for (const dep of catalog.items.get(id)?.requires ?? []) if (dep.startsWith('cli:')) ids.add(dep);
    }
    const check = (id) => catalog.tools.has(id) ? checkTool(id, catalog.tools.get(id), { env }) : { id, state: 'missing' };
    let tools = [...ids].sort().map(check);
    if (opts.install !== undefined) {
      const chosen = [...new Set([...(typeof opts.install === 'string' ? [opts.install] : []), ...args])];
      if (!chosen.length) throw new KitError('missing', 'install-required', 'Choose tools to install.');
      for (const id of chosen) {
        const tool = tools.find((item) => item.id === id);
        if (!tool || !['missing', 'too-old'].includes(tool.state) || !tool.install) throw new KitError('missing', 'not-missing', `Tool cannot be installed: ${id}`);
      }
      if (!dryRun) for (const id of chosen) {
        const tool = tools.find((item) => item.id === id);
        const installed = spawnSync(tool.install, { shell: true, stdio: json ? 'pipe' : 'inherit', env, cwd });
        if (installed.error || installed.status !== 0) throw new KitError('error', 'install-failed', `Installation failed: ${id}`);
      }
      tools = [...ids].sort().map(check);
    }
    const agents = ['claude', 'codex', 'agy'].map((id) => {
      const probe = spawnSync(id, ['--version'], { env, stdio: 'ignore', windowsHide: true });
      return { id, state: probe.error?.code === 'ENOENT' ? 'missing' : probe.status === 0 ? 'ok' : 'broken' };
    });
    const files = lock.entries.filter((entry) => entry.id === 'core:hooks' && entry.type === 'file').map((entry) => {
      let stat;
      try { stat = statSync(resolveInside(cwd, entry.path)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      return { path: entry.path, state: !stat?.isFile() ? 'missing' : process.platform !== 'win32' && !(stat.mode & 0o111) ? 'not-executable' : 'ok' };
    });
    const hooks = { files, git: inspectGitHooks(cwd) }, link = inspectAgentsSkills(cwd);
    for (const tool of tools.filter((item) => item.state !== 'ok')) {
      result.todo.push({ code: 'tool-' + tool.state, message: `${tool.id}: ${tool.state}${tool.install ? `; install: ${tool.install}` : ''}`, ...(tool.install ? { command: tool.install } : {}) });
    }
    result.tools = tools; result.agents = agents; result.hooks = hooks; result.link = link;
    result.items = validateProject({ root: cwd, kit });
    if (result.items.some((issue) => issue.code.startsWith('marker-'))) result.status = 'conflict';
    else if (tools.some((tool) => tool.state !== 'ok') || files.some((file) => file.state !== 'ok') || hooks.git.state !== 'installed' || ['absent', 'link-wrong', 'tracked-text'].includes(link.state) || result.items.some((issue) => issue.level === 'error')) result.status = 'missing';
  } catch (error) {
    if (!(error instanceof KitError)) throw error;
    result.status = error.status; result.error = { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) };
  }
  return result;
}
