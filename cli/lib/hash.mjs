import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export function isText(buf) {
  return !buf.subarray(0, 8000).includes(0);
}

export function hashContent(data) {
  let buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (isText(buf)) {
    if (buf.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))) buf = buf.subarray(3);
    const normalized = [];
    for (let i = 0; i < buf.length; i += 1) {
      if (buf[i] === 13 && buf[i + 1] === 10) continue;
      normalized.push(buf[i]);
    }
    buf = Buffer.from(normalized);
  }
  return `sha256:${createHash('sha256').update(buf).digest('hex')}`;
}

export function hashFile(abs) {
  try {
    return hashContent(readFileSync(abs));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function hashTree(absDir) {
  const entries = [];
  function visit(dir, prefix = '') {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) visit(abs, rel);
      else if (entry.isFile()) entries.push([rel, hashFile(abs)]);
    }
  }
  visit(absDir);
  entries.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  return hashContent(entries.map(([rel, hash]) => `${rel}\0${hash}`).join('\n'));
}
