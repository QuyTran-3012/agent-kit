import path from 'node:path';
import { kitHome, stateHome } from '../../cli/lib/paths.mjs';
import { KitError } from '../../cli/lib/result.mjs';
import { resolveProject } from '../security.mjs';
import { run as init } from '../../cli/lib/commands/init.mjs';
import { run as add } from '../../cli/lib/commands/add.mjs';
import { run as remove } from '../../cli/lib/commands/remove.mjs';
import { run as update } from '../../cli/lib/commands/update.mjs';
import { run as list } from '../../cli/lib/commands/list.mjs';
import { run as selfUpdate } from '../../cli/lib/commands/self-update.mjs';
import { fetchTags } from '../../cli/lib/kit-tags.mjs';

function response(result) {
  const status = { error: 400, missing: 404, conflict: 409 }[result.status];
  return status ? { status, body: result } : result;
}
function requirePlan(body) {
  if (body?.dryRun !== true && (typeof body?.planId !== 'string' || !body.planId)) throw new KitError('missing', 'plan-required', 'Preview the change before applying it');
}
function project(ctx, value) {
  const root = resolveProject(ctx.roots, value);
  for (const protectedRoot of [kitHome(ctx.env), stateHome(ctx.env)]) {
    const rel = path.relative(path.resolve(protectedRoot), root);
    if (!rel || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel))) throw new KitError('error', 'path-escape', 'Project is in a protected directory');
  }
  return root;
}
export function register(route, ctx) {
  for (const [name, command] of Object.entries({ init, add, remove, update })) {
    route('POST', `/api/${name}`, async ({ body }) => {
      const cwd = project(ctx, body?.project);
      requirePlan(body);
      for (const key of ['packs', 'ids']) if (body?.[key] !== undefined && (!Array.isArray(body[key]) || !body[key].every((value) => typeof value === 'string'))) throw new KitError('error', 'invalid-input', `${key} must be an array of strings`);
      const opts = name === 'init' && body.packs !== undefined ? { packs: body.packs.join(',') } : name === 'update' ? { version: body.version } : {};
      return response(await command({ cwd, env: ctx.env, args: [...(body.packs ?? []), ...(body.ids ?? [])], opts, json: true, dryRun: body.dryRun === true, planId: body.planId }));
    });
  }
  route('GET', '/api/list', async ({ query }) => response(await list({ cwd: project(ctx, query.get('project')), env: ctx.env, json: true })));
  route('POST', '/api/self-update', async ({ body }) => {
    requirePlan(body);
    // Previewing is an explicit "check for updates": refresh tags first so a release published after the last fetch is seen.
    if (body.dryRun === true) { try { fetchTags(kitHome(ctx.env)); } catch { /* offline: plan from local tags */ } }
    return response(await selfUpdate({ env: ctx.env, opts: { version: body.version }, json: true, dryRun: body.dryRun === true, planId: body.planId }));
  });
}
