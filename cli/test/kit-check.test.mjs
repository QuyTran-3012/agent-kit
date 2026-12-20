import test from 'node:test';
import { assert, makeKit, snapshot, testEnv } from './helpers.mjs';
import { checkSource } from '../lib/maintain/source-check.mjs';
import { run } from '../lib/commands/kit-check.mjs';

const item = { id: 'skill:alpha', source: { type: 'upstream', repo: 'https://github.com/example/skills', path: 'alpha', commit: 'a'.repeat(40) } };
const files = [{ path: 'SKILL.md', content: 'original\n' }];

test('source checks distinguish all seven states without inferring deletion', async () => {
  for (const [response, expected] of [
    [{ status: 200, body: { commit: item.source.commit, files } }, 'up-to-date'],
    [{ status: 200, body: { commit: 'b'.repeat(40), files, oldFiles: [{ path: 'SKILL.md', content: 'old\n' }] } }, 'newer'],
    [{ status: 301, headers: { location: 'https://github.com/example/renamed' } }, 'moved'],
    [{ status: 404 }, 'forbidden-or-missing'], [{ status: 403 }, 'forbidden-or-missing'],
    [{ status: 403, headers: { 'x-ratelimit-remaining': '0' } }, 'rate-limited'],
    [{ status: 429 }, 'rate-limited'],
  ]) assert.equal((await checkSource(item, { fetch: async () => response })).state, expected);
  assert.equal((await checkSource(item, { fetch: async () => { throw new Error('offline'); } })).state, 'network');
  assert.equal((await checkSource(item, { confirmGone: true, fetch: async () => { throw new Error('must not fetch'); } })).state, 'gone-confirmed');
});

test('repo commits elsewhere do not count when the path tree is unchanged', async () => {
  const checked = await checkSource(item, { fetch: async () => ({ status: 200, body: { commit: 'b'.repeat(40), files, oldFiles: files } }) });
  assert.equal(checked.state, 'up-to-date');
});

test('pinned tree is fetched separately when not included; unknown sources are never guessed', async () => {
  const refs = [];
  const checked = await checkSource(item, { fetch: async (entry, { ref }) => {
    refs.push(ref);
    return { status: 200, body: { commit: ref === 'HEAD' ? 'b'.repeat(40) : ref, files } };
  } });
  assert.equal(checked.state, 'up-to-date');
  assert.deepEqual(refs, ['HEAD', item.source.commit]);
  let called = false;
  const unknown = await checkSource({ source: { type: 'local' } }, { fetch: async () => { called = true; } });
  assert.equal(called, false);
  assert.equal(unknown.state, 'forbidden-or-missing');
});

test('kit-check is read-only and exposes the state table through the command result', async (t) => {
  const kit = makeKit(t), before = snapshot(kit.home);
  const result = await run({ cwd: kit.home, env: testEnv(t), args: ['skill:alpha'], json: true });
  assert.equal(result.status, 'ok');
  assert.equal(result.items[0].id, 'skill:alpha');
  assert.match(result.todo[0].message, /ID.*STATE/);
  assert.deepEqual(snapshot(kit.home), before);
});

test('old source permission failures preserve an explicit unavailable baseline', async () => {
  const result = await checkSource(item, { fetch: async (entry, { ref }) => ref === 'HEAD'
    ? { status: 200, body: { commit: 'b'.repeat(40), files } } : { status: 404 } });
  assert.equal(result.state, 'newer');
  assert.equal(result.detail.oldFiles, undefined);
  assert.equal(result.detail.oldSource, 'forbidden-or-missing');
});

test('default adapter reports redirects and HTTP failures with no real network', async (t) => {
  const { upstreamFetch } = await import('../lib/maintain/source-check.mjs');
  const calls = [];
  let status = 301, headers = { location: 'https://github.com/example/renamed' };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options });
    return { status, headers: new Headers(headers) };
  });
  const fetch = upstreamFetch({});
  assert.equal((await checkSource(item, { fetch })).state, 'moved');
  assert.match(calls[0].url, /commits\?path=alpha&per_page=1$/);
  assert.equal(calls[0].options.redirect, 'manual');
  status = 403; headers = { 'x-ratelimit-remaining': '0' };
  assert.equal((await checkSource(item, { fetch })).state, 'rate-limited');
  status = 404; headers = {};
  assert.equal((await checkSource(item, { fetch })).state, 'forbidden-or-missing');
});
