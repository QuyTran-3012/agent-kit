import { KitError, makeResult } from '../result.mjs';
import { assertCleanKitTree, assertDevelopmentKit } from '../maintain/kit-tree.mjs';
import { readKitFiles } from '../maintain/catalog-write.mjs';
import { checkSource, upstreamFetch } from '../maintain/source-check.mjs';
import { selectItems } from '../maintain/sync-plan.mjs';

export async function run({ cwd, env = process.env, args = [], fetch = upstreamFetch(env) }) {
  const result = makeResult('kit-check');
  try {
    assertCleanKitTree(cwd);
    assertDevelopmentKit(cwd, env);
    const { catalog } = readKitFiles(cwd);
    for (const item of selectItems(catalog, args)) {
      const { state, detail } = await checkSource(item, { fetch });
      result.items.push({ id: item.id, state, detail: { ...detail, files: undefined, oldFiles: undefined } });
    }
    result.todo.push({ code: 'source-states', message: ['ID\tSTATE', ...result.items.map((item) => `${item.id}\t${item.state}`)].join('\n') });
    return result;
  } catch (error) {
    if (!(error instanceof KitError)) throw error;
    return { ...result, status: error.status, error: { code: error.code, message: error.message, details: error.details } };
  }
}
