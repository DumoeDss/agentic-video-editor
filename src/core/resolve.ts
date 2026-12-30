// Turn a validated project (plus probed media info) into an RProject, running all semantic checks
// that need more than one field: timing (incl. groups and sequences), transition adjacency, media
// kinds, keyframe order. Pure: media probing happens beforehand (src/server/project-loader.ts).
import { reg } from './hub.ts';
import { pathToString, type JsonPath, type Reporter } from './errors.ts';
import { fmtSec } from './time.ts';
import { isKeyframed } from './anim.ts';
import { REL_END_RE } from './schema-parts.ts';
import { walkInputClips, type ClipMeta } from './validate.ts';
import { evalTime, TimeExprError, type BeatGrid, type TimeRefs } from './timeexpr.ts';
import { expandPulse, PulseError, type PulseSpec } from './pulse.ts';
import type { AssetInfo, RAudioTrack, RClip, RFont, RMaster, RProject, RTrack, RTransition, RVisualTrack, TrackMix, Vec2 } from './types.ts';
import { didYouMean } from './strings.ts';
import { checkValue } from './shader-source.ts';
import { inlineDocument, scanHtmlDoc } from './html-doc.ts';
import { checkHtmlClip } from './html-check.ts';
import { hash32 } from './random.ts';
import { colorSchema } from './schema-parts.ts';
import { gradeAssets, gradeFileRefs } from './grade/refs.ts';
import { checkCrop } from './crop.ts';

export interface MediaRef {
  /** the src string as written in the project */
  src: string;
  /** JSON path of the field */
  path: PropertyKey[];
  kind: 'video' | 'image' | 'audio' | 'font' | 'module' | 'comp' | 'shader' | 'html' | 'lut';
}

export interface MediaLookup {
  /** absolute path the src resolved to */
  abs: string;
  asset?: AssetInfo;
  error?: string;
}

/** All media references in a validated project input (fonts, and clips at any group depth). */
export function collectMediaRefs(input: any): MediaRef[] {
  const refs: MediaRef[] = [];
  (input.fonts ?? []).forEach((f: any, i: number) => f && refs.push({ src: f.src, path: ['fonts', i, 'src'], kind: 'font' }));
  for (const [fam, e] of Object.entries((input.fontMap ?? {}) as Record<string, any>))
    for (const [i, x] of (Array.isArray(e) ? e : [e]).entries()) {
      const src = typeof x === 'string' ? x : x?.src;
      if (typeof src === 'string') refs.push({ src, path: ['fontMap', fam, ...(Array.isArray(e) ? [i] : []), ...(typeof x === 'string' ? [] : ['src'])], kind: 'font' });
    }
  for (const { clip, path } of walkInputClips(input)) {
    // HTML clips: image files given as var values (whether a var is an image is known after the document is read)
    if (clip.type === 'html' && clip.vars && typeof clip.vars === 'object')
      for (const [k, v] of Object.entries(clip.vars as Record<string, unknown>))
        if (typeof v === 'string' && IMAGE_FILE_RE.test(v)) refs.push({ src: v, path: [...path, 'vars', k], kind: 'image' });
    // custom shader files of filters and transitions ("type": "shader", "src": "fx/x.glsl")
    if (Array.isArray(clip.filters))
      clip.filters.forEach((f: any, i: number) => f?.type === 'shader' && typeof f.src === 'string' && refs.push({ src: f.src, path: [...path, 'filters', i, 'src'], kind: 'shader' }));
    const tin = clip.transitionIn;
    if (tin?.type === 'shader' && typeof tin.src === 'string') refs.push({ src: tin.src, path: [...path, 'transitionIn', 'src'], kind: 'shader' });
    for (const r of gradeFileRefs(clip, path)) refs.push({ ...r, kind: 'lut' }); // LUT files of the grade (docs/color.md)
    if (typeof clip.src !== 'string') continue;
    const def = reg().clipTypes.get(clip.type);
    refs.push({ src: clip.src, path: [...path, 'src'], kind: def?.media ?? 'image' });
  }
  return refs;
}

const IMAGE_FILE_RE = /.(png|jpe?g|webp|gif|svg|avif|bmp)$/i;

/** Is this transition / effect type drawn on the GPU (a shader)? */
export function isGpuType(kind: 'transition' | 'effect', type: string | undefined): boolean {
  const d = type ? (kind === 'transition' ? reg().transitions.get(type) : reg().effects.get(type)) : undefined;
  return !!(d?.gpu || d?.custom);
}

/** Where a clip's beat pulses are made: its place on the timeline and the beat grid. */
interface PulseCtx {
  absStart: number;
  grid: BeatGrid;
  position(v: number | string): number;
}

/** Resolve "end"/"end-0.5" keyframe times and check ordering, in place; beat pulses become keyframes. */
function resolveKeyframes(value: any, duration: number, path: PropertyKey[], rep: Reporter, pctx?: PulseCtx): any {
  if (isKeyframed(value) && (value as any).pulse) {
    const spec = (value as any).pulse as PulseSpec;
    if (!pctx || !Number.isFinite(duration)) {
      if (pctx || Number.isFinite(duration)) rep.error([...path, 'pulse'], `a beat pulse is possible on the fields of clips (and their filters), not here; write keyframes instead`);
      return { kf: [{ t: 0, v: spec.base, ease: 'linear' }] };
    }
    try {
      return { kf: expandPulse(spec, { absStart: pctx.absStart, duration, grid: pctx.grid, position: pctx.position }) };
    } catch (e) {
      if (!(e instanceof PulseError) && !(e instanceof TimeExprError)) throw e;
      rep.error([...path, 'pulse'], (e as Error).message);
      return { kf: [{ t: 0, v: spec.base, ease: 'linear' }] };
    }
  }
  if (isKeyframed(value)) {
    const keys = value.kf.map((k: any, i: number) => {
      let t = k.t;
      if (typeof t === 'string') {
        const m = /^end(?:\s*-\s*(\d*\.?\d+))?$/.exec(t);
        t = duration - (m && m[1] ? parseFloat(m[1]) : 0);
      }
      return { t, v: k.v, ease: k.ease ?? 'linear', _i: i };
    });
    for (let i = 1; i < keys.length; i++) {
      if (keys[i].t < keys[i - 1].t) {
        rep.error([...path, i, 't'], `keyframes must be in ascending time order: t=${fmtSec(keys[i].t)} comes after t=${fmtSec(keys[i - 1].t)}`);
      }
    }
    return { kf: keys.map(({ _i, ...k }: any) => k) };
  }
  if (Array.isArray(value)) return value.map((v, i) => resolveKeyframes(v, duration, [...path, i], rep, pctx));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = resolveKeyframes(v, duration, [...path, k], rep, pctx);
    return out;
  }
  return value;
}

