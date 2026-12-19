import { execFileSync } from 'node:child_process';
import fs, { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { ensureAgentsSkills, inspectAgentsSkills, removeAgentsLink } from '../lib/agents-link.mjs';
import { blockHash, parseBlocks, setBlock } from '../lib/blocks.mjs';
import { elementKey, elementState } from '../lib/elements.mjs';
import { hashContent } from '../lib/hash.mjs';
import { assert, tmpDir } from './helpers.mjs';

function setup(t) {
  const root = join(tmpDir(t), 'project with spaces');
  mkdirSync(join(root, '.claude', 'skills', 'alpha'), { recursive: true });
  writeFileSync(join(root, '.claude', 'skills', 'alpha', 'SKILL.md'), 'alpha\n');
  return root;
}

test('Windows link fallback tries junction and then copies when links fail', (t) => {
  const original = fs.symlinkSync;
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const attempts = [];
  Object.defineProperty(process, 'platform', { value: 'win32' });
  fs.symlinkSync = (target, dest, type) => { attempts.push(type); throw Object.assign(new Error('denied'), { code: 'EPERM' }); };
  syncBuiltinESMExports();
  t.after(() => { fs.symlinkSync = original; syncBuiltinESMExports(); Object.defineProperty(process, 'platform', platform); });
  const root = setup(t);
  assert.equal(ensureAgentsSkills(root, ['alpha']).mode, 'copy');
  assert.deepEqual(attempts, ['dir', 'junction']);
  assert.equal(readFileSync(join(root, '.agents', 'skills', 'alpha', 'SKILL.md'), 'utf8'), 'alpha\n');
});

test('junction fallback uses an absolute target and removing it preserves the source', (t) => {
  const original = fs.symlinkSync;
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const attempts = [];
  Object.defineProperty(process, 'platform', { value: 'win32' });
  fs.symlinkSync = (target, dest, type) => {
    attempts.push([target, type]);
    if (type === 'dir') throw Object.assign(new Error('denied'), { code: 'EPERM' });
    original(target, dest, platform.value === 'win32' ? 'junction' : 'dir');
  };
  syncBuiltinESMExports();
  t.after(() => { fs.symlinkSync = original; syncBuiltinESMExports(); Object.defineProperty(process, 'platform', platform); });
  const root = setup(t);
  assert.equal(ensureAgentsSkills(root, ['alpha']).mode, 'junction');
  assert.deepEqual(attempts.map((entry) => entry[1]), ['dir', 'junction']);
  assert.equal(attempts[1][0], join(root, '.claude', 'skills'));
  assert.equal(inspectAgentsSkills(root).state, 'link-ok');
  // Linux cannot remove a symlink with the Windows junction API.
  Object.defineProperty(process, 'platform', platform);
  removeAgentsLink(root);
  assert.equal(readFileSync(join(root, '.claude', 'skills', 'alpha', 'SKILL.md'), 'utf8'), 'alpha\n');
});

test('core.symlinks=false tracked text is retained in a path with spaces', (t) => {
  const root = setup(t);
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', '--local', 'core.symlinks', 'false');
  const blob = execFileSync('git', ['-C', root, 'hash-object', '-w', '--stdin'], { input: '../.claude/skills', encoding: 'utf8' }).trim();
  git('update-index', '--add', '--cacheinfo', `120000,${blob},.agents/skills`);
  git('checkout-index', '-f', '--', '.agents/skills');
  assert.equal(inspectAgentsSkills(root).state, 'tracked-text');
  assert.deepEqual(ensureAgentsSkills(root, ['alpha']).conflicts, ['.agents/skills']);
  assert.equal(readFileSync(join(root, '.agents', 'skills'), 'utf8'), '../.claude/skills');
});

test('CRLF blocks and elements retain the same managed hashes', () => {
  const lf = setBlock('', 'core', '1', 'one\ntwo\n');
  const crlf = lf.replace(/\n/g, '\r\n');
  assert.equal(blockHash(parseBlocks(lf).get('core').body), blockHash(parseBlocks(crlf).get('core').body));
  const line = elementKey({ format: 'line', value: 'managed' });
  const hash = hashContent('managed\n');
  assert.equal(elementState('other\r\nmanaged\r\n', line, hash), hash);
  const key = elementKey({ format: 'jsonkey', pointer: '/mcpServers', key: 'sample', value: { command: 'node' } });
  assert.equal(elementState('{\n  "mcpServers": { "sample": { "command": "node" } }\n}', key), elementState('{\r\n  "mcpServers": { "sample": { "command": "node" } }\r\n}', key));
});

test('CI exercises both Windows shells and local self-update', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(workflow, /install\.ps1/);
  assert.match(workflow, /Git Bash/);
  assert.match(workflow, /self-update/);
});
