import { readKitJson, resolveSelection } from './catalog.mjs';
import { previewAgentsSkills } from './agents-link.mjs';
import { readLocal } from './local-state.mjs';
import { elementKey } from './elements.mjs';
import { hashContent } from './hash.mjs';
import { stableStringify } from './json-file.mjs';
import { renderPath } from './render-path.mjs';
import { readLock } from './lock.mjs';
import { lockedRemoteSkill } from './remote-skill.mjs';
import { renderRouter } from './router.mjs';
import { KitError } from './result.mjs';

export function buildTarget({ kit, catalog, selection, root, allowArchived = false, remoteSkills = new Map() }) {
  const entries = [], items = {};
  const read = (path) => {
    const content = kit.read(path);
    if (content === null) throw new KitError('error', 'missing-file', `Missing ${path}`);
    return content;
  };
  const file = (id, path, source, extra = {}) => {
    const content = read(source);
    entries.push({ id, type: 'file', path, content, hash: hashContent(content), ...extra });
  };
  const element = (id, path, value) => entries.push({ id, type: 'element', path,
    key: elementKey(value), content: value.value,
    hash: hashContent(stableStringify(value.value)) });
  const names = [];
  for (const [id, { item, reasons }] of resolveSelection(catalog, selection, { allowArchived })) {
    items[id] = { kind: item.kind, manager: item.manager, ...(item.license ? { license: item.license } : {}),
      reasons, source: item.source, appliedVersion: kit.version };
    if (item.kind === 'mcp') {
      const server = readKitJson(kit, 'mcp/servers.json').servers?.[id];
      if (!server || server.scope !== 'project' || Boolean(server.command) === Boolean(server.url)
          || (server.command !== undefined && typeof server.command !== 'string')
          || (server.url !== undefined && typeof server.url !== 'string')
          || !Array.isArray(server.args ?? []) || (server.args ?? []).some((arg) => typeof arg !== 'string')
          || !Array.isArray(server.env ?? []) || (server.env ?? []).some((name) => typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
          || !Array.isArray(server.agents) || !server.agents.length
          || server.agents.some((agent) => !['claude', 'codex', 'antigravity'].includes(agent))) {
        throw new KitError('conflict', 'invalid-mcp-server', `Invalid project MCP definition: ${id}`);
      }
      const name = id.slice(4);
      for (const agent of server.agents ?? []) {
        if (!(item.agents ?? []).includes(agent)) continue;
        const value = server.command ? { command: server.command, args: server.args ?? [] } : { url: server.url };
        if (agent === 'codex') {
          if (server.env?.length) {
            if (!server.command) throw new KitError('missing', 'mcp-auth-manual', `Configure HTTP authentication separately for ${id}`);
            value.env_vars = server.env;
          }
          element(id, '.codex/config.toml', { format: 'toml', table: 'mcp_servers', key: name, value });
        } else if (agent === 'claude' || agent === 'antigravity') {
          if (server.env?.length && agent === 'antigravity') {
            throw new KitError('missing', 'mcp-env-manual', `Configure environment variables privately for ${id} in Antigravity; variable interpolation is unverified`);
          }
          if (server.env?.length && server.url) throw new KitError('missing', 'mcp-auth-manual', `Configure HTTP authentication separately for ${id}`);
          if (server.env?.length) value.env = Object.fromEntries(server.env.map((name) => [name, '${' + name + '}']));
          if (server.url && agent === 'claude') value.type = 'http';
          element(id, agent === 'claude' ? '.mcp.json' : '.agents/mcp_config.json', { format: 'jsonkey', pointer: '/mcpServers', key: name, value });
        }
      }
      continue;
    }
    if (item.kind === 'remote-skill') {
      const remote = remoteSkills.get(id) ?? lockedRemoteSkill({ root, item, lock: readLock(root) });
      if (!remote) throw new KitError('missing', 'source-unreachable', `Remote skill content must be prefetched: ${id}`);
      names.push(item.name);
      items[id].appliedCommit = item.source.commit;
      items[id].contentHash = remote.hash;
      for (const { path, content } of remote.files) {
        entries.push({ id, type: 'file', path: `.claude/skills/${item.name}/${path}`, content, hash: hashContent(content) });
      }
      continue;
    }
    if (item.kind !== 'skill' || item.manager !== 'kit') continue;
    names.push(item.name);
    const prefix = `skills/${item.name}/`;
    for (const source of kit.list(prefix)) file(id, `.claude/${source}`, source);
    for (const source of item.licenseFiles ?? []) {
      if (source.startsWith(prefix)) continue;
      // Older catalogs use a filename relative to the skill directory.
      if (!source.includes('/') && kit.read(`${prefix}${source}`) !== null) continue;
      file(id, `.agent-kit/licenses/${source.replace(/^licenses\//, '')}`, source);
    }
  }
  for (const [path, source] of [['AGENTS.md', 'rules/templates/AGENTS.md'], ['CLAUDE.md', 'rules/templates/CLAUDE.md'], ['memory.md', 'memory/template.md']]) {
    file('core:project-files', path, source, { createOnly: true });
  }
  for (const [path, name] of [['AGENTS.md', 'base'], ['CLAUDE.md', 'claude']]) {
    let content = read(`rules/${name}.md`).toString('utf8').replace(/\r\n/g, '\n');
    if (content && !content.endsWith('\n')) content += '\n';
    entries.push({ id: 'core:rules', type: 'block', path, key: name, version: kit.version, content, hash: hashContent(content) });
  }
  for (const value of ['@AGENTS.md', '@memory.md']) element('core:imports', 'CLAUDE.md', { format: 'line', value });
  for (const [path, source] of [['.claude/hooks/scan-staged.sh', 'hooks/scan-staged.sh'], ['.claude/hooks/block-secrets-on-commit.sh', 'hooks/block-secrets-on-commit.sh'], ['.githooks/pre-commit', 'hooks/git-pre-commit']]) {
    file('core:hooks', path, source, { mode: 0o755 });
  }
  for (const value of readKitJson(kit, 'hooks/permissions.json').elements) element('core:permissions', '.claude/settings.json', value);
  const preview = previewAgentsSkills(root, names);
  const ignoreLines = [...preview.ignoreLines];
  if (preview.state === 'link-ok' && ['symlink', 'junction'].includes(readLocal(root).links?.mode)) ignoreLines.push('.agents/skills');
  for (const value of ['.agent-kit/local.json', '.agent-kit/txn/', ...ignoreLines]) {
    element('core:gitignore', '.gitignore', { format: 'line', value });
  }
  const content = renderRouter({ lock: { items }, catalog });
  entries.push({ id: 'core:router', type: 'file', path: '.agent-kit/ROUTER.md', content, hash: hashContent(content) });
  // The transaction verifies a file's final hash after applying its blocks and imports.
  for (const entry of entries.filter((e) => e.createOnly)) {
    const additions = entries.filter((e) => e.path === entry.path && e !== entry).map((e) => ({ op: 'create', entry: e }));
    entry.content = renderPath(entry.path, entry.content.toString('utf8'), additions).content;
    entry.hash = hashContent(entry.content);
  }
  return { entries, items };
}
