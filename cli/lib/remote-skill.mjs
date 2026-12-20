import { lstatSync, readFileSync } from 'node:fs';
import { get } from 'node:https';
import { gunzipSync } from 'node:zlib';
import { resolveSelection } from './catalog.mjs';
import { hashContent } from './hash.mjs';
import { resolveInside } from './paths.mjs';
import { KitError } from './result.mjs';

// Repository tarballs hold the whole repo, not just the skill, so both caps are generous.
const maxBytes = 256 * 1024 * 1024;
const maxExpanded = 768 * 1024 * 1024;
const invalid = () => new KitError('error', 'invalid-remote-archive', 'Invalid or unsafe remote skill archive');
const safePath = (path) => typeof path === 'string' && path.length > 0
  && !path.startsWith('/') && !path.includes('\\') && !path.includes('\0')
  && !/^[a-z]:/i.test(path) && !path.split('/').includes('..');

export function remoteSourceUrl(source) {
  const repo = typeof source?.repo === 'string' ? source.repo.replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '') : '';
  if (source?.type !== 'upstream' || !/^[a-z\d_.-]+\/[a-z\d_.-]+$/i.test(repo)
      || repo.split('/').some((part) => part === '.' || part === '..')
      || !safePath(source.path) || (source.map !== undefined && (!Array.isArray(source.map) || !source.map.length || !source.map.every((rule) => safePath(rule?.from) && safePath(rule?.to))))
      || (source.skillName !== undefined && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(source.skillName))
      || (source.only !== undefined && (!Array.isArray(source.only) || !source.only.length || !source.only.every(safePath))) || !/^[a-f\d]{40}$/i.test(source.commit ?? '')) {
    throw new KitError('error', 'source-incomplete', 'Remote skills require an upstream repository, safe path and full commit');
  }
  return `https://codeload.github.com/${repo}/tar.gz/${source.commit}`;
}

function download(url) {
  return new Promise((resolve, reject) => {
    const request = get(url, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`HTTP ${response.statusCode}`));
        return;
      }
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxBytes) response.destroy(new Error('Archive too large'));
        else chunks.push(chunk);
      });
      response.on('end', () => resolve(Buffer.concat(chunks)));
      response.on('error', reject);
      response.on('aborted', () => reject(new Error('Download interrupted')));
    });
    request.setTimeout(30000, () => request.destroy(new Error('Download timed out')));
    request.on('error', reject);
  });
}

function contentHash(files) {
  return hashContent(files.map(({ path, content }) => `${path}\0${hashContent(content)}`).join('\n'));
}

