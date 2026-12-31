// Timeline Hard/Soft Contract (`moments`) validation and beat-proportional conform.
//
// Moments express editorial timing contracts on a project:
//   - hard pin: deviation from target time > slack (default 0.05s) -> error
//   - soft pin: deviation from target time > slack without movedReason -> warning
//   - hold: [before, after] cut-protection window on main video tracks -> error (or warning for soft pin)
//   - notBefore: [otherMomentId, ...] chronological ordering constraint -> error
//
// `conformProjectToBeats` computes an all-or-nothing beat-proportional remapping onto a new beat map
// and verifies zero hard pin, hold, notBefore, or min-shot violations before returning a writable project.
import { pathToString, Reporter, type Issue, type JsonPath } from './errors.ts';
import { expandProject } from './expand.ts';
import { isPlainObject, REL_END_RE } from './schema-parts.ts';
import { didYouMean } from './strings.ts';
import { fmtSec } from './time.ts';
import { evalTime, gridBeatIndex, gridBeatTime, hasGrid, TimeExprError, type BeatGrid, type TimeRefs } from './timeexpr.ts';
import type { RClip, RProject } from './types.ts';

export interface MomentAtObject {
  bar?: number;
  beat?: number;
}

export type MomentAt = MomentAtObject | number | string;

export interface MomentSpec {
  id: string;
  clip?: string;
  time?: number | string;
  at?: MomentAt;
  pin?: 'hard' | 'soft';
  slack?: number;
  hold?: [number, number];
  notBefore?: string[];
  movedReason?: string;
  notes?: string;
}

export interface TimelineClipSnapshot {
  id: string;
  type: string;
  path: string;
  jsonPath: Array<string | number>;
  trackIndex: number;
  start?: number;
  end?: number;
  duration?: number;
  children?: TimelineClipSnapshot[];
}

export interface TimelineTrackSnapshot {
  id: string;
  type: 'visual' | 'audio';
  index: number;
  hidden?: boolean;
  sequence?: boolean;
  clips: TimelineClipSnapshot[];
}

export interface TimelineSnapshot {
  fps: number;
  duration: number;
  timing?: {
    bpm?: number;
    beatOffset: number;
    beatsPerBar: number;
    markers: Record<string, number>;
    beats?: number[];
  };
  tracks: TimelineTrackSnapshot[];
}

export type ContractViolationKind = 'hard-pin' | 'soft-pin' | 'hold' | 'not-before' | 'min-shot' | 'invalid-moment';

export interface TimelineContractIssue extends Issue {
  kind: ContractViolationKind;
  momentId?: string;
  clipId?: string;
  jsonPath: JsonPath;
}

export interface ResolvedMoment {
  id: string;
  clip?: string;
  actualTime?: number;
  targetTime?: number;
  deviation?: number;
  pin?: 'hard' | 'soft';
  slack: number;
  hold?: [number, number];
}

export interface TimelineContractResult {
  ok: boolean;
  issues: TimelineContractIssue[];
  errors: TimelineContractIssue[];
  warnings: TimelineContractIssue[];
  moments: ResolvedMoment[];
}

export interface ConformBeatInput {
  beats: number[];
  bpm?: number;
  beatsPerBar?: number;
  beatOffset?: number;
}

export interface ConformOptions {
  /** Minimum allowed shot duration (seconds) on main visual tracks after remapping */
  minShot?: number;
}

export interface ConformChange {
  clipId: string;
  path: string;
  oldStart: number;
  newStart: number;
  oldEnd: number;
  newEnd: number;
}

export interface ConformResult {
  ok: boolean;
  project?: Record<string, unknown>;
  violations: TimelineContractIssue[];
  warnings: TimelineContractIssue[];
  changes: ConformChange[];
  oldBpm?: number;
  newBpm: number;
  beatCount: number;
}

const DEFAULT_SLACK = 0.05;
const EPS = 1e-4;
const NON_CUT_OVERLAY_TYPES = new Set(['text', 'lyric']);

const r3 = (v: number) => Math.round(v * 1000) / 1000;

