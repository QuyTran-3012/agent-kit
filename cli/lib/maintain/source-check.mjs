import { fetchSource } from './add-plan.mjs';

// Injected fetch(item, { ref }) returns { status, headers?, body? }.
// A successful body contains { commit, files: [{ path, content }], oldFiles? }.
// oldFiles, when supplied, is the upstream tree at item.source.commit.
export function sameTree(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  const files = new Map(left.map((file) => [file.path, Buffer.from(file.content)]));
  return files.size === left.length && new Set(right.map((file) => file.path)).size === right.length
    && right.every((file) => files.get(file.path)?.equals(Buffer.from(file.content)));
}

export function upstreamFetch(env = process.env) {
  return async (item, { ref }) => {
    const source = item.source;
    const match = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(source.repo ?? '');
    if (!match || typeof source.path !== 'string' || source.path.split('/').some((part) => part === '..')) return { status: 400 };
    const repo = `${match[1]}/${match[2]}`;
    const headers = { 'User-Agent': 'agent-kit', Accept: 'application/vnd.github+json' };
    if (env.GITHUB_TOKEN || env.GH_TOKEN) headers.Authorization = `Bearer ${env.GITHUB_TOKEN || env.GH_TOKEN}`;
    const endpoint = ref === 'HEAD'
      ? `https://api.github.com/repos/${repo}/commits?path=${encodeURIComponent(source.path === '.' ? '' : source.path)}&per_page=1`
      : `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(ref)}`;
    const response = await globalThis.fetch(endpoint, { headers, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    const responseHeaders = Object.fromEntries(response.headers);
    if (response.status !== 200) return { status: response.status, headers: responseHeaders };
    const metadata = await response.json();
    const commit = (Array.isArray(metadata) ? metadata[0] : metadata)?.sha;
    if (!/^[a-f0-9]{40}$/i.test(commit ?? '')) return { status: 422 };
    try {
      const data = await fetchSource(`${source.repo}/tree/${commit}${source.path === '.' ? '' : `/${source.path}`}`, { env });
      return { status: 200, body: { commit, files: data.files } };
    } catch (error) {
      if (error.details?.status) return { status: error.details.status,
        headers: error.code === 'source-rate-limit' ? { 'x-ratelimit-remaining': '0' } : {} };
      throw error;
    }
  };
}

function responseState(response) {
  const headers = Object.fromEntries(Object.entries(response.headers ?? {}).map(([key, value]) => [key.toLowerCase(), String(value)]));
  if ([301, 302, 307, 308].includes(response.status) || response.body?.renamed) {
    return { state: 'moved', detail: { location: headers.location ?? response.body?.location } };
  }
  if (response.status === 429 || (response.status === 403 && (headers['x-ratelimit-remaining'] === '0' || headers['retry-after']))) {
    return { state: 'rate-limited', detail: { status: response.status } };
  }
  if (response.status !== 200) return { state: 'forbidden-or-missing', detail: { status: response.status } };
  return null;
}

export async function checkSource(item, { fetch = upstreamFetch(), confirmGone = false } = {}) {
  if (confirmGone === true) return { state: 'gone-confirmed', detail: { confirmed: true } };
  if (item.source?.type !== 'upstream' || !item.source.repo || !item.source.path || !item.source.commit) {
    return { state: 'forbidden-or-missing', detail: { reason: 'Source provenance is unavailable; no source was guessed' } };
  }
  try {
    const latest = await fetch(item, { ref: 'HEAD' });
    const failure = responseState(latest);
    if (failure) return failure;
    const body = latest.body ?? {};
    const detail = { commit: body.commit, files: body.files };
    if (body.commit === item.source.commit) return { state: 'up-to-date', detail };
    let oldFiles = body.oldFiles;
    if (!Array.isArray(oldFiles)) {
      try {
        const pinned = await fetch(item, { ref: item.source.commit });
        if (pinned.status === 200) oldFiles = pinned.body?.files;
        else detail.oldSource = responseState(pinned)?.state;
      } catch { detail.oldSource = 'network'; }
    }
    detail.oldFiles = oldFiles;
    // A different repository commit is only an update when the selected tree differs.
    if (!Array.isArray(body.files) || !/^[a-f0-9]{40}$/i.test(body.commit ?? '')) {
      return { state: 'forbidden-or-missing', detail: { reason: 'Upstream returned incomplete tree metadata' } };
    }
    return { state: sameTree(oldFiles, body.files) ? 'up-to-date' : 'newer', detail };
  } catch {
    return { state: 'network', detail: { reason: 'Unable to reach or read upstream' } };
  }
}
