import { test } from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, git, makeKit, run, testEnv } from './helpers.mjs';
import { run as releaseCommand } from '../lib/commands/kit-release.mjs';

for (const [bump, expected] of [['minor', '0.2.0'], ['patch', '0.1.1']]) {
  test(`${bump} release updates version and changelog without creating a tag`, async (t) => {
    const kit = makeKit(t, { files: { 'CHANGELOG.md': '# Changelog\n\nExisting notes\n' } });
    const catalog = JSON.parse(readFileSync(join(kit.home, 'catalog.json'), 'utf8'));
    catalog.items.push({ id: 'skill:new-item' });
    kit.commit({ 'catalog.json': JSON.stringify(catalog) });
    const tags = git(kit.home, 'tag', '--list');
    const result = await run(['kit-release', bump, '--json'], { cwd: kit.home, env: testEnv(t, { NODE_TEST_CONTEXT: '' }) });
    assert.equal(result.code, 0, result.stderr || result.stdout);
    assert.equal(readFileSync(join(kit.home, 'VERSION'), 'utf8'), `${expected}\n`);
    const changelog = readFileSync(join(kit.home, 'CHANGELOG.md'), 'utf8');
    assert.match(changelog, new RegExp(`## ${expected.replaceAll('.', '\\.')} - \\d{4}-\\d{2}-\\d{2}`));
    assert.match(changelog, /skill:new-item/);
    assert.ok(changelog.indexOf('skill:new-item') < changelog.indexOf('Existing notes'));
    assert.equal(git(kit.home, 'tag', '--list'), tags);

  });
}

test('dirty tree is refused without writes', async (t) => {
  const kit = makeKit(t);
  writeFileSync(join(kit.home, 'extra'), 'dirty');
  const result = await run(['kit-release', 'patch', '--json'], { cwd: kit.home, env: testEnv(t, { NODE_TEST_CONTEXT: '' }) });
  assert.equal(result.code, 3);
  assert.equal((await releaseCommand({ cwd: kit.home, env: testEnv(t), args: ['patch'] })).error.code, 'kit-dirty');
  assert.equal(readFileSync(join(kit.home, 'VERSION'), 'utf8'), '0.1.0\n');
});

test('dry run, invalid arguments, prereleases, and missing tags', async (t) => {
  const kit = makeKit(t);
  git(kit.home, 'tag', '-d', 'v0.1.0');
  const env = testEnv(t, { NODE_TEST_CONTEXT: '' });
  const dry = await run(['kit-release', 'patch', '--dry-run', '--json'], { cwd: kit.home, env });
  assert.equal(dry.code, 0);
  assert.ok((await releaseCommand({ cwd: kit.home, env, args: ['patch'], dryRun: true })).todo.length);
  assert.equal(readFileSync(join(kit.home, 'VERSION'), 'utf8'), '0.1.0\n');
  assert.equal((await run(['kit-release', 'major', '--json'], { cwd: kit.home, env })).code, 1);
  kit.commit({ VERSION: '0.1.0-rc.1\n' });
  assert.equal((await run(['kit-release', 'patch', '--json'], { cwd: kit.home, env })).code, 1);
});

test('weekly workflow is opt-in and has read-only contents access', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/kit-check.yml', import.meta.url), 'utf8');
  for (const pattern of [/workflow_dispatch/, /schedule:/, /vars\.KIT_CHECK_ENABLED\s*==\s*'true'/, /issues:\s*write/, /contents:\s*read/, /kit-check --json/]) assert.match(workflow, pattern);
  assert.doesNotMatch(workflow, /git\s+(?:push|tag)\b|kit-sync|contents:\s*write/);
});
