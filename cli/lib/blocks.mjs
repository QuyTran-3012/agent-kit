import { hashContent } from './hash.mjs';
import { KitError } from './result.mjs';

function scan(text) {
  const blocks = new Map();
  let open = null;
  let offset = 0;
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  for (const [index, raw] of lines.entries()) {
    const line = raw.replace(/\r?\n$/, '');
    const begin = /^<!-- agent-kit:begin ([^\s]+) v([^\s]+) -->$/.exec(line);
    const end = /^<!-- agent-kit:end ([^\s]+) -->$/.exec(line);
    const number = index + 1;
    const fail = (code) => { throw new KitError('conflict', code, `Invalid block marker at line ${number}`, { line: number }); };
    if (begin) {
      if (open) fail('marker-nested');
      if (blocks.has(begin[1])) fail('marker-duplicate');
      open = { name: begin[1], version: begin[2], startLine: number, start: offset, bodyStart: offset + raw.length };
    } else if (end) {
      if (!open || open.name !== end[1]) fail('marker-orphan-end');
      blocks.set(open.name, { version: open.version, startLine: open.startLine, endLine: number,
        body: text.slice(open.bodyStart, offset), start: open.start, end: offset + raw.length });
      open = null;
    }
    offset += raw.length;
  }
  if (open) throw new KitError('conflict', 'marker-unclosed', `Unclosed block marker at line ${open.startLine}`, { line: open.startLine });
  return blocks;
}

export function parseBlocks(text) {
  return new Map([...scan(text)].map(([name, { version, startLine, endLine, body }]) =>
    [name, { version, startLine, endLine, body }]));
}

export function setBlock(text, name, version, body) {
  const blocks = scan(text);
  const existing = blocks.get(name);
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const normalized = body.replace(/\r\n/g, '\n').replace(/\n/g, newline);
  const block = `<!-- agent-kit:begin ${name} v${version} -->${newline}${normalized}${normalized && !normalized.endsWith(newline) ? newline : ''}<!-- agent-kit:end ${name} -->`;
  if (existing) {
    const ending = text.slice(existing.start, existing.end).endsWith('\n') ? newline : '';
    return text.slice(0, existing.start) + block + ending + text.slice(existing.end);
  }
  const separator = !text ? '' : text.endsWith(newline + newline) ? '' : text.endsWith(newline) ? newline : newline + newline;
  return text + separator + block + newline;
}

export function removeBlock(text, name) {
  const block = scan(text).get(name);
  return block ? text.slice(0, block.start) + text.slice(block.end) : text;
}

export const blockHash = (body) => hashContent(body);
