import { readFileSync } from 'node:fs';
import { KitError } from './result.mjs';

export function stableStringify(value) {
  function sort(item) {
    if (Array.isArray(item)) return item.map(sort);
    if (item && typeof item === 'object') {
      return Object.fromEntries(Object.keys(item).sort().map((key) => [key, sort(item[key])]));
    }
    return item;
  }
  return `${JSON.stringify(sort(value), null, 2)}\n`;
}

export function readJsonFile(abs, { label, maxSchema }) {
  let raw;
  try {
    raw = readFileSync(abs, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const lines = raw.split('\n');
  const conflict = lines.findIndex((line) => /^(?:<{7}(?:\s|$)|={7}\s*$|>{7}(?:\s|$)|\|{7}(?:\s|$))/.test(line));
  if (conflict !== -1) throw new KitError('error', 'merge-conflict', `${label}: merge conflict at line ${conflict + 1}`);
  let value;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    const match = /position (\d+)/.exec(error.message);
    const location = /line (\d+) column (\d+)/.exec(error.message);
    let position = match ? Number(match[1]) : -1;
    if (position < 0) {
      position = raw.length;
      for (let n = 1; n <= raw.length; n += 1) {
        try { JSON.parse(raw.slice(0, n)); } catch (e) {
          if (/^Unexpected token/.test(e.message)) { position = n - 1; break; }
        }
      }
    }
    const preceding = raw.slice(0, position).split('\n');
    const line = location ? Number(location[1]) : preceding.length;
    const column = location ? Number(location[2]) : preceding.at(-1).length + 1;
    throw new KitError('error', 'invalid-json', `${label}: invalid JSON at line ${line}, column ${column}`);
  }
  if (value?.schemaVersion > maxSchema) throw new KitError('missing', 'schema-too-new', `${label}: schema version is too new`);
  return { value, raw };
}
