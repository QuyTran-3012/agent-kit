import { run as doctor } from '../../cli/lib/commands/doctor.mjs';
import { KitError, makeResult } from '../../cli/lib/result.mjs';
import { resolveProject } from '../security.mjs';
import { createRunner } from '../runner.mjs';

export function installCommand(id, display) {
  const rejected = { id, display, runnable: false, reason: 'shell-syntax' };
  const words = [];
  let quote = null, word = '', started = false;
  for (const char of display) {
    if (quote) {
      if (char === quote) quote = null;
      else word += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/[|&;<>$`(){}*?!\\\r\n\0]/.test(char)) {
      return rejected;
    } else if (/\s/.test(char)) {
      if (started) { words.push(word); word = ''; started = false; }
    } else {
      word += char;
      started = true;
    }
  }
  if (quote) return rejected;
  if (started) words.push(word);
  if (!words[0] || words.some((value) => value.includes('\0'))) return rejected;
  return { id, display, cmd: words[0], args: words.slice(1) };
}

async function inspect(roots, project, env) {
  const cwd = resolveProject(roots, project);
  const result = await doctor({ cwd, env, json: true, opts: {}, args: [] });
  for (const tool of result.tools ?? []) {
    if (['missing', 'too-old'].includes(tool.state) && typeof tool.install === 'string' && tool.install) {
      tool.installCommand = installCommand(tool.id, tool.install);
    }
  }
  return { cwd, result };
}

export function register(route, ctx) {
  const runner = createRunner();
  process.once('exit', () => runner.stopAll());

  route('GET', '/api/doctor', async ({ query }) => {
    return (await inspect(ctx.roots, query.get('project'), ctx.env)).result;
  });

  route('POST', '/api/doctor/install', async ({ body }) => {
    const { cwd, result } = await inspect(ctx.roots, body?.project, ctx.env);
    const command = result.tools?.find((tool) => tool.id === body?.id)?.installCommand;
    if (!command) return { status: 403, body: { ...makeResult('doctor'), status: 'error',
      error: { code: 'not-allowed', message: 'Tool is not in the current installable list' } } };
    if (body?.confirm !== command.display) throw new KitError('error', 'confirm-mismatch', 'Confirm the exact installation command');
    if (command.runnable === false) throw new KitError('error', 'not-runnable', 'Installation command contains unsupported shell syntax');
    return { jobId: runner.start({ id: command.id, cmd: command.cmd, args: command.args, cwd, env: ctx.env }) };
  });

  route('GET', '/api/doctor/log/:jobId', ({ params, res }) => {
    if (!runner.get(params.jobId)) throw new KitError('missing', 'job-not-found', 'Installation job not found');
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' });
    res.flushHeaders();
    let unsubscribe = () => {};
    const cleanup = () => unsubscribe();
    res.once('close', cleanup);
    unsubscribe = runner.subscribe(params.jobId, (event, data) => {
      if (res.destroyed || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      if (event === 'exit') res.end();
      else if (res.writableLength > 2 * 1024 * 1024) res.destroy();
    });
    if (res.destroyed || res.writableEnded) unsubscribe();
  });
}
