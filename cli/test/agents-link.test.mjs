import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ensureAgentsSkills, inspectAgentsSkills, previewAgentsSkills, removeAgentsLink } from '../lib/agents-link.mjs';
import { readLocal } from '../lib/local-state.mjs';
import { assert, git, tmpDir } from './helpers.mjs';

function setup(t) {
  const root = tmpDir(t, 'agents-link-');
  mkdirSync(join(root, '.claude', 'skills', 'alpha'), { recursive: true });
  writeFileSync(join(root, '.claude', 'skills', 'alpha', 'SKILL.md'), 'alpha\n');
  return root;
}

test('absent creates a relative link or fallback to the skills', (t) => {
  const root = setup(t);
  assert.deepEqual(previewAgentsSkills(root, ['alpha']), { state: 'absent', ignoreLines: ['.agents/skills'] });
  const result = ensureAgentsSkills(root, ['alpha'], {});
  assert.deepEqual(result.ignoreLines, ['.agents/skills']);
  assert.deepEqual(readdirSync(join(root, '.agents', 'skills')), ['alpha']);
  assert.equal(readLocal(root).links.mode, result.mode);
});

test('copy records hashes and keeps a hand-edited copy', (t) => {
  const root = setup(t);
  ensureAgentsSkills(root, ['alpha'], { modes: ['copy'] });
  assert.ok(readLocal(root).links.copies.alpha);
  const copy = join(root, '.agents', 'skills', 'alpha', 'SKILL.md');
  writeFileSync(copy, 'edited\n');
  assert.equal(inspectAgentsSkills(root).state, 'copy');
  assert.deepEqual(ensureAgentsSkills(root, ['alpha'], { modes: ['copy'] }).kept, ['alpha']);
  assert.equal(readFileSync(copy, 'utf8'), 'edited\n');
});

test('user directory preserves its own skill and gets per-skill links', (t) => {
  const root = setup(t);
  const mine = join(root, '.agents', 'skills', 'mine', 'SKILL.md');
  mkdirSync(join(root, '.agents', 'skills', 'mine'), { recursive: true });
  writeFileSync(mine, 'mine\n');
  const preview = previewAgentsSkills(root, ['alpha']);
  const result = ensureAgentsSkills(root, ['alpha'], {});
  assert.deepEqual(result.ignoreLines, ['.agents/skills/alpha']);
  assert.deepEqual(result.ignoreLines, preview.ignoreLines);
  assert.equal(readFileSync(mine, 'utf8'), 'mine\n');
  assert.equal(readFileSync(join(root, '.agents', 'skills', 'alpha', 'SKILL.md'), 'utf8'), 'alpha\n');
});

test('tracked symlink checked out as text is never replaced', (t) => {
  const root = setup(t); git(root, 'init', '-q');
  const blobFile = join(root, 'blob'); writeFileSync(blobFile, '../.claude/skills');
  const blob = git(root, 'hash-object', '-w', blobFile);
  git(root, 'update-index', '--add', '--cacheinfo', `120000,${blob},.agents/skills`);
  mkdirSync(join(root, '.agents'));
  const file = join(root, '.agents', 'skills'); writeFileSync(file, '../.claude/skills');
  assert.equal(inspectAgentsSkills(root).state, 'tracked-text');
  assert.ok(ensureAgentsSkills(root, ['alpha'], {}).conflicts.length);
  assert.equal(readFileSync(file, 'utf8'), '../.claude/skills');
});

test('removing the link leaves the target intact', (t) => {
  const root = setup(t);
  ensureAgentsSkills(root, ['alpha'], { modes: ['symlink'] });
  removeAgentsLink(root);
  assert.equal(existsSync(join(root, '.claude', 'skills', 'alpha', 'SKILL.md')), true);
});


test('dry run makes no changes and copy refresh respects its recorded hash', (t) => {
  const root = setup(t);
  const before = previewAgentsSkills(root, ['alpha']);
  assert.deepEqual(ensureAgentsSkills(root, ['alpha'], { modes: ['copy'], dryRun: true }).ignoreLines, before.ignoreLines);
  assert.equal(existsSync(join(root, '.agents')), false);
  ensureAgentsSkills(root, ['alpha'], { modes: ['copy'] });
  writeFileSync(join(root, '.claude', 'skills', 'alpha', 'SKILL.md'), 'updated\n');
  ensureAgentsSkills(root, ['alpha'], { modes: ['copy'] });
  assert.equal(readFileSync(join(root, '.agents', 'skills', 'alpha', 'SKILL.md'), 'utf8'), 'updated\n');
});

test('a conflicting user skill is preserved', (t) => {
  const root = setup(t);
  mkdirSync(join(root, '.agents', 'skills', 'alpha'), { recursive: true });
  writeFileSync(join(root, '.agents', 'skills', 'alpha', 'SKILL.md'), 'user\n');
  assert.deepEqual(ensureAgentsSkills(root, ['alpha'], {}).conflicts, ['alpha']);
  assert.equal(readFileSync(join(root, '.agents', 'skills', 'alpha', 'SKILL.md'), 'utf8'), 'user\n');
});
