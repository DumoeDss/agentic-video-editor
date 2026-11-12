// Edits of the project as the editor sees it (the expanded project: styles, constants and repeat
// applied) turned into minimal text edits of the file the user wrote. Every target is first traced
// back to where its value is really written (src/core/expand.ts records that): a value from a style
// or a constant is edited there (or, on request, overridden on the clip); time expressions keep
// their references; values that cannot be edited without loss are refused with an explanation.
import { parseJsonc } from './jsonc.ts';
import { expandProject } from './expand.ts';
import { Reporter, pathToString, type JsonPath } from './errors.ts';
import { deleteValue, insertItem, removeItem, setValue, valueAt, type Path } from './jsonc-edit.ts';

export type EditOp =
  /** set a value (expanded path); `mode: 'override'` writes it on the clip even if it comes from a style/constant */
  | { op: 'set'; path: JsonPath; value: unknown; mode?: 'source' | 'override'; expect?: unknown }
  | { op: 'delete'; path: JsonPath; expect?: unknown }
  | { op: 'insert'; path: JsonPath; index: number; value: unknown }
  | { op: 'remove'; path: JsonPath; index: number; expect?: unknown }
  /** move a time (start/end/duration) by `delta` seconds, keeping expressions ("@drop+1b" -> "@drop+1b+0.25") */
  | { op: 'shiftTime'; path: JsonPath; delta: number };

export interface Location {
  /** where the value is written in the file */
  path: Path;
  kind: 'direct' | 'style' | 'constant' | 'repeat';
  /** for style / constant / repeat: what else uses it */
  note?: string;
}

export class EditError extends Error {
  /** 409: the file changed under the editor; 422: the edit is not possible as asked */
  status: number;
  constructor(message: string, status = 422) {
    super(message);
    this.status = status;
  }
}

/** Where the value at an expanded path is written. */
export function locate(src: string, path: JsonPath): Location {
  const raw = parseJsonc(src);
  const ex = expandProject(raw, new Reporter(raw));
  const r = ex.prov.resolve(path);
  const p = r.path as Path;
  if (p[0] === 'styles') {
    const users = usersOf(ex, (s) => s[0] === 'styles' && s[1] === p[1]);
    return { path: p, kind: 'style', note: `comes from style "${String(p[1])}"${users ? ` (used by ${users})` : ''}` };
  }
  if (p[0] === 'constants') {
    const users = usersOf(ex, (s) => s[0] === 'constants' && s[1] === p[1]);
    return { path: p, kind: 'constant', note: `comes from constant "$${String(p[1])}"${users ? ` (used at ${users})` : ''}` };
  }
  // inside a clip written with "repeat": every copy shares the template
  for (let n = p.length; n > 1; n--) {
    if (typeof p[n - 1] !== 'number' || p[n - 2] !== 'clips') continue;
    const v = valueAt(src, p.slice(0, n)) as any;
    if (v && typeof v === 'object' && !Array.isArray(v) && v.repeat !== undefined)
      return { path: p, kind: 'repeat', note: `belongs to a clip made with "repeat" (${v.repeat?.count ?? '?'} copies share it)` };
  }
  return { path: p, kind: 'direct' };
}

function usersOf(ex: ReturnType<typeof expandProject>, match: (src: PropertyKey[]) => boolean): string {
  const users = new Set<string>();
  const anyProv = ex.prov as any;
  for (const [k, chain] of anyProv.map as Map<string, PropertyKey[][]>) if (match(chain[0])) users.add(k.replace(/\.[^.]*$/, ''));
  const list = [...users];
  return list.length ? `${list.length} place(s): ${list.slice(0, 4).join(', ')}${list.length > 4 ? ', …' : ''}` : '';
}

/** The clip's own path in the file for an expanded clip path (not through a style/constant). */
function overridePath(src: string, path: JsonPath): Path {
  const raw = parseJsonc(src);
  const ex = expandProject(raw, new Reporter(raw));
  // the clip object itself resolves to its written location (repeat copies to the template)
  for (let n = path.length - 1; n > 0; n--) {
    if (typeof path[n - 1] !== 'number') continue;
    const r = ex.prov.resolve(path.slice(0, n));
    if (r.path[0] === 'tracks') return [...(r.path as Path), ...(path.slice(n) as Path)];
  }
  return path as Path;
}

