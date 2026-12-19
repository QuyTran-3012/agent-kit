import test from 'node:test';
import assert from 'node:assert/strict';
import { checkTool, compareVersions } from '../lib/tools.mjs';

test('tool versions and check states', () => {
  const def = { check: { cmd: process.execPath, args: ['-e', "console.log('fake 1.2.3')"], pattern: '(\\d+\\.\\d+\\.\\d+)', min: '1.0' } };
  assert.equal(compareVersions('1.2', '1.2.0'), 0);
  assert.equal(compareVersions('1.10', '1.2'), 1);
  assert.equal(checkTool('cli:fake', def, {}).state, 'ok');
  assert.equal(checkTool('cli:fake', { check: { ...def.check, min: '2.0' } }, {}).state, 'too-old');
  assert.equal(checkTool('cli:none', { check: { cmd: 'no-such-cmd-xyz', args: [] } }, {}).state, 'missing');
  assert.equal(checkTool('cli:fake', { check: { ...def.check, pattern: 'nomatch(\\d)' } }, {}).state, 'broken');
});