function cloneJson<T>(v: T): T {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

function isAscendingBeats(beats: unknown): beats is number[] {
  if (!Array.isArray(beats) || beats.length < 2) return false;
  for (let i = 0; i < beats.length; i++) {
    if (typeof beats[i] !== 'number' || !Number.isFinite(beats[i])) return false;
    if (i > 0 && !(beats[i] > beats[i - 1])) return false;
  }
  return true;
}

function buildGridAndRefs(
  timing?: TimelineSnapshot['timing'],
  raw?: Record<string, unknown>,
  fps = 30,
): { grid: BeatGrid; refs: TimeRefs } {
  const rawBeats = isAscendingBeats(raw?.beats) ? raw!.beats : undefined;
  const map = timing?.beats && isAscendingBeats(timing.beats) ? timing.beats : rawBeats;
  const bpm = timing?.bpm ?? (typeof raw?.bpm === 'number' ? raw.bpm : undefined);
  const offset = timing?.beatOffset ?? (typeof raw?.beatOffset === 'number' ? raw.beatOffset : map?.[0] ?? 0);
  const beatsPerBar = timing?.beatsPerBar ?? (typeof raw?.beatsPerBar === 'number' ? raw.beatsPerBar : 4);
  const grid: BeatGrid = { bpm, offset, beatsPerBar, fps, ...(map ? { map } : {}) };
  const refs: TimeRefs = { markers: new Map(), clips: new Map() };
  if (timing?.markers) {
    for (const [k, v] of Object.entries(timing.markers)) refs.markers.set(k, v);
  } else if (isPlainObject(raw?.markers)) {
    for (const [k, v] of Object.entries(raw!.markers)) {
      if (typeof v === 'number') refs.markers.set(k, v);
      else if (typeof v === 'string') {
        try {
          refs.markers.set(k, evalTime(v, 'position', grid, refs));
        } catch {
          /* reported elsewhere */
        }
      }
    }
  }
  return { grid, refs };
}

/**
 * Build a lightweight timing snapshot from a validated (not yet media-probed) project input so
 * `validateProject()` can run `validateTimelineContract()` automatically during `ave validate`.
 */
export function buildTimelineSnapshot(input: any): TimelineSnapshot {
  const fps: number = typeof input?.canvas?.fps === 'number' && input.canvas.fps > 0 ? input.canvas.fps : 30;
  const { grid, refs } = buildGridAndRefs(undefined, isPlainObject(input) ? input : undefined, fps);
  const snapFrame = (sec: number) => Math.round(sec * fps) / fps;

  function resolveList(
    clips: unknown[],
    listPath: Array<string | number>,
    trackIndex: number,
    trackId: string,
    parent: string | undefined,
    inGroup: boolean,
    sequence: boolean,
    absBase: number,
    groupDur?: number,
  ): TimelineClipSnapshot[] {
    const out: TimelineClipSnapshot[] = [];
    let prevEnd: number | undefined = 0;
    clips.forEach((c, idx) => {
      if (!isPlainObject(c)) return;
      const path = [...listPath, idx];
      const id = typeof c.id === 'string' ? c.id : parent ? `${parent}[${idx}]` : `${trackId}[${idx}]`;
      const type = typeof c.type === 'string' ? c.type : 'unknown';

      // Resolve start (relative to container)
      let relStart: number | undefined;
      if (typeof c.start === 'number') relStart = c.start;
      else if (typeof c.start === 'string') {
        if (REL_END_RE.test(c.start)) {
          if (groupDur !== undefined) {
            const m = REL_END_RE.exec(c.start);
            relStart = groupDur - (m && m[1] ? parseFloat(m[1]) : 0);
          }
        } else {
          try {
            relStart = Math.max(0, evalTime(c.start, 'position', grid, refs) - absBase);
          } catch {
            /* ignore */
          }
        }
      } else if (sequence) relStart = prevEnd;
      else if (inGroup) relStart = 0;

      const absStart = relStart !== undefined ? snapFrame(absBase + relStart) : undefined;

      // Resolve end (relative to container)
      let relEnd: number | undefined;
      if (typeof c.duration === 'number') {
        if (relStart !== undefined) relEnd = relStart + c.duration;
      } else if (typeof c.duration === 'string') {
        try {
          const d = evalTime(c.duration, 'length', grid, refs, absStart);
          if (relStart !== undefined && d > 0) relEnd = relStart + d;
        } catch {
          /* ignore */
        }
      } else if (typeof c.end === 'number') {
        relEnd = c.end;
      } else if (typeof c.end === 'string') {
        if (REL_END_RE.test(c.end)) {
          if (groupDur !== undefined) {
            const m = REL_END_RE.exec(c.end);
            relEnd = groupDur - (m && m[1] ? parseFloat(m[1]) : 0);
          }
        } else {
          try {
            relEnd = evalTime(c.end, 'position', grid, refs) - absBase;
          } catch {
            /* ignore */
          }
        }
      } else if (inGroup && type !== 'group' && groupDur !== undefined) {
        relEnd = groupDur;
      }

      let children: TimelineClipSnapshot[] | undefined;
      if (type === 'group' && Array.isArray(c.clips)) {
        const gDur = relStart !== undefined && relEnd !== undefined ? relEnd - relStart : undefined;
        children = resolveList(c.clips, [...path, 'clips'], trackIndex, trackId, id, true, !!c.sequence, absStart ?? absBase, gDur);
        if (relEnd === undefined && relStart !== undefined) {
          const ends = children.map((ch) => ch.end).filter((e): e is number => e !== undefined);
          if (ends.length) relEnd = Math.max(...ends) - absBase;
        }
      }

      const absEnd = relEnd !== undefined ? snapFrame(absBase + relEnd) : undefined;
      const duration = absStart !== undefined && absEnd !== undefined ? Math.max(0, absEnd - absStart) : undefined;
      if (typeof c.id === 'string' && absStart !== undefined) {
        refs.clips.set(c.id, { start: absStart, end: absEnd });
      }
      if (sequence) prevEnd = relEnd;

      out.push({
        id,
        type,
        path: pathToString(path),
        jsonPath: path,
        trackIndex,
        start: absStart,
        end: absEnd,
        duration,
        ...(children ? { children } : {}),
      });
    });
    return out;
  }

  const tracks: TimelineTrackSnapshot[] = [];
  let maxVisualEnd = 0;
  let maxAnyEnd = 0;
  const rawTracks = Array.isArray(input?.tracks) ? input.tracks : [];
  rawTracks.forEach((t: any, ti: number) => {
    if (!isPlainObject(t) || (t.type !== 'visual' && t.type !== 'audio')) return;
    const id = typeof t.id === 'string' ? t.id : `track_${ti}`;
    const clips = Array.isArray(t.clips) ? resolveList(t.clips, ['tracks', ti, 'clips'], ti, id, undefined, false, !!t.sequence, 0) : [];
    for (const c of clips) {
      if (c.end !== undefined) {
        maxAnyEnd = Math.max(maxAnyEnd, c.end);
        if (t.type === 'visual') maxVisualEnd = Math.max(maxVisualEnd, c.end);
      }
    }
    tracks.push({
      id,
      type: t.type,
      index: ti,
      hidden: !!t.hidden,
      sequence: !!t.sequence,
      clips,
    });
  });

  const duration = typeof input?.duration === 'number' && input.duration > 0 ? input.duration : maxVisualEnd || maxAnyEnd || 0;
  const hasTiming = grid.bpm !== undefined || !!grid.map || refs.markers.size > 0;
  return {
    fps,
    duration,
    ...(hasTiming
      ? {
          timing: {
            bpm: grid.bpm,
            beatOffset: grid.offset,
            beatsPerBar: grid.beatsPerBar,
            markers: Object.fromEntries(refs.markers),
            ...(grid.map ? { beats: grid.map } : {}),
          },
        }
      : {}),
    tracks,
  };
}

function normalizeSnapshot(project: RProject | TimelineSnapshot): TimelineSnapshot {
  if ('frameCount' in project) {
    const rp = project as RProject;
    const mapClips = (list: RClip[]): TimelineClipSnapshot[] =>
      list.map((c) => ({
        id: c.id,
        type: c.type,
        path: c.path,
        jsonPath: c.jsonPath,
        trackIndex: c.trackIndex,
        start: c.start,
        end: c.end,
        duration: c.duration,
        ...(c.children ? { children: mapClips(c.children) } : {}),
      }));
    return {
      fps: rp.fps,
      duration: rp.duration,
      timing: rp.timing,
      tracks: rp.tracks.map((t) => ({
        id: t.id,
        type: t.type,
        index: t.index,
        hidden: t.type === 'visual' ? t.hidden : false,
        clips: mapClips(t.clips),
      })),
    };
  }
  return project;
}

function collectClipMap(snapshot: TimelineSnapshot): Map<string, TimelineClipSnapshot> {
  const map = new Map<string, TimelineClipSnapshot>();
  const walk = (list: TimelineClipSnapshot[]) => {
    for (const c of list) {
      if (!map.has(c.id)) map.set(c.id, c);
      if (c.children) walk(c.children);
    }
  };
  for (const t of snapshot.tracks) walk(t.clips);
  return map;
}

/** Collect editorial video cut boundaries on main visual tracks (excluding pure text/lyric overlays on secondary tracks). */
function collectMainVideoCuts(
  snapshot: TimelineSnapshot,
): Array<{ time: number; edge: 'start' | 'end'; clip: TimelineClipSnapshot; trackId: string }> {
  const cuts: Array<{ time: number; edge: 'start' | 'end'; clip: TimelineClipSnapshot; trackId: string }> = [];
  const visualTracks = snapshot.tracks.filter((t) => t.type === 'visual' && !t.hidden);
  for (const t of visualTracks) {
    const hasEditorial = t.clips.some((c) => !NON_CUT_OVERLAY_TYPES.has(c.type));
    const isMainTrack = hasEditorial || t.sequence || (visualTracks.length === 1 && t.clips.length > 0);
    if (!isMainTrack) continue;
    for (const c of t.clips) {
      if (hasEditorial && NON_CUT_OVERLAY_TYPES.has(c.type)) continue;
      if (c.start !== undefined) cuts.push({ time: c.start, edge: 'start', clip: c, trackId: t.id });
      if (c.end !== undefined) cuts.push({ time: c.end, edge: 'end', clip: c, trackId: t.id });
    }
  }
  return cuts;
}

/**
 * Validate timeline hard/soft moment contracts against a resolved project (or timeline snapshot)
 * and raw project JSON. Checks:
 *  (a) `hard` pin timing within `slack` (default 0.05s) -> error
 *  (b) `soft` pin deviation beyond `slack` without `movedReason` -> warning
 *  (c) `hold: [before, after]` cut-protection window on main video tracks -> error (warning when pin === 'soft')
 *  (d) `notBefore: [otherMomentId]` chronological ordering -> error
 */
export function validateTimelineContract(
  resolvedProject: RProject | TimelineSnapshot,
  rawProject?: unknown,
): TimelineContractResult {
  const snap = normalizeSnapshot(resolvedProject);
  const raw = isPlainObject(rawProject) ? rawProject : undefined;
  const rawMoments = raw && Array.isArray(raw.moments) ? raw.moments : [];
  if (rawMoments.length === 0) {
    return { ok: true, issues: [], errors: [], warnings: [], moments: [] };
  }

  const issues: TimelineContractIssue[] = [];
  const push = (
    severity: 'error' | 'warning',
    kind: ContractViolationKind,
    jsonPath: JsonPath,
    message: string,
    extra: { momentId?: string; clipId?: string; context?: string } = {},
  ) => {
    issues.push({
      severity,
      kind,
      path: pathToString(jsonPath),
      jsonPath,
      message,
      ...(extra.context ? { context: extra.context } : {}),
      ...(extra.momentId ? { momentId: extra.momentId } : {}),
      ...(extra.clipId ? { clipId: extra.clipId } : {}),
    });
  };

  const { grid, refs } = buildGridAndRefs(snap.timing, raw, snap.fps);
  const clipMap = collectClipMap(snap);
  for (const [id, c] of clipMap) {
    if (c.start !== undefined) refs.clips.set(id, { start: c.start, end: c.end });
  }
  const allClipIds = [...clipMap.keys()];

  const evalMomentPos = (val: MomentAt, path: JsonPath, momentId: string): number | undefined => {
    if (typeof val === 'number') return val;
    if (typeof val === 'string') {
      try {
        return evalTime(val, 'position', grid, refs);
      } catch (e) {
        const msg = e instanceof TimeExprError ? e.message : String((e as Error)?.message ?? e);
        push('error', 'invalid-moment', path, `moment "${momentId}": ${msg}`, { momentId });
        return undefined;
      }
    }
    if (isPlainObject(val)) {
      const bar = typeof val.bar === 'number' ? val.bar : 0;
      const beat = typeof val.beat === 'number' ? val.beat : 0;
      if (val.bar === undefined && val.beat === undefined) {
        push('error', 'invalid-moment', path, `moment "${momentId}": "at" object must specify "bar" and/or "beat"`, { momentId });
        return undefined;
      }
      if (!hasGrid(grid)) {
        push('error', 'invalid-moment', path, `moment "${momentId}" uses bar/beat "at", but the project has no beat grid ("bpm" or "beats")`, { momentId });
        return undefined;
      }
      return gridBeatTime(grid, bar * grid.beatsPerBar + beat);
    }
    return undefined;
  };

  // Pass 1: resolve every moment's actual & target times and check pins + hold windows
  const resolved: ResolvedMoment[] = [];
  const byId = new Map<string, { spec: MomentSpec; index: number; resolved: ResolvedMoment }>();
  const videoCuts = collectMainVideoCuts(snap);

  rawMoments.forEach((mRaw, mi) => {
    if (!isPlainObject(mRaw) || typeof mRaw.id !== 'string') return;
    const m = mRaw as unknown as MomentSpec;
    const mPath: JsonPath = ['moments', mi];
    const slack = typeof m.slack === 'number' ? m.slack : DEFAULT_SLACK;

    if (byId.has(m.id)) {
      push('error', 'invalid-moment', [...mPath, 'id'], `duplicate moment id "${m.id}"`, { momentId: m.id });
    }

    let clipTime: number | undefined;
    let anchoredClip: TimelineClipSnapshot | undefined;
    if (m.clip !== undefined) {
      anchoredClip = clipMap.get(m.clip);
      if (!anchoredClip) {
        push(
          'error',
          'invalid-moment',
          [...mPath, 'clip'],
          `moment "${m.id}" references unknown clip "${m.clip}"${didYouMean(m.clip, allClipIds)}`,
          { momentId: m.id, clipId: m.clip },
        );
      } else {
        clipTime = anchoredClip.start;
      }
    }

    const specTime = m.time !== undefined ? evalMomentPos(m.time, [...mPath, 'time'], m.id) : undefined;
    const atTime = m.at !== undefined ? evalMomentPos(m.at, [...mPath, 'at'], m.id) : undefined;

    if (m.clip === undefined && m.time === undefined && m.at === undefined) {
      push('error', 'invalid-moment', mPath, `moment "${m.id}" needs at least one of "clip", "time", or "at"`, { momentId: m.id });
    }

    // Determine actual vs target time:
    //  - When `clip` is given: actual = clip.start, target = at ?? time ?? clip.start
    //  - When `time` + `at` are given: actual = time, target = at
    //  - When only one of `time` or `at` is given: actual = target = that time
    let actualTime: number | undefined;
    let targetTime: number | undefined;
    if (m.clip !== undefined) {
      actualTime = clipTime;
      targetTime = atTime ?? specTime ?? clipTime;
    } else if (m.time !== undefined && m.at !== undefined) {
      actualTime = specTime;
      targetTime = atTime;
    } else {
      actualTime = specTime ?? atTime;
      targetTime = atTime ?? specTime;
    }

    const deviation = actualTime !== undefined && targetTime !== undefined ? actualTime - targetTime : undefined;
    const rm: ResolvedMoment = {
      id: m.id,
      ...(m.clip !== undefined ? { clip: m.clip } : {}),
      ...(actualTime !== undefined ? { actualTime } : {}),
      ...(targetTime !== undefined ? { targetTime } : {}),
      ...(deviation !== undefined ? { deviation } : {}),
      ...(m.pin !== undefined ? { pin: m.pin } : {}),
      slack,
      ...(m.hold !== undefined ? { hold: m.hold } : {}),
    };
    resolved.push(rm);
    if (!byId.has(m.id)) byId.set(m.id, { spec: m, index: mi, resolved: rm });

    // (a) hard pin & (b) soft pin checks
    if (deviation !== undefined && Math.abs(deviation) > slack + 1e-9) {
      const absDev = Math.abs(deviation);
      if (m.pin === 'hard') {
        push(
          'error',
          'hard-pin',
          mPath,
          `hard pin moment "${m.id}" is off by ${fmtSec(absDev)}s (actual ${fmtSec(actualTime!)}s vs target ${fmtSec(targetTime!)}s, slack ±${fmtSec(slack)}s)`,
          { momentId: m.id, clipId: m.clip },
        );
      } else if (m.pin === 'soft') {
        if (!m.movedReason || !m.movedReason.trim()) {
          push(
            'warning',
            'soft-pin',
            mPath,
            `soft pin moment "${m.id}" drifted by ${fmtSec(absDev)}s (actual ${fmtSec(actualTime!)}s vs target ${fmtSec(targetTime!)}s, slack ±${fmtSec(slack)}s) without "movedReason"`,
            { momentId: m.id, clipId: m.clip },
          );
        }
      }
    }

    // (c) hold: [before, after] cut-protection window
    if (Array.isArray(m.hold) && m.hold.length === 2 && actualTime !== undefined) {
      const [before, after] = m.hold;
      const winStart = actualTime - before;
      const winEnd = actualTime + after;
      const holdSeverity: 'error' | 'warning' = m.pin === 'soft' ? 'warning' : 'error';
      const reportedTimes = new Set<string>();
      for (const cut of videoCuts) {
        // Project start (0s) and project end (duration) are timeline bounds, not mid-video cuts
        if (cut.time <= EPS) continue;
        if (snap.duration > 0 && Math.abs(cut.time - snap.duration) <= EPS) continue;
        // Strict interior of (winStart, winEnd)
        if (!(cut.time > winStart + EPS && cut.time < winEnd - EPS)) continue;
        // When the moment is anchored to a clip, that clip's start (and the adjacent clip ending at the exact same instant) IS the moment's own cut
        if (anchoredClip && Math.abs(cut.time - actualTime) <= EPS) {
          if (cut.clip.id === anchoredClip.id && cut.edge === 'start') continue;
          if (cut.edge === 'end' && cut.clip.trackIndex === anchoredClip.trackIndex) continue;
        }
        const dedupeKey = `${cut.trackId}|${r3(cut.time)}|${cut.clip.id}`;
        if (reportedTimes.has(dedupeKey)) continue;
        reportedTimes.add(dedupeKey);
        push(
          holdSeverity,
          'hold',
          [...mPath, 'hold'],
          `moment "${m.id}" hold window [${fmtSec(Math.max(0, winStart))}s, ${fmtSec(winEnd)}s] is violated by ${cut.edge} of clip "${cut.clip.id}" on track "${cut.trackId}" at ${fmtSec(cut.time)}s`,
          { momentId: m.id, clipId: cut.clip.id, context: `clip "${cut.clip.id}" on track "${cut.trackId}"` },
        );
      }
    }
  });

  // Pass 2: (d) notBefore chronological ordering protection
  const allMomentIds = [...byId.keys()];
  rawMoments.forEach((mRaw, mi) => {
    if (!isPlainObject(mRaw) || typeof mRaw.id !== 'string' || !Array.isArray(mRaw.notBefore)) return;
    const m = mRaw as unknown as MomentSpec;
    const cur = byId.get(m.id)?.resolved;
    m.notBefore!.forEach((depId, di) => {
      const p: JsonPath = ['moments', mi, 'notBefore', di];
      if (depId === m.id) {
        push('error', 'not-before', p, `moment "${m.id}" cannot list itself in "notBefore"`, { momentId: m.id });
        return;
      }
      const dep = byId.get(depId)?.resolved;
      if (!dep) {
        push('error', 'not-before', p, `moment "${m.id}" references unknown moment "${depId}" in "notBefore"${didYouMean(depId, allMomentIds)}`, { momentId: m.id });
        return;
      }
      if (cur?.actualTime !== undefined && dep.actualTime !== undefined && cur.actualTime < dep.actualTime - 1e-6) {
        push(
          'error',
          'not-before',
          p,
          `moment "${m.id}" (${fmtSec(cur.actualTime)}s) occurs before "${depId}" (${fmtSec(dep.actualTime)}s), violating "notBefore"`,
          { momentId: m.id },
        );
      }
    });
  });

  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  return {
    ok: errors.length === 0,
    issues,
    errors,
    warnings,
    moments: resolved,
  };
}

/**
 * All-or-nothing beat-proportional conform:
 * Remaps clip timings, numeric markers, and beat metadata of `rawProject` onto `targetBeats`,
 * then verifies zero `hard` pin, `hold`, `notBefore`, and `min-shot` violations.
 * If ANY hard constraint fails, `ok` is false and `project` is omitted so callers never write partial output.
 */
export function conformProjectToBeats(
  rawProject: Record<string, unknown>,
  targetBeats: ConformBeatInput,
  opts: ConformOptions = {},
): ConformResult {
  const minShot = opts.minShot ?? 0;
  const newBeats = targetBeats.beats.map(r3);
  if (!isAscendingBeats(newBeats)) {
    return {
      ok: false,
      violations: [
        {
          severity: 'error',
          kind: 'invalid-moment',
          path: 'beats',
          jsonPath: ['beats'],
          message: 'target audio beat map needs at least 2 strictly ascending beat times',
        },
      ],
      warnings: [],
      changes: [],
      newBpm: targetBeats.bpm ?? 0,
      beatCount: targetBeats.beats.length,
    };
  }

  const fps = isPlainObject(rawProject.canvas) && typeof rawProject.canvas.fps === 'number' && rawProject.canvas.fps > 0 ? rawProject.canvas.fps : 30;
  const { grid: oldGrid } = buildGridAndRefs(undefined, rawProject, fps);
  const newBeatsPerBar = targetBeats.beatsPerBar ?? oldGrid.beatsPerBar;
  const meanNewStep = (newBeats[newBeats.length - 1] - newBeats[0]) / (newBeats.length - 1);
  const newBpm = targetBeats.bpm ?? Math.round((60 / meanNewStep) * 100) / 100;
  const newBeatOffset = targetBeats.beatOffset ?? newBeats[0];
  const newGrid: BeatGrid = { bpm: newBpm, offset: newBeatOffset, beatsPerBar: newBeatsPerBar, fps, map: newBeats };

  if (!hasGrid(oldGrid)) {
    return {
      ok: false,
      violations: [
        {
          severity: 'error',
          kind: 'invalid-moment',
          path: '',
          jsonPath: [],
          message: 'source project has no beat grid ("beats" or "bpm"); cannot compute beat-proportional conform',
        },
      ],
      warnings: [],
      changes: [],
      newBpm,
      beatCount: newBeats.length,
    };
  }

  const oldExpanded = expandProject(rawProject, new Reporter(rawProject)).value;
  const oldSnap = buildTimelineSnapshot(oldExpanded);
  const oldClipByPath = new Map<string, TimelineClipSnapshot>();
  const indexSnap = (list: TimelineClipSnapshot[]) => {
    for (const c of list) {
      oldClipByPath.set(c.path, c);
      if (c.children) indexSnap(c.children);
    }
  };
  for (const t of oldSnap.tracks) indexSnap(t.clips);

  const remapAbs = (tOld: number): number => {
    const beatIdx = gridBeatIndex(oldGrid, tOld);
    return Math.max(0, r3(gridBeatTime(newGrid, beatIdx)));
  };

  // Clone and apply remapping in memory
  const candidate = cloneJson(rawProject);
  candidate.beats = newBeats;
  candidate.bpm = Math.round(newBpm * 100) / 100;
  candidate.beatOffset = r3(newBeatOffset);
  candidate.beatsPerBar = newBeatsPerBar;

  if (typeof candidate.duration === 'number') {
    candidate.duration = Math.max(r3(1 / fps), remapAbs(candidate.duration));
  }

  if (isPlainObject(candidate.markers)) {
    const nextMarkers: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(candidate.markers)) {
      nextMarkers[k] = typeof v === 'number' ? remapAbs(v) : v;
    }
    candidate.markers = nextMarkers;
  }

  function remapClipList(list: unknown[], listPath: Array<string | number>, oldContainerAbsStart: number, newContainerAbsStart: number) {
    list.forEach((item, idx) => {
      if (!isPlainObject(item)) return;
      const p = [...listPath, idx];
      const pStr = pathToString(p);
      const oldClip = oldClipByPath.get(pStr);
      const oldAbsStart = oldClip?.start ?? oldContainerAbsStart;
      const oldAbsEnd = oldClip?.end;
      const mappedAbsStart = remapAbs(oldAbsStart);

      if (typeof item.start === 'number') {
        item.start = Math.max(0, r3(remapAbs(oldContainerAbsStart + item.start) - newContainerAbsStart));
      }
      if (typeof item.duration === 'number') {
        const refEnd = oldAbsEnd ?? oldAbsStart + item.duration;
        item.duration = r3(Math.max(0, remapAbs(refEnd) - mappedAbsStart));
      } else if (typeof item.end === 'number') {
        item.end = Math.max(0, r3(remapAbs(oldContainerAbsStart + item.end) - newContainerAbsStart));
      }
      if (item.type === 'group' && Array.isArray(item.clips)) {
        remapClipList(item.clips, [...p, 'clips'], oldAbsStart, mappedAbsStart);
      }
    });
  }

  if (Array.isArray(candidate.tracks)) {
    candidate.tracks.forEach((t, ti) => {
      if (!isPlainObject(t) || !Array.isArray(t.clips)) return;
      remapClipList(t.clips, ['tracks', ti, 'clips'], 0, 0);
    });
  }

  // Re-evaluate timeline snapshot on conformed candidate
  const newExpanded = expandProject(candidate, new Reporter(candidate)).value;
  const newSnap = buildTimelineSnapshot(newExpanded);
  const changes: ConformChange[] = [];
  const collectChanges = (list: TimelineClipSnapshot[]) => {
    for (const nc of list) {
      const oc = oldClipByPath.get(nc.path);
      if (oc && oc.start !== undefined && oc.end !== undefined && nc.start !== undefined && nc.end !== undefined) {
        if (Math.abs(oc.start - nc.start) > 1e-6 || Math.abs(oc.end - nc.end) > 1e-6) {
          changes.push({
            clipId: nc.id,
            path: nc.path,
            oldStart: r3(oc.start),
            newStart: r3(nc.start),
            oldEnd: r3(oc.end),
            newEnd: r3(nc.end),
          });
        }
      }
      if (nc.children) collectChanges(nc.children);
    }
  };
  for (const t of newSnap.tracks) collectChanges(t.clips);

  // Verify contract (hard pin, hold, notBefore) & min-shot constraints
  const contract = validateTimelineContract(newSnap, candidate);
  const violations: TimelineContractIssue[] = [];
  const warnings: TimelineContractIssue[] = [];

  for (const iss of contract.issues) {
    // Any hard-pin, hold, not-before, or invalid-moment issue blocks conform
    if (iss.kind === 'hard-pin' || iss.kind === 'hold' || iss.kind === 'not-before' || iss.kind === 'invalid-moment') {
      violations.push({ ...iss, severity: 'error' });
    } else {
      warnings.push(iss);
    }
  }

  // Verify min-shot and non-degenerate shot duration on main visual tracks
  const visualTracks = newSnap.tracks.filter((t) => t.type === 'visual' && !t.hidden);
  const effectiveMinShot = Math.max(minShot, 1 / fps);
  for (const t of visualTracks) {
    const hasEditorial = t.clips.some((c) => !NON_CUT_OVERLAY_TYPES.has(c.type));
    const isMainTrack = hasEditorial || t.sequence || (visualTracks.length === 1 && t.clips.length > 0);
    if (!isMainTrack) continue;
    for (const c of t.clips) {
      if (hasEditorial && NON_CUT_OVERLAY_TYPES.has(c.type)) continue;
      if (c.duration === undefined) continue;
      if (c.duration < effectiveMinShot - 1e-6) {
        violations.push({
          severity: 'error',
          kind: 'min-shot',
          path: c.path,
          jsonPath: c.jsonPath,
          clipId: c.id,
          context: `clip "${c.id}" on track "${t.id}"`,
          message:
            minShot > 0
              ? `clip "${c.id}" on track "${t.id}" shrank to ${fmtSec(c.duration)}s after conform, below --min-shot ${fmtSec(minShot)}s`
              : `clip "${c.id}" on track "${t.id}" shrank below one frame (${fmtSec(c.duration)}s at ${fps} fps) after conform`,
        });
      }
    }
  }

  if (violations.length > 0) {
    return {
      ok: false,
      violations,
      warnings,
      changes,
      oldBpm: oldGrid.bpm,
      newBpm,
      beatCount: newBeats.length,
    };
  }

  return {
    ok: true,
    project: candidate,
    violations: [],
    warnings,
    changes,
    oldBpm: oldGrid.bpm,
    newBpm,
    beatCount: newBeats.length,
  };
}
