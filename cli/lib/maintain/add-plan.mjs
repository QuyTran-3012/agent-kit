import { readdirSync, readFileSync, lstatSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { get } from 'node:https';
import { gunzipSync } from 'node:zlib';
import { resolveInside } from '../paths.mjs';
import { KitError } from '../result.mjs';
import { assertCleanKitTree, assertDevelopmentKit } from './kit-tree.mjs';
import { classifySource, decideKind } from './classify.mjs';
import { scanPrivate, readPrivateTerms } from './privacy.mjs';
import { addItemToKit } from './catalog-write.mjs';

const excluded = new Set(['delegate-setup', 'delegate-plan', 'delegate-handoff', 'delegate-quota', 'paperclip']);
const supportedAgents = new Set(['claude', 'codex', 'antigravity']);
const maxBytes = 64 * 1024 * 1024;

// fetchSource(input, { env }) returns { name?, source, license?, files: [{ path, content }] }.
// findSkills(query) returns one selected GitHub input; ambiguous choices belong to the caller.
export async function findSkills() {
  throw new KitError('missing', 'search-unavailable', 'Keyword search is unavailable; provide a GitHub link or local skill directory');
}

function request(url, env, redirects = 0) {
  return new Promise((resolveRequest, reject) => {
    const target = new URL(url);
    if (target.protocol !== 'https:' || !['api.github.com', 'codeload.github.com', 'github.com'].includes(target.hostname) || target.username || target.password || redirects > 5) {
      reject(new KitError('error', 'source-url', 'Unsupported source URL or too many redirects'));
      return;
    }
    const headers = { 'User-Agent': 'agent-kit', Accept: 'application/vnd.github+json' };
    if (target.hostname === 'api.github.com' && (env.GITHUB_TOKEN || env.GH_TOKEN)) headers.Authorization = `Bearer ${env.GITHUB_TOKEN || env.GH_TOKEN}`;
    const req = get(target, { headers }, (response) => {
      const status = response.statusCode;
      if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
        response.resume();
        resolveRequest(request(new URL(response.headers.location, target).href, env, redirects + 1));
        return;
      }
      if (status !== 200) {
        response.resume();
        const code = status === 429 || (status === 403 && response.headers['x-ratelimit-remaining'] === '0') ? 'source-rate-limit'
          : [401, 403].includes(status) ? 'source-permission' : status === 404 ? 'source-not-found-or-private' : 'source-http';
        reject(new KitError('missing', code, 'Source request failed; availability and permissions require review', { status }));
        return;
      }
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxBytes) response.destroy(new KitError('error', 'source-too-large', 'Source exceeds download size limit'));
        else chunks.push(chunk);
      });
      response.on('end', () => resolveRequest(Buffer.concat(chunks)));
      response.on('error', reject);
    });
    req.setTimeout(30_000, () => req.destroy(new KitError('missing', 'source-network', 'Source request timed out')));
    req.on('error', (error) => reject(error instanceof KitError ? error : new KitError('missing', 'source-network', 'Unable to reach source')));
  });
}

