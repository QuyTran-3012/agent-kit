import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, git, makeKit, run, testEnv, tmpDir } from './helpers.mjs';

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
