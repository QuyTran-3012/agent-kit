import { existsSync } from 'node:fs';
import { resolveInside } from './paths.mjs';
import { readKitJson } from './catalog.mjs';
import { remoteSourceUrl } from './remote-skill.mjs';

const licenses = new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD', 'CC-BY-4.0']);
const agents = new Set(['claude', 'codex', 'antigravity']);

export function validateKit(kit) {
  const issues = [];
  const issue = (code, message, extra = {}) => issues.push({ level: 'error', code, ...extra, message });
  const catalog = readKitJson(kit, 'catalog.json');
  const packs = readKitJson(kit, 'packs.json');
  const tools = readKitJson(kit, 'tools/tools.json');
  const items = new Map();
  for (const item of catalog.items) {
    const { id, kind, name } = item;
    if (items.has(id)) issue('duplicate-id', `Duplicate item: ${id}`, { id });
    else items.set(id, item);
    if (id !== `${kind}:${name}`) issue('bad-id', `Invalid item ID: ${id}`, { id });
    if (kind === 'skill' && !['kit', 'specify'].includes(item.manager)) issue('bad-manager', `Invalid manager for ${id}`, { id });
    for (const agent of item.agents ?? []) if (!agents.has(agent)) issue('bad-agent', `Invalid agent: ${agent}`, { id });
    if (item.source?.type === 'upstream' && (item.status ?? 'active') === 'active' && (!item.source.repo || (kind !== 'plugin' && !item.source.path) || !/^[a-f\d]{40}$/i.test(item.source.commit ?? ''))) issue('source-incomplete', `Incomplete source for ${id}`, { id });
    if (item.source?.modified && !item.source.note?.trim()) issue('modified-without-note', `Modified source has no note: ${id}`, { id });
    const distributed = (item.status ?? 'active') === 'active';
    if (kind === 'skill' && item.manager === 'kit' && distributed) {
      const path = `skills/${name}/SKILL.md`;
      const content = kit.readText(path);
      if (content === null) issue('missing-skill-file', `Missing skill file: ${path}`, { id, path });
      else {
        const match = /^---\s*\r?\n([\s\S]*?)^---\s*$/m.exec(content);
        const frontName = match && /^name:\s*(.+)\s*$/m.exec(match[1]);
        if (!frontName || frontName[1].trim().replace(/^(["'])(.*)\1$/, '$2') !== name) issue('frontmatter-name', `Invalid frontmatter name: ${path}`, { id, path });
      }
      if (!licenses.has(item.license)) issue('license-not-redistributable', `License is not redistributable: ${id}`, { id });
      for (const file of item.licenseFiles ?? []) {
        const path = file.startsWith('skills/') ? file : `skills/${name}/${file}`;
        if (!kit.read(path)) issue('license-missing', `Missing license file: ${path}`, { id, path });
      }
    }
    if (kind === 'remote-skill') {
      try { remoteSourceUrl(item.source); } catch { issue('source-incomplete', `Incomplete remote source for ${id}`, { id }); }
      if (typeof item.license !== 'string' || !item.license.trim()) issue('license-missing', `Missing remote license: ${id}`, { id });
      const path = `skills/${name}/`;
      if (kit.list(path).length || (kit.sha === null && kit.home && existsSync(resolveInside(kit.home, path)))) issue('remote-skill-content', `Remote skill must not be copied into the kit: ${id}`, { id, path });
    }
    if ((kind === 'skill' && distributed) || kind === 'remote-skill') {
      const path = `docs/skills/${name}.md`;
      if (!kit.read(path)) issue('docs-missing', `Missing documentation: ${path}`, { id, path });
    }
    if (kind === 'cli' && !Object.hasOwn(tools.tools, id)) issue('tool-missing', `Missing tool definition: ${id}`, { id });
  }
  for (const item of catalog.items) for (const ref of [...(item.requires ?? []), ...(item.optional ?? [])]) if (!items.has(ref)) issue('unknown-ref', `Unknown reference: ${ref}`, { id: item.id });
  const colors = new Map();
  function visit(id) {
    if (colors.get(id) === 1) { issue('dependency-cycle', `Dependency cycle at ${id}`, { id }); return; }
    if (colors.get(id) === 2) return;
    colors.set(id, 1);
    for (const ref of items.get(id)?.requires ?? []) if (items.has(ref)) visit(ref);
    colors.set(id, 2);
  }
  for (const id of items.keys()) visit(id);
  for (const [name, pack] of Object.entries(packs.packs)) {
    const provided = new Map();
    for (const id of pack.items ?? []) {
      const item = items.get(id);
      if (!item) { issue('unknown-ref', `Unknown pack item: ${id}`, { id }); continue; }
      if (item.status !== 'active') issue('pack-inactive-item', `Inactive item in pack ${name}: ${id}`, { id });
      for (const capability of item.provides ?? []) {
        if (provided.has(capability) && provided.get(capability) !== id) issue('provides-conflict', `Conflicting capability in pack ${name}: ${capability}`, { id });
        else provided.set(capability, id);
      }
    }
  }
  return issues;
}
