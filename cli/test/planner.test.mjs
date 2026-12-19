import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { hashContent, hashFile } from '../lib/hash.mjs';
import { stableStringify } from '../lib/json-file.mjs';
import { computePlanId, entryKey, planEntries } from '../lib/planner.mjs';
import { assert, tmpDir } from './helpers.mjs';

const e = (id = 'skill:a', path = 'x.md', hash = 'h1', extra = {}) =>
  ({ id, type: 'file', path, hash, owner: 'kit', ...extra });
const T = (...args) => ({ ...e(...args), content: 'target' });
const plan = (base, target, currentHash, extra = {}) =>
  planEntries({ base, target, current: () => currentHash, mode: 'apply', ...extra });

for (const [name, base, target, current, op, reason] of [
  ['absent base and current', [], [T()], null, 'create'],
  ['absent base with matching current', [], [T()], 'h1', 'adopt'],
  ['absent base with different current', [], [T()], 'h2', 'conflict'],
  ['unchanged current and target', [e()], [T()], 'h1', 'noop'],
  ['unchanged current with changed target', [e()], [T('skill:a', 'x.md', 'h3')], 'h1', 'update'],
  ['changed current matching target', [e()], [T('skill:a', 'x.md', 'h2')], 'h2', 'noop'],
  ['hand edit with unchanged target', [e()], [T()], 'h2', 'keep', 'modified'],
  ['current and target changed differently', [e()], [T('skill:a', 'x.md', 'h3')], 'h2', 'conflict'],
  ['missing current', [e()], [T()], null, 'missing'],
  ['removed target and unchanged current', [e()], [], 'h1', 'delete'],
  ['removed target and edited current', [e()], [], 'h2', 'keep'],
  ['removed target and missing current', [e()], [], null, 'keep'],
]) {
  test(`row: ${name} -> ${op}`, () => {
    const [a] = plan(base, target, current);
    assert.equal(a.op, op);
    assert.equal(a.currentHash, current);
    assert.equal(typeof a.reason, 'string');
    if (reason) assert.equal(a.reason, reason);
    if (base.length) assert.deepEqual(a.base, base[0]);
    if (op === 'adopt') assert.equal(a.entry.owner, 'user');
    if (op === 'noop' && current === 'h2') assert.equal(a.entry.hash, 'h2');
  });
}

for (const owner of ['user', 'external']) {
  test(`row: ${owner} ownership always produces noop`, () => {
    for (const current of [null, 'h1', 'h2']) {
      for (const target of [[], [T()], [T('skill:a', 'x.md', 'h3')]]) {
        const [a] = plan([e('skill:a', 'x.md', 'h1', { owner })], target, current);
        assert.equal(a.op, 'noop');
        assert.equal(a.entry.owner, owner);
        assert.equal(a.entry.hash, 'h1');
      }
    }
  });
}

test('createOnly creates when missing and adopts existing content as user-owned', () => {
  const target = [T('core:memory', 'MEMORY.md', 'h1', { createOnly: true })];
  assert.equal(plan([], target, null)[0].op, 'create');
  for (const current of ['h1', 'h2']) {
    const [a] = plan([], target, current);
    assert.equal(a.op, 'adopt');
    assert.equal(a.entry.owner, 'user');
  }
});

test('restore repairs missing kit entries only for explicitly selected ids', () => {
  assert.equal(plan([e()], [T()], null, { repair: new Set(['skill:a']) })[0].op, 'missing');
  assert.equal(plan([e()], [T()], null, { mode: 'restore', repair: new Set(['skill:b']) })[0].op, 'missing');
  assert.equal(plan([e()], [T()], null, { mode: 'restore', repair: new Set(['skill:a']) })[0].op, 'create');
  assert.equal(plan([e('skill:a', 'x.md', 'h1', { owner: 'user' })], [T()], null,
    { mode: 'restore', repair: new Set(['skill:a']) })[0].op, 'noop');
});

test('restore never updates or deletes', () => {
  for (const target of [[], [T('skill:a', 'x.md', 'h3')]]) {
    const [a] = plan([e()], target, 'h1', { mode: 'restore' });
    assert.deepEqual([a.op, a.reason], ['noop', 'restore-pinned']);
  }
});

