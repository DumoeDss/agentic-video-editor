// Can a lyric line be read at a given moment? Judged from what the engine itself draws (its glyph log: which
// characters, where, how big, how opaque) and from the picture (how much of each glyph box changes when the words
// are left out: nothing changes where something opaque covers them, or where they were broken into pieces flown
// elsewhere). The probe runs in a page (src/web/lyric-adapter.ts, readability()); `ave lyric check` and
// scripts/lyric-readability.ts judge its frames here.

/** one glyph the engine drew (its main pass): centre and size in output pixels, opacity, how much of its box shows */
export interface ProbeGlyph {
  ch: string;
  x: number;
  y: number;
  /** its size across (the em along its baseline) and down (sy: another when the glyph is condensed or stretched) */
  size: number;
  sy?: number;
  angle: number;
  a: number;
  vis: number;
}

export interface ProbeFrame {
  /** lyric time */
  t: number;
  /** the shot on screen (the engine's cut): its words, its time, its parts */
  cut: { line: number; text: string; lineText: string; start: number; end: number; inDur: number; outDur: number; layout: string; enter: string; exit: string; hold: string } | null;
  glyphs: ProbeGlyph[];
  logged: number;
}

export type ProblemKind = 'gone' | 'missing' | 'outside' | 'covered' | 'faint' | 'order' | 'repeat' | 'other' | 'small' | 'doubled' | 'squashed';

export interface Problem {
  kind: ProblemKind;
  message: string;
}

/** A glyph counts as shown: opaque enough, and its box changes when the words are left out (it is not covered). */
export const VIS_MIN = 0.06;
export const ALPHA_MIN = 0.5;
/** smallest glyph that reads, in pixels of a 1080-line frame */
export const SMALL_PX = 16;

const shown = (g: ProbeGlyph | null | undefined) => !!g && g.a >= ALPHA_MIN && g.vis >= VIS_MIN;
const median = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] : 0);

/** how much a glyph counts for a viewer: opacity × how much of it shows × size (a small caption of the line is not the line) */
let sizeRef = 40;
const strength = (g: ProbeGlyph | null) => (g ? g.a * Math.min(1, g.vis / 0.2) * Math.min(1, g.size / sizeRef) : 0);

/**
 * The strongest spelling of the shot's words in the glyph log (opacity × how much of each glyph shows), keeping the
 * log's order — the engine logs an item's glyphs in text order; copies (a layout that repeats the line, a caption,
 * a pattern of faint echoes) are other spellings. One entry per character, null where it is not drawn.
 */
function bestSpelling(want: string[], glyphs: ProbeGlyph[], used: Set<number>, weight: (g: ProbeGlyph, i: number) => number = (g) => 0.05 + strength(g)): { run: Array<ProbeGlyph | null>; idx: number[] } {
  const n = want.length;
  const m = glyphs.length;
  // dp[k][i]: best score spelling the first k characters with glyphs before i
  const dp = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(-1));
  const from: Array<Int32Array> = Array.from({ length: n + 1 }, () => new Int32Array(m + 1).fill(-1));
  dp[0].fill(0);
  for (let k = 0; k <= n; k++)
    for (let i = 0; i <= m; i++) {
      const v = dp[k][i];
      if (v < 0) continue;
      if (i < m && v > dp[k][i + 1]) {
        dp[k][i + 1] = v;
        from[k][i + 1] = 0; // glyph i skipped
      }
      if (k < n && v > dp[k + 1][i]) {
        dp[k + 1][i] = v;
        from[k + 1][i] = 1; // character k not drawn
      }
      if (k < n && i < m && !used.has(i) && glyphs[i].ch === want[k]) {
        const w = v + weight(glyphs[i], i);
        if (w > dp[k + 1][i + 1]) {
          dp[k + 1][i + 1] = w;
          from[k + 1][i + 1] = 2; // glyph i spells character k
        }
      }
    }
  const run: Array<ProbeGlyph | null> = new Array(n).fill(null);
  const idx: number[] = [];
  let k = n;
  let i = m;
  while (k > 0 || i > 0) {
    const f = from[k][i];
    if (f === 2) {
      run[k - 1] = glyphs[i - 1];
      idx.push(i - 1);
      k--;
      i--;
    } else if (f === 1) k--;
    else if (f === 0) i--;
    else break;
  }
  return { run, idx };
}

