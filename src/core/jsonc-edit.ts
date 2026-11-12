// Minimal-diff edits of a JSONC project file: values are located by path in the original text and
// only their characters are replaced; members/items are inserted and removed with the surrounding
// style (single-line or one per line, indentation, line endings). Comments, field order, number
// formatting and everything not edited stay byte-for-byte.
import { stripJsonc } from './jsonc.ts';

export type Path = Array<string | number>;

interface Member {
  key: string;
  /** offset of the key's opening quote */
  keyStart: number;
  node: Node;
}
export interface Node {
  kind: 'object' | 'array' | 'value';
  /** [start, end) of the value text */
  start: number;
  end: number;
  members?: Member[];
  items?: Node[];
}

/** Parse the (comment-stripped, same-length) text into a tree of source ranges. */
export function parseTree(src: string): Node {
  const s = stripJsonc(src);
  let i = 0;
  const ws = () => {
    while (i < s.length && (s[i] === ' ' || s[i] === '\t' || s[i] === '\n' || s[i] === '\r' || s[i] === '﻿')) i++;
  };
  const fail = (what: string): never => {
    throw new Error(`cannot edit the project file: ${what} at offset ${i}`);
  };
  const str = (): number => {
    const st = i;
    i++;
    while (i < s.length && s[i] !== '"') i += s[i] === '\\' ? 2 : 1;
    if (s[i] !== '"') fail('unterminated string');
    i++;
    return st;
  };
  const value = (): Node => {
    ws();
    const st = i;
    const c = s[i];
    if (c === '{') {
      i++;
      const members: Member[] = [];
      ws();
      if (s[i] === '}') {
        i++;
        return { kind: 'object', start: st, end: i, members };
      }
      for (;;) {
        ws();
        if (s[i] === '}') break; // trailing comma (already blanked by stripJsonc, but be safe)
        if (s[i] !== '"') fail('expected a key');
        const ks = str();
        const key = JSON.parse(src.slice(ks, i));
        ws();
        if (s[i] !== ':') fail('expected ":"');
        i++;
        const node = value();
        members.push({ key, keyStart: ks, node });
        ws();
        if (s[i] === ',') {
          i++;
          continue;
        }
        if (s[i] === '}') break;
        fail('expected "," or "}"');
      }
      i++;
      return { kind: 'object', start: st, end: i, members };
    }
    if (c === '[') {
      i++;
      const items: Node[] = [];
      ws();
      if (s[i] === ']') {
        i++;
        return { kind: 'array', start: st, end: i, items };
      }
      for (;;) {
        ws();
        if (s[i] === ']') break;
        items.push(value());
        ws();
        if (s[i] === ',') {
          i++;
          continue;
        }
        if (s[i] === ']') break;
        fail('expected "," or "]"');
      }
      i++;
      return { kind: 'array', start: st, end: i, items };
    }
    if (c === '"') {
      str();
      return { kind: 'value', start: st, end: i };
    }
    while (i < s.length && !/[\s,}\]]/.test(s[i])) i++;
    if (i === st) fail('expected a value');
    return { kind: 'value', start: st, end: i };
  };
  const root = value();
  return root;
}

export function nodeAt(root: Node, path: Path): Node | undefined {
  let n: Node | undefined = root;
  for (const k of path) {
    if (!n) return undefined;
    if (typeof k === 'number') n = n.kind === 'array' ? n.items![k] : undefined;
    else n = n.kind === 'object' ? n.members!.find((m) => m.key === k)?.node : undefined;
  }
  return n;
}

