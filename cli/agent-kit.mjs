import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { emit, exitCodeFor, KitError, makeResult } from './lib/result.mjs';

const laterCommands = {
  'self-update': 'v0.2.0',
  check: 'v0.2.0',
  diff: 'v0.2.0',
  update: 'v0.2.0',
  export: 'v0.2.0',
  ui: 'v0.4.0',
};
const commandsDir = new URL('./lib/commands/', import.meta.url);

function errorResult(command, error, dryRun) {
  const result = makeResult(command, { dryRun });
  result.status = error.status ?? 'error';
  result.error = {
    code: error.code ?? 'uncaught-error',
    message: error.message ?? 'Command failed.',
    ...(error.details === undefined ? {} : { details: error.details }),
  };
  return result;
}

export async function main(argv = process.argv.slice(2), {
  cwd = process.cwd(), env = process.env, stdout = process.stdout, stderr = process.stderr,
} = {}) {
  let command = argv[0] ?? '';
  let parsed;
  try {
    parsed = parseArgs({
      args: argv.map((arg, i) => (arg === '--version' && (argv[i + 1] === undefined || argv[i + 1].startsWith('-')) ? '--version=' : arg)),
      options: {
        json: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        plan: { type: 'string' },
        port: { type: 'string' },
        root: { type: 'string', multiple: true },
        'no-open': { type: 'boolean' },
        version: { type: 'string' },
      },
      allowPositionals: true,
      strict: false,
      tokens: true,
    });
    const { values, positionals } = parsed;
    command = values.version === '' && positionals.length === 0 ? '--version' : (positionals[0] ?? '');
    const json = Boolean(values.json);
    const dryRun = Boolean(values['dry-run']);

    if (command === '--version') {
      const version = (await readFile(new URL('../VERSION', import.meta.url), 'utf8')).trim();
      const result = { ...makeResult('--version'), version };
      emit(result, { json, stdout });
      return 0;
    }
    if (command === '__throw' && env.AGENT_KIT_TEST === '1') throw new Error('Test exception');

    if (laterCommands[command] && !existsSync(new URL(`${command}.mjs`, commandsDir))) {
      const error = new KitError('missing', 'not-yet-available', `This command will be available in ${laterCommands[command]}.`);
      const result = errorResult(command, error, dryRun);
      emit(result, { json, stdout });
      return exitCodeFor(result.status);
    }

    const knownCommands = new Set(readdirSync(commandsDir).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -4)));
    if (!knownCommands.has(command)) {
      const result = errorResult(command || 'agent-kit', new KitError('missing', 'unknown-command', `Unknown command: ${command || '(none)'}.`), dryRun);
      emit(result, { json, stdout });
      return exitCodeFor(result.status);
    }

    const args = positionals.slice(1);
    const { run } = await import(new URL(`./lib/commands/${command}.mjs`, import.meta.url).href);
    const result = await run({
      cwd, env, args, opts: values, json, dryRun,
      ...(values.plan === undefined ? {} : { planId: values.plan }),
    });
    emit(result, { json: json || command === 'export', stdout });
    return exitCodeFor(result.status);
  } catch (error) {
    const json = Boolean(parsed?.values?.json);
    const dryRun = Boolean(parsed?.values?.['dry-run']);
    const result = errorResult(command || 'agent-kit', error, dryRun);
    emit(result, { json, stdout });
    if (!json) stderr.write(`${error.stack ?? error}\n`);
    return 1;
  }
}

process.exitCode = await main();
