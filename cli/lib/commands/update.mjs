import { executeChange, prepareChange } from '../change.mjs';
import { failure } from './add.mjs';
import { projectTarget } from '../kit-state.mjs';

export async function run({ cwd, env = process.env, opts = {}, dryRun = false, planId, fetch }) {
  try {
    const { lock, kit } = projectTarget({ root: cwd, env, version: opts.version });
    const plan = await prepareChange({ root: cwd, kit, selection: lock.selection, mode: 'update', allowArchived: true, fetch });
    const result = executeChange({ root: cwd, plan, dryRun, planId, env });
    result.kit = { version: plan.kit.version, tag: plan.kit.tag, sha: plan.kit.sha };
    result.warnings.push(...(plan.updateWarnings ?? []));
    for (const change of result.changes) delete change.key;
    return result;
  } catch (error) { return failure('update', dryRun, error); }
}
