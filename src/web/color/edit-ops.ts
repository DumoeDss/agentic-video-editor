// File edits of nested grade values (a qualifier, a window): only the fields that changed are written
// (minimal diff), keyframed fields get a key at the playhead, removed fields are deleted.
import { evalDeep, isKeyframed } from '../../core/anim.ts';

export type Path = Array<string | number>;
export type Op = Record<string, unknown> & { op: string; path: Path };
/** set an animatable value (a key at the playhead when it has keyframes) */
export type SetAnim = (path: Path, current: unknown, value: unknown) => Op;

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v) && !isKeyframed(v as any);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Ops that turn `raw` (the file's value at `path`) into `next` (evaluated values from the UI; undefined
 * = remove). Plain objects are compared field by field; numbers, arrays and keyframed values are leaves.
 */
export function objectOps(path: Path, raw: unknown, next: unknown, setAnim: SetAnim, local: number): Op[] {
  if (next === undefined) return raw === undefined ? [] : [{ op: 'delete', path }];
  if (!isPlain(raw) || !isPlain(next)) {
    if (raw !== undefined && same(evalDeep(raw, local), next)) return [];
    return [raw === undefined ? { op: 'set', path, value: next } : setAnim(path, raw, next)];
  }
  const ops: Op[] = [];
  for (const k of new Set([...Object.keys(raw), ...Object.keys(next)])) ops.push(...objectOps([...path, k], raw[k], next[k], setAnim, local));
  return ops;
}

/** Keyframe these fields of an object at the playhead (fields without keyframes become a first key). */
export function keyFields(path: Path, raw: Record<string, unknown>, fields: string[], local: number, setAnim: SetAnim): Op[] {
  const ops: Op[] = [];
  for (const f of fields) {
    const v = raw[f];
    if (v === undefined) continue;
    if (isKeyframed(v as any)) ops.push(setAnim([...path, f], v, evalDeep(v, local)));
    else ops.push({ op: 'set', path: [...path, f], value: [{ t: Math.round(local * 10000) / 10000, v }] });
  }
  return ops;
}
