import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { inspectGitHooks, enableHooksPath } from '../lib/git-hooks.mjs';
import { readLocal, writeLocal } from '../lib/local-state.mjs';
import { assert, git, tmpDir } from './helpers.mjs';

test('no git returns a todo without creating files', (t) => {
  const root = tmpDir(t, 'no-git-');
  assert.equal(inspectGitHooks(root).state, 'no-git');
  assert.equal(enableHooksPath(root, {}).todo.code, 'git-missing');
  assert.equal(existsSync(join(root, '.git')), false);
  assert.equal(existsSync(join(root, '.agent-kit')), false);
});

test('subdirectory of a parent repo leaves the parent config untouched', (t) => {
  const parent = tmpDir(t, 'parent-'); git(parent, 'init', '-q');
  const before = readFileSync(join(parent, '.git', 'config'));
  const sub = join(parent, 'apps', 'web'); mkdirSync(sub, { recursive: true });
  assert.equal(inspectGitHooks(sub).state, 'not-root');
  assert.equal(enableHooksPath(sub, {}).todo.code, 'hooks-not-root');
  assert.deepEqual(readFileSync(join(parent, '.git', 'config')), before);
});

test('husky, existing hook or other hooksPath causes conflict', (t) => {
  for (const kind of ['husky', 'hook', 'path']) {
    const root = tmpDir(t, 'conflict-'); git(root, 'init', '-q');
    if (kind === 'husky') mkdirSync(join(root, '.husky'));
    if (kind === 'hook') writeFileSync(join(root, '.git', 'hooks', 'pre-commit'), 'existing');
    if (kind === 'path') git(root, 'config', '--local', 'core.hooksPath', 'custom-hooks');
    const before = readFileSync(join(root, '.git', 'config'));
    const inspection = inspectGitHooks(root);
    assert.equal(inspection.state, 'conflict', kind);
    assert.ok(inspection.reasons.length);
    const result = enableHooksPath(root, {});
    assert.equal(result.todo.code, 'hooks-conflict');
    assert.match(result.todo.message, /integrat/i);
    assert.deepEqual(readFileSync(join(root, '.git', 'config')), before);
  }
});

test('ready activates hooks once in a path with spaces', (t) => {
  const root = join(tmpDir(t, 'project-'), 'my app', 'dự án');
  mkdirSync(root, { recursive: true }); git(root, 'init', '-q');
  assert.equal(inspectGitHooks(root).state, 'ready');
  assert.deepEqual(enableHooksPath(root, {}), { changed: true });
  assert.equal(git(root, 'config', '--local', '--get', 'core.hooksPath'), '.githooks');
  assert.deepEqual(readLocal(root).git.hooksPath, { state: 'installed', previous: null });
  assert.equal(inspectGitHooks(root).state, 'installed');
  assert.equal(enableHooksPath(root, {}).changed, false);
});

test('dry-run changes neither configuration nor local state', (t) => {
  const root = tmpDir(t, 'dry-run-'); git(root, 'init', '-q');
  const before = git(root, 'config', '--local', '--list');
  enableHooksPath(root, { dryRun: true });
  assert.equal(git(root, 'config', '--local', '--list'), before);
  assert.equal(existsSync(join(root, '.agent-kit')), false);
});

test('local state defaults and stable persistence preserve other fields', (t) => {
  const root = tmpDir(t, 'local-');
  assert.equal(readLocal(root).schemaVersion, 1);
  const state = { schemaVersion: 1, links: { mode: 'copy', copies: { z: 'z', a: 'a' } }, git: {} };
  writeLocal(root, state, { dryRun: true });
  assert.equal(existsSync(join(root, '.agent-kit')), false);
  writeLocal(root, state, {});
  assert.deepEqual(readLocal(root), state);
  assert.ok(readFileSync(join(root, '.agent-kit', 'local.json'), 'utf8').indexOf('"a"') < readFileSync(join(root, '.agent-kit', 'local.json'), 'utf8').indexOf('"z"'));
});

test('own .githooks directory with files stays installed, not a conflict', (t) => {
  const root = tmpDir(t, 'project-');
  git(root, 'init', '-q');
  enableHooksPath(root, {});
  mkdirSync(join(root, '.githooks'), { recursive: true });
  writeFileSync(join(root, '.githooks', 'pre-commit'), '#!/bin/sh\n');
  assert.equal(inspectGitHooks(root).state, 'installed');
});
