import { stableStringify } from './json-file.mjs';
import { KitError } from './result.mjs';

const bare = /^[A-Za-z0-9_-]+$/;
const fail = (line) => { throw new KitError('conflict', 'toml-unreadable', `Unreadable TOML at line ${line}`, { line }); };
const quote = (key) => bare.test(key) ? key : JSON.stringify(key);

// Deliberately accept a conservative single-line subset. Unsupported TOML is never rewritten.
function tokens(source, separator, line) {
  const parts = [];
  let start = 0, string = null, depth = 0;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (string) {
      if (char === '\\' && string === '"') { i += 1; continue; }
      if (char === string) string = null;
    } else if (char === '"' || char === "'") string = char;
    else if (char === '[' || char === '{') depth += 1;
    else if (char === ']' || char === '}') { depth -= 1; if (depth < 0) fail(line); }
    else if (depth === 0 && char === separator) { parts.push(source.slice(start, i)); start = i + 1; }
  }
  if (string || depth !== 0) fail(line);
  parts.push(source.slice(start));
  return parts;
}

function keyParts(source, line) {
  return tokens(source, '.', line).map((part) => {
    part = part.trim();
    if (bare.test(part)) return part;
    if (/^'[^'\r\n]*'$/.test(part)) return part.slice(1, -1);
    try { if (part.startsWith('"') && typeof JSON.parse(part) === 'string') return JSON.parse(part); } catch { /* Fail without exposing configuration. */ }
    return fail(line);
  });
}

function valueOf(source, line) {
  source = source.trim();
  if (/^'[^'\r\n]*'$/.test(source)) return source.slice(1, -1);
  if (source.startsWith('"')) {
    try { const value = JSON.parse(source); if (typeof value === 'string') return value; } catch { /* Unsupported string syntax. */ }
    return fail(line);
  }
  if (source === 'true' || source === 'false') return source === 'true';
  if (/^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(source) && Number.isFinite(Number(source))) return Number(source);
  if (source.startsWith('[') && source.endsWith(']')) {
    const parts = tokens(source.slice(1, -1), ',', line);
    if (!parts.at(-1).trim()) parts.pop();
    return parts.map((part) => valueOf(part, line));
  }
  if (source.startsWith('{') && source.endsWith('}')) {
    const object = Object.create(null);
    if (!source.slice(1, -1).trim()) return object;
    for (const part of tokens(source.slice(1, -1), ',', line)) {
      const pair = tokens(part, '=', line);
      const keys = keyParts(pair[0], line);
      if (pair.length !== 2 || keys.length !== 1 || Object.hasOwn(object, keys[0])) fail(line);
      object[keys[0]] = valueOf(pair[1], line);
    }
    return object;
  }
  return fail(line);
}

function scan(text) {
  const rows = [], tables = new Map(), values = new Map();
  let table = [], offset = 0;
  for (const [index, raw] of (text.match(/[^\n]*\n|[^\n]+$/g) ?? []).entries()) {
    const line = index + 1, body = raw.replace(/\r?\n$/, '');
    // Locate comments independently of brackets in their text.
    let string = null, comment = body.length;
    for (let i = 0; i < body.length; i += 1) {
      if (string) {
        if (body[i] === '\\' && string === '"') { i += 1; continue; }
        if (body[i] === string) string = null;
      } else if (body[i] === '"' || body[i] === "'") string = body[i];
      else if (body[i] === '#') { comment = i; break; }
    }
    const code = body.slice(0, comment).trim();
    const row = { start: offset, end: offset + raw.length, table, line, raw, comment: body.slice(comment) };
    if (code.startsWith('[')) {
      if (!code.endsWith(']') || code.startsWith('[[')) fail(line);
      table = keyParts(code.slice(1, -1), line);
      const id = JSON.stringify(table);
      if (tables.has(id)) fail(line);
      for (let n = 1; n <= table.length; n += 1) if (values.has(JSON.stringify(table.slice(0, n)))) fail(line);
      row.table = table; row.header = true;
      tables.set(id, row);
    } else if (code) {
      const pair = tokens(code, '=', line), keys = keyParts(pair[0], line);
      // Dotted assignments need additional TOML namespace rules; fail closed for now.
      if (pair.length !== 2 || keys.length !== 1) fail(line);
      row.key = keys[0]; row.value = valueOf(pair[1], line);
      const path = [...table, row.key], id = JSON.stringify(path);
      if (values.has(id) || tables.has(id)) fail(line);
      values.set(id, row);
      const equals = body.indexOf('=');
      row.prefix = body.slice(0, equals + 1) + (body.slice(equals + 1).match(/^\s*/)?.[0] ?? '');
      row.suffix = body.slice(0, comment).match(/\s*$/)[0] + row.comment + raw.slice(body.length);
    }
    rows.push(row); offset += raw.length;
  }
  return { rows, tables, values };
}

