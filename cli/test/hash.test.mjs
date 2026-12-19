import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { hashContent, hashFile, hashTree, isText } from '../lib/hash.mjs';
import { stableStringify } from '../lib/json-file.mjs';
import { assert, tmpDir } from './helpers.mjs';

test('CRLF and BOM text hash like LF text', () => {
  assert.equal(hashContent('a\r\nb\r\n'), hashContent('a\nb\n'));
  assert.equal(hashContent('\uFEFFa\n'), hashContent('a\n'));
});
test('binary bytes are hashed unchanged', () => {
  assert.notEqual(hashContent(Buffer.from([0, 13, 10, 1])), hashContent(Buffer.from([0, 10, 1])));
  assert.equal(isText(Buffer.concat([Buffer.alloc(8000, 1), Buffer.from([0])])), true);
});
test('file and tree hashes are stable and reflect content', (t) => {
  const root = tmpDir(t); mkdirSync(join(root, 'sub'));
  writeFileSync(join(root, 'b'), 'b\r\n'); writeFileSync(join(root, 'sub', 'a'), 'a');
  assert.equal(hashFile(join(root, 'missing')), null);
  assert.equal(hashFile(join(root, 'b')), hashContent('b\n'));
  const before = hashTree(root); writeFileSync(join(root, 'b'), 'b\n');
  assert.equal(hashTree(root), before);
  writeFileSync(join(root, 'sub', 'a'), 'changed'); assert.notEqual(hashTree(root), before);
});
test('stableStringify sorts keys and ends with newline', () => {
  assert.equal(stableStringify({ b: 1, a: { d: 1, c: 2 } }), '{\n  "a": {\n    "c": 2,\n    "d": 1\n  },\n  "b": 1\n}\n');
  assert.match(stableStringify([{ z: 1, a: 2 }]), /"a": 2,[\s\S]*"z": 1/);
});
