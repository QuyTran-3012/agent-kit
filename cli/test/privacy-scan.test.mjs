import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const scan = join(root, 'scripts/privacy-scan.mjs');

function tmpDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-kit-privacy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function git(repo, ...args) {
  execFileSync('git', ['-C', repo, ...args], { stdio: 'ignore' });
}

function run(repo, ...args) {
  return spawnSync(process.execPath, [scan, ...args], { cwd: repo, encoding: 'utf8' });
}

test('flags personal email, home path and Windows drive in staged lines; noreply passes', (t) => {
  const repo = tmpDir(t);
  git(repo, 'init', '-q');
  const lines = ['a' + '@' + 'gmail.com', '/ho' + 'me/alice/x', 'D' + ':\\' + 'data', 'x@users.noreply.github.com', '/home/<name>/ok'];
  writeFileSync(join(repo, 'f.md'), lines.join('\n') + '\n');
  git(repo, 'add', '.');
  const result = spawnSync(process.execPath, [scan, '--staged'], { cwd: repo, encoding: 'utf8', env: { ...process.env, PRIVACY_DEBUG: '1' } });
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'), ['f.md:1: email', 'f.md:2: home-path', 'f.md:3: windows-drive'], result.stderr);
  assert.doesNotMatch(result.stdout, /alice|gmail/);
});

test('private terms file catches a project name', (t) => {
  const repo = tmpDir(t);
  git(repo, 'init', '-q');
  writeFileSync(join(repo, 'notes.md'), 'Project SECRET-PROJ is here\n');
  const terms = join(tmpDir(t), 'terms.txt');
  writeFileSync(terms, 'secret-proj\n');
  git(repo, 'add', 'notes.md');
  const result = run(repo, '--all', '--terms', terms);
  assert.equal(result.status, 1);
  assert.equal(result.stdout.trim(), 'notes.md:1: private-term');
  assert.doesNotMatch(result.stdout, /secret-proj/i);
});

test('.privacy-allow suppresses a listed path and kind only', (t) => {
  const repo = tmpDir(t);
  git(repo, 'init', '-q');
  mkdirSync(join(repo, 'docs'));
  writeFileSync(join(repo, 'docs/example.md'), 'contact a@gmail.com and /home/alice/file\n');
  writeFileSync(join(repo, '.privacy-allow'), 'docs/example.md email\n');
  git(repo, 'add', '.');
  const result = run(repo, '--all');
  assert.equal(result.status, 1);
  assert.equal(result.stdout.trim(), 'docs/example.md:1: home-path');
});

test('the kit repo itself is clean', () => {
  const result = run(root, '--all');
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
