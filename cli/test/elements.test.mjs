import test from 'node:test';
import assert from 'node:assert/strict';
import { elementKey, hasElement, addElement, removeElement } from '../lib/elements.mjs';
import { renderPath } from '../lib/render-path.mjs';
import { readFileSync } from 'node:fs';

const jsonKey = (pointer, value) => elementKey({ format: 'json', pointer, value });
const lineKey = (value) => elementKey({ format: 'line', value });

test('adds to settings.json keeping unknown keys, order, and indentation', () => {
  const src = '{\n    "model": "x",\n    "permissions": {\n        "allow": ["Bash(ls)"]\n    }\n}\n';
  const out = addElement(src, jsonKey('/permissions/deny', 'Read(./.env)'));
  assert.deepEqual(Object.keys(JSON.parse(out)), ['model', 'permissions']);
  assert.deepEqual(JSON.parse(out).permissions, { allow: ['Bash(ls)'], deny: ['Read(./.env)'] });
  assert.match(out, /\n    "model"/);
  assert.equal(addElement(out, jsonKey('/permissions/deny', 'Read(./.env)')), out);
});

test('removes only one matching JSON element using stable object equality', () => {
  const key = jsonKey('/hooks/PreToolUse', { b: 2, a: 1 });
  const src = '{"hooks":{"PreToolUse":["user",{"a":1,"b":2},{"b":2,"a":1}]}}';
  assert.equal(hasElement(src, key), true);
  assert.deepEqual(JSON.parse(removeElement(src, key)).hooks.PreToolUse, ['user', { b: 2, a: 1 }]);
});

test('broken JSON stops with line and column', () => {
  assert.throws(() => addElement('{\n  "a": ,\n}', jsonKey('/a', 'x')), (e) => e.code === 'invalid-json' && /line 2, column \d+/.test(e.message));
});

test('line elements match trailing whitespace and remove only one line', () => {
  const key = lineKey('.agent-kit/local.json');
  const src = 'user\r\n.agent-kit/local.json  \r\n.agent-kit/local.json\r\n';
  assert.equal(hasElement(src, key), true);
  assert.equal(addElement(src, key), src);
  assert.equal(removeElement(src, key), 'user\r\n.agent-kit/local.json\r\n');
  assert.equal(addElement('user', key), 'user\n.agent-kit/local.json\n');
});

test('CLAUDE.md imports are added once when already present elsewhere', () => {
  const key = lineKey('@AGENTS.md');
  const src = 'See @AGENTS.md for instructions.\n';
  assert.equal(hasElement(src, key), true);
  assert.equal(addElement(src, key), src);
});

test('creates intermediate objects and arrays and decodes JSON pointer escapes', () => {
  const key = jsonKey('/a~1b/0/~0key', 'x');
  const out = addElement('', key);
  assert.deepEqual(JSON.parse(out), { 'a/b': [{ '~key': ['x'] }] });
  assert.equal(hasElement(out, key), true);
});

test('render-path applies element actions without changing unrelated content', () => {
  const entry = { type: 'element', path: '.gitignore', key: lineKey('.agent-kit/txn/') };
  const actions = [{ op: 'create', entry }];
  const out = renderPath('.gitignore', 'user\n', actions).content;
  assert.equal(out, 'user\n.agent-kit/txn/\n');
  assert.equal(renderPath('.gitignore', out, [{ op: 'delete', entry }]).content, 'user\n');
});

test('permissions catalog contains the specified settings elements', () => {
  const catalog = JSON.parse(readFileSync(new URL('../../hooks/permissions.json', import.meta.url), 'utf8'));
  assert.equal(catalog.schemaVersion, 1);
  assert.ok(JSON.stringify(catalog).includes('Read(./.env.*)'));
  assert.ok(JSON.stringify(catalog).includes('Bash(git push *)'));
  assert.ok(JSON.stringify(catalog).includes('block-secrets-on-commit.sh'));
});
