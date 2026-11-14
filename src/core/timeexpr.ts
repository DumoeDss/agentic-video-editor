// Time expressions for clip timing: beats, bars, markers and references to other clips.
//
//   "8b"            beat 8 of the grid (beatOffset + 8 × 60/bpm) as a position; 8 beats as a length
//   "2bar+1b"       bar 2, beat 1 (bars = beatsPerBar beats)
//   "@drop"         a marker ("markers": {"drop": 8.5} or {"drop": "16b"})
//   "@title.end"    where clip "title" ends (".start" = where it starts; clips earlier in the file)
//   "@drop-2b+0.1"  terms add up; after the first term every term is a length
//   "45f", "1.5s"   frames, seconds
//   "14.95~b"       snapped: the nearest beat to 14.95 s ("~bar" bar line, "~8" eighth (half beat), "~16")
//
// With a beat map ("beats": the time of every beat, beat 0 = the first downbeat) beat and bar terms
// follow the music's real beats: "8b" is the time of beat 8, and a beat length after a position counts
// beats from there ("@drop+2b" = the second beat after the drop, whatever the tempo does there). Without
// one, the fixed grid (bpm, beatOffset) is used exactly as before.
//
// A position is absolute project time; inside a group it is converted to group time by the caller.

export interface BeatGrid {
  bpm?: number;
  offset: number;
  beatsPerBar: number;
  fps: number;
  /** beat map: the time of every beat (ascending; index 0 = the first downbeat) */
  map?: number[];
}

export interface TimeRefs {
  markers: Map<string, number>;
  /** absolute start/end (s) of clips planned so far */
  clips: Map<string, { start?: number; end?: number }>;
}

export class TimeExprError extends Error {}

const TERM_RE = /^(@([A-Za-z_][\w-]*)(?:\.(start|end))?|(\d*\.?\d+)(s|f|b|bar|bars)?)$/;
const SNAP_RE = /^(.*?)~(b|bar|8|16)$/;

/** Split "a+b-c" into signed terms. */
function terms(expr: string): Array<{ sign: number; term: string }> {
  const out: Array<{ sign: number; term: string }> = [];
  let sign = 1;
  let cur = '';
  for (const ch of expr.replace(/\s+/g, '')) {
    if ((ch === '+' || ch === '-') && cur) {
      out.push({ sign, term: cur });
      cur = '';
      sign = ch === '-' ? -1 : 1;
    } else if ((ch === '+' || ch === '-') && !cur) sign = ch === '-' ? -sign : sign;
    else cur += ch;
  }
  if (cur) out.push({ sign, term: cur });
  return out;
}

/** Mean of the beat intervals map[a..b] (inclusive indices of beats), for extrapolation. */
function meanStep(map: number[], a: number, b: number): number {
  const i0 = Math.max(0, Math.min(map.length - 2, a));
  const i1 = Math.max(i0 + 1, Math.min(map.length - 1, b));
  return (map[i1] - map[i0]) / (i1 - i0);
}

/** Time (s) of fractional beat index x on a beat map; outside it the tempo of its first / last 4 beats continues. */
export function beatTimeOf(map: number[], x: number): number {
  const n = map.length;
  if (n === 1) return map[0];
  if (x <= 0) return map[0] + x * meanStep(map, 0, 4);
  if (x >= n - 1) return map[n - 1] + (x - (n - 1)) * meanStep(map, n - 5, n - 1);
  const i = Math.floor(x);
  return map[i] + (map[i + 1] - map[i]) * (x - i);
}

/** Fractional beat index of time t on a beat map (the inverse of beatTimeOf). */
export function beatIndexOf(map: number[], t: number): number {
  const n = map.length;
  if (n === 1) return 0;
  if (t <= map[0]) return (t - map[0]) / meanStep(map, 0, 4);
  if (t >= map[n - 1]) return n - 1 + (t - map[n - 1]) / meanStep(map, n - 5, n - 1);
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (map[mid] <= t) lo = mid;
    else hi = mid;
  }
  return lo + (t - map[lo]) / (map[hi] - map[lo]);
}

/** Fractional beat index of a time on the grid (beat map, or the fixed grid). */
export function gridBeatIndex(grid: BeatGrid, t: number): number {
  if (grid.map && grid.map.length) return beatIndexOf(grid.map, t);
  if (!grid.bpm) throw new TimeExprError('no beat grid');
  return (t - grid.offset) / (60 / grid.bpm);
}

/** Time of a fractional beat index on the grid. */
export function gridBeatTime(grid: BeatGrid, x: number): number {
  if (grid.map && grid.map.length) return beatTimeOf(grid.map, x);
  if (!grid.bpm) throw new TimeExprError('no beat grid');
  return grid.offset + x * (60 / grid.bpm);
}

