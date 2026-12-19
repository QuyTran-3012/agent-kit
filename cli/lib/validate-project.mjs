import { readFileSync } from 'node:fs';
import { parseBlocks } from './blocks.mjs';
import { loadCatalog } from './catalog.mjs';
import { hasElement } from './elements.mjs';
import { hashContent } from './hash.mjs';
import { readLock } from './lock.mjs';
import { resolveInside } from './paths.mjs';
import { KitError } from './result.mjs';
import { renderRouter } from './router.mjs';

export function validateProject({ root, kit }) {
  const lock = readLock(root);
  if (!lock) throw new KitError('missing', 'lock-missing', 'Initialize the project before validating.');
  const catalog = loadCatalog(kit), issues = [], blocks = new Map();
  const read = (path) => {
    try { return readFileSync(resolveInside(root, path)); } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  };
  for (const id of Object.keys(lock.items)) if (!catalog.items.has(id)) {
    issues.push({ code: 'lock-item-unknown', level: 'error', id });
  }
  const router = read('.agent-kit/ROUTER.md');
  if (!router || hashContent(router) !== hashContent(renderRouter({ lock, catalog }))) {
    issues.push({ code: 'router-stale', level: 'error', path: '.agent-kit/ROUTER.md' });
  }
  for (const path of new Set(['AGENTS.md', 'CLAUDE.md', ...lock.entries.filter((entry) => entry.type === 'block').map((entry) => entry.path)])) {
    const raw = read(path);
    if (!raw) continue;
    try { blocks.set(path, parseBlocks(raw.toString('utf8'))); } catch (error) {
      if (!(error instanceof KitError) || !error.code.startsWith('marker-')) throw error;
      issues.push({ code: error.code, level: 'error', path, line: error.details.line });
    }
  }
  for (const entry of lock.entries) {
    if (entry.owner !== 'kit' || !entry.hash || (entry.type === 'block' && !blocks.has(entry.path))) continue;
    const raw = read(entry.path);
    if (!raw) continue;
    let current;
    if (entry.type === 'file') current = hashContent(raw);
    else if (entry.type === 'block') {
      const block = blocks.get(entry.path)?.get(entry.key);
      current = block ? hashContent(block.body) : null;
    } else current = hasElement(raw.toString('utf8'), entry.key) ? entry.hash : null;
    if (current !== entry.hash) issues.push({ code: 'entry-modified', level: 'warning', id: entry.id, path: entry.path, ...(entry.key ? { key: entry.key } : {}) });
  }
  return issues;
}
