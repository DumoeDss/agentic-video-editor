// Turn a schema-valid project (plus probed media info) into an RProject, running all semantic checks
// that need more than one field: timing, overlaps, transition adjacency, media kinds, keyframe order.
// Pure: media probing happens beforehand (src/server/project-loader.ts) and is passed in.
import { reg } from './hub.ts';
import { issue, type Issue } from './errors.ts';
import { fmtSec } from './time.ts';
import { isKeyframed } from './anim.ts';
import type { AssetInfo, RAudioTrack, RClip, RFont, RProject, RTrack, RTransition, RVisualTrack, Vec2 } from './types.ts';

export interface MediaRef {
  /** the src string as written in the project */
  src: string;
  /** JSON path of the field */
  path: PropertyKey[];
  kind: 'video' | 'image' | 'audio' | 'font';
}

export interface MediaLookup {
  /** absolute path the src resolved to */
  abs: string;
  asset?: AssetInfo;
  error?: string;
}

/** All media references in a (schema-valid) project input. */
export function collectMediaRefs(input: any): MediaRef[] {
  const refs: MediaRef[] = [];
  (input.fonts ?? []).forEach((f: any, i: number) => refs.push({ src: f.src, path: ['fonts', i, 'src'], kind: 'font' }));
  (input.tracks ?? []).forEach((t: any, ti: number) =>
    (t.clips ?? []).forEach((c: any, ci: number) => {
      if (typeof c.src !== 'string') return;
      const def = reg().clipTypes.get(c.type);
      refs.push({ src: c.src, path: ['tracks', ti, 'clips', ci, 'src'], kind: def?.media ?? 'image' });
    }),
  );
  return refs;
}

/** Resolve "end"/"end-0.5" keyframe times and check ordering, in place. */
function resolveKeyframes(value: any, duration: number, raw: unknown, path: PropertyKey[], issues: Issue[]): any {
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
        issues.push(
          issue('error', raw, [...path, i, 't'], `keyframes must be in ascending time order: t=${fmtSec(keys[i].t)} comes after t=${fmtSec(keys[i - 1].t)}`),
        );
      }
    }
    return { kf: keys.map(({ _i, ...k }: any) => k) };
  }
  if (Array.isArray(value)) return value.map((v, i) => resolveKeyframes(v, duration, raw, [...path, i], issues));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = resolveKeyframes(v, duration, raw, [...path, k], issues);
    return out;
  }
  return value;
}

export interface ResolveResult {
  project?: RProject;
  issues: Issue[];
}

