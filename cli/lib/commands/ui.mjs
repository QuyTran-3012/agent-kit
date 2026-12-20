import { spawn } from 'node:child_process';
import path from 'node:path';
import { startServer } from '../../../ui/server.mjs';
import { KitError, makeResult } from '../result.mjs';

export async function start({ cwd = process.cwd(), env = process.env, opts = {} } = {}) {
  const value = opts.port ?? '0';
  if (!/^\d+$/.test(String(value)) || !Number.isInteger(Number(value)) || Number(value) > 65535) {
    throw new KitError('error', 'invalid-port', 'Port must be an integer from 0 to 65535');
  }
  const values = opts.root === undefined ? [cwd] : Array.isArray(opts.root) ? opts.root : [opts.root];
  return startServer({ port: Number(value), roots: values.map((root) => path.resolve(cwd, root)), env });
}

export async function run({ cwd, env = process.env, opts = {} }) {
  const app = await start({ cwd, env, opts });
  process.stdout.write(`${app.url}\n`);
  if (!opts['no-open'] && env.AGENT_KIT_TEST !== '1') {
    const [command, args] = process.platform === 'darwin' ? ['open', [app.url]]
      : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', app.url]] : ['xdg-open', [app.url]];
    try {
      const child = spawn(command, args, { env, stdio: 'ignore', detached: true });
      child.on('error', () => {});
      child.unref();
    } catch { /* Opening the browser is optional. */ }
  }
  await new Promise((resolve, reject) => {
    const stop = () => {
      process.removeListener('SIGINT', stop);
      process.removeListener('SIGTERM', stop);
      app.close().then(resolve, reject);
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  return makeResult('ui');
}
