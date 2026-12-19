import { hashContent } from './hash.mjs';
import { tomlGet, tomlSet, tomlRemove } from './toml-element.mjs';
import { stableStringify } from './json-file.mjs';
import { KitError } from './result.mjs';

export function elementKey({ format, pointer, table, key, value }) {
  if (format === 'jsonkey') return `jsonkey:${JSON.stringify([pointer, key, value])}`;
  if (format === 'toml') return `toml:${JSON.stringify([table, key, value])}`;
  if (format === 'line') return `line:${value}`;
  if (format === 'json') return `json:${pointer}:${stableStringify(value).slice(0, -1)}`;
  throw new KitError('error', 'invalid-element', 'Unknown element format');
}

function parseKey(key) {
  for (const format of ['jsonkey', 'toml']) {
    if (!key.startsWith(`${format}:`)) continue;
    try {
      const [location, name, value] = JSON.parse(key.slice(format.length + 1));
      if (typeof location !== 'string' || typeof name !== 'string' || value === undefined) break;
      return { format, ...(format === 'toml' ? { table: location } : { pointer: location }), key: name, value };
    } catch { break; }
  }
  if (key.startsWith('line:')) return { format: 'line', value: key.slice(5) };
  if (key.startsWith('json:')) {
    const source = key.slice(5);
    for (let i = 0; i < source.length; i += 1) {
      if (source[i] !== ':') continue;
      try {
        const value = JSON.parse(source.slice(i + 1));
        const pointer = source.slice(0, i);
        if (pointer !== '' && !pointer.startsWith('/')) break;
        return { format: 'json', pointer, value };
      } catch { /* Try the next separator in the pointer. */ }
    }
  }
  throw new KitError('error', 'invalid-element', 'Invalid element key');
}

function parseJson(text) {
  if (text === '' || text == null) return {};
  try { return JSON.parse(text); } catch (error) {
    const location = /line (\d+) column (\d+)/.exec(error.message);
    const position = /position (\d+)/.exec(error.message);
    let offset = position ? Number(position[1]) : text.length;
    if (!position && !location) {
      for (let n = 1; n <= text.length; n += 1) {
        try { JSON.parse(text.slice(0, n)); } catch (prefixError) {
          if (/^Unexpected token/.test(prefixError.message)) { offset = n - 1; break; }
        }
      }
    }
    const lines = text.slice(0, offset).split('\n');
    const line = location?.[1] ?? lines.length;
    const column = location?.[2] ?? lines.at(-1).length + 1;
    throw new KitError('error', 'invalid-json', `Invalid JSON at line ${line}, column ${column}`);
  }
}

function segments(pointer) {
  if (pointer === '') return [];
  return pointer.slice(1).split('/').map((part) => {
    if (/~(?![01])/.test(part)) throw new KitError('error', 'invalid-element', 'Invalid JSON pointer');
    return part.replace(/~1/g, '/').replace(/~0/g, '~');
  });
}

function arrayAt(root, pointer, create, object = false) {
  const parts = segments(pointer);
  let node = root;
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (!node || typeof node !== 'object' || (Array.isArray(node) && !/^(0|[1-9]\d*)$/.test(part))) {
      throw new KitError('conflict', 'invalid-element-path', 'JSON element path is not a container');
    }
    if (!Object.hasOwn(node, part)) {
      if (!create) return null;
      if (Array.isArray(node) && Number(part) > node.length) throw new KitError('conflict', 'invalid-element-path', 'JSON array index is out of range');
      const next = object ? {} : i === parts.length - 1 || /^(0|[1-9]\d*)$/.test(parts[i + 1]) ? [] : {};
      Object.defineProperty(node, part, { value: next, writable: true, enumerable: true, configurable: true });
    }
    node = node[part];
  }
  if (object ? !node || typeof node !== 'object' || Array.isArray(node) : !Array.isArray(node)) throw new KitError('conflict', 'invalid-element-path', 'JSON element target is not an array');
  return node;
}

