import { test } from 'node:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assert, makeKit, tmpDir } from './helpers.mjs';
import { openKit, openKitWorktree } from '../lib/kit-source.mjs';

test('reads committed content, not working-tree edits', (t) => {
  const k = makeKit(t);
  writeFileSync(join(k.home, 'skills/alpha/SKILL.md'), 'dirty');
  const kit = openKit({ home: k.home });
  assert.equal(kit.sha, k.sha);
  assert.match(kit.readText('skills/alpha/SKILL.md'), /^---\nname: alpha/);
  assert.equal(kit.read('missing'), null);
});
test('tag is reported only when it matches VERSION and SHA', (t) => {
  const k = makeKit(t);
  assert.equal(openKit({ home: k.home }).tag, 'v0.1.0');
  k.commit({ 'README.md': 'x' });
  const kit = openKit({ home: k.home });
  assert.equal(kit.tag, null);
  assert.ok(kit.warnings.some((w) => /untagged/.test(w)));
});
test('list returns sorted POSIX paths of a committed dir', (t) => {
  const kit = openKit({ home: makeKit(t).home });
  assert.deepEqual(kit.list('skills/beta'), ['skills/beta/LICENSE', 'skills/beta/SKILL.md', 'skills/beta/scripts/run.sh']);
});
test('missing home or non-git dir exits missing', (t) => {
  assert.throws(() => openKit({ home: tmpDir(t, 'empty') }), { code: 'kit-not-found', status: 'missing' });
});
test('hasCommit is false for an unknown SHA', (t) => {
  assert.equal(openKit({ home: makeKit(t).home }).hasCommit('0'.repeat(40)), false);
});
test('worktree reads current files and lists recursively', (t) => {
  const k = makeKit(t);
  writeFileSync(join(k.home, 'skills/alpha/SKILL.md'), 'dirty');
  const kit = openKitWorktree(k.home);
  assert.equal(kit.sha, null);
  assert.equal(kit.tag, null);
  assert.equal(kit.readText('skills/alpha/SKILL.md'), 'dirty');
  assert.equal(kit.read('missing'), null);
  assert.deepEqual(kit.list('skills/beta'), ['skills/beta/LICENSE', 'skills/beta/SKILL.md', 'skills/beta/scripts/run.sh']);
});
test('explicit ref remains pinned after another commit', (t) => {
  const k = makeKit(t);
  k.commit({ 'VERSION': '0.2.0\n' });
  assert.equal(openKit({ home: k.home, ref: k.sha }).version, '0.1.0');
});
