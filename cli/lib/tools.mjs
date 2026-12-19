import { spawnSync } from 'node:child_process';

export function compareVersions(a, b) {
  const left = a.split('.').map(Number), right = b.split('.').map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    if ((left[i] ?? 0) !== (right[i] ?? 0)) return (left[i] ?? 0) < (right[i] ?? 0) ? -1 : 1;
  }
  return 0;
}

export function checkTool(id, def, { env = process.env, platform = process.platform } = {}) {
  if (!def.check?.cmd) return { id, state: 'broken' };
  const { cmd, args = [], pattern, min } = def.check;
  const run = spawnSync(cmd, args, { env, encoding: 'utf8', windowsHide: true });
  const install = def.install?.[platform];
  const result = { id, state: 'missing', ...(install ? { install } : {}) };
  if (run.error || run.status !== 0) return result;
  const match = pattern && new RegExp(pattern).exec(`${run.stdout ?? ''}\n${run.stderr ?? ''}`);
  if (!match || !match[1]) return { ...result, state: 'broken' };
  const version = match[1];
  return { ...result, state: min && compareVersions(version, min) < 0 ? 'too-old' : 'ok', version };
}
