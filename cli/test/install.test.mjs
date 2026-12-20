import { execFile, spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile, lstat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';

const runFile = promisify(execFile);
const sh = process.platform === 'win32' ? test.skip : test;
const ps = process.platform === 'win32' ? test : test.skip;

async function command(file, args, options = {}) {
  if (options.input !== undefined) {
    const { input, ...rest } = options;
    return new Promise((resolve, reject) => {
      const child = spawn(file, args, { windowsHide: true, ...rest });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
      child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
      child.on('error', reject);
      child.on('close', (code) => code === 0 ? resolve({ stdout, stderr }) : reject(Object.assign(new Error(stderr || `Exit ${code}`), { code, stdout, stderr })));
      child.stdin.end(input);
    });
  }
  return runFile(file, args, { windowsHide: true, ...options });
}

async function makeKit(t, { version = '0.1.0', tag = 'v0.1.0' } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'agent-kit-install-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const kit = path.join(root, 'kit');
  await mkdir(path.join(kit, 'cli'), { recursive: true });
  await writeFile(path.join(kit, 'VERSION'), `${version}\n`);
  await writeFile(path.join(kit, 'cli', 'agent-kit.mjs'), `process.stdout.write(JSON.stringify({version:'${version}'}));\n`);
  await command('git', ['init', '-b', 'main', kit]);
  await command('git', ['-C', kit, 'config', 'user.name', 'Test']);
  await command('git', ['-C', kit, 'config', 'user.email', 'noreply@example.invalid']);
  await command('git', ['-C', kit, 'add', '.']);
  await command('git', ['-C', kit, 'commit', '-m', 'fixture']);
  await command('git', ['-C', kit, 'tag', tag]);
  return { root, kit };
}

async function emptyGitConfig(root) {
  const file = path.join(root, 'empty-git-config');
  await writeFile(file, '');
  return file;
}

async function snapshot(dir) {
  const result = {};
  async function walk(current, relative = '') {
    for (const name of (await readdir(current)).sort()) {
      const full = path.join(current, name);
      const key = path.posix.join(relative, name);
      const stat = await lstat(full);
      if (stat.isDirectory()) await walk(full, key);
      else result[key] = await readFile(full);
    }
  }
  await walk(dir);
  return result;
}

sh('curl-style install clones the tag and writes a working shim; rerun is safe', async (t) => {
  const { root, kit } = await makeKit(t);
  const home = path.join(root, 'home');
  await mkdir(home);
  const gitConfig = await emptyGitConfig(root);
  const env = { ...process.env, HOME: home, USERPROFILE: home, AGENT_KIT_REPO_URL: kit, GIT_CONFIG_GLOBAL: gitConfig };
  const script = await readFile(new URL('../../install.sh', import.meta.url));
  await command('bash', ['-s', '--', '--version', 'v0.1.0'], { input: script, env });
  assert.equal((await readFile(path.join(home, '.agent-kit', 'VERSION'), 'utf8')).trim(), '0.1.0');
  const shim = path.join(home, '.local', 'bin', 'agent-kit');
  const result = await command('bash', [shim], { env });
  assert.match(result.stdout, /"version":"0\.1\.0"/, `${result.stderr}\n${await readFile(shim, 'utf8')}`);
  const before = await Promise.all(['HEAD', 'refs'].map((part) => command('git', ['-C', path.join(home, '.agent-kit'), 'rev-parse', part === 'HEAD' ? 'HEAD' : 'refs/tags/v0.1.0']).then((r) => r.stdout)));
  await command('bash', ['-s', '--', '--version', 'v0.1.0'], { input: script, env });
  const after = await Promise.all(['HEAD', 'refs'].map((part) => command('git', ['-C', path.join(home, '.agent-kit'), 'rev-parse', part === 'HEAD' ? 'HEAD' : 'refs/tags/v0.1.0']).then((r) => r.stdout)));
  assert.deepEqual(after, before);
});

sh('existing dir with another origin is left untouched', async (t) => {
  const { root, kit } = await makeKit(t);
  const other = path.join(root, 'other');
  await command('git', ['clone', kit, other]);
  await command('git', ['-C', other, 'remote', 'set-url', 'origin', path.join(root, 'wrong-origin')]);
  const before = await snapshot(other);
  const env = { ...process.env, HOME: path.join(root, 'home'), AGENT_KIT_REPO_URL: kit, GIT_CONFIG_GLOBAL: await emptyGitConfig(root) };
  await mkdir(env.HOME);
  const script = await readFile(new URL('../../install.sh', import.meta.url));
  await assert.rejects(command('bash', ['-s', '--', '--version', 'v0.1.0', '--dir', other], { input: script, env }));
  assert.deepEqual(await snapshot(other), before);
});

sh('VERSION that does not match the tag stops the install', async (t) => {
  const { root, kit } = await makeKit(t, { version: '0.1.0', tag: 'v0.2.0' });
  const env = { ...process.env, HOME: path.join(root, 'home'), AGENT_KIT_REPO_URL: kit, GIT_CONFIG_GLOBAL: await emptyGitConfig(root) };
  await mkdir(env.HOME);
  const script = await readFile(new URL('../../install.sh', import.meta.url));
  await assert.rejects(command('bash', ['-s', '--', '--version', 'v0.2.0'], { input: script, env }));
  await assert.rejects(readFile(path.join(env.HOME, '.local', 'bin', 'agent-kit')));
});

ps('install.ps1 clones and writes agent-kit.cmd', async (t) => {
  const { root, kit } = await makeKit(t);
  const home = path.join(root, 'home');
  await mkdir(home);
  const env = { ...process.env, USERPROFILE: home, HOME: home, AGENT_KIT_REPO_URL: kit, GIT_CONFIG_GLOBAL: await emptyGitConfig(root) };
  await command('pwsh', ['-NoProfile', '-File', fileURLToPath(new URL('../../install.ps1', import.meta.url)), '-Version', 'v0.1.0'], { env });
  assert.match(await readFile(path.join(home, '.local', 'bin', 'agent-kit.cmd'), 'utf8'), /agent-kit\.mjs/);
});
