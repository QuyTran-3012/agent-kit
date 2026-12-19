import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { loadCatalog } from './catalog.mjs';
import { openKit } from './kit-source.mjs';
import { latestStable, resolveTarget } from './kit-tags.mjs';
import { readLock } from './lock.mjs';
import { kitHome } from './paths.mjs';
import { KitError } from './result.mjs';

export function compareStable(a, b) {
  const left = a.replace(/^v/, '').split('.').map(BigInt), right = b.replace(/^v/, '').split('.').map(BigInt);
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  return 0;
}

export function kitState({ root, env = process.env, offline = false }) {
  const home = kitHome(env), kit = openKit({ home });
  const remote = { latest: null, reachable: false };
  if (!offline) {
    const git = (...args) => execFileSync('git', ['-C', home, ...args], {
      env: { ...env, GIT_TERMINAL_PROMPT: '0' }, encoding: 'utf8', timeout: 5000,
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    }).trim();
    try {
      const url = git('remote', 'get-url', 'origin');
      if (/^https:\/\//i.test(url)) {
        const refs = git('-c', 'credential.interactive=never', 'ls-remote', '--tags', '--refs', '--', url);
        const tags = refs.split(/\r?\n/).map((line) => line.split('\t')[1]?.replace(/^refs\/tags\//, ''))
          .filter((tag) => /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag ?? ''));
        remote.latest = tags.sort((a, b) => compareStable(b, a))[0] ?? null;
        remote.reachable = true;
      }
    } catch { /* Local diagnostics remain available when the remote cannot be read. */ }
  }
  return { local: { version: kit.version, sha: kit.sha, tag: kit.tag }, remote, lock: readLock(root) };
}

// Project updates use locally available releases; only self-update fetches or checks out tags.
export function projectTarget({ root, env = process.env, version }) {
  const lock = readLock(root);
  if (!lock) throw new KitError('missing', 'not-initialized', 'Initialize the project first');
  const home = kitHome(env);
  const target = resolveTarget(home, version ?? latestStable(home));
  const kit = openKit({ home, ref: `refs/tags/${target.tag}` });
  if (kit.sha !== target.sha || `v${kit.version}` !== target.tag) throw new KitError('conflict', 'version-mismatch', 'VERSION does not match the target tag');
  if (version === undefined && compareStable(kit.version, lock.kit.version) < 0) {
    throw new KitError('missing', 'explicit-version-required', 'Choose a version explicitly to downgrade');
  }
  const catalog = loadCatalog(kit);
  const metadata = JSON.parse(kit.readText('catalog.json'));
  if (metadata.cli?.minVersion !== undefined) {
    const minimum = metadata.cli.minVersion;
    if (typeof minimum !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(minimum)) throw new KitError('error', 'invalid-min-cli', 'Invalid minimum CLI version');
    const current = readFileSync(new URL('../../VERSION', import.meta.url), 'utf8').trim();
    if (compareStable(current, minimum) < 0) throw new KitError('missing', 'cli-too-old', 'A newer CLI is required', { command: `agent-kit self-update --version ${target.tag}` });
  }
  return { lock, kit, catalog };
}
