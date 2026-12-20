import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { resolveInside } from '../paths.mjs';
import { KitError } from '../result.mjs';
import { readKitFiles } from './catalog-write.mjs';
import { assertCleanKitTree, assertDevelopmentKit } from './kit-tree.mjs';
import { scanPrivate, readPrivateTerms } from './privacy.mjs';
import { checkSource, sameTree, upstreamFetch } from './source-check.mjs';
import { threeWay, textDiff } from './three-way.mjs';

export function selectItems(catalog, ids = []) {
  for (const id of ids) if (!catalog.items.some((item) => item.id === id)) throw new KitError('missing', 'unknown-item', `Unknown catalog ID: ${id}`);
  return catalog.items.filter((item) => !ids.length || ids.includes(item.id));
}

function safeFiles(files) {
  if (!Array.isArray(files)) return null;
  const seen = new Set();
  for (const file of files) {
    if (typeof file.path !== 'string' || !file.path || file.path.includes('\\') || file.path.includes(':')
        || file.path.split('/').some((part) => !part || part === '.' || part === '..' || part === '.git') || seen.has(file.path)
        || !(typeof file.content === 'string' || Buffer.isBuffer(file.content))) {
      throw new KitError('conflict', 'source-path', 'Upstream contains unsafe or duplicate files');
    }
    seen.add(file.path);
  }
  for (const path of seen) {
    const parts = path.split('/');
    while (parts.length > 1) {
      parts.pop();
      if (seen.has(parts.join('/'))) throw new KitError('conflict', 'source-path', 'Upstream file paths overlap');
    }
  }
  return files.map((file) => ({ path: file.path, content: Buffer.from(file.content) }));
}

function storedFiles(home, name) {
  const files = [];
  function visit(path = '') {
    const rel = `skills/${name}${path ? `/${path}` : ''}`, abs = resolveInside(home, rel);
    if (!existsSync(abs)) return;
    if (lstatSync(abs).isSymbolicLink()) throw new KitError('conflict', 'source-link', 'Stored skill contains a symbolic link');
    if (!lstatSync(abs).isDirectory()) throw new KitError('conflict', 'source-file-type', 'Stored skill is not a directory');
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      const child = path ? `${path}/${entry.name}` : entry.name;
      if (entry.isDirectory()) visit(child);
      else if (entry.isFile()) files.push({ path: child, content: readFileSync(resolveInside(home, `skills/${name}/${child}`)) });
      else throw new KitError('conflict', 'source-link', 'Stored skill contains links or unsupported files');
    }
  }
  visit();
  return files;
}

function notice(item, commit) {
  return `Imported skill: ${item.name}\nLicense: ${item.license}\nSource: ${item.source.repo} (${item.source.path}) at ${commit}\n`;
}

function preview(oldFiles, localFiles, nextFiles) {
  const old = new Map(oldFiles.map((file) => [file.path, file.content]));
  const local = new Map(localFiles.map((file) => [file.path, file.content]));
  const next = new Map(nextFiles.map((file) => [file.path, file.content]));
  const changes = [];
  let conflict = false;
  for (const path of new Set([...old.keys(), ...local.keys(), ...next.keys()])) {
    const base = old.get(path), ours = local.get(path), theirs = next.get(path);
    if (base?.equals(theirs) || (!base && !theirs)) continue;
    const unchanged = base?.equals(ours) || (!base && !ours);
    const identical = ours?.equals(theirs) || (!ours && !theirs);
    let merged;
    if (!unchanged && !identical) {
      if (!base || !ours || !theirs || [base, ours, theirs].some((value) => value.includes(0))) conflict = true;
      else {
        const result = threeWay(base.toString('utf8'), ours.toString('utf8'), theirs.toString('utf8'));
        conflict ||= result.conflict;
        merged = result.merged;
      }
    } else merged = theirs?.toString('utf8') ?? null;
    const binary = [base, theirs].some((value) => value?.includes(0));
    changes.push({ op: 'review', path, diff: binary ? `Binary files differ: ${path}` : textDiff(base?.toString('utf8') ?? '', theirs?.toString('utf8') ?? '', path),
      ...(merged == null ? {} : { merged }) });
  }
  return { conflict, changes };
}

