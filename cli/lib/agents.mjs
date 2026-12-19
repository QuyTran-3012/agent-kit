import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const states = new Set(['enabled', 'downloaded', 'disabled', 'no-permission', 'not-logged-in', 'missing', 'unknown']);

export function probeAgent(agent, { env = process.env, run = spawnSync, cwd = process.cwd() } = {}) {
  const command = agent === 'antigravity' ? 'agy' : agent;
  const version = run(command, ['--version'], { env, cwd, encoding: 'utf8', windowsHide: true });
  const cli = { state: version.error?.code === 'ENOENT' ? 'missing' : version.status === 0 ? 'enabled' : 'unknown',
    version: version.status === 0 ? String(version.stdout ?? '').trim() || null : null };
  const plugins = [];
  if (cli.state === 'enabled' && agent === 'claude') {
    const listed = run(command, ['plugin', 'list', '--json'], { env, cwd, encoding: 'utf8', windowsHide: true });
    if (listed.status === 0) {
      try {
        const parsed = JSON.parse(String(listed.stdout));
        for (const plugin of Array.isArray(parsed) ? parsed : []) {
          if (typeof plugin.id !== 'string') continue;
          const state = states.has(plugin.state) ? plugin.state : plugin.enabled === true ? 'enabled' : plugin.enabled === false ? 'disabled' : 'downloaded';
          plugins.push({ id: plugin.id, state });
        }
      } catch { /* Unrecognized output is not evidence of installation. */ }
    }
  }
  if (agent === 'claude') {
    for (const file of ['settings.json', 'settings.local.json']) {
      try {
        const settings = JSON.parse(readFileSync(join(cwd, '.claude', file), 'utf8'));
        for (const [id, enabled] of Object.entries(settings.enabledPlugins ?? {})) if (enabled === false) {
          const found = plugins.find((plugin) => plugin.id === id);
          if (found) found.state = 'disabled';
          else plugins.push({ id, state: 'disabled' });
        }
      } catch { /* Missing or unreadable settings do not establish state. */ }
    }
  }
  return { agent, cli, plugins };
}

export function inspectAgentPlugins({ cwd, env, catalog, lock, offline = false }) {
  const agents = ['claude', 'codex', 'antigravity'].map((agent) => offline
    ? { agent, cli: { state: 'unknown', version: null }, plugins: [] }
    : probeAgent(agent, { cwd, env }));
  const todo = [];
  for (const [id] of Object.entries(lock.items)) {
    const item = catalog?.items.get(id);
    if (!id.startsWith('plugin:') || !item) continue;
    for (const agent of agents) {
      const install = item.install?.[agent.agent];
      if (!install) continue;
      const observed = agent.plugins.find((plugin) => plugin.id === install.target);
      const state = observed?.state ?? (offline || agent.cli.state !== 'enabled' || agent.agent !== 'claude' ? 'unknown' : 'missing');
      if (!observed) agent.plugins.push({ id: install.target, state });
      if (state === 'enabled' || state === 'disabled') continue;
      const command = state === 'missing' && install.command ? install.command : undefined;
      todo.push({ code: `plugin-${state}`, message: `${id} (${agent.agent}): ${state}${command ? `; install: ${command}` : ''}`,
        ...(command ? { command } : {}) });
    }
  }
  return { agents, todo };
}
