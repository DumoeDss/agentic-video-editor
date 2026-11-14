// Flash safety (photosensitive epilepsy): how often the picture flashes. Following the general-flash rule
// of WCAG 2.x / ITU-R BT.1702: a flash is a pair of opposing changes of relative luminance of 10 % or
// more of the maximum, where the darker state is below 0.8; more than three flashes within any one second
// over a quarter of the screen or more is a failure; a flash of saturated red counts on its own.
//
// Input: the picture as a grid of cells (relative luminance 0..1 and the red share of each cell), one
// grid per frame. Each cell's luminance curve is cut into swings (zigzag: a swing ends where the curve
// turns back by 10 % or more); a swing of 10 % or more is a transition, two transitions are a flash.
// A second "flashes N times" when at least a quarter of the cells flash N times in it.

export interface FlashInput {
  fps: number;
  cols: number;
  rows: number;
  /** per frame, per cell (row-major): relative luminance 0..1 */
  luma: Float32Array[];
  /** per frame, per cell: red share r / (r + g + b) of the linear color (0..1) */
  red?: Float32Array[];
  /** frame number of luma[0] */
  first?: number;
}

export interface FlashWindow {
  /** seconds */
  from: number;
  to: number;
  /** the most flashes within one second over a quarter of the screen, in this stretch */
  flashes: number;
  red: boolean;
}

export interface FlashReport {
  frames: number;
  /** the most flashes in any second (over ≥ 25 % of the screen) */
  maxPerSecond: number;
  /** where it is too many (> limit), or a saturated red flash */
  windows: FlashWindow[];
  limit: number;
  ok: boolean;
}

const THRESH = 0.1;
const DARK = 0.8;
const AREA = 0.25;
const RED = 0.8;

/** sRGB 0..255 → linear 0..1 */
export function linear8(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Transition frames (index into the curve) of one luminance curve, and whether each involves saturated red. */
function transitions(L: number[], R: number[] | null): Array<{ at: number; red: boolean }> {
  const out: Array<{ at: number; red: boolean }> = [];
  if (!L.length) return out;
  let prev = 0;
  let prevAt = 0;
  let cand = 0;
  let candAt = 0;
  let dir = 0;
  // before the first swing: the lowest and highest values so far
  let lo = L[0], loAt = 0, hi = L[0], hiAt = 0;
  const swing = () => {
    if (Math.abs(cand - prev) >= THRESH && Math.min(cand, prev) < DARK) out.push({ at: candAt, red: !!R && (R[prevAt] >= RED || R[candAt] >= RED) });
  };
  for (let i = 1; i < L.length; i++) {
    const x = L[i];
    if (dir === 0) {
      if (x - lo >= THRESH) [dir, prev, prevAt, cand, candAt] = [1, lo, loAt, x, i];
      else if (hi - x >= THRESH) [dir, prev, prevAt, cand, candAt] = [-1, hi, hiAt, x, i];
      if (x < lo) (lo = x), (loAt = i);
      if (x > hi) (hi = x), (hiAt = i);
      continue;
    }
    if ((dir > 0 && x >= cand) || (dir < 0 && x <= cand)) {
      cand = x;
      candAt = i;
    } else if (Math.abs(x - cand) >= THRESH) {
      swing();
      prev = cand;
      prevAt = candAt;
      dir = -dir;
      cand = x;
      candAt = i;
    }
  }
  if (dir !== 0) swing();
  return out;
}

export function analyzeFlashes(inp: FlashInput, limit = 3): FlashReport {
  const n = inp.luma.length;
  const cells = inp.cols * inp.rows;
  const per: Array<Array<{ at: number; red: boolean }>> = [];
  for (let c = 0; c < cells; c++) {
    const L = inp.luma.map((g) => g[c]);
    const R = inp.red ? inp.red.map((g) => g[c]) : null;
    per.push(transitions(L, R));
  }
  const win = Math.max(1, Math.round(inp.fps));
  const need = Math.max(1, Math.ceil(AREA * cells));
  // per window start: flashes per cell, the count reached by a quarter of the cells
  const counts = new Int32Array(cells);
  const reds = new Int32Array(cells);
  const ptrA = new Int32Array(cells);
  const ptrB = new Int32Array(cells);
  let maxPer = 0;
  const bad: Array<{ s: number; flashes: number; red: boolean }> = [];
  for (let s = 0; s + 1 <= Math.max(1, n - win + 1); s++) {
    const e = s + win; // [s, e)
    for (let c = 0; c < cells; c++) {
      const tr = per[c];
      while (ptrB[c] < tr.length && tr[ptrB[c]].at < e) {
        if (tr[ptrB[c]].red) reds[c]++;
        ptrB[c]++;
      }
      while (ptrA[c] < ptrB[c] && tr[ptrA[c]].at < s) {
        if (tr[ptrA[c]].red) reds[c]--;
        ptrA[c]++;
      }
      counts[c] = ptrB[c] - ptrA[c];
    }
    const sorted = Array.from(counts).sort((a, b) => b - a);
    const flashes = Math.floor(sorted[need - 1] / 2);
    const redSorted = Array.from(reds).sort((a, b) => b - a);
    const red = Math.floor(redSorted[need - 1] / 2) >= 1;
    if (flashes > maxPer) maxPer = flashes;
    if (flashes > limit || red) bad.push({ s, flashes, red });
  }
  // runs of bad window starts → stretches of time
  const first = inp.first ?? 0;
  const windows: FlashWindow[] = [];
  for (const b of bad) {
    const last = windows[windows.length - 1];
    const from = (first + b.s) / inp.fps;
    const to = (first + b.s + win) / inp.fps;
    if (last && from <= last.to + 1e-9) {
      last.to = to;
      last.flashes = Math.max(last.flashes, b.flashes);
      last.red ||= b.red;
    } else windows.push({ from, to, flashes: b.flashes, red: b.red });
  }
  return { frames: n, maxPerSecond: maxPer, windows, limit, ok: windows.length === 0 };
}