export function resolveProject(input: any, raw: unknown, file: string, media: Map<string, MediaLookup>): ResolveResult {
  const issues: Issue[] = [];
  const err = (path: PropertyKey[], msg: string) => issues.push(issue('error', raw, path, msg));
  const warn = (path: PropertyKey[], msg: string) => issues.push(issue('warning', raw, path, msg));
  const fps: number = input.canvas.fps;
  const W: number = input.canvas.width;
  const H: number = input.canvas.height;
  const assets: Record<string, AssetInfo> = {};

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
    assets[a.id] = a;
    return a;
  };

  // ---------------------------------------------------------------- fonts
  const fonts: RFont[] = [];
  (input.fonts ?? []).forEach((f: any, i: number) => {
    const a = lookup(f.src, ['fonts', i, 'src'], 'font');
    if (a) fonts.push({ family: f.family, asset: a.id, weight: String(f.weight ?? 'normal'), style: f.style ?? 'normal' });
  });

  // ---------------------------------------------------------------- tracks & clips
  const trackIds = new Map<string, number>();
  const clipIds = new Map<string, string>();
  const tracks: RTrack[] = [];

  input.tracks.forEach((t: any, ti: number) => {
    const tpath = ['tracks', ti];
    if (trackIds.has(t.id)) err([...tpath, 'id'], `duplicate track id "${t.id}" (also used by tracks[${trackIds.get(t.id)}])`);
    trackIds.set(t.id, ti);
    const clips: RClip[] = [];
    t.clips.forEach((c: any, ci: number) => {
      const path = [...tpath, 'clips', ci];
      const pathStr = `tracks[${ti}].clips[${ci}]`;
      const def = reg().clipTypes.get(c.type)!;
      const id: string = c.id ?? `${t.id}[${ci}]`;
      if (clipIds.has(id)) err([...path, 'id'], `duplicate clip id "${id}" (also used by ${clipIds.get(id)})`);
      clipIds.set(id, pathStr);

      let asset: AssetInfo | undefined;
      let mediaOk = true;
      if (typeof c.src === 'string') {
        asset = lookup(c.src, [...path, 'src'], def.media ?? 'image');
        mediaOk = !!asset;
      }

      // ---- timing
      const start: number = c.start;
      const speed: number = c.speed ?? 1;
      const inPt: number = c.in ?? 0;
      let duration: number | undefined;
      if (c.duration !== undefined && c.end !== undefined) {
        err([...path, 'end'], `give either "duration" or "end", not both (duration=${c.duration}, end=${c.end})`);
        return;
      }
      if (c.duration !== undefined) duration = c.duration;
      else if (c.end !== undefined) {
        if (c.end <= start) {
          err([...path, 'end'], `end (${c.end}) must be greater than start (${start})`);
          return;
        }
        duration = c.end - start;
      } else if (def.media === 'video' || def.media === 'audio') {
        if (!mediaOk) return;
        const srcDur = asset!.duration ?? 0;
        if (inPt >= srcDur) {
          err([...path, 'in'], `in-point ${inPt}s is at/after the end of the media (${fmtSec(srcDur)}s)`);
          return;
        }
        duration = (srcDur - inPt) / speed;
      } else {
        err(path, `"duration" (or "end") is required for ${c.type} clips`);
        return;
      }
      if (duration === undefined) return;
      const startFrame = Math.round(start * fps);
      const endFrame = Math.round((start + duration) * fps);
      if (endFrame <= startFrame) {
        err([...path, c.end !== undefined ? 'end' : 'duration'], `clip is shorter than one frame at ${fps} fps (duration ${fmtSec(duration)}s)`);
        return;
      }
      const durSnapped = (endFrame - startFrame) / fps;
      if (asset && (def.media === 'video' || def.media === 'audio') && asset.duration !== undefined) {
        if (inPt >= asset.duration) err([...path, 'in'], `in-point ${inPt}s is at/after the end of the media (${fmtSec(asset.duration)}s)`);
        const need = inPt + durSnapped * speed;
        if (need > asset.duration + 1 / fps + 1e-6) {
          warn(
            [...path, c.end !== undefined ? 'end' : 'duration'],
            `media is only ${fmtSec(asset.duration)}s long but the clip needs up to ${fmtSec(need)}s (in + duration × speed); ${def.media === 'video' ? 'the last frame is held' : 'the rest is silent'} for ${fmtSec((need - asset.duration) / speed)}s`,
          );
        }
      }

      // ---- props
      let props: Record<string, any> = { ...c };
      if (def.normalize) props = def.normalize(props);
      props = resolveKeyframes(props, durSnapped, raw, path, issues);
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
              if (mediaOk) err([...path, 'size'], `"auto" size needs a video/image source with known dimensions`);
              size = [W, H];
            } else if (sw === 'auto' && sh === 'auto') size = [asset.width, asset.height];
            else if (sw === 'auto') size = [((sh as number) * asset.width) / asset.height, sh as number];
            else size = [sw, ((sw as number) * asset.height) / asset.width];
          } else size = [sw, sh];
        } else if (def.defaultSize === 'canvas') size = [W, H];
        else if (def.defaultSize === 'required') {
          err([...path, 'size'], `"size": [width, height] is required for ${c.type} clips`);
          size = [100, 100];
        }
      }

      clips.push({
        id,
        type: c.type,
        label: c.label,
        path: pathStr,
        trackIndex: ti,
        index: -1,
        startFrame,
        endFrame,
        start: startFrame / fps,
        end: endFrame / fps,
        duration: durSnapped,
        props,
        asset: asset?.id,
        size,
      });
    });

    // ---- transitions (clips keep their array order: later clips in the array draw on top)
    clips.forEach((c, i) => (c.index = i));
    const sorted = clips;
    const pathOf = (c: RClip) => c.path.replace(/^tracks\[(\d+)\]\.clips\[(\d+)\]$/, '$1 $2').split(' ').map(Number);
    const cpath = (c: RClip, ...more: PropertyKey[]) => {
      const [a, b] = pathOf(c);
      return ['tracks', a, 'clips', b, ...more];
    };
    const span = (c: RClip) => `${fmtSec(c.start)}–${fmtSec(c.end)}s`;

    if (t.type === 'visual') {
      for (const b of sorted) {
        const tr = b.props.transitionIn;
        if (!tr) continue;
        const a = sorted.find((x) => x !== b && x.endFrame === b.startFrame);
        if (!a) {
          const prev = sorted.filter((x) => x.endFrame <= b.startFrame && x !== b).sort((x, y) => y.endFrame - x.endFrame)[0];
          err(
            cpath(b, 'transitionIn'),
            `a transition needs a clip on the same track ending exactly where this clip starts (${fmtSec(b.start)}s, frame ${b.startFrame}); ` +
              (prev ? `the closest earlier clip "${prev.id}" ends at ${fmtSec(prev.end)}s (frame ${prev.endFrame})` : 'there is no earlier clip on this track') +
              `. For a fade from nothing use "fadeIn" instead`,
          );
          continue;
        }
        if (a.transitionOut) {
          err(cpath(b, 'transitionIn'), `clip "${a.id}" already transitions into "${sorted[a.transitionOut.to].id}"; only one clip can transition out of it`);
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
            cpath(b, 'transitionIn', 'duration'),
            `transition of ${fmtSec(dF / fps)}s (align "${align}") spans frames ${startF}–${endF} but must fit inside "${a.id}" (${span(a)}) and this clip (${span(b)}); shorten it`,
          );
          continue;
        }
        if (a.transitionIn && startF < a.transitionIn.endFrame) {
          err(cpath(b, 'transitionIn', 'duration'), `transition overlaps the transition into "${a.id}" (which ends at ${fmtSec(a.transitionIn.endFrame / fps)}s); shorten one of them`);
          continue;
        }
        const { type, duration: _d, ease, align: _a, ...params } = tr;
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
      }
      const vt: RVisualTrack = { id: t.id, type: 'visual', index: ti, hidden: !!t.hidden, clips: sorted };
      tracks.push(vt);
    } else {
      const at: RAudioTrack = { id: t.id, type: 'audio', index: ti, muted: !!t.muted, volume: t.volume ?? 1, clips: sorted };
      tracks.push(at);
    }
  });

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
  if (frameCount <= 0) {
    err(['tracks'], 'project has no clips with a duration; add clips or set "duration"');
    frameCount = 1;
  }
  const duration = frameCount / fps;
  for (const t of tracks)
    for (const c of t.clips) {
      if (c.startFrame >= frameCount) {
        const [a, b] = c.path.replace(/^tracks\[(\d+)\]\.clips\[(\d+)\]$/, '$1 $2').split(' ').map(Number);
        warn(['tracks', a, 'clips', b, 'start'], `starts at ${fmtSec(c.start)}s, after the project ends (${fmtSec(duration)}s); it is never shown/heard`);
      }
    }
  // track volume keyframes are in project time
  for (const t of tracks) {
    if (t.type === 'audio') t.volume = resolveKeyframes(t.volume, duration, raw, ['tracks', t.index, 'volume'], issues);
  }

  if (issues.some((i) => i.severity === 'error')) return { issues };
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
  };
  return { project, issues };
}
