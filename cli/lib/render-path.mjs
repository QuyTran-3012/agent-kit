import { setBlock, removeBlock } from './blocks.mjs';
import { addElement, removeElement } from './elements.mjs';
import { KitError } from './result.mjs';

export function renderPath(path, currentText, actions) {
  let rendered = { content: currentText };
  for (const { op, entry } of actions.filter((action) => action.entry.path === path)) {
    if (entry.type === 'block') {
      if (op === 'create' || op === 'update') {
        rendered = { content: setBlock(rendered.content ?? '', entry.key, entry.version, entry.content) };
      } else if (op === 'delete') {
        rendered = { content: removeBlock(rendered.content ?? '', entry.key) };
      }
      continue;
    }
    if (entry.type === 'element') {
      if (op === 'create' || op === 'update') {
        rendered = { content: addElement(rendered.content ?? '', entry.key) };
      } else if (op === 'delete') {
        rendered = { content: removeElement(rendered.content ?? '', entry.key) };
      }
      continue;
    }
    if (entry.type !== 'file') {
      throw new KitError('error', 'not-implemented', `Rendering ${entry.type} entries is not implemented`);
    }
    if (!['create', 'update', 'delete'].includes(op)) continue;
    rendered = op === 'delete' ? { content: null } : {
      content: entry.content, ...(entry.mode === undefined ? {} : { mode: entry.mode }),
    };
  }
  return rendered;
}
