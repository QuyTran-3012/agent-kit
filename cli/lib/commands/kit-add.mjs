import { KitError, makeResult } from '../result.mjs';
import { kitAdd } from '../maintain/add-plan.mjs';
import { addItemToKit } from '../maintain/catalog-write.mjs';

function options(args, opts) {
  const values = {}, positional = [];
  const pending = Object.keys(opts).filter((key) => ['pack', 'when', 'agents'].includes(key) && opts[key] === true);
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const pair = /^(?:--)?(pack|when|agents)=(.*)$/s.exec(arg);
    if (pair) values[pair[1]] = pair[2];
    else if (/^--(?:pack|when|agents)$/.test(arg)) values[arg.slice(2)] = args[++index];
    else positional.push(arg);
  }
  const input = positional.shift();
  for (const key of pending) values[key] ??= positional.shift();
  for (const key of ['pack', 'when', 'agents']) if (typeof opts[key] === 'string') values[key] = opts[key];
  if (positional.length) throw new KitError('missing', 'unexpected-argument', 'Unexpected argument; use pack=, when= and agents= values');
  return { input, ...values };
}

export async function run({ cwd, env = process.env, args = [], opts = {}, dryRun = false }) {
  const result = makeResult('kit-add', { dryRun });
  try {
    const values = options(args, opts);
    const plan = await kitAdd({ home: cwd, ...values, agents: typeof values.agents === 'string' ? values.agents.split(',').map((agent) => agent.trim()).filter(Boolean) : ['claude', 'codex', 'antigravity'], env });
    result.changes = addItemToKit(cwd, plan, { dryRun });
    result.items = [plan.item];
    if (dryRun) result.todo = result.changes.map(({ path }) => ({ code: 'planned-write', message: `Would write ${path}` }));
    // Keep the displayed plan JSON-safe and avoid embedding copied source content.
    result.plan = { item: plan.item, pack: plan.pack, files: plan.files.map(({ path }) => path), changes: plan.changes };
    if (plan.item.status === 'pending') result.warnings.push('Source or license requires verification; the item was kept outside packs');
    return result;
  } catch (error) {
    if (!(error instanceof KitError)) throw error;
    return { ...result, status: error.status, error: { code: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) } };
  }
}
