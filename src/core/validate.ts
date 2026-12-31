// Structural validation, node by node: project shell, fonts, tracks, clips (recursively through
// groups). Every node is checked independently, so all field-level errors are reported at once, and
// the nodes that are valid (or still usable after dropping a bad optional field) are handed to the
// semantic checks in src/core/resolve.ts in the same run.
import { z } from 'zod';
import { Reporter, pathToString, type JsonPath } from './errors.ts';
import { expandProject, type ExpandOptions } from './expand.ts';
import { clipSchema, schemas, trackTypeError, type ClipContainer } from './schema.ts';
import { isPlainObject } from './schema-parts.ts';
import { suggest, preview } from './strings.ts';
import { reg } from './hub.ts';
import { buildTimelineSnapshot, validateTimelineContract } from './timeline-contract.ts';

export type ValidateOptions = ExpandOptions;

/** Per-clip validation state (keyed by the clip's JSON path string). */
export interface ClipMeta {
  /** some optional fields were invalid and dropped: the clip is checked but cannot be rendered */
  degraded: boolean;
  /** timing fields are unreliable (invalid or possibly misspelled): skip timing checks */
  noTiming: boolean;
}

export interface Validated {
  /** the (expanded) project with valid nodes; invalid clips are `null` at their index */
  input: any | null;
  rep: Reporter;
  /** container paths (tracks / groups) that lost a child */
  partial: Set<string>;
  clipMeta: Map<string, ClipMeta>;
  /** true when some node was dropped or degraded (the project cannot be rendered) */
  incomplete: boolean;
}

const TIMING_KEYS = ['start', 'duration', 'end', 'in', 'speed', 'src', 'clips', 'sequence'];

/** Top-level keys that have issues, and unknown keys. */
function badKeys(issues: readonly any[]): { keys: Set<string>; unknown: string[]; root: boolean } {
  const keys = new Set<string>();
  const unknown: string[] = [];
  let root = false;
  for (const iss of issues) {
    const code = iss.code === 'custom' && iss.params?.origCode ? iss.params.origCode : iss.code;
    if (code === 'unrecognized_keys') {
      const ks: string[] = iss.keys ?? iss.params?.keys ?? [];
      for (const k of ks) {
        keys.add(k);
        unknown.push(k);
      }
      continue;
    }
    if (!iss.path?.length) root = true;
    else keys.add(String(iss.path[0]));
  }
  return { keys, unknown, root };
}

/**
 * Parse `value`; on failure report the issues and retry without the offending top-level keys.
 * Returns the parsed data (possibly degraded) or null.
 */
function parseLenient(schema: z.ZodType, value: unknown, path: JsonPath, rep: Reporter, fatal: readonly string[]): { data: any; dropped: string[]; unknown: string[] } | null {
  const r = schema.safeParse(value, { reportInput: true });
  if (r.success) return { data: r.data, dropped: [], unknown: [] };
  rep.zod(r.error.issues, path);
  if (!isPlainObject(value)) return null;
  const { keys, unknown, root } = badKeys(r.error.issues);
  if (root || [...keys].some((k) => fatal.includes(k))) return null;
  const stripped: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) if (!keys.has(k)) stripped[k] = v;
  const r2 = schema.safeParse(stripped);
  return r2.success ? { data: r2.data, dropped: [...keys], unknown } : null;
}

