import { readLock } from '../lock.mjs';
import { KitError, makeResult } from '../result.mjs';

export async function run({ cwd }) {
  try {
    const lock = readLock(cwd);
    if (!lock) throw new KitError('missing', 'lock-missing', 'Initialize the project before exporting.');
    const valid = (value) => typeof value === 'string' && /^[a-z0-9]+(?:[.:-][a-z0-9]+)*$/.test(value);
    if (!/^\d+\.\d+\.\d+$/.test(lock.kit?.version ?? '')
        || !(lock.kit.tag === null || lock.kit.tag === `v${lock.kit.version}`)
        || !Array.isArray(lock.selection?.packs) || !lock.selection.packs.every(valid)
        || !Array.isArray(lock.selection?.ids) || !lock.selection.ids.every(valid)) {
      throw new KitError('error', 'invalid-lock', 'Lock selection or version is invalid.');
    }
    return { ...makeResult('export'), kit: { version: lock.kit.version, tag: lock.kit.tag },
      packs: [...lock.selection.packs], ids: [...lock.selection.ids], selections: {} };
  } catch (error) {
    if (!(error instanceof KitError)) throw error;
    return { ...makeResult('export'), status: error.status, error: { code: error.code, message: error.message } };
  }
}