for (const blocked of ['conflict', 'missing']) {
  test(`group rule blocks skill writes when one entry is ${blocked}`, () => {
    const base = [e(), e('skill:a', 'update.md'), e('skill:a', 'delete.md')];
    const target = [T('skill:a', 'x.md', 'h3'), T('skill:a', 'update.md', 'h3'),
      T('skill:a', 'create.md'), T('skill:b', 'other.md'), T('core:rules', 'rules.md')];
    const actions = planEntries({ base, target, mode: 'apply', current: (entry) =>
      entry.path === 'x.md' ? (blocked === 'missing' ? null : 'h2') :
        ['update.md', 'delete.md'].includes(entry.path) ? 'h1' : null });
    assert.equal(actions.find((a) => a.entry.path === 'x.md').op, blocked);
    for (const path of ['create.md', 'update.md', 'delete.md']) {
      const a = actions.find((item) => item.entry.path === path);
      assert.deepEqual([a.op, a.reason], ['keep', 'item-blocked']);
    }
    assert.equal(actions.find((a) => a.entry.id === 'skill:b').op, 'create');
    assert.equal(actions.find((a) => a.entry.id === 'core:rules').op, 'create');
  });
}

test('non-skill conflicts do not block other entries of the component', () => {
  const actions = planEntries({ base: [e('core:rules')], target: [T('core:rules', 'x.md', 'h3'), T('core:rules', 'y.md')],
    mode: 'apply', current: (entry) => entry.path === 'x.md' ? 'h2' : null });
  assert.deepEqual(actions.map((a) => a.op), ['conflict', 'create']);
});

test('entryKey distinguishes entry types and keys; planning is sorted without mutating inputs', () => {
  assert.equal(entryKey(e()), 'file|x.md|');
  assert.equal(entryKey(e('core:rules', 'AGENTS.md', 'h1', { type: 'block', key: 'base' })), 'block|AGENTS.md|base');
  const target = [T('core:settings', 'z.json', 'h1', { type: 'element', key: 'b' }),
    T('core:settings', 'z.json', 'h1', { type: 'element', key: 'a' }), T('skill:a', 'a.md')];
  const before = structuredClone(target);
  const actions = plan([], target, null);
  assert.deepEqual(actions.map((a) => entryKey(a.entry)), ['file|a.md|', 'element|z.json|a', 'element|z.json|b']);
  assert.deepEqual(target, before);
  assert.deepEqual(plan([], [...target].reverse(), null), actions);
});

test('planId uses the specified digest and changes with all preview inputs', () => {
  const input = { kitSha: 'a'.repeat(40), selection: { packs: ['core'], ids: [] }, lockRaw: null,
    actions: plan([e()], [T()], 'h1') };
  const expected = createHash('sha256').update(stableStringify({ kitSha: input.kitSha,
    selection: input.selection, lock: hashContent(''), actions: [['noop', 'file|x.md|', 'h1', 'h1']] })).digest('hex');
  assert.equal(computePlanId(input), `p-${expected.slice(0, 16)}`);
  assert.equal(computePlanId(input), computePlanId(structuredClone(input)));
  for (const change of [{ kitSha: 'b'.repeat(40) }, { selection: { packs: ['core'], ids: ['skill:a'] } },
    { lockRaw: '{}' }, { actions: plan([e()], [T()], 'h2') }]) {
    assert.notEqual(computePlanId({ ...input, ...change }), computePlanId(input));
  }
});

test('CRLF copy of an LF target is noop', (t) => {
  const root = tmpDir(t);
  writeFileSync(join(root, 'x.md'), 'first\r\nsecond\r\n');
  const hash = hashContent('first\nsecond\n');
  const [a] = planEntries({ base: [e('skill:a', 'x.md', hash)], target: [T('skill:a', 'x.md', hash)],
    mode: 'apply', current: (entry) => hashFile(join(root, entry.path)) });
  assert.equal(a.op, 'noop');
});