export function validateProject(raw: unknown, opts?: ValidateOptions): Validated {
  const rep = new Reporter(raw);
  const partial = new Set<string>();
  const clipMeta = new Map<string, ClipMeta>();
  let incomplete = false;
  const ex = expandProject(raw, rep, opts);
  rep.tree = ex.value;
  rep.prov = ex.prov;
  const v = ex.value;
  if (!isPlainObject(v)) {
    rep.error([], `a project file must be a JSON object like {"schemaVersion": 1, "canvas": {…}, "tracks": […]}, got ${preview(v)}`);
    return { input: null, rep, partial, clipMeta, incomplete: true };
  }
  const S = schemas();

  // ---------------------------------------------------------------- shell (canvas, duration, audio, …)
  let fatal = false;
  let top: any = null;
  const sh = S.shell.safeParse(v, { reportInput: true });
  if (sh.success) top = sh.data;
  else {
    rep.zod(sh.error.issues);
    const { keys, root } = badKeys(sh.error.issues);
    if (root || ['schemaVersion', 'canvas', 'tracks'].some((k) => keys.has(k) && !(k === 'tracks' && Array.isArray(v.tracks) && v.tracks.length > 0))) fatal = true;
    const stripped: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (!keys.has(k) || k === 'tracks') stripped[k] = x;
    const r2 = S.shell.safeParse(stripped);
    if (r2.success) top = r2.data;
    else fatal = true;
    incomplete = true;
  }

  // ---------------------------------------------------------------- fonts
  const fonts = (Array.isArray(v.fonts) ? v.fonts : []).map((f: unknown, i: number) => {
    const r = parseLenient(S.font, f, ['fonts', i], rep, ['family', 'src']);
    if (!r || r.dropped.length) incomplete = true;
    return r ? r.data : null;
  });

  // ---------------------------------------------------------------- clips (recursive)
  function validateClips(list: unknown[], at: JsonPath, container: ClipContainer, inheritedNoTiming: boolean): any[] {
    return list.map((c, i) => {
      const path = [...at, i];
      const out = validateClip(c, path, container, inheritedNoTiming);
      if (!out) {
        partial.add(pathToString(at.slice(0, -1)));
        incomplete = true;
      }
      return out;
    });
  }

  function validateClip(c: unknown, path: JsonPath, container: ClipContainer, inheritedNoTiming: boolean): any | null {
    const r = parseLenient(clipSchema(container), c, path, rep, ['type']);
    const isGroup = isPlainObject(c) && c.type === 'group';
    let noTiming = inheritedNoTiming;
    let degraded = false;
    if (r) {
      degraded = r.dropped.length > 0;
      if (r.dropped.some((k) => TIMING_KEYS.includes(k)) || r.unknown.some((k) => suggest(k, TIMING_KEYS))) noTiming = true;
    }
    if (degraded) incomplete = true;
    // a group's children are checked even when the group itself is broken
    let children: any[] | undefined;
    if (isGroup && Array.isArray((c as any).clips)) {
      children = validateClips((c as any).clips, [...path, 'clips'], 'group', noTiming || !r);
    }
    // an inline mask clip is a clip too
    let maskClip: any = undefined;
    const rawMask = isPlainObject(c) && isPlainObject((c as any).mask) ? (c as any).mask : null;
    if (rawMask && rawMask.type === 'clip' && rawMask.clip !== undefined) {
      maskClip = validateClip(rawMask.clip, [...path, 'mask', 'clip'], 'group', noTiming || !r);
      if (!maskClip) incomplete = true;
    }
    if (!r) return null;
    const data = r.data;
    if (isGroup) data.clips = children ?? [];
    if (data.mask?.type === 'clip') data.mask = { ...data.mask, clip: maskClip };
    clipMeta.set(pathToString(path), { degraded, noTiming });
    return data;
  }

  // ---------------------------------------------------------------- tracks
  const tracks = (Array.isArray(v.tracks) ? v.tracks : []).map((t: unknown, ti: number) => {
    const path = ['tracks', ti];
    if (!isPlainObject(t)) {
      rep.error(path, `expected a track object like {"id": "main", "type": "visual", "clips": […]}, got ${preview(t)}`);
      incomplete = true;
      return null;
    }
    if (t.type !== 'visual' && t.type !== 'audio') {
      rep.error([...path, 'type'], trackTypeError(t));
      incomplete = true;
      // still check the clips, as visual ones (the most common)
      if (Array.isArray(t.clips)) validateClips(t.clips, [...path, 'clips'], 'group', false);
      return null;
    }
    const r = parseLenient(t.type === 'visual' ? S.visualTrack : S.audioTrack, t, path, rep, ['id', 'type', 'clips']);
    if (r?.dropped.length) incomplete = true;
    const clips = Array.isArray(t.clips) ? validateClips(t.clips, [...path, 'clips'], t.type, false) : [];
    if (!r) {
      incomplete = true;
      return null;
    }
    return { ...r.data, clips };
  });
  if (tracks.some((t: unknown) => t === null)) partial.add('tracks');

  if (fatal || !top) return { input: null, rep, partial, clipMeta, incomplete: true };
  const input = { ...top, fonts, tracks };
  if (Array.isArray(input.moments) && input.moments.length > 0) {
    const contract = validateTimelineContract(buildTimelineSnapshot(input), input);
    for (const iss of contract.issues) rep.add(iss.severity, iss.jsonPath, iss.message);
  }
  return { input, rep, partial, clipMeta, incomplete };
}

/** Every clip of a validated input, depth first, with its path (skips dropped clips). */
export function* walkInputClips(input: any): Generator<{ clip: any; path: Array<string | number> }> {
  function* walk(list: any[], at: Array<string | number>): Generator<{ clip: any; path: Array<string | number> }> {
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c) continue;
      const path = [...at, i];
      yield { clip: c, path };
      if (c.type === 'group' && Array.isArray(c.clips)) yield* walk(c.clips, [...path, 'clips']);
      if (c.mask?.type === 'clip' && c.mask.clip) yield* walkOne(c.mask.clip, [...path, 'mask', 'clip']);
    }
  }
  function* walkOne(c: any, path: Array<string | number>): Generator<{ clip: any; path: Array<string | number> }> {
    yield { clip: c, path };
    if (c.type === 'group' && Array.isArray(c.clips)) {
      for (let i = 0; i < c.clips.length; i++) if (c.clips[i]) yield* walkOne(c.clips[i], [...path, 'clips', i]);
    }
  }
  for (let ti = 0; ti < (input?.tracks ?? []).length; ti++) {
    const t = input.tracks[ti];
    if (!t) continue;
    yield* walk(t.clips ?? [], ['tracks', ti, 'clips']);
  }
}

/** Media kind a clip's `src` must be. */
export function mediaKindOf(type: string): 'video' | 'image' | 'audio' | 'module' | 'comp' | 'html' {
  return reg().clipTypes.get(type)?.media ?? 'image';
}
