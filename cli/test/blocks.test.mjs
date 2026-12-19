import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBlocks, setBlock, removeBlock, blockHash } from '../lib/blocks.mjs';
import { hashContent } from '../lib/hash.mjs';
import { renderPath } from '../lib/render-path.mjs';

test('setBlock appends once and replaces in place, leaving user text byte-identical', () => {
  const user = '# Mine\n\nkeep me\n';
  const once = setBlock(user, 'base', '0.1.0', 'rule A\n');
  assert.ok(once.startsWith(user));
  assert.equal(setBlock(once, 'base', '0.1.0', 'rule A\n'), once);
  const twice = setBlock(once, 'base', '0.1.1', 'rule B\n');
  assert.match(twice, /<!-- agent-kit:begin base v0\.1\.1 -->\nrule B\n<!-- agent-kit:end base -->/);
  assert.ok(twice.startsWith(user));
  assert.equal(parseBlocks(twice).get('base').body, 'rule B\n');
  assert.equal(blockHash('rule B\n'), hashContent('rule B\n'));
});

test('CRLF files keep CRLF', () => {
  const once = setBlock('# Mine\r\n', 'base', '0.1.0', 'rule\n');
  assert.doesNotMatch(once, /(?<!\r)\n/);
  assert.doesNotMatch(setBlock(once, 'base', '0.1.1', 'new\n'), /(?<!\r)\n/);
});

const B = '<!-- agent-kit:begin base v0.1.0 -->\nx\n<!-- agent-kit:end base -->\n';
for (const [name, text, code, line] of [
  ['unclosed', 'a\n<!-- agent-kit:begin base v0.1.0 -->\nx\n', 'marker-unclosed', 2],
  ['orphan end', '<!-- agent-kit:end base -->\n', 'marker-orphan-end', 1],
  ['duplicate', B + B, 'marker-duplicate', 4],
  ['nested', '<!-- agent-kit:begin base v0.1.0 -->\n<!-- agent-kit:begin claude v0.1.0 -->\n', 'marker-nested', 2],
]) test(`parseBlocks rejects ${name}`, () => {
  assert.throws(() => parseBlocks(text), (e) => e.code === code && e.status === 'conflict' && e.details.line === line);
});

test('removeBlock preserves surrounding text and validates markers', () => {
  assert.equal(removeBlock(`before\n${B}after\n`, 'base'), 'before\nafter\n');
  assert.equal(removeBlock('user text', 'base'), 'user text');
  assert.throws(() => removeBlock('<!-- agent-kit:end base -->\n', 'base'), { code: 'marker-orphan-end' });
});

test('render-path applies block actions on an existing AGENTS.md', () => {
  const entry = { type: 'block', path: 'AGENTS.md', key: 'base', version: '0.1.0', content: 'rule\n' };
  const created = renderPath('AGENTS.md', '# Mine\n', [{ op: 'create', entry }]);
  assert.equal(created.content, '# Mine\n\n<!-- agent-kit:begin base v0.1.0 -->\nrule\n<!-- agent-kit:end base -->\n');
  assert.equal(renderPath('AGENTS.md', created.content, [{ op: 'delete', entry }]).content, '# Mine\n\n');
});
