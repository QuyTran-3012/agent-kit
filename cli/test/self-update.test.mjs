import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { assert, git, makeKit, testEnv } from './helpers.mjs';
import { latestStable, resolveTarget } from '../lib/kit-tags.mjs';
import { run } from '../lib/commands/self-update.mjs';

function fixture(t) {
  const kit = makeKit(t);
  kit.commit({ VERSION: '0.2.0\n' }, { tag: 'v0.2.0' });
  kit.commit({ VERSION: '0.3.0-rc.1\n' }, { tag: 'v0.3.0-rc.1' });
  git(kit.home, 'checkout', '-q', '--detach', 'v0.1.0');
  return kit;
}

test('stable tags exclude prereleases and resolve explicit versions', (t) => {
  const kit = fixture(t);
  assert.equal(latestStable(kit.home), 'v0.2.0');
  assert.equal(resolveTarget(kit.home, '0.2.0').tag, 'v0.2.0');
  assert.throws(() => resolveTarget(kit.home, '0.3.0-rc.1'), { code: 'prerelease-not-allowed' });
});

test('dirty and untagged checkouts are conflicts without changing HEAD', async (t) => {
  const kit = fixture(t);
  const env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  const head = git(kit.home, 'rev-parse', 'HEAD');
  writeFileSync(join(kit.home, 'VERSION'), 'edited\n');
  let result = await run({ env, opts: {}, dryRun: true });
  assert.equal(result.status, 'conflict');
  assert.equal(result.error.code, 'kit-dirty');
  assert.ok(result.error.details.command);
  git(kit.home, 'checkout', '--', 'VERSION');
  kit.commit({ VERSION: 'untagged\n' });
  const untagged = git(kit.home, 'rev-parse', 'HEAD');
  result = await run({ env, opts: {}, dryRun: true });
  assert.equal(result.status, 'conflict');
  assert.equal(result.error.code, 'kit-not-on-tag');
  assert.notEqual(untagged, head);
  assert.equal(git(kit.home, 'rev-parse', 'HEAD'), untagged);
});

test('dry run uses local tags without checkout and offline fetch preserves HEAD', async (t) => {
  const kit = fixture(t);
  const env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  const head = git(kit.home, 'rev-parse', 'HEAD');
  let result = await run({ env, opts: {}, dryRun: true });
  assert.equal(result.status, 'ok');
  assert.equal(git(kit.home, 'rev-parse', 'HEAD'), head);
  result = await run({ env, opts: {} });
  assert.equal(result.status, 'missing');
  assert.equal(result.error.details.reason, 'offline');
  assert.equal(git(kit.home, 'rev-parse', 'HEAD'), head);
});

test('target metadata and plan changes are checked before checkout', async (t) => {
  const kit = fixture(t);
  const env = testEnv(t, { AGENT_KIT_HOME: kit.home });
  const head = git(kit.home, 'rev-parse', 'HEAD');
  kit.commit({ VERSION: 'wrong\n' }, { tag: 'v0.4.0' });
  git(kit.home, 'checkout', '-q', '--detach', 'v0.1.0');
  let result = await run({ env, opts: {}, dryRun: true });
  assert.equal(result.error.code, 'version-mismatch');
  kit.commit({ VERSION: '0.5.0\n', 'catalog.json': JSON.stringify({ cli: { minVersion: '999.0.0' } }) }, { tag: 'v0.5.0' });
  git(kit.home, 'checkout', '-q', '--detach', 'v0.1.0');
  result = await run({ env, opts: {}, dryRun: true });
  assert.equal(result.error.code, 'cli-too-old');
  assert.match(result.error.details.command, /v0\.5\.0/);
  result = await run({ env, opts: { version: '0.2.0' }, dryRun: true, planId: 'stale' });
  assert.equal(result.error.code, 'plan-changed');
  assert.equal(git(kit.home, 'rev-parse', 'HEAD'), head);
});
