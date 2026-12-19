import { resolve } from 'node:path';
import { openKit, openKitWorktree } from '../kit-source.mjs';
import { makeResult } from '../result.mjs';
import { validateKit } from '../validate-kit.mjs';
import { validateProject } from '../validate-project.mjs';
import { readLock } from '../lock.mjs';
import { kitHome } from '../paths.mjs';
import { KitError } from '../result.mjs';

export async function run({ cwd, args, opts, dryRun, env = process.env }) {
  const result = makeResult('validate', { dryRun });
  const dir = typeof opts.kit === 'string' ? opts.kit : opts.kit ? args[0] : undefined;
  if (dir) {
    result.items = validateKit(openKitWorktree(resolve(cwd, dir)));
    if (result.items.some((issue) => issue.level === 'error')) result.status = 'conflict';
  } else {
    try {
      const lock = readLock(cwd);
      if (!lock) throw new KitError('missing', 'not-a-project', 'Not an agent-kit project.');
      const kit = openKit({ home: kitHome(env), ref: lock.kit.sha });
      result.items = validateProject({ root: cwd, kit });
      if (result.items.some((issue) => issue.level === 'error')) result.status = 'conflict';
    } catch (error) {
      if (!(error instanceof KitError)) throw error;
      result.status = error.status;
      result.error = { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) };
    }
  }
  return result;
}
