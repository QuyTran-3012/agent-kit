import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolveInside } from '../paths.mjs';
import { KitError } from '../result.mjs';
import { assertCleanKitTree, assertDevelopmentKit } from './kit-tree.mjs';

export function release({ home, env = process.env, bump, dryRun = false, date = new Date() }) {
  assertCleanKitTree(home);
  assertDevelopmentKit(home, env);
  if (!['minor', 'patch'].includes(bump)) throw new KitError('error', 'invalid-bump', 'Choose minor or patch');
  const versionPath = resolveInside(home, 'VERSION');
  const current = readFileSync(versionPath, 'utf8').trim();
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(current);
  if (!match || match.slice(1).some((part) => !Number.isSafeInteger(Number(part)))) throw new KitError('error', 'invalid-version', 'VERSION must be a stable semantic version');
  const [major, minor, patch] = match.slice(1).map(Number);
  const nextMinor = minor + (bump === 'minor' ? 1 : 0);
  const nextPatch = bump === 'minor' ? 0 : patch + 1;
  if (!Number.isSafeInteger(nextMinor) || !Number.isSafeInteger(nextPatch)) throw new KitError('error', 'invalid-version', 'Next version exceeds the supported range');
  const version = `${major}.${nextMinor}.${nextPatch}`;
  const git = (...args) => execFileSync('git', ['-C', home, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const tags = git('tag', '--merged', 'HEAD');
  let added = [];
  if (tags) {
    const tag = git('describe', '--tags', '--abbrev=0', 'HEAD');
    const previous = JSON.parse(git('show', `${tag}:catalog.json`));
    const currentCatalog = JSON.parse(readFileSync(resolveInside(home, 'catalog.json'), 'utf8'));
    const ids = new Set(previous.items.map((item) => item.id));
    added = currentCatalog.items.map((item) => item.id).filter((id) => !ids.has(id));
  }
  const lines = tags ? (added.length ? added.map((id) => `- Added ${id}`) : ['- No catalog items added.']) : ['- Release notes pending review.'];
  const path = resolveInside(home, 'CHANGELOG.md');
  let changelog;
  try { changelog = readFileSync(path, 'utf8'); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    changelog = '';
  }
  const section = `## ${version} - ${date.toISOString().slice(0, 10)}\n\n${lines.join('\n')}\n\n`;
  const heading = /^(# [^\r\n]+\r?\n)(?:\r?\n)*/.exec(changelog);
  const output = heading ? `${heading[1]}\n${section}${changelog.slice(heading[0].length)}` : `${section}${changelog}`;
  assertCleanKitTree(home);
  if (!dryRun) {
    writeFileSync(versionPath, `${version}\n`);
    writeFileSync(path, output);
  }
  return { version, added, changes: [{ op: 'write', path: 'VERSION' }, { op: 'write', path: 'CHANGELOG.md' }] };
}