/** Every copy of the shot's words in the log, the strongest first (each with at least half of the characters). */
export function copiesOf(want: string[], glyphs: ProbeGlyph[]): Array<Array<ProbeGlyph | null>> {
  const used = new Set<number>();
  // one copy is one size of type: the strongest copy first, from the glyphs near the size of the strongest ones (a
  // ring or a caption of smaller copies around the line does not lend it characters)
  const mine = glyphs.map((g, i) => ({ g, i })).filter((x) => want.includes(x.g.ch)).sort((a, b) => strength(b.g) - strength(a.g));
  const top = mine.slice(0, Math.max(1, Math.ceil(want.length / 2))).map((x) => x.g.size).sort((a, b) => a - b);
  const ref = top[Math.floor(top.length / 2)] ?? 0;
  if (ref > 0) {
    // other sizes only where this size has no such character (a drop cap: a bigger first character)
    const first = bestSpelling(want, glyphs, used, (g) => (g.size < ref * 0.6 || g.size > ref * 1.7 ? 0.01 + 0.2 * strength(g) : 0.05 + strength(g)));
    if (first.idx.length >= Math.max(1, want.length / 2)) {
      for (const k of first.idx) used.add(k);
      const rest = copiesRest(want, glyphs, used);
      return [first.run, ...rest];
    }
  }
  return copiesRest(want, glyphs, used);
}

function copiesRest(want: string[], glyphs: ProbeGlyph[], used: Set<number>): Array<Array<ProbeGlyph | null>> {
  const copies: Array<Array<ProbeGlyph | null>> = [];
  for (let round = 0; round < 40; round++) {
    const { run, idx } = bestSpelling(want, glyphs, used);
    if (idx.length < Math.max(1, want.length / 2)) break;
    for (const k of idx) used.add(k);
    copies.push(run);
  }
  return copies;
}

/** The copy a viewer reads: the strongest. */
export function mainCopy(want: string[], glyphs: ProbeGlyph[]): Array<ProbeGlyph | null> {
  return copiesOf(want, glyphs)[0] ?? want.map(() => null);
}

/**
 * Do the glyphs follow a reading order? Each step from one character to the next, turned by the angle of the
 * character it starts from (text on a slant or along a curve), must go forward: to the right (horizontal), down
 * (vertical) or both (a hook, a stagger, a corner), or to the start of the next row (left and down) or column (up
 * and left). Going back, or landing on the same spot, is out of order. Returns the share of steps that go forward.
 */
export function orderFit(gs: ProbeGlyph[]): { fit: number; steps: number } {
  if (gs.length < 3) return { fit: 1, steps: Math.max(0, gs.length - 1) };
  let ok = 0;
  for (let i = 1; i < gs.length; i++) {
    const g0 = gs[i - 1];
    const g1 = gs[i];
    const s = Math.max(1, (g0.size + g1.size) / 2);
    const ang = (-g0.angle * Math.PI) / 180;
    const ex = g1.x - g0.x;
    const ey = g1.y - g0.y;
    const dx = ex * Math.cos(ang) - ey * Math.sin(ang);
    const dy = ex * Math.sin(ang) + ey * Math.cos(ang);
    const forward = (dx > 0.25 * s && dy > -0.7 * s) || (dy > 0.25 * s && dx > -0.7 * s);
    const nextRow = dx < -0.8 * s && dy > 0.25 * s;
    const nextColumn = dy < -0.8 * s && dx < -0.25 * s;
    if (forward || nextRow || nextColumn) ok++;
  }
  const steps = gs.length - 1;
  return { fit: ok / steps, steps };
}

