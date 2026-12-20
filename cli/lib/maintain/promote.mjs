import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { KitError } from '../result.mjs';
import { resolveInside } from '../paths.mjs';
import { assertCleanKitTree, assertDevelopmentKit } from './kit-tree.mjs';
import { readPrivateTerms, scanPrivate } from './privacy.mjs';

function lessons(text) {
  const matches = [...text.matchAll(/^## [^\r\n]+/gm)];
  return matches.map((match, index) => {
    const section = text.slice(match.index, matches[index + 1]?.index).trim();
    return { heading: match[0].trim(), text: section };
  }).filter(({ heading }) => /^## \d{4}-\d{2}-\d{2}: .+/.test(heading));
}


function hash(text) {
  return createHash('sha256').update(text.replace(/\r\n/g, '\n').trim()).digest('hex');
}

export function promote({ home, from, numbers = [], list = false, dryRun = false, env = process.env }) {
  assertCleanKitTree(home);
  assertDevelopmentKit(home, env);
  if (typeof from !== 'string' || !from.trim()) throw new KitError('missing', 'from-required', 'Provide a source project with --from');
  let source;
  try { source = readFileSync(join(resolve(home, from), 'memory.md'), 'utf8'); } catch {
    throw new KitError('missing', 'memory-missing', 'Cannot read source project memory.md');
  }
  const available = lessons(source).map((lesson, index) => ({ number: index + 1, ...lesson }));
  if (list) {
    if (numbers.length) throw new KitError('error', 'unexpected-argument', 'List does not accept lesson numbers');
    return { items: available, changes: [] };
  }
  if (!numbers.length || numbers.some((number) => !/^[1-9]\d*$/.test(number) || !Number.isSafeInteger(Number(number)) || Number(number) > available.length)) {
    throw new KitError('error', 'invalid-lesson', 'Choose valid lesson numbers from the list');
  }
  const selected = [...new Set(numbers.map(Number))].map((number) => available[number - 1]);
  const findings = scanPrivate(selected.map(({ text }) => ({ path: 'memory.md', content: text })), { terms: readPrivateTerms(env) });
  if (findings.length) throw new KitError('conflict', 'private-data', 'Private data found in selected lessons; nothing was written', { findings });
  const target = resolveInside(home, 'memory/template.md');
  const sourceRoot = realpathSync(resolve(home, from));
  const targetRelative = relative(sourceRoot, target);
  if (!targetRelative || (!targetRelative.startsWith(`..${sep}`) && targetRelative !== '..' && !isAbsolute(targetRelative))) {
    throw new KitError('conflict', 'source-overlap', 'Source project must not contain the kit memory template');
  }
  let current = '';
  try { current = readFileSync(target, 'utf8'); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const known = new Set(lessons(current).map(({ text }) => hash(text)));
  const additions = selected.filter(({ text }) => {
    const value = hash(text);
    if (known.has(value)) return false;
    known.add(value);
    return true;
  });
  const changes = additions.length ? [{ op: existsSync(target) ? 'update' : 'create', path: 'memory/template.md' }] : [];
  if (additions.length && !dryRun) {
    assertCleanKitTree(home);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `${current.replace(/\s*$/, '')}${current.trim() ? '\n\n' : ''}${additions.map(({ text }) => text).join('\n\n')}\n`);
  }
  return { items: additions, changes };
}
