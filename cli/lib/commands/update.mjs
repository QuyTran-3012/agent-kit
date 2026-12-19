import { executeChange } from '../change.mjs';
import { failure } from './add.mjs';
import { updatePlan } from './diff.mjs';

export async function run({ cwd, env = process.env, opts = {}, dryRun = false, planId }) {
  try {
    const plan = updatePlan({ cwd, env, opts });
    const result = executeChange({ root: cwd, plan, dryRun, planId, env });
    result.kit = { version: plan.kit.version, tag: plan.kit.tag, sha: plan.kit.sha };
    result.warnings.push(...(plan.updateWarnings ?? []));
    for (const change of result.changes) delete change.key;
    return result;
  } catch (error) { return failure('update', dryRun, error); }
}
