import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { recoverIfNeeded } from '../apply.mjs';
import { loadCatalog } from '../catalog.mjs';
import { planChange, executeChange } from '../change.mjs';
import { suggestPacks } from '../detect.mjs';
import { openKit } from '../kit-source.mjs';
import { readLock } from '../lock.mjs';
import { kitHome } from '../paths.mjs';
import { prefetchRemoteSkills } from '../remote-skill.mjs';
import { KitError, makeResult } from '../result.mjs';

export async function run({ cwd, env = process.env, opts = {}, args = [], json = false, dryRun = false, planId, fetch }) {
  try {
    if (!dryRun) recoverIfNeeded(cwd);
    if (opts.from !== undefined && opts.packs !== undefined) {
      throw new KitError('missing', 'conflicting-options', '--from cannot be combined with --packs');
    }
    let imported;
    if (opts.from !== undefined) {
      const file = opts.from === true ? args[0] : opts.from;
      try { imported = JSON.parse(readFileSync(resolve(cwd, file), 'utf8')); } catch {
        throw new KitError('missing', 'export-incompatible', 'Export file is missing or invalid');
      }
      const valid = (value) => typeof value === 'string' && /^[a-z0-9]+(?:[.:-][a-z0-9]+)*$/.test(value);
      if (!Number.isInteger(imported?.schemaVersion) || imported.schemaVersion < 1 || imported.schemaVersion > 1
          || !/^\d+\.\d+\.\d+$/.test(imported.kit?.version ?? '')
          || !Array.isArray(imported.packs) || !imported.packs.every(valid) || !imported.packs.includes('core')
          || !Array.isArray(imported.ids) || !imported.ids.every(valid)
          || !imported.selections || typeof imported.selections !== 'object' || Array.isArray(imported.selections)
          || Object.keys(imported.selections).length) {
        throw new KitError('missing', 'export-incompatible', 'Export configuration is incompatible');
      }
    }
    const lock = readLock(cwd);
    let kit;
    if (!lock && opts.version) {
      try {
        kit = openKit({ home: kitHome(env), ref: `refs/tags/${opts.version}` });
      } catch {
        throw new KitError('missing', 'version-unavailable', 'Requested kit tag is unavailable');
      }
    } else kit = openKit({ home: kitHome(env), ref: lock?.kit?.sha ?? 'HEAD' });
    if (imported && kit.version !== imported.kit.version) {
      if (lock || opts.version) throw new KitError('missing', 'export-incompatible', 'Export kit version is unavailable');
      try { kit = openKit({ home: kitHome(env), ref: `refs/tags/v${imported.kit.version}` }); } catch {
        throw new KitError('missing', 'export-incompatible', 'Export kit version is unavailable');
      }
      if (kit.version !== imported.kit.version) throw new KitError('missing', 'export-incompatible', 'Export kit version is unavailable');
    }
    const catalog = loadCatalog(kit);
    let packs = opts.packs === true ? args[0] : opts.packs;
    if (!imported && (typeof packs !== 'string' || !packs.trim())) {
      const choices = [...catalog.packs.keys()].sort(), suggestions = suggestPacks(cwd, catalog);
      if (!process.stdin.isTTY || json) throw new KitError('missing', 'packs-required', 'Choose packs with --packs', { packs: choices, suggestions });
      const prompt = createInterface({ input: process.stdin, output: process.stdout });
      try { packs = await prompt.question(`Packs: ${choices.map((p) => `${suggestions.includes(p) ? '⭐ ' : ''}${p}`).join(', ')}\nChoose packs [core]: `) || 'core'; }
      finally { prompt.close(); }
    }
    const selection = imported
      ? { packs: [...new Set(imported.packs)].sort(), ids: [...new Set(imported.ids)].sort() }
      : { packs: [...new Set(['core', ...packs.split(',').map((p) => p.trim()).filter(Boolean)])].sort(), ids: [] };
    if (lock && (JSON.stringify(selection.packs) !== JSON.stringify([...lock.selection.packs].sort()) || (imported && JSON.stringify(selection.ids) !== JSON.stringify([...lock.selection.ids].sort())))) {
      throw new KitError('missing', 'use-add-remove', 'Use add/remove to change the locked selection');
    }
    const remoteSkills = await prefetchRemoteSkills({ root: cwd, kit, catalog, selection: lock?.selection ?? selection, lock, fetch });
    const plan = planChange({ root: cwd, kit, selection: lock?.selection ?? selection, mode: 'init', remoteSkills });
    return executeChange({ root: cwd, plan, dryRun, planId, env });
  } catch (error) {
    if (!(error instanceof KitError)) throw error;
    return { ...makeResult('init', { dryRun }), status: error.status,
      error: { code: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) } };
  }
}