/** What keeps the shot's words from being read at this moment ([] = they read). `height`: of the probe frame. */
export function judgeFrame(f: ProbeFrame, width: number, height: number): Problem[] {
  sizeRef = (60 * height) / 1080;
  if (!f.cut) return [{ kind: 'gone', message: 'no shot of the line is on screen' }];
  const want = [...f.cut.text.replace(/\s+/g, '')];
  if (!want.length) return [];
  const gs = f.glyphs;
  const main = mainCopy(want, gs);
  const out: Problem[] = [];
  const notDrawn = main.filter((g) => !g).length;
  const faint = main.filter((g) => g && g.a < ALPHA_MIN).length;
  const inside = (g: ProbeGlyph) => g.x >= 0 && g.y >= 0 && g.x <= width && g.y <= height;
  const outside = main.filter((g) => g && !inside(g)).length;
  const covered = main.filter((g) => g && inside(g) && g.a >= ALPHA_MIN && g.vis < VIS_MIN).length;
  const n = want.length;
  const other = gs.filter((g) => !want.includes(g.ch) && /[\p{L}\p{N}]/u.test(g.ch) && g.a >= ALPHA_MIN);
  if (notDrawn) {
    // drawn instead: other characters (a count-in, a code, random letters) — when most of the words are not there
    if (notDrawn >= n / 2 && other.length >= Math.max(2, notDrawn / 2)) out.push({ kind: 'other', message: `${notDrawn} of ${n} characters not drawn; other characters instead (${[...new Set(other.map((g) => g.ch))].slice(0, 8).join(' ')})` });
    else out.push({ kind: 'missing', message: `${notDrawn} of ${n} characters not drawn (yet / any more)` });
  }
  if (faint) out.push({ kind: 'faint', message: `${faint} of ${n} characters faint (opacity under ${ALPHA_MIN})` });
  if (outside) out.push({ kind: 'outside', message: `${outside} of ${n} characters outside the frame` });
  if (covered) out.push({ kind: 'covered', message: `${covered} of ${n} characters covered, or broken into pieces elsewhere (their boxes do not change without the words)` });
  const vis = main.filter((g): g is ProbeGlyph => shown(g));
  // squashed: a character pressed to under half its width in height, or pulled to over 3.5 times (a condensed layout
  // draws them about 2–3 times taller than wide: that reads)
  const flat = vis.filter((g) => g.sy !== undefined && g.size > 0 && (g.sy / g.size < 0.5 || g.sy / g.size > 3.5));
  if (flat.length && flat.length >= n / 3) {
    const r = flat.map((g) => (g.sy as number) / g.size);
    out.push({ kind: 'squashed', message: `${flat.length} of ${n} characters squashed (height ${Math.round(Math.min(...r) * 100)}${r.length > 1 ? `–${Math.round(Math.max(...r) * 100)}` : ''} % of their width)` });
  }
  if (vis.length >= 3) {
    const o = orderFit(vis);
    if (o.fit < 0.75) out.push({ kind: 'order', message: `characters out of reading order (${o.steps - Math.round(o.fit * o.steps)} of ${o.steps} steps from one character to the next go back or land on the same spot)` });
    const px = (median(vis.map((g) => g.size)) * 1080) / height;
    if (px < SMALL_PX) out.push({ kind: 'small', message: `characters ${px.toFixed(0)} px high (at 1080 lines; readable from about ${SMALL_PX})` });
  }
  // the line drawn again: copies besides the one a viewer reads — of about its size and fainter, they are rows that do
  // not read (a layout that repeats the line, a hold that trails it); smaller ones are captions of it
  const copies = copiesOf(want, gs).slice(1);
  // a copy as opaque and as big, laid over the words a little shifted (by 12–60 % of a character): the characters
  // print over themselves — a double image that does not read (an entrance or a hold that doubles the line). Exactly on
  // top of them a copy changes nothing; farther away it is another row (a note above). Under 12 % it is a layout that draws
  // the halves of each glyph apart (splitHalves, a torn entrance): that reads
  let doubled = 0;
  let shift = 0;
  for (const c of copies)
    main.forEach((g, k) => {
      const h = c[k];
      if (!g || !h || !shown(g) || !shown(h) || Math.abs(h.size / g.size - 1) > 0.15) return;
      const dist = Math.hypot(h.x - g.x, h.y - g.y) / g.size;
      if (dist >= 0.12 && dist <= 0.6) {
        doubled++;
        shift = Math.max(shift, dist);
      }
    });
  if (doubled >= Math.max(2, n / 3)) out.push({ kind: 'doubled', message: `${doubled} characters drawn twice over themselves, shifted by up to ${Math.round(shift * 100)} % of a character (a double image)` });
  if (copies.length) {
    const sum = (c: Array<ProbeGlyph | null>) => c.reduce((s2, g) => s2 + strength(g), 0);
    const sizeOf = (c: Array<ProbeGlyph | null>) => median(c.filter((g): g is ProbeGlyph => !!g).map((g) => g.size));
    const mainSize = sizeOf(main);
    const rows = copies.filter((c) => sizeOf(c) >= mainSize * 0.6);
    const faintRows = rows.filter((c) => sum(c) < sum(main) * 0.6).length;
    const small = copies.length - rows.length;
    out.push({ kind: 'repeat', message: `the words drawn ${copies.length + 1} times${faintRows ? `, ${faintRows} cop${faintRows === 1 ? 'y' : 'ies'} of about their size fainter (rows that do not read)` : ''}${small ? `${faintRows ? ',' : ''} ${small} smaller (captions)` : ''}` });
  }
  return out;
}

/** Problems that make a line unreadable at that moment: copies of the words around the one that reads are a note. */
export const blocking = (ps: Problem[]) => ps.filter((p) => p.kind !== 'repeat');

/** The design size of a lyric engine aspect, scaled to `w` px wide (the probe needs the design aspect). */
export function probeSize(aspect: string | undefined, w = 640): [number, number] {
  const A: Record<string, number> = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5, '21:9': 21 / 9, '4:3': 4 / 3, '3:4': 3 / 4 };
  const r = A[aspect ?? '16:9'] ?? 16 / 9;
  return r >= 1 ? [w, Math.round(w / r)] : [Math.round(w * r), w];
}