function extract(data, sourcePath, { only = null, map = null, skillName = null } = {}) {
  let tar;
  try { tar = gunzipSync(data, { maxOutputLength: maxExpanded }); } catch { throw invalid(); }
  const files = new Map(), rootLicenses = new Map();
  const licenseName = /^(?:LICENSE|LICENCE|COPYING)(?:[.-][A-Za-z0-9_-]+)*$/i;
  const prefix = sourcePath.split('/').filter((part) => part && part !== '.').join('/');
  let offset = 0, root, pax = {};
  const text = (buf) => buf.toString('utf8').split('\0')[0];
  const octal = (buf) => {
    const value = text(buf).trim();
    if (!/^[0-7]+$/.test(value)) throw invalid();
    return parseInt(value, 8);
  };
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) {
      if (offset + 1024 > tar.length || !tar.subarray(offset).every((byte) => byte === 0) || !files.size) throw invalid();
      // A skill folder without its own license gets the repository-root license.
      if (prefix) for (const [name, content] of rootLicenses) if (!files.has(name) && ![...files.keys()].some((p) => !p.includes('/') && licenseName.test(p))) files.set(name, content);
      for (const path of files.keys()) {
        const parts = path.split('/');
        for (let i = 1; i < parts.length; i++) if (files.has(parts.slice(0, i).join('/'))) throw invalid();
      }
      const sorted = [...files].map(([path, content]) => ({ path, content })).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
      return { files: sorted, hash: contentHash(sorted) };
    }
    const checksum = header.reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0);
    if (checksum !== octal(header.subarray(148, 156))) throw invalid();
    const size = octal(header.subarray(124, 136));
    const end = offset + 512 + size;
    if (!Number.isSafeInteger(size) || end > tar.length) throw invalid();
    const body = tar.subarray(offset + 512, end);
    offset += 512 + Math.ceil(size / 512) * 512;
    const type = text(header.subarray(156, 157));
    let path = text(header.subarray(0, 100));
    const parent = text(header.subarray(345, 500));
    if (parent) path = `${parent}/${path}`;
    if (!safePath(path)) throw invalid();
    if (type === 'g' || type === 'x') {
      // GitHub uses PAX metadata; only a per-entry path can affect extraction.
      let cursor = 0;
      const values = {};
      while (cursor < body.length) {
        const space = body.indexOf(32, cursor);
        const lengthText = body.subarray(cursor, space).toString();
        const length = Number(lengthText);
        if (space < cursor || !/^\d+$/.test(lengthText) || length <= space - cursor + 1 || cursor + length > body.length || body[cursor + length - 1] !== 10) throw invalid();
        const record = body.subarray(space + 1, cursor + length - 1).toString('utf8');
        const equals = record.indexOf('=');
        if (equals < 1) throw invalid();
        values[record.slice(0, equals)] = record.slice(equals + 1);
        cursor += length;
      }
      if (values.linkpath !== undefined || values.size !== undefined || (values.path !== undefined && (!safePath(values.path) || type === 'g'))) throw invalid();
      if (type === 'x') pax = values;
      continue;
    }
    path = pax.path ?? path;
    pax = {};
    if (!safePath(path)) throw invalid();
    const parts = path.split('/').filter((part) => part && part !== '.');
    if (!parts.length) throw invalid();
    if (root === undefined) root = parts[0];
    if (parts[0] !== root) throw invalid();
    const relative = parts.slice(1).join('/');
    if (type === '5') continue;
    if (prefix && licenseName.test(relative) && ['', '0'].includes(type)) rootLicenses.set(relative, Buffer.from(body));
    // Entries outside the skill folder (symlinks, submodules) are never extracted.
    if (prefix && !relative.startsWith(`${prefix}/`)) continue;
    if (!['', '0'].includes(type)) throw invalid();
    let selected = prefix ? relative.slice(prefix.length + 1) : relative;
    if (!selected) throw invalid();
    if (only && !only.includes(selected)) continue;
    if (map) {
      // Rebuild a skill whose upstream files live in several places.
      const rule = map.find(({ from }) => selected === from || selected.startsWith(`${from}/`));
      if (!rule) continue;
      selected = rule.to + selected.slice(rule.from.length);
    }
    if (files.has(selected)) throw invalid();
    let content = Buffer.from(body);
    if (skillName && selected === 'SKILL.md') {
      const text = content.toString('utf8');
      const front = /^---\r?\n[\s\S]*?\r?\n---/.exec(text);
      if (!front || !/^name:.*$/m.test(front[0])) throw invalid();
      content = Buffer.from(text.replace(front[0], front[0].replace(/^name:.*$/m, `name: ${skillName}`)));
    }
    files.set(selected, content);
  }
  throw invalid();
}

export async function fetchRemoteSkill({ source, fetch = download }) {
  const url = remoteSourceUrl(source);
  let data;
  try {
    const response = await fetch(url);
    if (response?.ok === false) throw new Error('Source unavailable');
    data = Buffer.isBuffer(response) ? response : Buffer.from(await response.arrayBuffer());
  } catch {
    throw new KitError('missing', 'source-unreachable', 'Cannot download the pinned remote skill source');
  }
  if (data.length > maxBytes) throw invalid();
  return extract(data, source.path, { only: source.only ?? null, map: source.map ?? null, skillName: source.skillName ?? null });
}

export function lockedRemoteSkill({ root, item, lock }) {
  const locked = lock?.items?.[item.id];
  if (!root || locked?.appliedCommit !== item.source.commit || locked.source?.repo !== item.source.repo
      || locked.source?.path !== item.source.path || !locked.contentHash) return null;
  const prefix = `.claude/skills/${item.name}/`;
  const entries = (lock.entries ?? []).filter((entry) => entry.id === item.id);
  if (!entries.length) return null;
  const files = [];
  for (const entry of entries) {
    if (entry.type !== 'file' || !entry.path.startsWith(prefix)) return null;
    try {
      const path = resolveInside(root, entry.path);
      if (!lstatSync(path).isFile()) return null;
      const content = readFileSync(path);
      if (hashContent(content) !== entry.hash) return null;
      files.push({ path: entry.path.slice(prefix.length), content });
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null;
      throw error;
    }
  }
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const hash = contentHash(files);
  return hash === locked.contentHash ? { files, hash } : null;
}

export async function prefetchRemoteSkills({ root, kit, catalog, selection, lock, fetch, allowArchived = true, offline = false }) {
  const prefetched = new Map();
  for (const [id, { item }] of resolveSelection(catalog, selection, { allowArchived })) {
    if (item.kind !== 'remote-skill') continue;
    remoteSourceUrl(item.source);
    let content = lockedRemoteSkill({ root, item, lock });
    if (!content) {
      if (offline) throw new KitError('missing', 'source-unreachable', `Locked remote skill content is unavailable offline: ${id}`);
      content = await fetchRemoteSkill({ source: item.source, fetch });
    }
    const locked = lock?.items?.[id];
    if (locked?.appliedCommit === item.source.commit && locked.contentHash && locked.contentHash !== content.hash) {
      throw new KitError('conflict', 'source-changed', `Pinned remote skill content changed: ${id}`);
    }
    prefetched.set(id, content);
  }
  return prefetched;
}
