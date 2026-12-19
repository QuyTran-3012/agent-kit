import { createInterface } from 'node:readline/promises';
import { recoverIfNeeded } from '../apply.mjs';
import { loadCatalog } from '../catalog.mjs';
import { planChange, executeChange } from '../change.mjs';
import { suggestPacks } from '../detect.mjs';
import { openKit } from '../kit-source.mjs';
import { readLock } from '../lock.mjs';
import { kitHome } from '../paths.mjs';
import { KitError, makeResult } from '../result.mjs';

export async function run({ cwd, env = process.env, opts = {}, args = [], json = false, dryRun = false, planId }) {
  try {
    if (!dryRun) recoverIfNeeded(cwd);
    const lock = readLock(cwd);
    let kit;
    if (!lock && opts.version) {
      try {
        kit = openKit({ home: kitHome(env), ref: `refs/tags/${opts.version}` });
      } catch {
        throw new KitError('missing', 'version-unavailable', 'Requested kit tag is unavailable');
      }
    } else kit = openKit({ home: kitHome(env), ref: lock?.kit?.sha ?? 'HEAD' });
    const catalog = loadCatalog(kit);
    let packs = opts.packs === true ? args[0] : opts.packs;
    if (typeof packs !== 'string' || !packs.trim()) {
      const choices = [...catalog.packs.keys()].sort(), suggestions = suggestPacks(cwd, catalog);
      if (!process.stdin.isTTY || json) throw new KitError('missing', 'packs-required', 'Choose packs with --packs', { packs: choices, suggestions });
      const prompt = createInterface({ input: process.stdin, output: process.stdout });
      try { packs = await prompt.question(`Packs: ${choices.map((p) => `${suggestions.includes(p) ? '⭐ ' : ''}${p}`).join(', ')}\nChoose packs [core]: `) || 'core'; }
      finally { prompt.close(); }
    }
    const selection = { packs: [...new Set(['core', ...packs.split(',').map((p) => p.trim()).filter(Boolean)])].sort(), ids: [] };
    if (lock && (JSON.stringify(selection.packs) !== JSON.stringify([...lock.selection.packs].sort()))) {
      throw new KitError('missing', 'use-add-remove', 'Use add/remove to change the locked selection');
    }
    const plan = planChange({ root: cwd, kit, selection: lock?.selection ?? selection, mode: 'init' });
    return executeChange({ root: cwd, plan, dryRun, planId, env });
  } catch (error) {
    if (!(error instanceof KitError)) throw error;
    return { ...makeResult('init', { dryRun }), status: error.status,
      error: { code: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) } };
  }
}
