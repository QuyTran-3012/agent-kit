import { KitError } from './result.mjs';

export function readKitJson(kit, path) {
  const raw = kit.readText(path);
  if (raw === null) throw new KitError('error', 'missing-file', `Missing ${path}`);
  let value;
  try { value = JSON.parse(raw); } catch { throw new KitError('error', 'invalid-json', `Invalid JSON in ${path}`); }
  if (value?.schemaVersion > 1) throw new KitError('missing', 'schema-too-new', `${path}: schema version is too new`);
  return value;
}

export function loadCatalog(kit) {
  const catalog = readKitJson(kit, 'catalog.json');
  const packs = readKitJson(kit, 'packs.json');
  const tools = readKitJson(kit, 'tools/tools.json');
  return {
    items: new Map(catalog.items.map((item) => [item.id, item])),
    packs: new Map(Object.entries(packs.packs).map(([name, pack]) => [name, { name, required: false, description: '', items: [], signals: [], ...pack }])),
    tools: new Map(Object.entries(tools.tools)),
  };
}

export function resolveName(catalog, name) {
  if (name.startsWith('pack:')) {
    const id = name.slice(5);
    if (catalog.packs.has(id)) return { type: 'pack', id };
  } else if (name.includes(':')) {
    if (catalog.items.has(name)) return { type: 'item', id: name };
  } else {
    const candidates = [...catalog.items.keys()].filter((id) => id.slice(id.indexOf(':') + 1) === name);
    if (catalog.packs.has(name)) candidates.push(`pack:${name}`);
    candidates.sort();
    if (candidates.length > 1) throw new KitError('missing', 'ambiguous-name', `Ambiguous name: ${name}`, { candidates });
    if (candidates.length === 1) return candidates[0].startsWith('pack:') ? { type: 'pack', id: name } : { type: 'item', id: candidates[0] };
  }
  throw new KitError('missing', 'unknown-name', `Unknown name: ${name}`);
}

export function resolveSelection(catalog, { packs = [], ids = [] } = {}, { allowArchived = false } = {}) {
  const selected = new Map(), colors = new Map();
  function add(id, reason) {
    const item = catalog.items.get(id);
    if (!item) throw new KitError('missing', 'unknown-name', `Unknown item: ${id}`);
    if (item.status === 'pending') throw new KitError('missing', 'item-pending', `Item is pending: ${id}`);
    if (item.status === 'archived' && !allowArchived) throw new KitError('missing', 'item-archived', `Item is archived: ${id}`);
    if (colors.get(id) === 1) throw new KitError('error', 'dependency-cycle', `Dependency cycle at ${id}`);
    if (!selected.has(id)) selected.set(id, { item, reasons: [] });
    const reasons = selected.get(id).reasons;
    if (!reasons.includes(reason)) reasons.push(reason);
    if (colors.get(id) === 2) return;
    colors.set(id, 1);
    for (const dependency of item.requires ?? []) add(dependency, `requires:${id}`);
    colors.set(id, 2);
  }
  for (const name of new Set(['core', ...packs])) {
    const pack = catalog.packs.get(name);
    if (!pack) throw new KitError('missing', 'unknown-name', `Unknown pack: ${name}`);
    for (const id of pack.items) add(id, `pack:${name}`);
  }
  for (const id of ids) add(id, 'direct');
  for (const value of selected.values()) value.reasons.sort();
  return new Map([...selected].sort(([a], [b]) => a.localeCompare(b, 'en')));
}
