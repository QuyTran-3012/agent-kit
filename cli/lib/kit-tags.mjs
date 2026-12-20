import { execFileSync } from 'node:child_process';
import { KitError } from './result.mjs';

function git(home, ...args) {
  return execFileSync('git', ['-C', home, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
}

export function listStableTags(home) {
  let tags;
  try { tags = git(home, 'tag', '--list').split(/\r?\n/); } catch {
    throw new KitError('missing', 'kit-not-found', 'Kit repository not found');
  }
  return tags.filter((tag) => /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag))
    .sort((a, b) => {
      const av = a.slice(1).split('.').map(BigInt);
      const bv = b.slice(1).split('.').map(BigInt);
      for (let i = 0; i < 3; i++) if (av[i] !== bv[i]) return av[i] > bv[i] ? -1 : 1;
      return 0;
    });
}

export function latestStable(home) { return listStableTags(home)[0] ?? null; }

export function resolveTarget(home, version) {
  if (version !== undefined && typeof version === 'string' && /^v?\d+\.\d+\.\d+-/.test(version)) {
    throw new KitError('missing', 'prerelease-not-allowed', 'Prerelease versions are not allowed');
  }
  const tag = version === undefined ? latestStable(home) : typeof version === 'string' ? `v${version.replace(/^v/, '')}` : '';
  if (!tag || !listStableTags(home).includes(tag)) throw new KitError('missing', 'tag-not-found', 'Stable tag not found');
  try { return { tag, sha: git(home, 'rev-parse', '--verify', `refs/tags/${tag}^{commit}`) }; } catch {
    throw new KitError('missing', 'tag-not-found', 'Stable tag not found');
  }
}

export function fetchTags(home, { remote = 'origin' } = {}) {
  let url;
  try { url = git(home, 'config', '--get', `remote.${remote}.url`); } catch {
    throw new KitError('missing', 'fetch-failed', 'Unable to fetch tags', { reason: 'offline' });
  }
  if (!/^https:\/\//i.test(url)) throw new KitError('missing', 'https-required', 'The kit remote must use HTTPS');
  try { git(home, '-c', 'credential.interactive=never', 'fetch', '--tags', '--', remote); } catch {
    throw new KitError('missing', 'fetch-failed', 'Unable to fetch tags', { reason: 'offline' });
  }
}

export function assertCleanOnTag(home) {
  let status;
  try { status = git(home, 'status', '--porcelain', '--untracked-files=all'); } catch {
    throw new KitError('missing', 'kit-not-found', 'Kit repository not found');
  }
  if (status) throw new KitError('conflict', 'kit-dirty', 'Kit has local changes', { command: 'git -C "$AGENT_KIT_HOME" status' });
  let tag = '';
  try { tag = git(home, 'describe', '--exact-match', '--tags', 'HEAD'); } catch { /* HEAD is not tagged. */ }
  if (!tag) throw new KitError('conflict', 'kit-not-on-tag', 'Kit HEAD is not on a tag', { command: 'git -C "$AGENT_KIT_HOME" describe --tags --exact-match HEAD' });
}
