import { spawnSync } from 'node:child_process';
import { cpSync, lstatSync, mkdirSync, readlinkSync, realpathSync, rmSync, rmdirSync, symlinkSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { hashTree } from './hash.mjs';
import { readLocal, writeLocal } from './local-state.mjs';
import { resolveInside } from './paths.mjs';

function stat(path) {
  try { return lstatSync(path); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function paths(root, names = []) {
  for (const name of names) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) throw new Error('Invalid skill name');
  }
  resolveInside(root, '.agents');
  resolveInside(root, '.claude/skills');
  return { dest: join(root, '.agents', 'skills'), source: join(root, '.claude', 'skills') };
}

function trackedLink(root) {
  const result = spawnSync('git', ['-C', root, 'ls-files', '-s', '--', '.agents/skills'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error && result.error.code !== 'ENOENT') throw result.error;
  return result.status === 0 && /^120000\s/m.test(result.stdout);
}

export function inspectAgentsSkills(root) {
  const { dest, source } = paths(root);
  const info = stat(dest);
  if (!info) return { state: 'absent' };
  if (info.isSymbolicLink()) {
    let correct = false;
    try { correct = realpathSync(dest) === realpathSync(source); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      correct = resolve(join(root, '.agents'), readlinkSync(dest)) === resolve(source);
    }
    return { state: correct ? 'link-ok' : 'link-wrong' };
  }
  if (info.isFile() && trackedLink(root)) return { state: 'tracked-text' };
  if (!info.isDirectory()) return { state: 'link-wrong' };
  const local = readLocal(root);
  return { state: local.links?.mode === 'copy' ? 'copy' : 'dir' };
}

export function previewAgentsSkills(root, names) {
  const { dest } = paths(root, names);
  const { state } = inspectAgentsSkills(root);
  let ignoreLines = [];
  if (state === 'absent' || state === 'copy') ignoreLines = ['.agents/skills'];
  if (state === 'dir') {
    const copies = readLocal(root).links?.copies ?? {};
    ignoreLines = [...new Set(names)].filter((name) => !stat(join(dest, name)) || Object.hasOwn(copies, name) || isOwnLink(root, name)).map((name) => `.agents/skills/${name}`);
  }
  return { state, ignoreLines };
}

function isOwnLink(root, name) {
  const { dest, source } = paths(root);
  const item = join(dest, name);
  if (!stat(item)?.isSymbolicLink()) return false;
  try { return realpathSync(item) === realpathSync(join(source, name)); } catch { return false; }
}

function createLink(target, dest, mode) {
  if (mode === 'symlink') symlinkSync(target, dest, 'dir');
  else if (mode === 'junction' && process.platform === 'win32') symlinkSync(resolve(join(dest, '..'), target), dest, 'junction');
  else return false;
  return true;
}

export function ensureAgentsSkills(root, names, { modes = ['symlink', 'junction', 'copy'], dryRun = false } = {}) {
  const { dest, source } = paths(root, names);
  names = [...new Set(names)];
  const { state, ignoreLines } = previewAgentsSkills(root, names);
  const result = { mode: state === 'dir' ? 'per-skill' : state, created: [], kept: [], conflicts: [], ignoreLines };
  if (state === 'tracked-text' || state === 'link-wrong') {
    result.conflicts.push('.agents/skills');
    result.todo = { code: 'agents-skills-manual', message: 'Convert .agents/skills manually and run restore again.' };
    return result;
  }
  if (state === 'link-ok') { result.mode = readLocal(root).links?.mode ?? 'symlink'; result.kept.push(...names); return result; }
  const local = readLocal(root);
  local.links ??= {};
  local.links.copies ??= {};
  if (state === 'absent') {
    if (dryRun) { result.mode = modes.find((m) => m !== 'junction' || process.platform === 'win32'); result.created.push(...names); return result; }
    mkdirSync(join(root, '.agents'), { recursive: true });
    for (const mode of modes) {
      if (mode === 'copy') { mkdirSync(dest); result.mode = 'copy'; break; }
      try { if (createLink('../.claude/skills', dest, mode)) { result.mode = mode; break; } } catch { /* Try the next supported mode. */ }
    }
    if (result.mode === 'absent') throw new Error('Unable to create skills link');
    if (result.mode !== 'copy') {
      result.created.push(...names); local.links.mode = result.mode; writeLocal(root, local); return result;
    }
  }
  result.mode = state === 'dir' ? 'per-skill' : 'copy';
  for (const name of names) {
    const target = join(source, name);
    const item = join(dest, name);
    resolveInside(root, `.claude/skills/${name}`);
    const existing = stat(item);
    if (existing) {
      if (isOwnLink(root, name)) { result.kept.push(name); continue; }
      const saved = local.links.copies[name];
      if (!saved || !existing.isDirectory() || existing.isSymbolicLink()) {
        if (existing.isDirectory() && !existing.isSymbolicLink() && hashTree(item) === hashTree(target)) result.kept.push(name);
        else result.conflicts.push(name);
        continue;
      }
      if (hashTree(item) !== saved) { result.kept.push(name); (result.warnings ??= []).push(`Copy of ${name} was edited and kept.`); continue; }
      if (!dryRun) rmSync(item, { recursive: true });
    }
    if (dryRun) { result.created.push(name); continue; }
    let made = false;
    for (const mode of result.mode === 'copy' ? ['copy'] : modes) {
      if (mode === 'copy') { cpSync(target, item, { recursive: true }); local.links.copies[name] = hashTree(item); made = true; break; }
      try { if (createLink(`../../.claude/skills/${name}`, item, mode)) { made = true; break; } } catch { /* Try the next supported mode. */ }
    }
    if (!made) throw new Error(`Unable to create skill link: ${name}`);
    result.created.push(name);
  }
  if (!dryRun) { local.links.mode = result.mode; writeLocal(root, local); }
  return result;
}

export function removeAgentsLink(root, name) {
  const { dest } = paths(root, name === undefined ? [] : [name]);
  if (name !== undefined && !stat(dest)?.isDirectory()) return;
  const item = name === undefined ? dest : join(dest, name);
  if (!stat(item)?.isSymbolicLink()) return;
  if (process.platform === 'win32' && (readLocal(root).links?.mode === 'junction' || /^[A-Za-z]:|^\\\\/.test(readlinkSync(item)))) rmdirSync(item);
  else unlinkSync(item);
}
