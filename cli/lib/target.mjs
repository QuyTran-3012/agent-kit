import { readKitJson, resolveSelection } from './catalog.mjs';
import { previewAgentsSkills } from './agents-link.mjs';
import { readLocal } from './local-state.mjs';
import { elementKey } from './elements.mjs';
import { hashContent } from './hash.mjs';
import { stableStringify } from './json-file.mjs';
import { renderPath } from './render-path.mjs';
import { renderRouter } from './router.mjs';
import { KitError } from './result.mjs';

export function buildTarget({ kit, catalog, selection, root, allowArchived = false }) {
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
