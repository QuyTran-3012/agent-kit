import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { hashFile } from '../lib/hash.mjs';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export function tmpDir(t, prefix = 'agent-kit-') {
  const dir = mkdtempSync(resolve(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function testEnv(t, extra = {}) {
  const home = tmpDir(t, 'agent-kit-home-');
  return {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    AGENT_KIT_STATE: resolve(home, '.agent-kit-state'),
    AGENT_KIT_TEST: '1',
    ...extra,
  };
}

export async function run(args, { cwd = repoRoot, env = process.env, input } = {}) {
  return await new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../agent-kit.mjs', import.meta.url)), ...args], {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      let json;
      if (args.includes('--json') && stdout.trim()) {
        try {
          json = JSON.parse(stdout);
        } catch (error) {
          reject(error);
          return;
        }
      }
      resolveRun({ code, stdout, stderr, json });
    });
    child.stdin.end(input);
  });
}

export { assert };

export function trySymlink(target, linkPath, t) {
  try {
    symlinkSync(target, linkPath, 'dir');
    return true;
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.skip('Symlinks are not permitted');
    return false;
  }
}

export function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

export function snapshot(dir) {
  const result = {};
  function visit(abs, prefix = '') {
    for (const entry of readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const path = join(abs, entry.name);
      if (entry.isSymbolicLink()) result[rel] = `link:${readlinkSync(path)}`;
      else if (entry.isDirectory()) visit(path, rel);
      else if (entry.isFile()) result[rel] = hashFile(path);
    }
  }
  visit(dir);
  return result;
}

export function makeKit(t, opts = {}) {
  const home = tmpDir(t, 'agent-kit-fixture-');
  git(home, 'init', '-q');
  git(home, 'config', 'user.name', 'Fixture');
  git(home, 'config', 'user.email', 'fixture@example.noreply');
  for (const dir of ['rules', 'hooks', 'memory']) {
    if (existsSync(join(repoRoot, dir))) cpSync(join(repoRoot, dir), join(home, dir), { recursive: true });
  }
  const files = { 'VERSION': '0.1.0\n' };
  const items = [];
  for (const [name, status] of [['alpha', 'active'], ['beta', 'active'], ['gamma', 'pending'], ['delta', 'archived']]) {
    files[`skills/${name}/SKILL.md`] = `---\nname: ${name}\ndescription: Fixture skill\n---\n`;
    files[`skills/${name}/LICENSE`] = 'MIT License\n';
    files[`docs/skills/${name}.md`] = `# ${name}\n`;
    items.push({ id: `skill:${name}`, kind: 'skill', name, status, manager: 'kit', license: 'MIT', licenseFiles: ['LICENSE'], source: { type: 'local', modified: false, note: '' }, agents: ['claude', 'codex', 'antigravity'], requires: [], optional: [], provides: [], notices: [], when: 'Fixture skill' });
  }
  files['skills/beta/scripts/run.sh'] = '#!/bin/sh\n';
  for (const [kind, name] of [['plugin', 'alpha'], ['cli', 'git'], ['cli', 'fake']]) items.push({ id: `${kind}:${name}`, kind, name, status: 'active', manager: kind, source: { type: 'local', modified: false, note: '' }, agents: [], requires: [], optional: [], provides: [], notices: [], when: 'Fixture item' });
  files['catalog.json'] = JSON.stringify({ schemaVersion: 1, items }, null, 2) + '\n';
  files['packs.json'] = JSON.stringify({ schemaVersion: 1, packs: { core: { required: true, items: ['skill:alpha', 'cli:git'] }, extra: { items: ['skill:beta', 'cli:fake'], signals: ['package.json'] }, web: { items: ['skill:beta'] } } }, null, 2) + '\n';
  files['tools/tools.json'] = JSON.stringify({ schemaVersion: 1, tools: { 'cli:git': { command: 'git', args: ['--version'] }, 'cli:fake': { command: 'node', args: ['-e', "console.log('fake 1.2.3')"] } } }, null, 2) + '\n';
  function commit(changes, { tag } = {}) {
    for (const [rel, content] of Object.entries(changes)) {
      const path = join(home, rel);
      if (content === null) rmSync(path, { force: true, recursive: true });
      else { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, content); }
    }
    git(home, 'add', '-A');
    git(home, '-c', 'core.hooksPath=', 'commit', '-q', '--allow-empty', '-m', 'Fixture');
    const sha = git(home, 'rev-parse', 'HEAD');
    if (tag) git(home, 'tag', tag);
    return sha;
  }
  const sha = commit({ ...files, ...opts.files }, { tag: 'v0.1.0' });
  return { home, sha, commit };
}

export function agentFixture(name, file) {
  return readFileSync(new URL(`./fixtures/agents/${name}-${file}`, import.meta.url), 'utf8');
}

export function pluginKit(t) {
  const kit = makeKit(t);
  const catalog = JSON.parse(readFileSync(join(kit.home, 'catalog.json'), 'utf8'));
  const packs = JSON.parse(readFileSync(join(kit.home, 'packs.json'), 'utf8'));
  const plugin = catalog.items.find((item) => item.id === 'plugin:alpha');
  plugin.agents = ['claude'];
  plugin.install = { claude: { target: 'superpowers@claude-plugins-official', scope: 'project',
    command: 'claude plugin install superpowers@claude-plugins-official --scope project' } };
  packs.packs.core.items.push(plugin.id);
  kit.sha = kit.commit({ 'catalog.json': JSON.stringify(catalog), 'packs.json': JSON.stringify(packs) });
  return kit;
}

export function mockAgentRun(t, plugins = agentFixture('claude', 'plugin-list.json')) {
  const original = childProcess.spawnSync;
  const calls = [];
  const run = t.mock.method(childProcess, 'spawnSync', (command, args = [], options) => {
    calls.push({ command, args });
    assert.ok(!args.some((arg) => ['install', 'add', 'enable'].includes(arg)), 'Diagnostics must not install or enable plugins');
    if (['claude', 'codex', 'agy'].includes(command)) {
      return { status: 0, stdout: args[0] === '--version'
        ? agentFixture(command, 'version.txt') : command === 'claude' ? plugins : agentFixture(command, 'plugin-list.json') };
    }
    return original(command, args, options);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  return { run, calls };
}
