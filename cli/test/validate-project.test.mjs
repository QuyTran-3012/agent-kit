import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, git, makeKit, run, testEnv, tmpDir } from './helpers.mjs';

test('validate detects stale router and unknown lock item', async (t) => {
  const kit = makeKit(t), cwd = tmpDir(t), env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  git(cwd, 'init', '-q');
  assert.equal((await run(['init', '--packs', 'core', '--json'], { cwd, env })).code, 0);
  writeFileSync(join(cwd, '.agent-kit/ROUTER.md'), 'stale\n');
  const path = join(cwd, '.agent-kit/lock.json'), lock = JSON.parse(readFileSync(path));
  lock.items['skill:unknown'] = { kind: 'skill' };
  writeFileSync(path, JSON.stringify(lock));
  const result = await run(['validate', '--json'], { cwd, env });
  assert.equal(result.code, 3);
  assert.ok(result.json.items.some((item) => item.code === 'router-stale'));
  assert.ok(result.json.items.some((item) => item.code === 'lock-item-unknown'));
});
