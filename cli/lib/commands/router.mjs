import { planChange } from '../change.mjs';
import { context, failure, finish } from './add.mjs';

export async function run({ cwd, env = process.env, dryRun = false, planId }) {
  try {
    const { lock, kit, catalog } = context({ cwd, env, dryRun });
    const plan = planChange({ root: cwd, kit, selection: lock.selection, mode: 'router', allowArchived: true, only: ['core:router'] });
    const result = finish({ cwd, env, dryRun, planId, plan, catalog });
    if (result.items.some((item) => item.id === 'core:router' && item.status === 'missing')) {
      result.todo.push({ code: 'router-missing', message: 'Run restore --repair core:router to restore the router.', command: 'restore --repair core:router' });
    }
    return result;
  } catch (error) { return failure('router', dryRun, error); }
}
