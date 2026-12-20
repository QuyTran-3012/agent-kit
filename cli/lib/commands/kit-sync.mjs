import { KitError, makeResult } from '../result.mjs';
import { syncKit } from '../maintain/sync-plan.mjs';

function options(args, opts) {
  const ids = [], confirmGone = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--confirm-gone') {
      const id = args[++index];
      if (!id || id.startsWith('-')) throw new KitError('missing', 'confirmation-required', 'Provide an ID after --confirm-gone');
      confirmGone.push(id);
    } else if (arg.startsWith('--confirm-gone=')) confirmGone.push(arg.slice('--confirm-gone='.length));
    else if (arg.startsWith('-')) throw new KitError('missing', 'unexpected-argument', `Unexpected option: ${arg}`);
    else ids.push(arg);
  }
  if (typeof opts['confirm-gone'] === 'string') confirmGone.push(opts['confirm-gone']);
  // parseArgs treats an unknown flag as boolean and leaves its value positional.
  if (opts['confirm-gone'] === true) {
    const repeated = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
    if (repeated.length !== 1) throw new KitError('missing', 'confirmation-required', 'Select the confirmed ID explicitly too, or use --confirm-gone=ID');
    const id = repeated[0];
    ids.splice(ids.lastIndexOf(id), 1);
    confirmGone.push(id);
  }
  return { ids: [...new Set(ids)], confirmGone: [...new Set(confirmGone)] };
}

export async function run({ cwd, env = process.env, args = [], opts = {}, dryRun = false, fetch }) {
  const result = makeResult('kit-sync', { dryRun });
  try {
    const plan = await syncKit({ home: cwd, env, ...options(args, opts), dryRun, ...(fetch ? { fetch } : {}) });
    Object.assign(result, plan);
    if (plan.items.some((item) => item.status === 'conflict')) result.status = 'conflict';
    else if (plan.items.some((item) => item.status === 'needs-review')) result.status = 'missing';
    else if (plan.items.some((item) => ['network', 'forbidden-or-missing', 'rate-limited', 'moved'].includes(item.state))) result.status = 'missing';
    result.todo = plan.items.map((item) => ({ code: item.status, message: `${item.id}: ${item.state} (${item.status})` }));
    for (const change of plan.changes) if (change.diff) result.todo.push({ code: 'review-diff', message: change.diff });
    return result;
  } catch (error) {
    if (!(error instanceof KitError)) throw error;
    return { ...result, status: error.status, error: { code: error.code, message: error.message, details: error.details } };
  }
}
