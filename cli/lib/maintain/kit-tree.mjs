import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { kitHome } from '../paths.mjs';
import { KitError } from '../result.mjs';

export function assertCleanKitTree(home) {
  const git = (...args) => execFileSync('git', ['-C', home, ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024,
  });
  let status;
  try { status = git('status', '--porcelain', '--untracked-files=all'); } catch {
    throw new KitError('missing', 'kit-not-found', 'Open a kit development clone first');
  }
  if (status) throw new KitError('conflict', 'kit-dirty', 'Kit tree must be clean before maintenance', { files: status.trimEnd().split('\n') });
}

export function assertDevelopmentKit(home, env) {
  const root = execFileSync('git', ['-C', home, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  if (realpathSync(home) !== realpathSync(root)
      || !['catalog.json', 'packs.json', 'VERSION'].every((file) => existsSync(resolve(home, file)))) {
    throw new KitError('missing', 'not-kit-root', 'Run maintenance at the root of a kit development clone');
  }
  const installed = resolve(kitHome(env));
  if (resolve(home) === installed || (existsSync(installed) && realpathSync(home) === realpathSync(installed))) {
    throw new KitError('conflict', 'installed-kit', 'Use a separate development clone for kit maintenance');
  }
}
