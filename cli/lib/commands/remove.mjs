import { resolveName } from '../catalog.mjs';
import { planChange } from '../change.mjs';
import { KitError } from '../result.mjs';
import { context, failure, finish, retainedFiles } from './add.mjs';

export async function run({ cwd, env = process.env, args = [], dryRun = false, planId }) {
  try {
    const { lock, kit, catalog } = context({ cwd, env, dryRun });
    if (!args.length) throw new KitError('missing', 'selection-required', 'Choose at least one pack or ID');
    const selection = { packs: [...lock.selection.packs], ids: [...lock.selection.ids] };
    for (const name of args) {
      const resolved = resolveName(catalog, name);
      if (resolved.type === 'pack' && resolved.id === 'core') throw new KitError('missing', 'core-required', 'The core pack is required');
      if (resolved.type === 'item' && !selection.ids.includes(resolved.id)) {
        const packs = (lock.items[resolved.id]?.reasons ?? []).filter((reason) => reason.startsWith('pack:')).map((reason) => reason.slice(5)).sort();
        if (packs.length) throw new KitError('missing', 'provided-by-pack', 'Item is provided by a pack', { packs });
      }
      const list = resolved.type === 'pack' ? selection.packs : selection.ids;
      const index = list.indexOf(resolved.id); if (index !== -1) list.splice(index, 1);
    }
    selection.packs.sort(); selection.ids.sort();
    const plan = planChange({ root: cwd, kit, selection, mode: 'remove', allowArchived: true });
    const removed = new Set(Object.keys(lock.items).filter((id) => !plan.lockNext.items[id]));
    const warnings = retainedFiles(cwd, plan, removed);
    const result = finish({ cwd, env, dryRun, planId, plan, catalog });
    result.warnings.push(...warnings);
    return result;
  } catch (error) { return failure('remove', dryRun, error); }
}