export interface ResolveOptions {
  /** container paths (tracks / groups) that lost a child during validation */
  partial?: Set<string>;
  clipMeta?: Map<string, ClipMeta>;
  /** validation dropped or degraded something: report issues, but produce no project */
  incomplete?: boolean;
  /** HTML clips: why a vendor library ("gsap") cannot be used, or undefined (server: src/server/vendor.ts) */
  vendorStatus?(lib: string): string | undefined;
  vendorVersion?(lib: string): string | undefined;
  /** HTML clips: is a font family installed on this machine (server: src/server/system-fonts.ts)? */
  fontInstalled?(family: string): boolean;
}

export interface ResolveResult {
  project?: RProject;
}

/**
 * Relative end of a clip: seconds from the container start, "end-x" of the enclosing group (also
 * "until the group ends"), or a length after a start that is itself relative to the group end.
 */
type RelEnd = { sec: number } | { fromGroupEnd: number } | { afterStart: number } | null;

interface Plan {
  c: any;
  path: Array<string | number>;
  /** seconds relative to the container start; undefined = unknown (an error was reported) */
  start?: number;
  /** "start": "end-x": x seconds before the group ends */
  startFromEnd?: number;
  end: RelEnd;
  asset?: AssetInfo;
  /** groups */
  children?: Plan[];
  /** timing is unknown: run keyframe checks only */
  skip: boolean;
}

