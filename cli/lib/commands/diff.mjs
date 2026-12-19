import { planChange } from '../change.mjs';
import { projectTarget } from '../kit-state.mjs';
import { makeResult } from '../result.mjs';
import { failure } from './add.mjs';

export function updatePlan({ cwd, env, opts = {} }) {
  const { lock, kit } = projectTarget({ root: cwd, env, version: opts.version });
  return planChange({ root: cwd, kit, selection: lock.selection, mode: 'update', allowArchived: true });
}

export async function run({ cwd, env = process.env, opts = {} }) {
  try {
    const plan = updatePlan({ cwd, env, opts });
    const result = makeResult('diff');
    result.planId = plan.planId;
    result.kit = { version: plan.kit.version, tag: plan.kit.tag, sha: plan.kit.sha };
    result.warnings.push(...plan.kit.warnings, ...(plan.updateWarnings ?? []));
    const operations = { create: 'add', update: 'edit', delete: 'delete', conflict: 'conflict' };
    result.changes = plan.actions.map(({ op, entry, reason }) => ({
      op: operations[op] ?? 'keep', id: entry.id, path: entry.path, reason,
      // Element keys may contain configuration values; never expose them in a diff.
      type: entry.type,
    }));
    return result;
  } catch (error) { return failure('diff', false, error); }
}
