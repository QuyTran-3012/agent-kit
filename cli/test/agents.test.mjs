import test from 'node:test';
import { assert, testEnv, tmpDir } from './helpers.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { probeAgent } from '../lib/agents.mjs';

const response = (status, stdout = '', stderr = '') => ({ status, stdout, stderr });

test('probe reports CLI and plugin states without exposing output', () => {
  for (const state of ['enabled', 'downloaded', 'disabled', 'no-permission', 'not-logged-in', 'missing', 'unknown']) {
    const run = (cmd, args) => args[0] === '--version' ? response(0, '2.1.332') : response(0, JSON.stringify([{ id: 'demo@market', state }]));
    assert.deepEqual(probeAgent('claude', { env: {}, run }).plugins, [{ id: 'demo@market', state }]);
  }
  const absent = probeAgent('claude', { env: {}, run: () => ({ error: { code: 'ENOENT' } }) });
  assert.equal(absent.cli.state, 'missing');
  assert.deepEqual(absent.plugins, []);
});

test('project disabled setting takes precedence over installed plugin', (t) => {
  const cwd = tmpDir(t), env = testEnv(t);
  mkdirSync(join(cwd, '.claude'));
  writeFileSync(join(cwd, '.claude/settings.json'), JSON.stringify({ enabledPlugins: { 'demo@market': false } }));
  const run = (cmd, args) => args[0] === '--version' ? response(0, '2.1.332') : response(0, JSON.stringify([{ id: 'demo@market', enabled: true }]));
  assert.equal(probeAgent('claude', { env, run, cwd }).plugins[0].state, 'disabled');
});