function locate(text, table, key) {
  const parsed = scan(text), path = [...keyParts(table, 1), key];
  for (let n = 1; n < path.length; n += 1) {
    const ancestor = parsed.values.get(JSON.stringify(path.slice(0, n)));
    if (ancestor) fail(ancestor.line);
  }
  const scalar = parsed.values.get(JSON.stringify(path));
  if (scalar) return { ...parsed, value: scalar.value, scalar, path };
  const header = parsed.tables.get(JSON.stringify(path));
  const children = parsed.rows.filter((row) => row.table.length >= path.length && path.every((part, i) => row.table[i] === part));
  if (!header && !children.length) return { ...parsed, path };
  const value = Object.create(null);
  for (const row of children) {
    if (row.table.length !== path.length) fail(row.line);
    if (row.key !== undefined) value[row.key] = row.value;
  }
  return { ...parsed, path, header, children, value };
}

export function tomlGet(text, table, key) { return locate(text, table, key).value; }
export function tomlHas(text, table, key) { return tomlGet(text, table, key) !== undefined; }

function encode(value) {
  if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(encode).join(', ')}]`;
  if (value && typeof value === 'object') return `{ ${Object.entries(value).map(([key, item]) => `${quote(key)} = ${encode(item)}`).join(', ')} }`;
  throw new KitError('error', 'invalid-element', 'Unsupported TOML value');
}

export function tomlSet(text, table, key, value) {
  const found = locate(text, table, key);
  if (found.value !== undefined && stableStringify(found.value) === stableStringify(value)) return text;
  if (found.scalar && value && typeof value === 'object' && !Array.isArray(value) && (!found.scalar.value || typeof found.scalar.value !== 'object')) fail(found.scalar.line);
  if (found.scalar) return text.slice(0, found.scalar.start) + found.scalar.prefix + encode(value) + found.scalar.suffix + text.slice(found.scalar.end);
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const object = value && typeof value === 'object' && !Array.isArray(value);
  if (object) {
    // Update individual fields so comments and neighboring tables keep their bytes.
    if (found.value !== undefined) {
      let out = text;
      for (const name of Object.keys(found.value)) if (!Object.hasOwn(value, name)) out = tomlRemove(out, found.path.map(quote).join('.'), name);
      for (const [name, item] of Object.entries(value)) out = tomlSet(out, found.path.map(quote).join('.'), name, item);
      return out;
    }
    const prefix = text && !text.endsWith('\n') ? newline : '';
    return text + prefix + `[${found.path.map(quote).join('.')}]` + newline + Object.entries(value).map(([name, item]) => `${quote(name)} = ${encode(item)}${newline}`).join('');
  }
  const parts = keyParts(table, 1), id = JSON.stringify(parts), header = found.tables.get(id);
  const content = `${quote(key)} = ${encode(value)}${newline}`;
  if (header) {
    const next = found.rows.find((row) => row.header && row.start > header.start);
    const offset = next?.start ?? text.length;
    return text.slice(0, offset) + (offset && text[offset - 1] !== '\n' ? newline : '') + content + text.slice(offset);
  }
  if (parts.some((_, i) => found.values.has(JSON.stringify(parts.slice(0, i + 1))))) fail(1);
  return text + (text && !text.endsWith('\n') ? newline : '') + `[${parts.map(quote).join('.')}]${newline}${content}`;
}

export function tomlRemove(text, table, key) {
  const found = locate(text, table, key);
  const removed = new Set(found.scalar ? [found.scalar] : (found.children ?? []).filter((row) => row.header || row.key !== undefined));
  return found.rows.map((row) => {
    if (!removed.has(row)) return row.raw;
    return row.comment ? row.comment + (row.raw.endsWith('\r\n') ? '\r\n' : row.raw.endsWith('\n') ? '\n' : '') : '';
  }).join('');
}
