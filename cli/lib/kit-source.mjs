import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { kitHome, resolveInside } from './paths.mjs';
import { KitError } from './result.mjs';

const maxBuffer = 64 * 1024 * 1024;

export function openKit({ home = kitHome(), ref = 'HEAD' } = {}) {
  const run = (...args) => execFileSync('git', ['-C', home, ...args], { maxBuffer, stdio: ['ignore', 'pipe', 'pipe'] });
  let sha;
  try {
    sha = run('rev-parse', '--verify', `${ref}^{commit}`).toString().trim();
  } catch {
    throw new KitError('missing', 'kit-not-found', 'Kit or requested commit not found');
  }
  const read = (rel) => {
    try { return run('show', `${sha}:${rel}`); } catch { return null; }
  };
  const readText = (rel) => read(rel)?.toString('utf8') ?? null;
  const version = readText('VERSION')?.trim() ?? '';
  const tags = run('tag', '--points-at', sha).toString('utf8').split(/\r?\n/);
  const tag = tags.includes(`v${version}`) ? `v${version}` : null;
  return {
    home, sha, version, tag, read, readText,
    list(dirRel) {
      return run('ls-tree', '-r', '--name-only', '-z', sha, '--', dirRel).toString('utf8').split('\0').filter(Boolean).sort();
    },
    hasCommit(commit) {
      try { run('cat-file', '-e', `${commit}^{commit}`); return true; } catch { return false; }
    },
    warnings: tag ? [] : ['Kit commit is untagged for its VERSION'],
  };
}

export function openKitWorktree(dir) {
  const home = resolve(dir);
  const read = (rel) => {
    try { return readFileSync(resolveInside(home, rel)); } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'EISDIR') return null;
      throw error;
    }
  };
  const readText = (rel) => read(rel)?.toString('utf8') ?? null;
  return {
    home, sha: null, version: readText('VERSION')?.trim() ?? '', tag: null, read, readText,
    list(dirRel) {
      const result = [];
      function visit(rel) {
        let entries;
        try { entries = readdirSync(resolveInside(home, rel), { withFileTypes: true }); } catch (error) {
          if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return;
          throw error;
        }
        for (const entry of entries) {
          const child = rel ? `${rel}/${entry.name}` : entry.name;
          if (entry.isDirectory()) visit(child);
          else if (entry.isFile() || entry.isSymbolicLink()) result.push(child);
        }
      }
      visit(dirRel.replace(/\/$/, ''));
      return result.sort();
    },
    hasCommit() { return false; },
    warnings: [],
  };
}
