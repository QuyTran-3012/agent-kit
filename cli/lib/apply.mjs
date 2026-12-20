import {
  chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync,
  renameSync, rmdirSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { hashContent } from './hash.mjs';
import { LOCK_PATH, renderLock } from './lock.mjs';
import { resolveInside } from './paths.mjs';
import { renderPath } from './render-path.mjs';
import { KitError } from './result.mjs';

const TXN = '.agent-kit/txn';
const WRITES = new Set(['create', 'update', 'delete']);

function read(root, path) {
  try { return readFileSync(resolveInside(root, path)); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

const digest = (content) => content === null ? null : hashContent(content);

function busy() {
  return new KitError('conflict', 'busy', 'Another transaction is active');
}

function acquire(root) {
  const dir = resolveInside(root, TXN);
  mkdirSync(dir, { recursive: true });
  const lock = resolveInside(root, `${TXN}/LOCK`);
  for (;;) {
    try {
      writeFileSync(lock, String(process.pid), { flag: 'wx' });
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const pid = Number(read(root, `${TXN}/LOCK`)?.toString());
    if (!Number.isSafeInteger(pid) || pid <= 0) throw busy();
    try {
      process.kill(pid, 0);
      throw busy();
    } catch (error) {
      if (error.code !== 'ESRCH') throw (error.code === 'EPERM' ? busy() : error);
    }
    try { unlinkSync(lock); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

function atomicWrite(root, path, content, mode, tempPath) {
  const abs = resolveInside(root, path);
  const temp = resolveInside(root, tempPath);
  mkdirSync(dirname(abs), { recursive: true });
  let created = false;
  try {
    writeFileSync(temp, content, { flag: 'wx' });
    created = true;
    renameSync(temp, abs);
    if (mode !== undefined) chmodSync(abs, mode);
  } finally {
    if (created && existsSync(temp)) unlinkSync(temp);
  }
}

function saveJournal(root, journal) {
  atomicWrite(root, `${TXN}/journal.json`, `${JSON.stringify(journal)}\n`, undefined, `${TXN}/journal.tmp`);
}

function checkTarget(root, path) {
  if (typeof path !== 'string' || !path || path.includes('\\') || path.split('/').some((part) => !part || part === '.')
      || path === '.agent-kit' || path === TXN || path.startsWith(`${TXN}/`)) {
    throw new KitError('error', 'invalid-path', 'Invalid transaction path');
  }
  return resolveInside(root, path);
}

function loadJournal(root) {
  const raw = read(root, `${TXN}/journal.json`);
  if (raw === null) return [];
  let journal;
  try { journal = JSON.parse(raw); } catch {
    throw new KitError('error', 'invalid-journal', 'Transaction journal is invalid');
  }
  if (!Array.isArray(journal)) throw new KitError('error', 'invalid-journal', 'Transaction journal is invalid');
  const paths = new Set();
  for (const row of journal) {
    if (!row || typeof row.existed !== 'boolean'
        || !(row.afterHash === null || /^sha256:[a-f0-9]{64}$/.test(row.afterHash))
        || (row.existed ? !/^backup\/\d+$/.test(row.backup) : row.backup !== null)
        || typeof row.temp !== 'string' || dirname(row.temp) !== dirname(row.path)
        || !row.temp.split('/').at(-1).match(/^\.agent-kit-[a-f0-9-]+\.tmp$/)
        || paths.has(row.path)) {
      throw new KitError('error', 'invalid-journal', 'Transaction journal is invalid');
    }
    checkTarget(root, row.path);
    checkTarget(root, row.temp);
    if (row.backup) resolveInside(root, `${TXN}/${row.backup}`);
    paths.add(row.path);
  }
  return journal;
}

function recover(root) {
  const restored = [];
  const skipped = [];
  for (const row of loadJournal(root).reverse()) {
    // A crash may have left a temporary file before its rename.
    const temp = read(root, row.temp);
    if (temp !== null && digest(temp) === row.afterHash) unlinkSync(resolveInside(root, row.temp));
    const current = read(root, row.path);
    const backup = row.existed ? read(root, `${TXN}/${row.backup}`) : null;
    if (row.existed && backup === null) {
      throw new KitError('error', 'missing-backup', `Missing transaction backup for ${row.path}`);
    }
    if (digest(current) !== row.afterHash) {
      if (digest(current) !== digest(backup)) skipped.push(row.path);
      continue;
    }
    if (row.existed) {
      atomicWrite(root, row.path, backup,
        statSync(resolveInside(root, `${TXN}/${row.backup}`)).mode & 0o777, row.temp);
    } else if (current !== null) unlinkSync(resolveInside(root, row.path));
    restored.push(row.path);
  }
  return { restored, skipped };
}

function cleanup(root) {
  const backup = resolveInside(root, `${TXN}/backup`);
  if (existsSync(backup)) {
    for (const name of readdirSync(backup)) {
      if (!/^\d+$/.test(name)) throw new KitError('error', 'invalid-journal', 'Unexpected transaction backup');
      unlinkSync(resolveInside(root, `${TXN}/backup/${name}`));
    }
    rmdirSync(backup);
  }
  for (const name of ['journal.tmp', 'journal.json', 'LOCK']) {
    const abs = resolveInside(root, `${TXN}/${name}`);
    if (existsSync(abs)) unlinkSync(abs);
  }
  rmdirSync(resolveInside(root, TXN));
}

export function recoverIfNeeded(root) {
  if (!existsSync(resolveInside(root, TXN))) return { restored: [], skipped: [] };
  acquire(root);
  try {
    const result = recover(root);
    cleanup(root);
    return result;
  } catch (error) {
    // Preserve failed recovery data while allowing a later retry.
    unlinkSync(resolveInside(root, `${TXN}/LOCK`));
    throw error;
  }
}

export function applyPlan({ root, actions, lockNext, env = process.env }) {
  acquire(root);
  let started = false;
  let recoveryFinished = false;
  try {
    const recovered = recover(root);
    recoveryFinished = true;
    const journalTemp = resolveInside(root, `${TXN}/journal.tmp`);
    if (existsSync(journalTemp)) unlinkSync(journalTemp);
    const warnings = recovered.skipped.map((path) => `${path}: kept changes made after interruption`);
    const grouped = new Map();
    for (const action of actions) {
      checkTarget(root, action.entry.path);
      if (action.entry.path === LOCK_PATH) throw new KitError('error', 'invalid-path', 'The lock is written separately');
      if (!WRITES.has(action.op)) continue;
      const group = grouped.get(action.entry.path) ?? [];
      group.push(action);
      grouped.set(action.entry.path, group);
    }
    const files = [];
    for (const [path, group] of grouped) {
      const current = read(root, path);
      if (group.some((action) => action.entry.type === 'file' && digest(current) !== action.currentHash)) {
        throw new KitError('conflict', 'stale-plan', `${path}: changed since planning`, { warnings });
      }
      const rendered = renderPath(path, current?.toString('utf8') ?? null, group);
      const expected = group.find((action) => action.entry.type === 'file' && action.op !== 'delete')?.entry.hash;
      if (expected && digest(rendered.content) !== expected) {
        throw new KitError('error', 'hash-mismatch', `${path}: target hash mismatch`);
      }
      files.push({ path, ...rendered });
    }
    const journal = [];
    saveJournal(root, journal);
    started = true;
    let count = 0;
    const lockContent = renderLock(lockNext);
    const lockBefore = read(root, LOCK_PATH);
    // A lock that differs only by line endings (Windows checkout) is left untouched.
    const keepLock = lockBefore !== null && lockBefore.toString('utf8').replace(/\r\n/g, '\n') === lockContent;
    for (const file of [...files, ...(keepLock ? [] : [{ path: LOCK_PATH, content: lockContent }])]) {
      const before = read(root, file.path);
      const backup = before === null ? null : `backup/${journal.length}`;
      if (backup) {
        mkdirSync(resolveInside(root, `${TXN}/backup`), { recursive: true });
        copyFileSync(resolveInside(root, file.path), resolveInside(root, `${TXN}/${backup}`));
      }
      const temp = `${dirname(file.path) === '.' ? '' : `${dirname(file.path)}/`}.agent-kit-${randomUUID()}.tmp`;
      const row = { path: file.path, existed: before !== null, backup, afterHash: digest(file.content), temp };
      journal.push(row);
      saveJournal(root, journal);
      if (file.content === null) {
        if (before !== null) unlinkSync(resolveInside(root, file.path));
      } else {
        const mode = file.mode ?? (before === null ? undefined : statSync(resolveInside(root, file.path)).mode & 0o777);
        atomicWrite(root, file.path, file.content, mode, temp);
      }
      if (digest(read(root, file.path)) !== row.afterHash) {
        throw new KitError('error', 'hash-mismatch', `${file.path}: written hash mismatch`);
      }
      count += 1;
      if (env.AGENT_KIT_TEST === '1' && Number(env.AGENT_KIT_TEST_FAIL_AFTER) === count) {
        if (env.AGENT_KIT_TEST_FAIL_MODE === 'exit') process.exit(9);
        if (env.AGENT_KIT_TEST_FAIL_MODE === 'throw') {
          throw new KitError('error', 'test-failure', 'Simulated transaction failure');
        }
      }
    }
    cleanup(root);
    return {
      changes: actions.filter((action) => WRITES.has(action.op)).map(({ op, entry, reason }) => ({
        op, path: entry.path, ...(entry.key === undefined ? {} : { key: entry.key }), id: entry.id, reason,
      })), warnings,
    };
  } catch (error) {
    try {
      if (!recoveryFinished) throw error;
      if (started) recover(root);
      cleanup(root);
    } catch {
      // Keep the journal and backups if rollback cannot finish.
      const lock = resolveInside(root, `${TXN}/LOCK`);
      if (existsSync(lock)) unlinkSync(lock);
    }
    throw error;
  }
}
