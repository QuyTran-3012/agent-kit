import test from 'node:test';
import { agentFixture, assert, mockAgentRun, testEnv, tmpDir } from './helpers.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inspectAgentPlugins, probeAgent } from '../lib/agents.mjs';

const response = (status, stdout = '', stderr = '') => ({ status, stdout, stderr });

test('probe reports CLI and plugin states without exposing output', () => {
  for (const state of ['enabled', 'downloaded', 'disabled', 'no-permission', 'not-logged-in', 'missing', 'unknown']) {
    const run = (cmd, args) => args[0] === '--version' ? response(0, '2.1.332') : response(0, JSON.stringify([{ id: 'demo@market', state }]));
    assert.deepEqual(probeAgent('claude', { env: {}, run }).plugins, [{ id: 'demo@market', state }]);
  }
  for (const agent of ['claude', 'codex', 'antigravity']) {
    const absent = probeAgent(agent, { env: {}, run: () => ({ error: { code: 'ENOENT' } }) });
    assert.deepEqual(absent.cli, { state: 'missing', version: null });
    assert.deepEqual(absent.plugins, []);
  }
});

test('project disabled setting takes precedence over installed plugin', (t) => {
  const cwd = tmpDir(t), env = testEnv(t);
  mkdirSync(join(cwd, '.claude'));
  writeFileSync(join(cwd, '.claude/settings.json'), JSON.stringify({ enabledPlugins: { 'demo@market': false } }));
  const run = (cmd, args) => args[0] === '--version' ? response(0, '2.1.332') : response(0, JSON.stringify([{ id: 'demo@market', enabled: true }]));
  assert.equal(probeAgent('claude', { env, run, cwd }).plugins[0].state, 'disabled');
});

for (const [agent, command, version, expected] of [
  ['claude', 'claude', '2.1.332 (Claude Code)', [
    ...Array(2).fill({ id: 'superpowers@claude-plugins-official', state: 'disabled' }),
    ...['agents-md', 'easel', 'plugin-authoring', 'privacy'].map((name) => ({ id: `cc-plugin-${name}@builtin`, state: 'enabled' })),
  ]],
  ['codex', 'codex', 'codex-cli 0.171.0', ['documents', 'pdf', 'spreadsheets'].map((name) => ({ id: `${name}@openai-primary-runtime`, state: 'enabled' }))],
  ['antigravity', 'agy', '1.6.0', []],
]) {
  test(`probe reads ${command} version and plugin states from real fixtures`, (t) => {
    const calls = [];
    const result = probeAgent(agent, { cwd: tmpDir(t), env: {}, run: (cmd, args) => {
      calls.push([cmd, ...args]);
      return response(0, agentFixture(command, args[0] === '--version' ? 'version.txt' : 'plugin-list.json'));
    } });
    assert.deepEqual(result.cli, { state: 'enabled', version });
    assert.deepEqual(result.plugins, expected);
    assert.deepEqual(calls, [[command, '--version'], [command, 'plugin', 'list', '--json']]);
  });
}

for (const state of ['downloaded', 'no-permission', 'not-logged-in']) {
  test(`probe preserves fixture-derived ${state} plugin state`, (t) => {
    const [plugin] = JSON.parse(agentFixture('claude', 'plugin-list.json'));
    delete plugin.enabled;
    delete plugin.projectEnabled;
    if (state !== 'downloaded') plugin.state = state;
    const result = probeAgent('claude', { cwd: tmpDir(t), env: {}, run: (cmd, args) => response(0,
      args[0] === '--version' ? agentFixture('claude', 'version.txt') : JSON.stringify([plugin])) });
    assert.deepEqual(result.plugins, [{ id: plugin.id, state }]);
  });
}

test('unparseable fixture output reports a locked plugin as unknown without an install command', (t) => {
  const output = agentFixture('claude', 'plugin-list.json').slice(0, -2);
  const cwd = tmpDir(t), env = testEnv(t);
  const { run } = mockAgentRun(t, output);
  const result = probeAgent('claude', { cwd, env, run });
  assert.equal(result.cli.state, 'enabled');
  assert.deepEqual(result.plugins, []);
  const diagnostics = inspectAgentPlugins({ cwd, env,
    lock: { items: { 'plugin:alpha': {} } },
    catalog: { items: new Map([['plugin:alpha', { install: { claude: {
      target: 'superpowers@claude-plugins-official',
      command: 'claude plugin install superpowers@claude-plugins-official --scope project',
    } } }]]) },
  });
  assert.deepEqual(diagnostics.agents[0].plugins, [{ id: 'superpowers@claude-plugins-official', state: 'unknown' }]);
  assert.deepEqual(diagnostics.todo.map((entry) => entry.code), ['plugin-unknown']);
  assert.ok(diagnostics.todo.every((entry) => entry.command === undefined));
});
