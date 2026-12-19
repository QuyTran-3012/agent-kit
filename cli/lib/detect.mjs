import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { hashFile } from './hash.mjs';
import { toPosix } from './paths.mjs';

export function detectSkills({ root, home = homedir() }) {
  root = resolve(root); home = resolve(home);
  const found = [];
  function scan(dir, agents, scope) {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return;
      if (error.code !== 'EACCES' && error.code !== 'EPERM') throw error;
      for (const agent of agents) found.push({ agent, scope, name: '', display: display(dir, scope), hash: null, state: 'unknown' });
      return;
    }
    for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const file = join(dir, entry.name, 'SKILL.md');
      let hash, state = 'ok';
      try { hash = hashFile(file); } catch (error) {
        if (error.code !== 'EACCES' && error.code !== 'EPERM') throw error;
        hash = null; state = 'unknown';
      }
      if (hash === null && state === 'ok') continue;
      for (const agent of agents) found.push({ agent, scope, name: entry.name, display: display(file, scope), hash, state });
    }
  }
  function display(path, scope) {
    return scope === 'user' ? `~/${toPosix(relative(home, path))}` : toPosix(relative(root, path));
  }
  scan(join(root, '.claude/skills'), ['claude'], 'project');
  let gitRoot = root;
  for (let dir = root;; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) { gitRoot = dir; break; }
    if (dirname(dir) === dir) break;
  }
  for (let dir = root;; dir = dirname(dir)) {
    scan(join(dir, '.agents/skills'), ['codex', 'antigravity'], 'project');
    if (dir === gitRoot) break;
  }
  scan(join(home, '.claude/skills'), ['claude'], 'user');
  scan(join(home, '.agents/skills'), ['codex', 'antigravity'], 'user');
  return found;
}

export function suggestPacks(root, catalog) {
  return [...catalog.packs].filter(([, pack]) => (pack.signals ?? []).some((signal) => existsSync(join(root, signal))))
    .map(([name]) => name).sort();
}
