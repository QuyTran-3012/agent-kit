import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assert, makeKit } from './helpers.mjs';
import { openKit, openKitWorktree } from '../lib/kit-source.mjs';
import { loadCatalog, resolveName, resolveSelection } from '../lib/catalog.mjs';

const catalog = (t) => loadCatalog(openKit({ home: makeKit(t).home }));

test('published core and frontend select plugins with install commands', () => {
  const kit = openKitWorktree(fileURLToPath(new URL('../..', import.meta.url)));
  const c = loadCatalog(kit);
  const selected = resolveSelection(c, { packs: ['core', 'frontend'] });
  for (const id of ['plugin:superpowers', 'plugin:ponytail', 'plugin:claude-code-setup', 'plugin:vercel']) {
    assert.ok(selected.has(id), id);
    assert.ok(c.items.get(id).install.claude.command, id);
  }
});

test('resolves unique names and reports ambiguous candidates', (t) => {
  const c = catalog(t);
  assert.deepEqual(resolveName(c, 'beta'), { type: 'item', id: 'skill:beta' });
  assert.deepEqual(resolveName(c, 'pack:web'), { type: 'pack', id: 'web' });
  assert.throws(() => resolveName(c, 'alpha'), (e) => e.code === 'ambiguous-name' && e.status === 'missing' && e.details.candidates.join() === 'plugin:alpha,skill:alpha');
  assert.throws(() => resolveName(c, 'nope'), { code: 'unknown-name' });
});

test('retains all selection and dependency reasons and always includes core', (t) => {
  const c = catalog(t);
  c.items.get('skill:beta').requires = ['cli:fake'];
  const selected = resolveSelection(c, { packs: ['extra', 'web'], ids: ['skill:beta'] });
  assert.deepEqual(selected.get('skill:beta').reasons, ['direct', 'pack:extra', 'pack:web']);
  assert.deepEqual(selected.get('skill:alpha').reasons, ['pack:core']);
  assert.deepEqual(selected.get('cli:fake').reasons, ['pack:extra', 'requires:skill:beta']);
});

test('rejects pending, archived and cyclic dependencies', (t) => {
  const c = catalog(t);
  assert.throws(() => resolveSelection(c, { ids: ['skill:gamma'] }), { code: 'item-pending', status: 'missing' });
  assert.throws(() => resolveSelection(c, { ids: ['skill:delta'] }), { code: 'item-archived' });
  assert.ok(resolveSelection(c, { ids: ['skill:delta'] }, { allowArchived: true }).has('skill:delta'));
  c.items.get('skill:alpha').requires = ['skill:beta'];
  c.items.get('skill:beta').requires = ['skill:alpha'];
  assert.throws(() => resolveSelection(c, {}), { code: 'dependency-cycle', status: 'error' });
});
