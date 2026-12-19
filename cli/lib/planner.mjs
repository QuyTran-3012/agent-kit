import { elementIdentity } from './elements.mjs';
import { hashContent } from './hash.mjs';
import { stableStringify } from './json-file.mjs';

export function entryKey(entry) {
  return `${entry.type}|${entry.path}|${entry.type === 'element' ? elementIdentity(entry.key) : entry.key ?? ''}`;
}

export function planEntries({ base, target, current, mode, repair = new Set() }) {
  const bases = new Map(base.map((entry) => [entryKey(entry), entry]));
  const targets = new Map(target.map((entry) => [entryKey(entry), entry]));
  const keys = new Set([...bases.keys(), ...targets.keys()]);
  const actions = [];
  for (const key of keys) {
    const previous = bases.get(key);
    const desired = targets.get(key);
    const entry = desired ?? previous;
    const currentHash = current(entry);
    const action = (op, reason, chosen = entry) => ({
      op, entry: chosen, ...(previous ? { base: previous } : {}), currentHash, reason,
    });
    let next;
    if (previous && previous.owner !== 'kit') {
      next = action('noop', 'not-kit-owned', previous);
    } else if (!previous) {
      if (currentHash === null) next = action('create', 'absent');
      else if (currentHash === desired.hash || desired.createOnly) {
        next = action('adopt', 'user-owned', { ...desired, owner: 'user' });
      } else next = action('conflict', 'unowned-content');
    } else if (!desired) {
      next = currentHash === previous.hash ? action('delete', 'removed') : action('keep', 'modified');
    } else if (currentHash === null) {
      next = mode === 'restore' && repair.has(entry.id)
        ? action('create', 'repair') : action('missing', 'missing');
    } else if (currentHash === desired.hash) {
      next = action('noop', 'target-matches');
    } else if (currentHash === previous.hash) {
      next = action('update', 'target-changed');
    } else if (desired.hash === previous.hash) {
      next = mode === 'update' && entry.id.startsWith('mcp:')
        ? action('conflict', 'modified') : action('keep', 'modified');
    } else {
      next = action('conflict', 'both-changed');
    }
    if (mode === 'restore' && (next.op === 'update' || next.op === 'delete')) {
      next = { ...next, op: 'noop', reason: 'restore-pinned' };
    }
    actions.push(next);
  }

  // Catalog skill IDs carry their kind in the prefix; component IDs do not block as a group.
  const blocked = new Set(actions.filter((a) => a.entry.id.startsWith('skill:')
    && (a.op === 'conflict' || a.op === 'missing')).map((a) => a.entry.id));
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  return actions.map((a) => blocked.has(a.entry.id) && ['create', 'update', 'delete'].includes(a.op)
    ? { ...a, op: 'keep', reason: 'item-blocked' } : a).sort((a, b) =>
    compare(a.entry.path, b.entry.path) || compare(a.entry.key ?? '', b.entry.key ?? '')
      || compare(a.entry.type, b.entry.type));
}

export function computePlanId({ kitSha, selection, lockRaw, actions }) {
  const hash = hashContent(stableStringify({
    kitSha,
    selection,
    lock: hashContent(lockRaw ?? ''),
    actions: actions.map((a) => [a.op, entryKey(a.entry), a.currentHash, a.entry.hash]),
  }));
  return `p-${hash.slice('sha256:'.length, 'sha256:'.length + 16)}`;
}
