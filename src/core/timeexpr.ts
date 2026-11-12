// Time expressions for clip timing: beats, bars, markers and references to other clips.
//
//   "8b"            beat 8 of the grid (beatOffset + 8 × 60/bpm) as a position; 8 beats as a length
//   "2bar+1b"       bar 2, beat 1 (bars = beatsPerBar beats)
//   "@drop"         a marker ("markers": {"drop": 8.5} or {"drop": "16b"})
//   "@title.end"    where clip "title" ends (".start" = where it starts; clips earlier in the file)
//   "@drop-2b+0.1"  terms add up; after the first term every term is a length
//   "45f", "1.5s"   frames, seconds
//
// A position is absolute project time; inside a group it is converted to group time by the caller.

export interface BeatGrid {
  bpm?: number;
  offset: number;
  beatsPerBar: number;
  fps: number;
}

export interface TimeRefs {
  markers: Map<string, number>;
  /** absolute start/end (s) of clips planned so far */
  clips: Map<string, { start?: number; end?: number }>;
}

export class TimeExprError extends Error {}

const TERM_RE = /^(@([A-Za-z_][\w-]*)(?:\.(start|end))?|(\d*\.?\d+)(s|f|b|bar|bars)?)$/;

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

/**
 * Evaluate a time expression in seconds. `kind: 'position'` reads a leading beat/bar term as a grid
 * position (with the beat offset); `'length'` reads every term as a length.
 */
export function evalTime(expr: string, kind: 'position' | 'length', grid: BeatGrid, refs: TimeRefs): number {
  const spb = grid.bpm ? 60 / grid.bpm : undefined;
  let total = 0;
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
        if (!spb) throw new TimeExprError(`"${term}" needs a beat grid: set "bpm" (and optionally "beatOffset", "beatsPerBar") on the project`);
        const beats = unit === 'b' ? n : n * grid.beatsPerBar;
        v = beats * spb + (asPosition ? grid.offset : 0);
      }
    }
    total += sign * v;
  });
  return total;
}
