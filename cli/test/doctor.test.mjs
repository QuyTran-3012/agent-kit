import test from 'node:test';
import { run as initProject } from '../lib/commands/init.mjs';
import { run as doctor } from '../lib/commands/doctor.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentFixture, assert, git, makeKit, mockAgentRun, pluginKit, run, testEnv, tmpDir } from './helpers.mjs';

test('doctor reports broken markers with a line', async (t) => {
  const kit = makeKit(t), cwd = tmpDir(t), env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  git(cwd, 'init', '-q');
  assert.equal((await run(['init', '--packs', 'core', '--json'], { cwd, env })).code, 0);
  const path = join(cwd, 'AGENTS.md');
  writeFileSync(path, readFileSync(path, 'utf8').replace(/<!-- agent-kit:end base -->/, ''));
  const result = await run(['doctor', '--json'], { cwd, env });
  assert.equal(result.code, 3, result.stdout);
  assert.ok(result.json.items.some((item) => item.code === 'marker-unclosed' && item.line > 0));
});

test('install runs only the selected missing tool command', async (t) => {
  const cwd = tmpDir(t), marker = join(cwd, 'installed');
  const command = `"${process.execPath}" -e "require('fs').writeFileSync(process.argv[1], 'installed')" "${marker}"`;
  const fake = { check: { cmd: 'no-such-tool-agent-kit', args: [], pattern: '(\\d+)', min: '1' }, install: { [process.platform]: command } };
  const gitTool = { check: { cmd: process.execPath, args: ['--version'], pattern: '(\\d+\\.\\d+\\.\\d+)', min: '1' } };
  const kit = makeKit(t, { files: { 'tools/tools.json': JSON.stringify({ schemaVersion: 1, tools: { 'cli:fake': fake, 'cli:git': gitTool } }) } });
  const env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  git(cwd, 'init', '-q');
  assert.equal((await run(['init', '--packs', 'core,extra', '--json'], { cwd, env })).code, 0);
  const before = await run(['doctor', '--json'], { cwd, env });
  assert.equal(before.code, 2);
  assert.equal(before.json.tools.find((tool) => tool.id === 'cli:fake').install, command);
  const installed = await run(['doctor', '--install', 'cli:fake', '--json'], { cwd, env });
  assert.equal(installed.code, 2, installed.stdout);
  assert.equal(readFileSync(marker, 'utf8'), 'installed');
  const rejected = await run(['doctor', '--install', 'cli:git', '--json'], { cwd, env });
  assert.equal(rejected.code, 2);
  assert.equal(rejected.json.error.code, 'not-missing');
});


test('doctor reports a user-disabled locked plugin without an enable command', async (t) => {
  const listed = JSON.parse(agentFixture('claude', 'plugin-list.json')).map((plugin) => ({ ...plugin, projectEnabled: true }));
  const { calls } = mockAgentRun(t, JSON.stringify(listed));
  const kit = pluginKit(t), cwd = tmpDir(t), env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  git(cwd, 'init', '-q');
  assert.equal((await initProject({ cwd, env, opts: { packs: 'core' } })).status, 'ok');
  const path = join(cwd, '.claude/settings.json');
  const settings = JSON.parse(readFileSync(path, 'utf8'));
  settings.enabledPlugins = { 'superpowers@claude-plugins-official': false };
  writeFileSync(path, JSON.stringify(settings));
  const before = readFileSync(path, 'utf8');
  const result = await doctor({ cwd, env });
  assert.equal(result.error, undefined);
  const plugins = result.agents.find((agent) => agent.agent === 'claude').plugins;
  assert.ok(plugins.some((plugin) => plugin.id === 'superpowers@claude-plugins-official'));
  assert.ok(plugins.filter((plugin) => plugin.id === 'superpowers@claude-plugins-official').every((plugin) => plugin.state === 'disabled'));
  assert.ok(!result.todo.some((entry) => /superpowers|\benable\b/.test(entry.command ?? '')));
  assert.equal(readFileSync(path, 'utf8'), before);
  assert.ok(!calls.some(({ args }) => args.some((arg) => ['install', 'add', 'enable'].includes(arg))));
});