const near = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Move a time value by delta seconds, keeping its form. */
export function shiftTime(v: unknown, delta: number): unknown {
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  if (typeof v === 'number') return Math.max(0, r3(v + delta));
  if (typeof v !== 'string') throw new EditError(`cannot move a time written as ${JSON.stringify(v)}`);
  const s = v.replace(/\s+/g, '');
  // "end-0.5" (group-relative to its end) and plain "2.5s"
  let m = /^end(?:-(\d*\.?\d+))?$/.exec(s);
  if (m) {
    const off = r3(parseFloat(m[1] ?? '0') - delta);
    return off > 0 ? `end-${off}` : off === 0 ? 'end' : `end+${-off}`;
  }
  m = /^(\d*\.?\d+)s$/.exec(s);
  if (m) return `${r3(parseFloat(m[1]) + delta)}s`;
  // an expression: adjust a trailing plain-seconds term, or append one
  m = /^(.*?)([+-])(\d*\.?\d+)$/.exec(s);
  if (m && /[a-z@]/i.test(m[1])) {
    const off = r3((m[2] === '-' ? -1 : 1) * parseFloat(m[3]) + delta);
    return off === 0 ? m[1] : `${m[1]}${off > 0 ? '+' : '-'}${Math.abs(off)}`;
  }
  const d = r3(delta);
  return d === 0 ? s : `${s}${d > 0 ? '+' : '-'}${Math.abs(d)}`;
}

export interface Applied {
  text: string;
  /** the source-level ops applied (for redo) and their inverses (for undo), in order */
  forward: SourceOp[];
  inverse: SourceOp[];
  /** notes for the user (where things were written) */
  notes: string[];
}

export type SourceOp =
  | { op: 'set'; path: Path; value: unknown }
  | { op: 'delete'; path: Path }
  | { op: 'insert'; path: Path; index: number; value: unknown }
  | { op: 'remove'; path: Path; index: number };

export function applySource(src: string, op: SourceOp): string {
  switch (op.op) {
    case 'set':
      return setValue(src, op.path, op.value);
    case 'delete':
      return deleteValue(src, op.path);
    case 'insert':
      return insertItem(src, op.path, op.index, op.value);
    case 'remove':
      return removeItem(src, op.path, op.index);
  }
}

/** Inverse of a source op against the text before it. */
function inverseOf(src: string, op: SourceOp): SourceOp {
  if (op.op === 'set') {
    const old = valueAt(src, op.path);
    return old === undefined ? { op: 'delete', path: op.path } : { op: 'set', path: op.path, value: old };
  }
  if (op.op === 'delete') return { op: 'set', path: op.path, value: valueAt(src, op.path) };
  if (op.op === 'insert') return { op: 'remove', path: op.path, index: op.index };
  return { op: 'insert', path: op.path, index: op.index, value: valueAt(src, [...op.path, op.index]) };
}

/**
 * Apply editor ops (expanded paths) to the file text. `expect` (the value the editor saw) guards
 * against overwriting a change made on disk meanwhile (409).
 */
export function applyEdits(src: string, ops: EditOp[]): Applied {
  let text = src;
  const forward: SourceOp[] = [];
  const inverse: SourceOp[] = [];
  const notes: string[] = [];
  for (const op of ops) {
    let sop: SourceOp;
    if (op.op === 'insert' || op.op === 'remove') {
      const loc = locate(text, op.path);
      if (loc.kind !== 'direct' && loc.kind !== 'repeat') throw new EditError(`${pathToString(op.path)} ${loc.note}; edit it there`);
      if (op.op === 'remove' && op.expect !== undefined && !near(valueAt(text, [...loc.path, op.index]), op.expect))
        throw new EditError(`${pathToString(op.path)}[${op.index}] was changed in the file meanwhile`, 409);
      sop = op.op === 'insert' ? { op: 'insert', path: loc.path, index: op.index, value: op.value } : { op: 'remove', path: loc.path, index: op.index };
    } else {
      const loc = locate(text, op.path);
      let target = loc.path;
      if ((loc.kind === 'style' || loc.kind === 'constant') && op.op === 'set' && op.mode === 'override') target = overridePath(text, op.path);
      else if (loc.kind === 'repeat' && op.op !== 'shiftTime') notes.push(`${pathToString(op.path)} ${loc.note}: all copies change`);
      else if (loc.kind !== 'direct') notes.push(`${pathToString(op.path)} ${loc.note}: edited there`);
      const current = valueAt(text, target);
      if ('expect' in op && op.expect !== undefined && !near(current, op.expect) && !(loc.kind !== 'direct' && op.op === 'set' && op.mode === 'override'))
        throw new EditError(`${pathToString(op.path)} was changed in the file meanwhile (now ${JSON.stringify(current)}); reload to see it`, 409);
      if (op.op === 'set') sop = { op: 'set', path: target, value: op.value };
      else if (op.op === 'delete') sop = { op: 'delete', path: target };
      else {
        if (loc.kind === 'constant') throw new EditError(`${pathToString(op.path)} ${loc.note}: move the constant instead, or write a number on the clip`);
        if (current === undefined) throw new EditError(`${pathToString(op.path)} is not written in the file (it is computed); set it first`);
        sop = { op: 'set', path: target, value: shiftTime(current, op.delta) };
        if (typeof current === 'string' && typeof sop.value === 'string' && current !== sop.value) notes.push(`${pathToString(op.path)}: "${current}" -> "${sop.value}" (expression kept)`);
      }
    }
    inverse.unshift(inverseOf(text, sop));
    forward.push(sop);
    text = applySource(text, sop);
  }
  return { text, forward, inverse, notes };
}
