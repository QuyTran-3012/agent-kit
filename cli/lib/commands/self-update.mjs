import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { openKit } from '../kit-source.mjs';
import { assertCleanOnTag, fetchTags, resolveTarget } from '../kit-tags.mjs';
import { kitHome } from '../paths.mjs';
import { KitError, makeResult } from '../result.mjs';

function versionParts(value) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) return null;
  return value.split('.').map(BigInt);
}

export async function run({ env = process.env, opts = {}, dryRun = false, planId } = {}) {
  const result = makeResult('self-update', { dryRun });
  try {
    const home = kitHome(env);
    assertCleanOnTag(home);
    if (!dryRun) fetchTags(home);
    const target = resolveTarget(home, opts.version);
    const kit = openKit({ home, ref: target.sha });
    if (`v${kit.version}` !== target.tag) throw new KitError('conflict', 'version-mismatch', 'VERSION does not match the target tag');
    let catalog;
    try { catalog = JSON.parse(kit.readText('catalog.json')); } catch { throw new KitError('error', 'invalid-json', 'Invalid catalog.json'); }
    if (!catalog || typeof catalog !== 'object') throw new KitError('error', 'invalid-json', 'Invalid catalog.json');
    if (catalog.schemaVersion > 1) throw new KitError('missing', 'schema-too-new', 'Target catalog schema is too new');
    const minimum = catalog.cli?.minVersion;
    if (minimum !== undefined) {
      const required = versionParts(minimum);
      let current;
      try { current = versionParts(readFileSync(new URL('../../../VERSION', import.meta.url), 'utf8').trim()); } catch { /* Report unavailable metadata below. */ }
      if (!required) throw new KitError('error', 'invalid-min-cli', 'Invalid minimum CLI version');
      if (!current || current.some((part, i) => part < required[i] && current.slice(0, i).every((v, j) => v === required[j]))) {
        throw new KitError('missing', 'cli-too-old', 'A newer CLI is required', { command: `agent-kit self-update --version ${target.tag}` });
      }
    }
    const head = execFileSync('git', ['-C', home, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    if (opts.version === undefined) {
      const currentVersion = openKit({ home, ref: head }).version.match(/^(\d+\.\d+\.\d+)(?:-|$)/)?.[1];
      const current = versionParts(currentVersion);
      const desired = versionParts(target.tag.slice(1));
      if (current && current.some((part, i) => part > desired[i] && current.slice(0, i).every((v, j) => v === desired[j]))) {
        throw new KitError('missing', 'explicit-version-required', 'Choose a version explicitly to downgrade');
      }
    }
    result.planId = createHash('sha256').update(JSON.stringify({ head, ...target })).digest('hex');
    if (planId !== undefined && planId !== result.planId) throw new KitError('conflict', 'plan-changed', 'Kit changed since planning');
    result.changes = head === target.sha ? [] : [{ op: 'checkout', tag: target.tag, sha: target.sha }];
    if (!dryRun && result.changes.length) {
      assertCleanOnTag(home);
      const resolved = resolveTarget(home, target.tag);
      if (resolved.sha !== target.sha || execFileSync('git', ['-C', home, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !== head) throw new KitError('conflict', 'plan-changed', 'Kit changed since planning');
      execFileSync('git', ['-C', home, 'checkout', '--detach', target.sha], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    }
    return result;
  } catch (error) {
    if (!(error instanceof KitError)) throw error;
    result.status = error.status;
    result.error = { code: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) };
    return result;
  }
}
