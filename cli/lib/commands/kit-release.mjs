import { KitError, makeResult } from '../result.mjs';
import { release } from '../maintain/release.mjs';

export async function run({ cwd, env = process.env, args = [], dryRun = false }) {
  const result = makeResult('kit-release', { dryRun });
  try {
    const plan = release({ home: cwd, env, bump: args.length === 1 ? args[0] : undefined, dryRun });
    result.items = [{ version: plan.version, added: plan.added }];
    result.changes = plan.changes;
    result.todo.push({ code: 'release-review', message: `Review the diff, commit the release, then tag v${plan.version} on the verified commit.` });
    return result;
  } catch (error) {
    if (!(error instanceof KitError)) throw error;
    return { ...result, status: error.status, error: { code: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) } };
  }
}