function archiveFiles(compressed) {
  let tar;
  try { tar = gunzipSync(compressed, { maxOutputLength: maxBytes * 2 }); } catch {
    throw new KitError('error', 'invalid-archive', 'Source archive is invalid or too large');
  }
  const files = [];
  let extended = {};
  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const field = (start, length) => header.subarray(start, start + length).toString('utf8').replace(/\0.*$/s, '');
    const size = Number.parseInt(field(124, 12).trim(), 8);
    if (!Number.isSafeInteger(size) || size < 0 || offset + 512 + size > tar.length) throw new KitError('error', 'invalid-archive', 'Invalid archive entry');
    const content = tar.subarray(offset + 512, offset + 512 + size);
    const type = field(156, 1);
    const prefix = field(345, 155);
    let path = extended.path ?? `${prefix ? `${prefix}/` : ''}${field(0, 100)}`;
    if (type === 'x') {
      extended = {};
      for (let pos = 0; pos < content.length;) {
        const space = content.indexOf(32, pos), length = Number(content.subarray(pos, space).toString());
        if (space < pos || !Number.isSafeInteger(length) || length <= space - pos + 1 || pos + length > content.length) throw new KitError('error', 'invalid-archive', 'Invalid archive metadata');
        const record = content.subarray(space + 1, pos + length - 1).toString('utf8');
        const equals = record.indexOf('=');
        extended[record.slice(0, equals)] = record.slice(equals + 1);
        pos += length;
      }
    } else if (type !== 'g') {
      extended = {};
      path = path.split('/').slice(1).join('/');
      if (path && type !== '5') files.push({ path, content, type });
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

export async function fetchSource(input, { env = process.env } = {}) {
  const url = input.startsWith('https://') ? new URL(input) : new URL(`https://github.com/${input}`);
  const parts = url.pathname.replace(/\.git$/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const [owner, repo, mode, ref = 'HEAD', ...rest] = parts;
  if (url.hostname !== 'github.com' || !/^[A-Za-z0-9_.-]+$/.test(owner ?? '') || !/^[A-Za-z0-9_.-]+$/.test(repo ?? '') || (mode && mode !== 'tree')) {
    throw new KitError('missing', 'source-url', 'Use a GitHub repository or tree link');
  }
  const endpoint = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  let metadata;
  try { metadata = JSON.parse((await request(`${endpoint}/commits/${encodeURIComponent(mode ? ref : 'HEAD')}`, env)).toString('utf8')); } catch (error) {
    if (error instanceof KitError) throw error;
    throw new KitError('error', 'source-metadata', 'Invalid source commit metadata');
  }
  if (!/^[a-f0-9]{40}$/i.test(metadata.sha ?? '')) throw new KitError('error', 'source-commit', 'Source did not resolve to a commit');
  const path = rest.join('/');
  if (path.split('/').some((part) => part === '..' || part === '.')) throw new KitError('error', 'path-escape', 'Invalid source path');
  const all = archiveFiles(await request(`https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tar.gz/${metadata.sha}`, env));
  const prefix = path ? `${path}/` : '';
  const selected = all.filter((file) => file.path.startsWith(prefix)).map((file) => ({ ...file, path: file.path.slice(prefix.length) }));
  if (selected.some((file) => !['', '0'].includes(file.type))) throw new KitError('conflict', 'source-link', 'Source skill contains links or unsupported archive entries');
  if (path) for (const file of all.filter((file) => /^(?:LICENSE|COPYING|NOTICE)(?:[.-][^/]*)?$/i.test(file.path) && ['', '0'].includes(file.type))) {
    if (!selected.some((entry) => entry.path === file.path)) selected.push(file);
  }
  return { files: selected.map(({ path: file, content }) => ({ path: file, content })),
    source: { type: 'upstream', repo: `https://github.com/${owner}/${repo}`, path: path || '.', commit: metadata.sha, modified: false, note: '' } };
}

function localSource(input, env, home) {
  const expanded = input === '~' ? env.HOME || env.USERPROFILE : input.startsWith('~/') ? join(env.HOME || env.USERPROFILE || '', input.slice(2)) : input;
  const dir = resolve(home, expanded), files = [];
  function visit(rel = '') {
    for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      const abs = resolveInside(dir, path);
      if (lstatSync(abs).isSymbolicLink()) throw new KitError('conflict', 'source-link', 'Source skill contains a symbolic link');
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) files.push({ path, content: readFileSync(abs) });
      else throw new KitError('conflict', 'source-file-type', 'Source skill contains an unsupported file type');
    }
  }
  try {
    const rel = relative(realpathSync(home), realpathSync(dir));
    if (rel === join('.claude', 'skills') || rel.startsWith(`${join('.claude', 'skills')}${sep}`)) {
      throw new KitError('conflict', 'maintenance-source', 'Kit maintenance skills must stay outside the catalog');
    }
    visit();
  } catch (error) {
    if (error instanceof KitError) throw error;
    throw new KitError('missing', 'source-unavailable', 'Cannot read source skill directory');
  }
  return { files, source: { type: 'local', modified: false, note: '' } };
}

function detectLicense(files, supplied) {
  const texts = files.filter((file) => /(?:^|\/)(?:LICENSE|COPYING)(?:[.-][^/]*)?$/i.test(file.path)).map((file) => Buffer.from(file.content).toString('utf8'));
  for (const text of texts) {
    const spdx = /SPDX-License-Identifier:\s*(MIT|Apache-2\.0|BSD-2-Clause|BSD-3-Clause|ISC|0BSD|CC-BY-4\.0)\s*$/m.exec(text);
    if (spdx) return spdx[1];
    if (/^MIT License\s*$/m.test(text) || /Permission is hereby granted, free of charge/.test(text)) return 'MIT';
    if (/Apache License[\s\S]*Version 2\.0/.test(text)) return 'Apache-2.0';
    if (/^ISC License\s*$/m.test(text)) return 'ISC';
    if (/BSD 3-Clause/.test(text)) return 'BSD-3-Clause';
    if (/BSD 2-Clause/.test(text)) return 'BSD-2-Clause';
    if (/Zero-Clause BSD|0BSD/.test(text)) return '0BSD';
    if (/Creative Commons Attribution 4\.0|CC-BY-4\.0/.test(text)) return 'CC-BY-4.0';
  }
  return supplied && texts.length ? supplied : texts.length ? 'unknown' : null;
}

export async function kitAdd({ home, input, pack, when, agents, fetchSource: fetch = fetchSource, findSkills: find = findSkills, env = process.env }) {
  assertCleanKitTree(home);
  assertDevelopmentKit(home, env);
  if (!input || typeof input !== 'string') throw new KitError('missing', 'input-required', 'Provide a skill path, GitHub link or keyword');
  if (typeof when !== 'string' || !when.trim()) throw new KitError('missing', 'when-required', 'Describe when to use this skill');
  if (!Array.isArray(agents) || !agents.length || agents.some((agent) => !supportedAgents.has(agent))) throw new KitError('missing', 'agents-required', 'Choose supported agents explicitly');
  let kind = classifySource(input);
  // Resolve relative directories against the kit clone, never the process directory.
  if (kind === 'keyword' && lstatDirectoryWithSkill(resolve(home, input))) kind = 'path';
  let data;
  if (kind === 'path') data = localSource(input, env, home);
  else {
    const selected = kind === 'keyword' ? await find(input) : input;
    if (typeof selected !== 'string' || classifySource(selected) !== 'github') throw new KitError('missing', 'search-selection-required', 'Search must select one GitHub source');
    data = await fetch(selected, { env });
  }
  const files = data?.files ?? [];
  const skill = files.find((file) => file.path === 'SKILL.md');
  if (!skill) throw new KitError('missing', 'skill-file-missing', 'Source must contain SKILL.md');
  const frontmatter = /^---\s*\r?\n([\s\S]*?)^---\s*$/m.exec(Buffer.from(skill.content).toString('utf8'));
  const match = frontmatter && /^name:\s*([^\r\n]+)$/m.exec(frontmatter[1]);
  const frontName = match?.[1].trim().replace(/^(['"])(.*)\1$/, '$2');
  const name = data.name ?? frontName;
  if (!name || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || frontName !== name) throw new KitError('conflict', 'frontmatter-name', 'Skill frontmatter name must match the skill name');
  if (excluded.has(name)) throw new KitError('conflict', 'excluded-skill', `Skill is not eligible for the kit: ${name}`);
  for (const file of files) {
    if (typeof file.path !== 'string' || !file.path || file.path.includes('\\') || file.path.split('/').some((part) => !part || part === '.' || part === '..') || file.path.startsWith('/') || /^[A-Za-z]:/.test(file.path)) {
      throw new KitError('conflict', 'source-path', 'Source contains an unsafe file path');
    }
  }
  const license = detectLicense(files, data.license);
  const decision = decideKind({ license });
  const source = data.source ?? { type: 'unknown', modified: false, note: '' };
  const verified = source.type === 'local' || (source.type === 'upstream' && /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(source.repo ?? '') && source.path && /^[a-f0-9]{40}$/i.test(source.commit ?? ''));
  const item = {
    id: `${decision === 'skill' ? 'skill' : 'remote-skill'}:${name}`,
    kind: decision === 'skill' ? 'skill' : 'remote-skill', name, when: when.trim(), agents: [...new Set(agents)], manager: 'kit',
    source, status: verified && (decision === 'skill' || source.type === 'upstream') ? 'active' : 'pending', license: license ?? 'none',
    licenseFiles: decision === 'skill' ? files.filter((file) => /(?:^|\/)(?:LICENSE|COPYING)(?:[.-][^/]*)?$/i.test(file.path)).map((file) => file.path) : [],
    requires: [], optional: [], provides: [], notices: [],
  };
  if (item.kind === 'remote-skill' && source.type === 'local') item.status = 'pending';
  const copied = item.kind === 'skill' ? [...files] : [];
  if (item.kind === 'skill') {
    const notice = `Imported skill: ${name}\nLicense: ${license}\nSource: ${source.repo ?? source.type}${source.path ? ` (${source.path})` : ''}${source.commit ? ` at ${source.commit}` : ''}\n`;
    if (!copied.some((file) => file.path === 'NOTICE')) copied.push({ path: 'NOTICE', content: notice });
    item.notices.push(`skills/${name}/NOTICE`);
  }
  const docs = `# ${name}\n\nKhi nào dùng: ${item.when}\n\nGiấy phép: ${item.license}\n\nTrạng thái: ${item.status}\n`;
  const findings = scanPrivate([...files, { path: 'catalog-item.json', content: JSON.stringify(item, null, 2) }, { path: `docs/skills/${name}.md`, content: docs }], { terms: readPrivateTerms(env) });
  if (findings.length) throw new KitError('conflict', 'private-data', 'Private data found in source or metadata; nothing was written', { findings });
  const plan = { item, pack, files: copied, licenseFiles: [], docs };
  plan.changes = addItemToKit(home, plan, { dryRun: true });
  return plan;
}

function lstatDirectoryWithSkill(dir) {
  try { return lstatSync(join(dir, 'SKILL.md')).isFile(); } catch { return false; }
}