export function resolveProject(input: any, rep: Reporter, file: string, media: Map<string, MediaLookup>, opts: ResolveOptions = {}): ResolveResult {
  const partial = opts.partial ?? new Set<string>();
  const meta = opts.clipMeta ?? new Map<string, ClipMeta>();
  const err = (path: JsonPath, msg: string) => rep.error(path, msg);
  const warn = (path: JsonPath, msg: string) => rep.warn(path, msg);
  const cropChecked = new Set<string>();
  const fps: number = input.canvas.fps;
  const W: number = input.canvas.width;
  const H: number = input.canvas.height;
  const assets: Record<string, AssetInfo> = {};
  /** containers whose clip list is unreliable (dropped or untimed children): no adjacency errors there */
  const unreliable = new Set<string>(partial);

  const lookup = (src: string, path: PropertyKey[], kind: MediaRef['kind']): AssetInfo | undefined => {
    const m = media.get(src);
    if (!m) {
      err(path, `internal: media "${src}" was not probed`);
      return undefined;
    }
    if (m.error || !m.asset) {
      err(path, m.error ?? `cannot read media ${m.abs}`);
      return undefined;
    }
    const a = m.asset;
    if (kind === 'video' && !a.hasVideo) {
      err(path, `"${src}" has no video stream (${a.kind}); use an ${a.kind === 'image' ? 'image' : 'audio'} clip instead`);
      return undefined;
    }
    if (kind === 'image' && a.kind !== 'image') {
      err(path, `"${src}" is not an image (detected ${a.kind}); use a ${a.kind} clip`);
      return undefined;
    }
    if (kind === 'audio' && !a.hasAudio) {
      err(path, `"${src}" has no audio stream`);
      return undefined;
    }
    if (kind === 'font' && a.kind !== 'font') {
      err(path, `"${src}" is not a font file (.ttf, .otf, .woff, .woff2)`);
      return undefined;
    }
    if (kind === 'comp' && a.kind !== 'comp') {
      err(path, `"${src}" is not a project file (a .json project to use as a nested composition)`);
      return undefined;
    }
    if (kind === 'module') {
      if (a.kind !== 'module') {
        err(path, `"${src}" is not an ES module (.js, .mjs, .ts)`);
        return undefined;
      }
      if (!a.exports?.includes('render')) {
        err(path, `module "${src}" must export a function render(ctx) (see docs/modules.md); it exports: ${a.exports?.length ? a.exports.join(', ') : 'nothing'}`);
        return undefined;
      }
    }
    if (kind === 'html' && a.kind !== 'html') {
      err(path, `"${src}" is not an HTML file (.html / .htm)`);
      return undefined;
    }
    if (kind === 'lut' && a.kind !== 'lut') {
      err(path, `"${src}" is not a .cube LUT file`);
      return undefined;
    }
    if (kind === 'shader' && a.kind !== 'shader') {
      err(path, `"${src}" is not a shader file (.glsl / .frag)`);
      return undefined;
    }
    if (kind === 'video' && a.hdr)
      warn(path, `"${src}" is HDR (${a.hdr === 'pq' ? 'PQ/HDR10' : 'HLG'}); its frames are tone-mapped to SDR BT.709, so colors differ from an HDR display`);
    assets[a.id] = a;
    return a;
  };

  // ---------------------------------------------------------------- GPU shaders
  let usesGpu = false;
  /** A custom shader entry ("type": "shader"): its file, entry point and params; adds "asset". */
  const customShader = (entry: any, epath: PropertyKey[], want: 'transition' | 'effect'): any => {
    const a = lookup(entry.src, [...epath, 'src'], 'shader');
    if (!a?.shader) return entry;
    const info = a.shader;
    for (const pb of info.problems) err([...epath, 'src'], `${entry.src}:${pb.line}: ${pb.message}`);
    if (info.entry !== want)
      err(
        [...epath, 'src'],
        `"${entry.src}" ${info.entry ? `defines vec4 ${info.entry}(vec2 uv)` : 'defines neither vec4 transition(vec2 uv) nor vec4 effect(vec2 uv)'}; ` +
          `${want === 'transition' ? '"transitionIn"' : '"filters"'} needs a file that defines vec4 ${want}(vec2 uv) (docs/shaders.md)`,
      );
    const names = info.params.map((d) => d.name);
    for (const [k, v] of Object.entries((entry.params ?? {}) as Record<string, unknown>)) {
      const d = info.params.find((x) => x.name === k);
      if (!d) {
        err([...epath, 'params', k], `"${entry.src}" has no parameter "${k}"${didYouMean(k, names)}; its parameters (uniforms): ${names.join(', ') || 'none'}`);
        continue;
      }
      const keyed = isKeyframed(v as any);
      if (keyed && (d.type === 'bool' || d.type === 'int')) {
        err([...epath, 'params', k], `"${k}" is a ${d.type} uniform and cannot be animated (keyframes need float or vecN)`);
        continue;
      }
      for (const x of keyed ? (v as any).kf.map((kk: any) => kk.v) : [v]) {
        const msg = checkValue(d, x);
        if (msg) {
          err([...epath, 'params', k], `${k} (uniform ${d.type} in "${entry.src}" line ${d.line}): ${msg}`);
          break;
        }
      }
    }
    return { ...entry, asset: a.id };
  };
  /** Custom shader refs of a clip's filters and transition; notes GPU use. */
  const shaderRefs = (props: Record<string, any>, path: PropertyKey[]): Record<string, any> => {
    if (Array.isArray(props.filters))
      props.filters = props.filters.map((f: any, i: number) => {
        if (!isGpuType('effect', f?.type)) return f;
        usesGpu = true;
        return f.type === 'shader' ? customShader(f, [...path, 'filters', i], 'effect') : f;
      });
    const tin = props.transitionIn;
    if (tin && isGpuType('transition', tin.type)) {
      usesGpu = true;
      if (tin.type === 'shader') props.transitionIn = customShader(tin, [...path, 'transitionIn'], 'transition');
    }
    return props;
  };

  // ---------------------------------------------------------------- fonts
  const fonts: RFont[] = [];
  (input.fonts ?? []).forEach((f: any, i: number) => {
    if (!f) return;
    const a = lookup(f.src, ['fonts', i, 'src'], 'font');
    if (a) fonts.push({ family: f.family, asset: a.id, weight: String(f.weight ?? 'normal'), style: f.style ?? 'normal' });
  });
  // fontMap: a family asked for by name (an HTML document's Google Font …) served from a local file
  for (const [fam, e] of Object.entries((input.fontMap ?? {}) as Record<string, any>))
    for (const [i, x] of (Array.isArray(e) ? e : [e]).entries()) {
      const src = typeof x === 'string' ? x : x.src;
      const a = lookup(src, ['fontMap', fam, ...(Array.isArray(e) ? [i] : []), ...(typeof x === 'string' ? [] : ['src'])], 'font');
      if (a) fonts.push({ family: fam, asset: a.id, weight: String((typeof x === 'object' && x.weight) || 'normal'), style: (typeof x === 'object' && x.style) || 'normal' });
    }

  // ---------------------------------------------------------------- beat grid, markers, clip references
  const grid: BeatGrid = { bpm: input.bpm, offset: input.beatOffset ?? 0, beatsPerBar: input.beatsPerBar ?? 4, fps };
  if (Array.isArray(input.beats)) {
    const bm: number[] = input.beats;
    const bad = bm.findIndex((t, i) => i > 0 && !(t > bm[i - 1]));
    if (bad > 0) err(['beats', bad], `the beat map must rise: beat ${bad} (${fmtSec(bm[bad])}s) is not after beat ${bad - 1} (${fmtSec(bm[bad - 1])}s)`);
    else {
      grid.map = bm;
      if (input.beatOffset !== undefined && Math.abs(input.beatOffset - bm[0]) > 1 / fps)
        warn(['beatOffset'], `"beatOffset" (${input.beatOffset}) is not the first beat of "beats" (${bm[0]}): beat and bar times ("8b", "2bar") and lyric motion "beatSync" follow "beats"; "beatOffset" is not used for them`);
    }
  }
  const refs: TimeRefs = { markers: new Map(), clips: new Map() };
  for (const [name, v] of Object.entries((input.markers ?? {}) as Record<string, number | string>)) {
    try {
      refs.markers.set(name, typeof v === 'number' ? v : evalTime(v, 'position', grid, refs));
    } catch (e) {
      err(['markers', name], (e as Error).message);
    }
  }
  /** evaluate a time expression, reporting problems at `path` */
  const timeOf = (expr: string, kind: 'position' | 'length', path: PropertyKey[], anchor?: number): number | undefined => {
    try {
      return evalTime(expr, kind, grid, refs, anchor);
    } catch (e) {
      if (!(e instanceof TimeExprError)) throw e;
      err(path, e.message);
      return undefined;
    }
  };

  // ---------------------------------------------------------------- timing plan (seconds, relative)
  /**
   * Plan the clips of one list: start (relative to the container) and end for each clip.
   * `inGroup`: clips may omit start (0) / duration (until the group ends) and use "end-x".
   * `absStart`: absolute project time of the container start (for "@marker" / beat times).
   */
  function planList(
    items: any[],
    listPath: Array<string | number>,
    inGroup: boolean,
    sequence: boolean,
    untimed: boolean,
    itemPath?: Array<string | number>,
    absStart = 0,
  ): Plan[] {
    const plans: Plan[] = [];
    let prevEnd: number | undefined = 0;
    let prevOk = true;
    const containerKey = pathToString(listPath.slice(0, -1));
    items.forEach((c, i) => {
      const path = itemPath ?? [...listPath, i];
      if (!c) {
        prevOk = false;
        return;
      }
      const m = meta.get(pathToString(path));
      const def = reg().clipTypes.get(c.type);
      const isGroup = c.type === 'group';
      let asset: AssetInfo | undefined;
      let mediaOk = true;
      if (typeof c.src === 'string') {
        asset = lookup(c.src, [...path, 'src'], def?.media ?? 'image');
        mediaOk = !!asset;
      } else if (c.type === 'html' && typeof c.html === 'string') {
        // inline HTML: the document lives in the project file (relative URLs: the project folder)
        const text = inlineDocument(c.html, c.css, c.js);
        const version = hash32(text).toString(16).padStart(8, '0');
        const id = 'h' + hash32(file.toLowerCase(), JSON.stringify(path), text).toString(16).padStart(8, '0');
        asset = { id, path: file, url: `/html/${id}/index.html?v=${version}`, kind: 'html', version, html: { ...scanHtmlDoc(text), inline: text }, deps: [] };
        assets[id] = asset;
      }
      const plan: Plan = { c, path, end: null, asset, skip: untimed || !!m?.noTiming };
      plans.push(plan);
      if (plan.skip) {
        unreliable.add(containerKey);
        if (isGroup) plan.children = planList(c.clips ?? [], [...path, 'clips'], true, !!c.sequence, true);
        prevOk = false;
        return;
      }

      // ---- start
      let start: number | undefined;
      let startFromEnd: number | undefined;
      if (typeof c.start === 'string' && !REL_END_RE.test(c.start)) {
        // beat / marker / clip-reference time: absolute, converted to container time
        const abs = timeOf(c.start, 'position', [...path, 'start']);
        if (abs === undefined) plan.skip = true;
        else if (abs - absStart < -1e-9) {
          err([...path, 'start'], `"${c.start}" = ${fmtSec(abs)}s is before the start of its ${inGroup ? 'group' : 'project'} (${fmtSec(absStart)}s)`);
          plan.skip = true;
        } else start = Math.max(0, abs - absStart);
      } else if (typeof c.start === 'string') {
        if (!inGroup || sequence) {
          err([...path, 'start'], `"start": "${c.start}" (relative to the end of the enclosing group) is only allowed inside a group that is not a sequence`);
          plan.skip = true;
        } else {
          const mm = REL_END_RE.exec(c.start);
          startFromEnd = mm && mm[1] ? parseFloat(mm[1]) : 0;
          if (typeof c.end === 'number') {
            err([...path, 'end'], `with a relative "start" ("${c.start}") give "duration" (or a relative "end"), not end in seconds`);
            plan.skip = true;
          }
        }
      } else if (c.start !== undefined) start = c.start;
      else if (sequence) {
        if (prevOk && prevEnd !== undefined) start = prevEnd;
        else {
          prevOk = false;
          plan.skip = true;
          unreliable.add(containerKey);
        }
      } else if (inGroup) start = 0;
      else {
        err(
          [...path, 'start'],
          `required field is missing (expected seconds >= 0); only clips inside a group, or on a track with "sequence": true, may leave out "start"`,
        );
        plan.skip = true;
      }

      // ---- end
      const speed: number = c.speed ?? 1;
      const inPt: number = c.in ?? 0;
      let end: RelEnd = null;
      const dur: number | undefined = typeof c.duration === 'string' ? timeOf(c.duration, 'length', [...path, 'duration'], start !== undefined ? absStart + start : undefined) : c.duration;
      if (typeof c.duration === 'string' && (dur === undefined || dur <= 0)) {
        if (dur !== undefined) err([...path, 'duration'], `"${c.duration}" = ${fmtSec(dur)}s; a duration must be > 0`);
        plan.skip = true;
      }
      if (typeof c.end === 'string' && !REL_END_RE.test(c.end) && c.duration === undefined) {
        const abs = timeOf(c.end, 'position', [...path, 'end']);
        if (abs === undefined) plan.skip = true;
        else if (start !== undefined && abs - absStart <= start) {
          err([...path, 'end'], `"${c.end}" = ${fmtSec(abs)}s is not after the start (${fmtSec(absStart + start)}s)`);
          plan.skip = true;
        } else end = { sec: abs - absStart };
      } else if (c.duration !== undefined && c.end !== undefined) {
        err([...path, 'end'], `give either "duration" or "end", not both (duration=${c.duration}, end=${JSON.stringify(c.end)})`);
        plan.skip = true;
      } else if (c.duration !== undefined) {
        if (dur !== undefined && dur > 0) {
          if (start !== undefined) end = { sec: start + dur };
          else if (startFromEnd !== undefined) end = { afterStart: dur };
        }
      } else if (startFromEnd !== undefined && typeof c.end === 'number') {
        // reported above
      } else if (typeof c.end === 'number') {
        if (start !== undefined && c.end <= start) {
          err([...path, 'end'], `end (${c.end}) must be greater than start (${start})`);
          plan.skip = true;
        } else end = { sec: c.end };
      } else if (typeof c.end === 'string') {
        if (!inGroup) {
          err([...path, 'end'], `"end": "${c.end}" is relative to the end of the enclosing group; this clip is not inside a group — give seconds`);
          plan.skip = true;
        } else {
          const mm = REL_END_RE.exec(c.end);
          end = { fromGroupEnd: mm && mm[1] ? parseFloat(mm[1]) : 0 };
        }
      } else if (def?.media === 'video' || def?.media === 'audio' || def?.media === 'comp') {
        if (!mediaOk) plan.skip = true;
        else {
          const srcDur = asset!.duration ?? 0;
          if (inPt >= srcDur) {
            err([...path, 'in'], `in-point ${inPt}s is at/after the end of the media (${fmtSec(srcDur)}s)`);
            plan.skip = true;
          } else if (start !== undefined) end = { sec: start + (srcDur - inPt) / speed };
          else if (startFromEnd !== undefined) end = { afterStart: (srcDur - inPt) / speed };
        }
      } else if (isGroup) {
        // derived from the children below
      } else if (inGroup) end = { fromGroupEnd: 0 };
      else {
        err(path, `"duration" (or "end") is required for ${c.type} clips`);
        plan.skip = true;
      }

      // ---- groups: plan the children; a group without duration lasts until its last explicit child end
      if (isGroup) {
        plan.children = planList(c.clips ?? [], [...path, 'clips'], true, !!c.sequence, plan.skip, undefined, absStart + (start ?? 0));
        if (!plan.skip && !end && c.duration === undefined && c.end === undefined && start !== undefined) {
          const ends = plan.children.filter((p) => !p.skip && p.end && 'sec' in p.end).map((p) => (p.end as { sec: number }).sec);
          if (ends.length) end = { sec: start + Math.max(...ends) };
          else if (inGroup) end = { fromGroupEnd: 0 }; // a group in a group: until the outer group ends
          else if (!unreliable.has(pathToString(path))) {
            err(
              path,
              `a group needs "duration" (or "end") when none of its clips has an explicit end (clips without a duration last until the group ends)`,
            );
            plan.skip = true;
          } else plan.skip = true;
        }
      }
      plan.start = start;
      plan.startFromEnd = startFromEnd;
      plan.end = end;
      if (plan.skip) unreliable.add(containerKey);
      // later clips may refer to this one: "@id.start" / "@id.end"
      if (typeof c.id === 'string' && !plan.skip && start !== undefined) refs.clips.set(c.id, { start: absStart + start, end: end && 'sec' in end ? absStart + end.sec : undefined });
      if (sequence) {
        if (plan.skip || !end) {
          prevOk = false;
        } else if ('sec' in end) {
          prevEnd = end.sec;
          prevOk = true;
        } else {
          // "until the group ends" inside a sequence: only meaningful for the last clip
          prevOk = false;
          if (items.slice(i + 1).some(Boolean)) err([...path, c.end !== undefined ? 'end' : 'duration'], `in a sequence every clip except the last needs a duration (the next clip starts where this one ends)`);
        }
      }
    });
    return plans;
  }

  // ---------------------------------------------------------------- materialize (frames, props, size)
  const clipIds = new Map<string, string>();

  function keyframesOnly(plan: Plan) {
    const { clips: _c, ...rest } = plan.c;
    resolveKeyframes(rest, NaN, plan.path, rep);
    for (const ch of plan.children ?? []) keyframesOnly(ch);
  }

  /**
   * Turn plans into RClips. `baseFrame` = absolute frame of the container start; `groupFrames` =
   * container length in frames (groups) for "end"-relative times.
   */
  function materialize(plans: Plan[], trackIndex: number, trackId: string, parent: string | undefined, baseFrame: number, groupFrames: number | undefined, parentSize?: Vec2): RClip[] {
    const out: RClip[] = [];
    for (const plan of plans) {
      const { c, path } = plan;
      const pathStr = pathToString(path);
      const id: string = c.id ?? (parent ? `${parent}[${path[path.length - 1]}]` : `${trackId}[${path[path.length - 1]}]`);
      if (clipIds.has(id)) err([...path, 'id'], `duplicate clip id "${id}" (also used by ${clipIds.get(id)})`);
      clipIds.set(id, pathStr);
      if (plan.skip || (plan.start === undefined && plan.startFromEnd === undefined) || !plan.end) {
        keyframesOnly(plan);
        continue;
      }
      const def = reg().clipTypes.get(c.type)!;
      const gEndFrame = baseFrame + (groupFrames ?? 0);
      const startFrame = plan.startFromEnd !== undefined ? gEndFrame - Math.round(plan.startFromEnd * fps) : baseFrame + Math.round(plan.start! * fps);
      let endFrame: number;
      if ('sec' in plan.end) endFrame = baseFrame + Math.round(plan.end.sec * fps);
      else if ('afterStart' in plan.end) endFrame = startFrame + Math.round(plan.end.afterStart * fps);
      else endFrame = gEndFrame - Math.round(plan.end.fromGroupEnd * fps);
      const endField = c.end !== undefined ? 'end' : 'duration';
      if (endFrame <= startFrame) {
        const dur = 'sec' in plan.end && plan.start !== undefined ? plan.end.sec - plan.start : (endFrame - startFrame) / fps;
        err([...path, endField], `clip is shorter than one frame at ${fps} fps (duration ${fmtSec(dur)}s)`);
        unreliable.add(pathToString(path.slice(0, -2)));
        keyframesOnly(plan);
        continue;
      }
      if (groupFrames !== undefined) {
        const gEnd = baseFrame + groupFrames;
        if (startFrame >= gEnd) warn([...path, 'start'], `starts at ${fmtSec((startFrame - baseFrame) / fps)}s, at/after the end of its group (${fmtSec(groupFrames / fps)}s); it is never shown`);
        else if (endFrame > gEnd && def.track === 'visual')
          // (audio clips in a group are not cut: a whoosh may run across the scene change)
          warn([...path, endField], `ends ${fmtSec((endFrame - gEnd) / fps)}s after its group ends; it is cut at the group end (use "end": "end" to end with the group)`);
      }
      const durSnapped = (endFrame - startFrame) / fps;
      const asset = plan.asset;
      const speed: number = c.speed ?? 1;
      const inPt: number = c.in ?? 0;
      if (asset && (def.media === 'video' || def.media === 'audio' || def.media === 'comp') && asset.duration !== undefined) {
        if (inPt >= asset.duration) err([...path, 'in'], `in-point ${inPt}s is at/after the end of the media (${fmtSec(asset.duration)}s)`);
        const need = inPt + durSnapped * speed;
        if (need > asset.duration + 1 / fps + 1e-6) {
          warn(
            [...path, endField],
            `media is only ${fmtSec(asset.duration)}s long but the clip needs up to ${fmtSec(need)}s (in + duration × speed); ${def.media === 'video' ? 'the last frame is held' : 'the rest is silent'} for ${fmtSec((need - asset.duration) / speed)}s`,
          );
        }
      }

      // ---- props
      const { clips: _children, ...own } = c;
      if (own.mask?.type === 'clip') {
        const { clip: _inner, ...m } = own.mask;
        own.mask = m; // the inline clip is resolved on its own below
      }
      let props: Record<string, any> = { ...own };
      if (def.normalize) props = def.normalize(props);
      // a GPU transition's keyframes are in transition-local time: resolved with its window (linkTransitions)
      const gpuTin = props.transitionIn && isGpuType('transition', props.transitionIn.type) ? props.transitionIn : undefined;
      if (gpuTin) delete props.transitionIn;
      props = resolveKeyframes(props, durSnapped, path, rep, {
        absStart: startFrame / fps,
        grid,
        position: (v) => (typeof v === 'number' ? v : evalTime(v, 'position', grid, refs)),
      });
      if (gpuTin) props.transitionIn = gpuTin;
      props = shaderRefs(props, path);
      if (props.grade?.length || props.colorSpace !== undefined) usesGpu = true; // color grading runs on the GPU (docs/color.md)
      if (props.grade) props.grade = gradeAssets(props.grade, [...path, 'grade'], (src, p) => lookup(src, p, 'lut'));
      if ((props.fadeIn ?? 0) + (props.fadeOut ?? 0) > durSnapped + 1e-9) {
        warn([...path, 'fadeOut'], `fadeIn + fadeOut (${fmtSec((props.fadeIn ?? 0) + (props.fadeOut ?? 0))}s) is longer than the clip (${fmtSec(durSnapped)}s)`);
      }

      // ---- size
      let size: Vec2 | null = null;
      if (def.track === 'visual') {
        if (c.size) {
          const [sw, sh] = c.size as [number | 'auto', number | 'auto'];
          if (sw === 'auto' || sh === 'auto') {
            if (!asset?.width || !asset.height) {
              if (!(typeof c.src === 'string' && !asset)) err([...path, 'size'], `"auto" size needs a video/image source with known dimensions`);
              size = [W, H];
            } else if (sw === 'auto' && sh === 'auto') size = [asset.width, asset.height];
            else if (sw === 'auto') size = [((sh as number) * asset.width) / asset.height, sh as number];
            else size = [sw, ((sw as number) * asset.height) / asset.width];
          } else size = [sw, sh];
        } else if (def.defaultSize === 'canvas') size = parentSize ? [parentSize[0], parentSize[1]] : [W, H]; // in a sized group: the group box
        else if (def.defaultSize === 'required') {
          err([...path, 'size'], `"size": [width, height] is required for ${c.type} clips`);
          size = [100, 100];
        }
      }

      // ---- crop: one form at a time; a window "fit" changes again (src/core/crop.ts)
      if (props.crop && size && asset?.width && asset.height) {
        for (const ci of checkCrop(props.crop, durSnapped, asset.width, asset.height, size[0], size[1], props.fit)) {
          const at = ci.field ? [...path, 'crop', ci.field] : [...path, 'crop'];
          // repeat copies and styles map back to where the crop is written: the same finding once there
          const key = `${pathToString(rep.prov ? rep.prov.resolve(at).path : at)}|${ci.message}`;
          if (cropChecked.has(key)) continue;
          cropChecked.add(key);
          if (ci.severity === 'error') err(at, ci.message);
          else warn(at, ci.message);
        }
      }

      const clip: RClip = {
        id,
        type: c.type,
        label: c.label,
        path: pathStr,
        jsonPath: path,
        trackIndex,
        parent,
        index: -1,
        startFrame,
        endFrame,
        start: startFrame / fps,
        end: endFrame / fps,
        duration: durSnapped,
        props,
        asset: asset?.id,
        size,
      };
      if (c.type === 'group') clip.children = materialize(plan.children ?? [], trackIndex, trackId, id, startFrame, endFrame - startFrame, size ?? undefined);
      // inline mask clip: timed like a child of this clip (start 0 / until this clip ends by default)
      if (c.mask?.type === 'clip') {
        const inner = c.mask.clip;
        if (inner) {
          const mpath = [...path, 'mask', 'clip'];
          const innerWithId = inner.id ? inner : { ...inner, id: `${id}~mask` };
          const mplans = planList([innerWithId], [...path, 'mask'], true, false, false, mpath, startFrame / fps);
          const [mc] = materialize(mplans, trackIndex, trackId, id, startFrame, endFrame - startFrame, parentSize);
          if (mc) clip.maskClip = mc;
        }
      }
      out.push(clip);
    }
    out.forEach((c, i) => (c.index = i));
    return out;
  }

  // ---------------------------------------------------------------- transitions (per list)
  function linkTransitions(list: RClip[], containerKey: string) {
    const span = (c: RClip) => `${fmtSec(c.start)}–${fmtSec(c.end)}s`;
    for (const b of list) {
      if (b.children) linkTransitions(b.children, b.path);
      const tr = b.props.transitionIn;
      if (!tr) continue;
      const a = list.find((x) => x !== b && x.endFrame === b.startFrame && reg().clipTypes.get(x.type)?.track === 'visual');
      if (!a) {
        if (unreliable.has(containerKey)) continue; // the missing neighbour may be a clip that failed validation
        const prev = list.filter((x) => x.endFrame <= b.startFrame && x !== b).sort((x, y) => y.endFrame - x.endFrame)[0];
        err(
          [...b.jsonPath, 'transitionIn'],
          `a transition needs a clip in the same ${b.parent ? 'group' : 'track'} ending exactly where this clip starts (${fmtSec(b.start)}s, frame ${b.startFrame}); ` +
            (prev ? `the closest earlier clip "${prev.id}" ends at ${fmtSec(prev.end)}s (frame ${prev.endFrame})` : `there is no earlier clip in this ${b.parent ? 'group' : 'track'}`) +
            `. For a fade from nothing use "fadeIn" instead`,
        );
        continue;
      }
      if (a.transitionOut) {
        err([...b.jsonPath, 'transitionIn'], `clip "${a.id}" already transitions into "${list[a.transitionOut.to].id}"; only one clip can transition out of it`);
        continue;
      }
      const tdef = reg().transitions.get(tr.type)!;
      const dF = Math.max(1, Math.round(tr.duration * fps));
      const align = tr.align ?? 'center';
      const offset = align === 'start' ? 0 : align === 'end' ? dF : Math.floor(dF / 2);
      const startF = b.startFrame - offset;
      const endF = startF + dF;
      if (startF < a.startFrame || endF > b.endFrame) {
        err(
          [...b.jsonPath, 'transitionIn', 'duration'],
          `transition of ${fmtSec(dF / fps)}s (align "${align}") spans frames ${startF}–${endF} but must fit inside "${a.id}" (${span(a)}) and this clip (${span(b)}); shorten it`,
        );
        continue;
      }
      if (a.transitionIn && startF < a.transitionIn.endFrame) {
        err([...b.jsonPath, 'transitionIn', 'duration'], `transition overlaps the transition into "${a.id}" (which ends at ${fmtSec(a.transitionIn.endFrame / fps)}s); shorten one of them`);
        continue;
      }
      const { type, duration: _d, ease, align: _a, ...rawParams } = tr;
      // GPU transitions: keyframe "t" = seconds from the start of the window, "end" = its end
      const params = isGpuType('transition', type) ? resolveKeyframes(rawParams, dF / fps, [...b.jsonPath, 'transitionIn'], rep) : rawParams;
      const rt: RTransition = {
        type,
        params,
        ease: ease ?? tdef.defaultEase,
        startFrame: startF,
        endFrame: endF,
        durationFrames: dF,
        from: a.index,
        to: b.index,
        path: `${b.path}.transitionIn`,
      };
      b.transitionIn = rt;
      a.transitionOut = rt;
      transitionMedia(a, b, rt, align);
    }
  }

  /**
   * A transition plays its clips beyond their own range — A after its end, B before its start — and a
   * video (or comp) shows its source there: when the source has no frames left, a frame is held. Said
   * here, with how much and what to change (the clip's own length is checked where it is resolved).
   */
  function transitionMedia(a: RClip, b: RClip, rt: RTransition, align: string) {
    const media = (c: RClip) => {
      const kind = reg().clipTypes.get(c.type)?.media;
      const asset = c.asset ? assets[c.asset] : undefined;
      return (kind === 'video' || kind === 'comp') && asset?.duration !== undefined ? asset.duration : undefined;
    };
    const after = (rt.endFrame - a.endFrame) / fps;
    const before = (b.startFrame - rt.startFrame) / fps;
    const durA = media(a);
    if (durA !== undefined && after > 0) {
      const speed = (a.props.speed as number | undefined) ?? 1;
      const inPt = (a.props.in as number | undefined) ?? 0;
      const own = inPt + ((a.endFrame - a.startFrame) / fps) * speed;
      const need = own + after * speed;
      if (own <= durA + 1 / fps + 1e-6 && need > durA + 1 / fps + 1e-6)
        warn(
          [...b.jsonPath, 'transitionIn'],
          `the transition (align "${align}") plays "${a.id}" ${fmtSec(after)}s past its end, but its media has ${fmtSec(Math.max(0, durA - own) / speed)}s left after the clip (in + duration × speed = ${fmtSec(own)}s of ${fmtSec(durA)}s): its last frame is held for ${fmtSec((need - durA) / speed)}s — shorten "${a.id}", lower its "in", or use "align": "end"`,
        );
    }
    const durB = media(b);
    if (durB !== undefined && before > 0) {
      const speed = (b.props.speed as number | undefined) ?? 1;
      const inPt = (b.props.in as number | undefined) ?? 0;
      if (inPt < before * speed - 1 / fps - 1e-6)
        warn(
          [...b.jsonPath, 'transitionIn'],
          `the transition (align "${align}") plays "${b.id}" ${fmtSec(before)}s before its start, but its "in" is ${fmtSec(inPt)}s: its first frame is held for ${fmtSec((before * speed - inPt) / speed)}s — set "in" to at least ${fmtSec(before * speed)}s, or use "align": "start"`,
        );
    }
  }

  // ---------------------------------------------------------------- tracks
  const trackIds = new Map<string, number>();
  const tracks: RTrack[] = [];
  input.tracks.forEach((t: any, ti: number) => {
    if (!t) return;
    const tpath = ['tracks', ti];
    if (trackIds.has(t.id)) err([...tpath, 'id'], `duplicate track id "${t.id}" (also used by tracks[${trackIds.get(t.id)}])`);
    trackIds.set(t.id, ti);
    const plans = planList(t.clips, [...tpath, 'clips'], false, !!t.sequence, false);
    const clips = materialize(plans, ti, t.id, undefined, 0, undefined);
    const mix: TrackMix | undefined =
      t.pan !== undefined || t.eq || t.compressor || t.duck ? { pan: t.pan, eq: t.eq, compressor: t.compressor, duck: t.duck } : undefined;
    if (t.type === 'visual') {
      linkTransitions(clips, pathToString(tpath));
      const vt: RVisualTrack = { id: t.id, type: 'visual', index: ti, hidden: !!t.hidden, muted: !!t.muted, volume: t.volume ?? 1, clips, ...(mix ? { mix } : {}) };
      tracks.push(vt);
    } else {
      const at: RAudioTrack = { id: t.id, type: 'audio', index: ti, muted: !!t.muted, volume: t.volume ?? 1, clips, ...(mix ? { mix } : {}) };
      tracks.push(at);
      // crossfades between adjacent audio clips on the track
      const sorted = [...clips].sort((x, y) => x.startFrame - y.startFrame);
      for (const c of sorted) {
        const d = c.props.crossfade as number | undefined;
        if (d === undefined) continue;
        const prev = sorted.find((o) => o !== c && Math.abs(o.endFrame - c.startFrame) <= 0);
        if (!prev) err([...c.jsonPath, 'crossfade'], `"crossfade" needs a clip on track "${t.id}" that ends exactly where this one starts (${fmtSec(c.start)}s)`);
        else if (d > Math.min(prev.duration, c.duration) + 1e-9)
          err([...c.jsonPath, 'crossfade'], `crossfade of ${fmtSec(d)}s is longer than one of the clips (${prev.id}: ${fmtSec(prev.duration)}s, ${c.id}: ${fmtSec(c.duration)}s)`);
      }
    }
  });
  // ducking keys must be other tracks
  for (const t of tracks) {
    const under = t.mix?.duck?.under;
    for (const k of under === undefined ? [] : Array.isArray(under) ? under : [under]) {
      if (k === t.id) err(['tracks', t.index, 'duck', 'under'], `a track cannot duck under itself`);
      else if (!trackIds.has(k)) err(['tracks', t.index, 'duck', 'under'], `unknown track "${k}"${didYouMean(k, [...trackIds.keys()])}; "under" names the track whose sound pushes this one down`);
    }
  }

  // ---------------------------------------------------------------- duration
  let maxVisualEnd = 0;
  let maxAnyEnd = 0;
  for (const t of tracks)
    for (const c of t.clips) {
      maxAnyEnd = Math.max(maxAnyEnd, c.endFrame);
      if (t.type === 'visual') maxVisualEnd = Math.max(maxVisualEnd, c.endFrame);
    }
  let frameCount: number;
  if (input.duration !== undefined) frameCount = Math.max(1, Math.round(input.duration * fps));
  else frameCount = maxVisualEnd || maxAnyEnd;
  const somethingMissing = unreliable.size > 0 || !!opts.incomplete;
  if (frameCount <= 0) {
    if (!somethingMissing) err(['tracks'], 'project has no clips with a duration; add clips or set "duration"');
    frameCount = 1;
  }
  const duration = frameCount / fps;
  const sectionIds = new Set<string>();
  const ranges = (input.sections ?? []) as NonNullable<RProject['sections']>;
  const ordered = [...ranges.entries()].sort(([, a], [, b]) => a.startFrame - b.startFrame);
  let previousEnd = 0;
  for (const [i, section] of ordered) {
    if (sectionIds.has(section.id)) err(['sections', i, 'id'], 'section id must be unique');
    sectionIds.add(section.id);
    if (section.endFrame <= section.startFrame || (!somethingMissing && section.endFrame > frameCount))
      err(['sections', i, 'endFrame'], 'section must have a positive duration and fit within the project');
    if (section.startFrame < previousEnd) err(['sections', i, 'startFrame'], 'sections on the same track must not overlap');
    previousEnd = Math.max(previousEnd, section.endFrame);
  }
  if (input.duration !== undefined || !somethingMissing) {
    for (const t of tracks)
      for (const c of t.clips) {
        if (c.startFrame >= frameCount) warn([...c.jsonPath, 'start'], `starts at ${fmtSec(c.start)}s, after the project ends (${fmtSec(duration)}s); it is never shown/heard`);
      }
  }
  // track volume keyframes are in project time
  for (const t of tracks) {
    t.volume = resolveKeyframes(t.volume, duration, ['tracks', t.index, 'volume'], rep);
    if (t.mix?.pan !== undefined) t.mix.pan = resolveKeyframes(t.mix.pan, duration, ['tracks', t.index, 'pan'], rep);
  }

  // ---------------------------------------------------------------- HTML clips
  let usesHtml = false;
  const provided = new Set<string>([...fonts.map((f) => f.family.toLowerCase())]);
  const htmlEnv = {
    err,
    warn,
    families: provided,
    vendorStatus: opts.vendorStatus,
    vendorVersion: opts.vendorVersion,
    installed: opts.fontInstalled,
    isColor: (v: string) => colorSchema.safeParse(v).success,
    image: (src: string, p: JsonPath) => lookup(src, [...p], 'image'),
  };
  const walkHtml = (list: RClip[]) => {
    for (const c of list) {
      if (c.type === 'html' && c.asset && assets[c.asset]?.kind === 'html') {
        usesHtml = true;
        checkHtmlClip(c, assets[c.asset], htmlEnv);
      }
      if (c.children) walkHtml(c.children);
      if (c.maskClip) walkHtml([c.maskClip]);
    }
  };
  for (const t of tracks) walkHtml(t.clips);

  // ---------------------------------------------------------------- master audio
  const a = input.audio ?? {};
  const master: RMaster = {
    loudness: a.loudness,
    limiter: a.limiter !== false,
    truePeakMode: a.truePeak !== undefined || a.loudness !== undefined,
    ceilingDb: a.truePeak ?? (a.loudness !== undefined ? -1 : 0),
  };

  if (rep.errorCount > 0 || opts.incomplete) return {};
  const project: RProject = {
    schemaVersion: 1,
    name: input.name,
    file,
    width: W,
    height: H,
    fps,
    duration,
    frameCount,
    background: input.canvas.background ?? '#000000',
    fonts,
    assets,
    tracks,
    master,
    ...(input.sections ? { sections: input.sections } : {}),
  };
  if (input.bpm !== undefined || grid.map || refs.markers.size)
    project.timing = { bpm: input.bpm, beatOffset: grid.offset, beatsPerBar: grid.beatsPerBar, markers: Object.fromEntries(refs.markers), ...(grid.map ? { beats: grid.map } : {}) };
  const mb = input.motionBlur;
  if (mb === true) project.motionBlur = { samples: 8, shutter: 0.5 };
  else if (mb && typeof mb === 'object') project.motionBlur = { samples: mb.samples ?? 8, shutter: mb.shutter ?? 0.5 };
  if (usesGpu) project.gpu = true;
  if (usesHtml) project.html = true;
  if (input.browser?.features?.length) project.browserFeatures = [...new Set<string>(input.browser.features)];
  if (input.network && input.network !== 'report') project.network = input.network;
  return { project };
}

/** Every clip of a resolved project, depth first (groups before their children). */
export function* allClips(p: RProject): Generator<{ clip: RClip; track: RTrack; groups: RClip[] }> {
  function* walk(list: RClip[], track: RTrack, groups: RClip[]): Generator<{ clip: RClip; track: RTrack; groups: RClip[] }> {
    for (const c of list) {
      yield { clip: c, track, groups };
      if (c.children) yield* walk(c.children, track, [...groups, c]);
    }
  }
  for (const t of p.tracks) yield* walk(t.clips, t, []);
}
