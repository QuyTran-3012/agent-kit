import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { kitHome, resolveInside, stateHome, toPosix } from '../lib/paths.mjs';
import { assert, tmpDir, trySymlink } from './helpers.mjs';

test('resolveInside rejects absolute, dot-dot and escaping symlinks', (t) => {
  const root = tmpDir(t, 'root'); const outside = tmpDir(t, 'out');
  for (const bad of ['/etc/passwd', 'C:\\x', '../x', 'a/../../x', 'a\\..\\x']) {
    assert.throws(() => resolveInside(root, bad), { code: 'path-escape' });
  }
  mkdirSync(join(root, 'a'));
  if (!trySymlink(outside, join(root, 'a', 'link'), t)) return;
  assert.throws(() => resolveInside(root, 'a/link/file'), { code: 'path-escape' });
  assert.equal(resolveInside(root, 'a/b.md'), join(root, 'a', 'b.md'));
});

test('resolveInside permits internal symlinks and rejects dangling links', (t) => {
  const root = tmpDir(t, 'root');
  mkdirSync(join(root, 'inside'));
  if (!trySymlink(join(root, 'inside'), join(root, 'link'), t)) return;
  assert.equal(resolveInside(root, 'link/file'), join(root, 'link', 'file'));
  if (!trySymlink('missing', join(root, 'dangling'), t)) return;
  assert.throws(() => resolveInside(root, 'dangling/file'));
});

test('path helpers honor environment overrides', () => {
  assert.equal(toPosix('a\\b\\c'), 'a/b/c');
  assert.equal(kitHome({ AGENT_KIT_HOME: '/kit', HOME: '/base' }), '/kit');
  assert.equal(stateHome({ AGENT_KIT_STATE: '/state', HOME: '/base' }), '/state');
  assert.equal(kitHome({ HOME: '/base' }), join('/base', '.agent-kit'));
  assert.equal(stateHome({ HOME: '/base' }), join('/base', '.agent-kit-state'));
});