function equal(a, b) { return stableStringify(a) === stableStringify(b); }
function lineMatches(line, value) { return line.replace(/\s+$/, '') === value; }
function importPresent(text, value) { return (value === '@AGENTS.md' || value === '@memory.md') && text.includes(value); }

export function hasElement(text, key) {
  const element = parseKey(key);
  text ??= '';
  if (element.format === 'line') return importPresent(text, element.value) || text.split('\n').some((line) => lineMatches(line, element.value));
  if (element.format === 'toml' || element.format === 'jsonkey') return actualValue(text, element) !== undefined;
  const array = arrayAt(parseJson(text), element.pointer, false);
  return array?.some((item) => equal(item, element.value)) ?? false;
}

function actualValue(text, element) {
  if (element.format === 'toml') return tomlGet(text ?? '', element.table, element.key);
  const object = arrayAt(parseJson(text), element.pointer, false, true);
  return object && Object.hasOwn(object, element.key) ? object[element.key] : undefined;
}

// Key/table identity is independent of the expected value; only hashes of actual values escape this module.
export function elementState(text, key, expectedHash) {
  const element = parseKey(key);
  if (element.format !== 'jsonkey' && element.format !== 'toml') return hasElement(text, key) ? expectedHash : null;
  const value = actualValue(text, element);
  return value === undefined ? null : hashContent(stableStringify(value));
}

export function elementIdentity(key) {
  if (!key.startsWith('jsonkey:') && !key.startsWith('toml:')) return key;
  const element = parseKey(key);
  if (element.format === 'jsonkey') return `jsonkey:${JSON.stringify([element.pointer, element.key])}`;
  if (element.format === 'toml') return `toml:${JSON.stringify([element.table, element.key])}`;
  return key;
}

function serializeJson(value, text) {
  const indent = /(?:^|\n)([\t ]+)"/.exec(text)?.[1] ?? '  ';
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  return `${JSON.stringify(value, null, indent)}\n`.replace(/\n/g, newline);
}

export function addElement(text, key) {
  text ??= '';
  const element = parseKey(key);
  if (element.format === 'line') {
    if (hasElement(text, key)) return text;
    const newline = text.includes('\r\n') ? '\r\n' : '\n';
    return text + (text && !text.endsWith('\n') ? newline : '') + element.value + newline;
  }
  if (element.format === 'toml') return tomlSet(text, element.table, element.key, element.value);
  const root = parseJson(text);
  if (element.format === 'jsonkey') {
    const object = arrayAt(root, element.pointer, true, true);
    if (Object.hasOwn(object, element.key) && equal(object[element.key], element.value)) return text;
    Object.defineProperty(object, element.key, { value: element.value, writable: true, enumerable: true, configurable: true });
    return serializeJson(root, text);
  }
  const array = arrayAt(root, element.pointer, true);
  if (array.some((item) => equal(item, element.value))) return text;
  array.push(element.value);
  return serializeJson(root, text);
}

export function removeElement(text, key) {
  text ??= '';
  const element = parseKey(key);
  if (element.format === 'line') {
    const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    const index = lines.findIndex((line) => lineMatches(line, element.value));
    if (index !== -1) lines.splice(index, 1);
    return lines.join('');
  }
  if (element.format === 'toml' || element.format === 'jsonkey') {
    if (!equal(actualValue(text, element), element.value)) return text;
    if (element.format === 'toml') return tomlRemove(text, element.table, element.key);
    const root = parseJson(text);
    delete arrayAt(root, element.pointer, false, true)[element.key];
    return serializeJson(root, text);
  }
  const root = parseJson(text);
  const array = arrayAt(root, element.pointer, false);
  const index = array?.findIndex((item) => equal(item, element.value)) ?? -1;
  if (index === -1) return text;
  array.splice(index, 1);
  return serializeJson(root, text);
}
