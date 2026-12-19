import test from 'node:test';
import assert from 'node:assert/strict';
import { tomlHas, tomlSet, tomlRemove } from '../lib/toml-element.mjs';

const server = { command: 'npx', args: ['-y', 'example@1'], env_vars: ['API_TOKEN'] };

test('TOML server tables preserve unrelated bytes, comments, order and CRLF', () => {
  const source = '# user\r\nmodel = "example" # model\r\n[features]\r\nenabled = false\r\n';
  const out = tomlSet(source, 'mcp_servers', 'example', server);
  assert.ok(out.startsWith(source));
  assert.match(out, /\[mcp_servers.example\]\r\n/);
  assert.equal(tomlHas(out, 'mcp_servers', 'example'), true);
  assert.equal(tomlSet(out, 'mcp_servers', 'example', server), out);
  assert.equal(tomlRemove(out, 'mcp_servers', 'example'), source);
});

test('TOML scalar edits preserve inline and standalone comments', () => {
  const source = '[other]\nvalue = true\n[settings]\n# keep\nname = "old" # note\n[tail]\nx = 1\n';
  const out = tomlSet(source, 'settings', 'name', 'new');
  assert.equal(out, source.replace('"old"', '"new"'));
  assert.equal(tomlRemove(out, 'settings', 'name'), source.replace('name = "old" # note\n', '# note\n'));
});

test('unreadable, duplicate and ambiguous TOML fails closed with a line number', () => {
  for (const source of ['[broken\n', 'x = [1,\n', 'x = true\nx = false\n', '[a]\nx = 1\n[a]\n', 'a = 1\n[a]\nb = 2\n']) {
    for (const operation of [() => tomlHas(source, 'mcp_servers', 'example'), () => tomlSet(source, 'mcp_servers', 'example', server), () => tomlRemove(source, 'mcp_servers', 'example')]) {
      assert.throws(operation, (error) => error.status === 'conflict' && error.code === 'toml-unreadable' && error.details.line > 0);
    }
  }
});

test('ancestor values and implicit tables are never redefined by an MCP write', () => {
  for (const source of ['mcp_servers = false\n', '[mcp_servers]\nexample = false\n']) {
    assert.throws(() => tomlSet(source, 'mcp_servers', 'example', server), { status: 'conflict', code: 'toml-unreadable' });
  }
  assert.throws(() => tomlSet('[a.b]\nx = 1\n[a]\nb = 2\n', 'mcp_servers', 'example', server), { code: 'toml-unreadable' });
});