export async function syncKit({ home, env = process.env, ids = [], fetch = upstreamFetch(env), dryRun = false, confirmGone = [] }) {
  assertCleanKitTree(home);
  assertDevelopmentKit(home, env);
  if (!ids.length) throw new KitError('missing', 'ids-required', 'Select catalog IDs to sync');
  const { catalog, packs } = readKitFiles(home);
  const selected = selectItems(catalog, ids);
  for (const id of confirmGone) if (!ids.includes(id)) throw new KitError('missing', 'confirmation-selection', 'Confirmed missing IDs must also be selected');
  const items = [], changes = [], writes = [], removes = [];
  let catalogChanged = false, packsChanged = false;
  const terms = readPrivateTerms(env);
  for (const item of selected) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.name)) throw new KitError('conflict', 'invalid-name', 'Invalid catalog name');
    const checked = await checkSource(item, { fetch, confirmGone: confirmGone.includes(item.id) });
    const row = { id: item.id, state: checked.state, status: 'unchanged' };
    items.push(row);
    if (checked.state === 'gone-confirmed') {
      item.status = 'archived';
      row.status = 'archived';
      catalogChanged = true;
      for (const pack of Object.values(packs.packs)) {
        const filtered = pack.items.filter((id) => id !== item.id);
        if (filtered.length !== pack.items.length) { pack.items = filtered; packsChanged = true; }
      }
      continue;
    }
    if (checked.state !== 'newer') continue;
    const next = safeFiles(checked.detail.files), old = safeFiles(checked.detail.oldFiles);
    const findings = scanPrivate(next ?? [], { terms });
    if (findings.length) throw new KitError('conflict', 'private-data', 'Private data found in upstream; nothing was written', { findings });
    if (item.kind === 'remote-skill') {
      item.source.commit = checked.detail.commit;
      row.status = 'updated';
      catalogChanged = true;
      continue;
    }
    if (item.kind !== 'skill' || item.manager !== 'kit' || !old || !next) { row.status = 'needs-review'; continue; }
    let local = storedFiles(home, item.name);
    // kit-add creates a notice when upstream has none. Compare only that exact
    // generated notice separately; every other stored file must match upstream.
    const generated = !old.some((file) => file.path === 'NOTICE') && local.find((file) => file.path === 'NOTICE')?.content.equals(Buffer.from(notice(item, item.source.commit)));
    if (generated) local = local.filter((file) => file.path !== 'NOTICE');
    if (item.source.modified !== false) {
      const review = preview(old, local, next);
      changes.push(...review.changes.map((change) => ({ ...change, id: item.id, path: `skills/${item.name}/${change.path}` })));
      row.status = review.conflict ? 'conflict' : 'needs-review';
      continue;
    }
    if (!sameTree(local, old)) { row.status = 'needs-review'; continue; }
    // A changed license or skill identity requires a separate review.
    const licenses = item.licenseFiles ?? [];
    const identity = next.find((file) => file.path === 'SKILL.md')?.content.toString('utf8');
    if (!identity || !new RegExp(`^name:\\s*['"]?${item.name}['"]?\\s*$`, 'm').test(identity)
        || licenses.some((path) => !old.find((file) => file.path === path)?.content.equals(next.find((file) => file.path === path)?.content ?? Buffer.alloc(0)))) {
      row.status = 'needs-review'; continue;
    }
    const replacement = [...next];
    if (generated && !next.some((file) => file.path === 'NOTICE')) replacement.push({ path: 'NOTICE', content: Buffer.from(notice(item, checked.detail.commit)) });
    for (const file of replacement) writes.push({ path: `skills/${item.name}/${file.path}`, content: file.content });
    for (const file of local) if (!replacement.some((entry) => entry.path === file.path)) removes.push(`skills/${item.name}/${file.path}`);
    item.source.commit = checked.detail.commit;
    row.status = 'updated';
    catalogChanged = true;
  }
  if (catalogChanged) writes.push({ path: 'catalog.json', content: `${JSON.stringify(catalog, null, 2)}\n` });
  if (packsChanged) writes.push({ path: 'packs.json', content: `${JSON.stringify(packs, null, 2)}\n` });
  const findings = scanPrivate([...writes, ...changes.filter((change) => change.diff).map((change) => ({ path: change.path, content: change.diff + (change.merged ?? '') }))], { terms });
  if (findings.length) throw new KitError('conflict', 'private-data', 'Private data found in sync plan; nothing was written', { findings });
  // Validate every path and recheck cleanliness after asynchronous upstream reads.
  try {
    for (const file of writes) {
      const abs = resolveInside(home, file.path);
      if (existsSync(abs) && !lstatSync(abs).isFile()) throw new KitError('conflict', 'destination-type', 'Sync destination is not a regular file');
    }
    for (const path of removes) resolveInside(home, path);
  } catch (error) {
    if (error instanceof KitError) throw error;
    throw new KitError('conflict', 'destination-type', 'Sync destination requires manual review');
  }
  assertCleanKitTree(home);
  if (!dryRun) {
    for (const path of removes) rmSync(resolveInside(home, path));
    for (const file of writes) {
      const abs = resolveInside(home, file.path);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, file.content);
    }
  }
  changes.push(...removes.map((path) => ({ op: 'remove', path })), ...writes.map(({ path }) => ({ op: 'write', path })));
  return { items, changes };
}
