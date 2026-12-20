import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { readLocal, writeLocal } from './local-state.mjs';

function git(root, ...args) {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error && result.error.code !== 'ENOENT') throw result.error;
  return result;
}

export function inspectGitHooks(root) {
  const top = git(root, 'rev-parse', '--show-toplevel');
  if (top.status !== 0) return { state: 'no-git', gitRoot: null, current: null, reasons: [] };
  const gitRoot = realpathSync.native(top.stdout.trim());
  if (gitRoot !== realpathSync.native(root)) return { state: 'not-root', gitRoot, current: null, reasons: [] };

  const config = git(root, 'config', '--get', 'core.hooksPath');
  if (config.status !== 0 && config.status !== 1) throw new Error('Unable to read Git hooks configuration');
  const current = config.status === 0 ? config.stdout.trimEnd() : null;
  const reasons = [];
  if (current !== null && current !== '.githooks') reasons.push('core.hooksPath is already configured');
  const husky = join(root, '.husky');
  if (existsSync(husky) && statSync(husky).isDirectory()) reasons.push('A .husky directory exists');
  const hooks = git(root, 'rev-parse', '--git-path', 'hooks');
  if (hooks.status !== 0) throw new Error('Unable to inspect Git hooks directory');
  const hooksPath = hooks.stdout.trimEnd();
  const directory = isAbsolute(hooksPath) ? hooksPath : resolve(root, hooksPath);
  if (current !== '.githooks' && existsSync(directory) && readdirSync(directory, { withFileTypes: true }).some((entry) => !entry.isDirectory() && !entry.name.endsWith('.sample'))) {
    reasons.push('Existing Git hooks are present');
  }
  const state = reasons.length ? 'conflict' : current === '.githooks' ? 'installed' : 'ready';
  return { state, gitRoot, current, reasons };
}

export function enableHooksPath(root, { dryRun = false } = {}) {
  const inspection = inspectGitHooks(root);
  if (inspection.state === 'installed') return { changed: false };
  if (inspection.state !== 'ready') {
    const todos = {
      'no-git': ['git-missing', 'Initialize Git before activating hooks.'],
      'not-root': ['hooks-not-root', 'Activate hooks at the Git repository root.'],
      conflict: ['hooks-conflict', `Integrate the hooks manually: ${inspection.reasons.join('; ')}.`],
    };
    const [code, message] = todos[inspection.state];
    return { changed: false, todo: { code, message } };
  }
  if (!dryRun) {
    const local = readLocal(root);
    const result = git(root, 'config', '--local', 'core.hooksPath', '.githooks');
    if (result.status !== 0) throw new Error('Unable to configure Git hooks');
    local.git ??= {};
    local.git.hooksPath = { state: 'installed', previous: null };
    writeLocal(root, local, {});
  }
  return { changed: true };
}
