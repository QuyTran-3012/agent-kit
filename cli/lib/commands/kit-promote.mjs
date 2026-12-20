import { KitError, makeResult } from '../result.mjs';
import { promote } from '../maintain/promote.mjs';

export async function run({ cwd, env = process.env, args = [], opts = {}, dryRun = false }) {
  const result = makeResult('kit-promote', { dryRun });
  try {
    let from = typeof opts.from === 'string' ? opts.from : undefined;
    let list = Boolean(opts.list);
    const numbers = [];
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (arg.startsWith('from=')) from = arg.slice(5);
      else if (arg === '--from') from = args[++i];
      else if (arg === 'list' || arg === '--list') list = true;
      else numbers.push(arg);
    }
    if (opts.from === true && from === undefined) from = numbers.shift();
    const plan = promote({ home: cwd, from, numbers, list, dryRun, env });
    result.items = plan.items;
    result.changes = plan.changes;
    if (list || dryRun) result.todo = plan.items.map(({ number, text }) => ({ code: list ? 'lesson' : 'planned-lesson', message: `${number}. ${text}` }));
    return result;
  } catch (error) {
    if (!(error instanceof KitError)) throw error;
    return { ...result, status: error.status, error: { code: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) } };
  }
}