// ------------------------------------------------------------------ style of the file
interface Style {
  eol: string;
  unit: string;
}
function styleOf(src: string): Style {
  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  const m = /\n([ \t]+)["{[]/.exec(src);
  return { eol, unit: m ? (m[1].startsWith('\t') ? '\t' : m[1].length >= 4 && m[1].length % 4 === 0 && !/\n  ["{[]/.test(src) ? '    ' : '  ') : '  ' };
}
const lineStart = (src: string, pos: number) => src.lastIndexOf('\n', pos - 1) + 1;
const indentAt = (src: string, pos: number) => /^[ \t]*/.exec(src.slice(lineStart(src, pos)))![0];
const multiLine = (src: string, n: Node) => src.slice(n.start, n.end).includes('\n');

/** JSON text of a value on one line, in the style people write by hand: { "a": 1, "b": [1, 2] } */
export function inline(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(inline).join(', ')}]`;
  if (v && typeof v === 'object') {
    const e = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
    return e.length ? `{ ${e.map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`).join(', ')} }` : '{}';
  }
  return JSON.stringify(numberClean(v));
}
const numberClean = (v: unknown) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v);

/** A value formatted like its surroundings: inline when short, otherwise one entry per line. */
function format(v: unknown, indent: string, st: Style, preferBlock = false): string {
  const one = inline(v);
  if (!preferBlock && (one.length <= 100 || !(v && typeof v === 'object'))) return one;
  const inner = indent + st.unit;
  if (Array.isArray(v)) {
    if (!v.length) return '[]';
    return `[${st.eol}${v.map((x) => inner + format(x, inner, st)).join(`,${st.eol}`)}${st.eol}${indent}]`;
  }
  if (v && typeof v === 'object') {
    const e = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
    if (!e.length) return '{}';
    return `{${st.eol}${e.map(([k, x]) => `${inner}${JSON.stringify(k)}: ${format(x, inner, st)}`).join(`,${st.eol}`)}${st.eol}${indent}}`;
  }
  return one;
}

// ------------------------------------------------------------------ edits
function splice(src: string, start: number, end: number, text: string): string {
  return src.slice(0, start) + text + src.slice(end);
}

/** Replace the value at `path` (which must exist). The new text keeps the old one's layout. */
export function replaceValue(src: string, path: Path, value: unknown): string {
  const n = nodeAt(parseTree(src), path);
  if (!n) throw new Error(`no value at ${path.join('.')}`);
  const st = styleOf(src);
  // a value written on one line stays on one line (a long curve inside a one-line clip stays in its line)
  if (!multiLine(src, n)) return splice(src, n.start, n.end, inline(value));
  const block = !!value && typeof value === 'object';
  return splice(src, n.start, n.end, format(value, indentAt(src, n.start), st, block));
}

/** Set `path` to `value`: replace it, or insert the member (creating parent objects as needed). */
export function setValue(src: string, path: Path, value: unknown): string {
  const root = parseTree(src);
  if (nodeAt(root, path)) return replaceValue(src, path, value);
  // find the deepest existing parent and insert the rest as one nested value
  for (let n = path.length - 1; n >= 0; n--) {
    const parent = nodeAt(root, path.slice(0, n));
    if (!parent) continue;
    let v: unknown = value;
    for (let k = path.length - 1; k > n; k--) {
      if (typeof path[k] === 'number') throw new Error(`cannot create array item ${path.slice(0, k + 1).join('.')}`);
      v = { [path[k] as string]: v };
    }
    const key = path[n];
    if (typeof key === 'number') {
      if (parent.kind !== 'array') throw new Error(`${path.slice(0, n).join('.')} is not a list`);
      return insertItem(src, path.slice(0, n), key, v);
    }
    if (parent.kind !== 'object') throw new Error(`${path.slice(0, n).join('.') || 'the project'} is not an object`);
    return insertMember(src, parent, key, v);
  }
  throw new Error(`cannot set ${path.join('.')}`);
}

function insertMember(src: string, obj: Node, key: string, value: unknown): string {
  const st = styleOf(src);
  const ms = obj.members!;
  const close = obj.end - 1; // the "}"
  if (!ms.length) {
    if (multiLine(src, obj)) {
      const ind = indentAt(src, obj.start);
      return splice(src, obj.start, obj.end, `{${st.eol}${ind}${st.unit}${JSON.stringify(key)}: ${format(value, ind + st.unit, st)}${st.eol}${ind}}`);
    }
    return splice(src, obj.start, obj.end, `{ ${JSON.stringify(key)}: ${inline(value)} }`);
  }
  const last = ms[ms.length - 1];
  // multi-line object whose members are on their own lines: a new line with the same indentation
  const ownLines = src.slice(obj.start, last.keyStart).includes('\n');
  // new fields go before a trailing "clips" / "tracks" list (people keep those last)
  const before = ms.find((m) => (m.key === 'clips' || m.key === 'tracks') && m === last);
  if (before && ms.length > 1) {
    const at = before.keyStart;
    if (ownLines && /^[ \t]*$/.test(src.slice(lineStart(src, at), at))) {
      const ind = indentAt(src, at);
      return splice(src, at, at, `${JSON.stringify(key)}: ${format(value, ind, st)},${st.eol}${ind}`);
    }
    return splice(src, at, at, `${JSON.stringify(key)}: ${inline(value)}, `);
  }
  // keep a trailing comma after the last member where it is
  let at = last.node.end;
  const after = stripJsonc(src.slice(at, close));
  const comma = /^\s*,/.exec(after);
  if (ownLines) {
    const ind = indentAt(src, last.keyStart);
    const text = `${JSON.stringify(key)}: ${format(value, ind, st)}`;
    if (comma) {
      at += comma[0].length;
      return splice(src, at, at, `${st.eol}${ind}${text},`);
    }
    return splice(src, at, at, `,${st.eol}${ind}${text}`);
  }
  if (comma) at += comma[0].length;
  return splice(src, at, at, `${comma ? ' ' : ', '}${JSON.stringify(key)}: ${inline(value)}${comma ? ',' : ''}`);
}

/** Remove the member at `path` (an object key) with its comma; its own line goes too. */
export function deleteValue(src: string, path: Path): string {
  const key = path[path.length - 1];
  const root = parseTree(src);
  const parent = nodeAt(root, path.slice(0, -1));
  if (!parent) return src;
  if (typeof key === 'number') return removeItem(src, path.slice(0, -1), key);
  if (parent.kind !== 'object') return src;
  const idx = parent.members!.findIndex((m) => m.key === key);
  if (idx < 0) return src;
  const m = parent.members![idx];
  return removeRange(src, parent, m.keyStart, m.node.end, idx, parent.members!.length);
}

/** Remove [start, end) of an entry (member or item) and one adjacent comma; drop the line if it empties. */
function removeRange(src: string, container: Node, start: number, end: number, idx: number, count: number): string {
  const s = stripJsonc(src);
  let a = start;
  let b = end;
  // the comma after it, or (for the last entry) the comma before it
  let j = b;
  while (j < container.end && /\s/.test(s[j])) j++;
  if (s[j] === ',') {
    b = j + 1;
    if (!src.slice(start, b).includes('\n')) while (src[b] === ' ') b++; // "{ a, b }" -> "{ b }"
  } else if (idx > 0) {
    let k = a - 1;
    while (k > container.start && /\s/.test(s[k])) k--;
    if (s[k] === ',') a = k;
  } else if (count === 1) {
    // the only entry: leave the container empty
  }
  // remove the whole line when the entry had its own line(s)
  const ls = lineStart(src, start);
  if (/^[ \t]*$/.test(src.slice(ls, start)) && a === start) {
    let e = b;
    while (e < src.length && (src[e] === ' ' || src[e] === '\t')) e++;
    if (src[e] === '\r') e++;
    if (src[e] === '\n') {
      a = ls;
      b = e + 1;
    }
  }
  return splice(src, a, b, '');
}

/** Insert `value` into the array at `path` before `index` (index = length appends). */
export function insertItem(src: string, path: Path, index: number, value: unknown): string {
  const arr = nodeAt(parseTree(src), path);
  if (!arr || arr.kind !== 'array') throw new Error(`${path.join('.')} is not a list`);
  const st = styleOf(src);
  const items = arr.items!;
  const i = Math.max(0, Math.min(index, items.length));
  if (!items.length) {
    if (multiLine(src, arr)) {
      const ind = indentAt(src, arr.start);
      return splice(src, arr.start, arr.end, `[${st.eol}${ind}${st.unit}${format(value, ind + st.unit, st)}${st.eol}${ind}]`);
    }
    return splice(src, arr.start, arr.end, `[${inline(value)}]`);
  }
  const ownLines = src.slice(arr.start, items[0].start).includes('\n');
  if (i < items.length) {
    const at = items[i].start;
    if (ownLines) {
      const ind = indentAt(src, at);
      return splice(src, at, at, `${format(value, ind, st)},${st.eol}${ind}`);
    }
    return splice(src, at, at, `${inline(value)}, `);
  }
  const last = items[items.length - 1];
  let at = last.end;
  const comma = /^\s*,/.exec(stripJsonc(src.slice(at, arr.end - 1)));
  if (ownLines) {
    const ind = indentAt(src, last.start);
    if (comma) {
      at += comma[0].length;
      return splice(src, at, at, `${st.eol}${ind}${format(value, ind, st)},`);
    }
    return splice(src, at, at, `,${st.eol}${ind}${format(value, ind, st)}`);
  }
  if (comma) at += comma[0].length;
  return splice(src, at, at, `${comma ? ' ' : ', '}${inline(value)}${comma ? ',' : ''}`);
}

export function removeItem(src: string, path: Path, index: number): string {
  const arr = nodeAt(parseTree(src), path);
  if (!arr || arr.kind !== 'array' || !arr.items![index]) throw new Error(`no item ${index} in ${path.join('.')}`);
  const it = arr.items![index];
  return removeRange(src, arr, it.start, it.end, index, arr.items!.length);
}

/** The JSON value at `path` in the text (undefined when absent). */
export function valueAt(src: string, path: Path): unknown {
  const n = nodeAt(parseTree(src), path);
  if (!n) return undefined;
  return JSON.parse(stripJsonc(src.slice(n.start, n.end)));
}
