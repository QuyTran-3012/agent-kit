import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, sep } from 'node:path';
import { readJsonFile } from '../json-file.mjs';
import { resolveInside } from '../paths.mjs';
import { KitError } from '../result.mjs';
import { assertCleanKitTree } from './kit-tree.mjs';

export function readKitFiles(home) {
  const read = (file) => {
    const result = readJsonFile(resolveInside(home, file), { label: file, maxSchema: 1 });
    if (!result) throw new KitError('missing', 'kit-file-missing', `Missing ${file}`);
    return result.value;
  };
  return { catalog: read('catalog.json'), packs: read('packs.json') };
}

export function addItemToKit(home, { item, pack, files = [], docs, licenseFiles = [] }, { dryRun = false } = {}) {
  assertCleanKitTree(home);
  const { catalog, packs } = readKitFiles(home);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.name) || item.id !== `${item.kind}:${item.name}`) {
    throw new KitError('error', 'invalid-name', 'Use a valid kebab-case skill name');
  }
  if (catalog.items.some((entry) => entry.id === item.id || entry.name === item.name)
      || existsSync(resolveInside(home, `skills/${item.name}`)) || existsSync(resolveInside(home, `docs/skills/${item.name}.md`))) {
    throw new KitError('conflict', 'duplicate-name', `Name already exists: ${item.name}`);
  }
  if (pack && !Object.hasOwn(packs.packs, pack)) throw new KitError('missing', 'unknown-pack', `Unknown pack: ${pack}`);
  if (item.status === 'active' && !pack) throw new KitError('missing', 'pack-required', 'Choose a pack');
  const writes = new Map();
  if (item.kind === 'skill') {
    for (const file of [...files, ...licenseFiles]) {
      if (writes.has(`skills/${item.name}/${file.path}`)) throw new KitError('conflict', 'duplicate-file', 'Source contains duplicate file paths');
      writes.set(`skills/${item.name}/${file.path}`, file.content);
    }
  }
  writes.set(`docs/skills/${item.name}.md`, docs ?? `# ${item.name}\n\nKhi nào dùng: ${item.when}\n`);
  catalog.items.push(item);
  if (item.status === 'active') packs.packs[pack].items.push(item.id);
  writes.set('catalog.json', `${JSON.stringify(catalog, null, 2)}\n`);
  writes.set('packs.json', `${JSON.stringify(packs, null, 2)}\n`);
  const prepared = [...writes].map(([path, content]) => {
    const abs = resolveInside(home, path);
    const rel = relative(resolveInside(home, `skills/${item.name}`), abs);
    if (path.startsWith(`skills/${item.name}/`) && (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))) {
      throw new KitError('error', 'path-escape', 'Source file escapes the skill directory');
    }
    return { path, abs, content };
  });
  if (!dryRun) for (const { abs, content } of prepared) {
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return prepared.map(({ path }) => ({ op: 'write', path }));
}