/** Does the project have a beat grid (a beat map or a bpm)? */
export function hasGrid(grid: BeatGrid): boolean {
  return !!(grid.map && grid.map.length) || !!grid.bpm;
}

/** The nearest grid point to t: a beat ("b"), a bar line ("bar"), an eighth ("8", half beat) or a sixteenth ("16"). */
export function snapTime(grid: BeatGrid, t: number, unit: 'b' | 'bar' | '8' | '16'): number {
  const x = gridBeatIndex(grid, t);
  const per = unit === 'bar' ? grid.beatsPerBar : unit === '8' ? 0.5 : unit === '16' ? 0.25 : 1;
  return gridBeatTime(grid, Math.round(x / per) * per);
}

/**
 * Evaluate a time expression in seconds. `kind: 'position'` reads a leading beat/bar term as a grid
 * position (with the beat offset); `'length'` reads every term as a length. `anchor` (lengths only):
 * the absolute time the length is measured from — with a beat map, "2b" is then the time to the second
 * beat after it (without an anchor, the mean beat of the map).
 */
export function evalTime(expr: string, kind: 'position' | 'length', grid: BeatGrid, refs: TimeRefs, anchor?: number): number {
  const sm = SNAP_RE.exec(expr.trim());
  if (sm) {
    if (kind === 'length') throw new TimeExprError(`"~${sm[2]}" snaps a point in time to the beat grid; a length cannot be snapped (in "${expr}")`);
    if (!hasGrid(grid)) throw new TimeExprError(`"~${sm[2]}" in "${expr}" snaps to the beat grid: set "beats" (a beat map, ave beats --project) or "bpm" on the project`);
    if (!sm[1].trim()) throw new TimeExprError(`"${expr}": nothing before "~${sm[2]}" to snap (write e.g. "14.95~b" or "@line3~bar")`);
    return snapTime(grid, evalTime(sm[1], kind, grid, refs, anchor), sm[2] as 'b' | 'bar' | '8' | '16');
  }
  if (expr.includes('~')) throw new TimeExprError(`cannot read "${expr}": "~" goes at the end and snaps to the grid: "~b" (beat), "~bar", "~8" (half beat), "~16"`);
  const map = grid.map && grid.map.length ? grid.map : undefined;
  const spb = grid.bpm ? 60 / grid.bpm : map ? meanStep(map, 0, map.length - 1) : undefined;
  let total = 0;
  // with a beat map, a beat length is counted from the time reached so far (or from the anchor)
  const base = kind === 'length' && anchor !== undefined ? anchor : undefined;
  terms(expr).forEach(({ sign, term }, i) => {
    const m = TERM_RE.exec(term);
    if (!m) throw new TimeExprError(`cannot read "${term}" in "${expr}"`);
    const asPosition = kind === 'position' && i === 0;
    let v: number;
    if (m[2]) {
      if (kind === 'length') throw new TimeExprError(`"${term}" is a point in time; a length cannot refer to it (in "${expr}")`);
      if (i > 0) throw new TimeExprError(`"${term}" must be the first term (only lengths can be added to a point in time) in "${expr}"`);
      if (m[3]) {
        const c = refs.clips.get(m[2]);
        if (!c) throw new TimeExprError(`unknown clip "${m[2]}" in "${expr}" (a clip can refer only to clips that appear earlier in the file)`);
        const t = m[3] === 'start' ? c.start : c.end;
        if (t === undefined) throw new TimeExprError(`the ${m[3]} of clip "${m[2]}" is not known yet in "${expr}"`);
        v = t;
      } else {
        const t = refs.markers.get(m[2]);
        if (t === undefined) {
          const names = [...refs.markers.keys()];
          throw new TimeExprError(`unknown marker "@${m[2]}" in "${expr}"; ${names.length ? `markers: ${names.map((n) => '@' + n).join(', ')}` : 'define it in "markers"'}`);
        }
        v = t;
      }
    } else {
      const n = parseFloat(m[4]);
      const unit = m[5] ?? 's';
      if (unit === 's') v = n;
      else if (unit === 'f') v = n / grid.fps;
      else {
        if (!spb) throw new TimeExprError(`"${term}" needs a beat grid: set "bpm" (and optionally "beatOffset", "beatsPerBar") on the project, or a beat map "beats" (ave beats <song> --project <project.json>)`);
        const beats = unit === 'b' ? n : n * grid.beatsPerBar;
        if (map && asPosition) {
          // the time of that beat on the map
          total += beatTimeOf(map, sign * beats);
          return;
        }
        if (map && (kind === 'position' || base !== undefined)) {
          // count beats along the map from where the expression is so far
          const from = kind === 'position' ? total : base! + total;
          const to = beatTimeOf(map, beatIndexOf(map, from) + sign * beats);
          v = sign * (to - from);
        } else v = beats * spb + (asPosition ? grid.offset : 0);
      }
    }
    total += sign * v;
  });
  return total;
}
