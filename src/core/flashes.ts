// Flash safety (photosensitive epilepsy): how often the picture flashes. Following the general-flash rule
// of WCAG 2.x / ITU-R BT.1702: a flash is a pair of opposing changes of relative luminance of 10 % or
// more of the maximum, where the darker state is below 0.8; more than three flashes within any one second
// over a quarter of the screen or more is a failure; a flash of saturated red counts on its own.
//
// Input: the picture as a grid of cells (relative luminance 0..1 and the red share of each cell), one
// grid per frame. In each cell's luminance curve a transition is a change of 10 % or more within half a
// second (a slow fade is not a flash), the next one the other way is the next transition; two transitions
// are a flash. A second "flashes N times" when at least a quarter of the cells flash N times in it.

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

/**
 * Transition frames of one luminance curve, and whether each involves saturated red. A transition is a
 * change of 10 % or more within half a second (slower fades are not flashes) with the darker side below 0.8;
 * consecutive changes the same way are one transition, the next one the other way is the next transition.
 */
function transitions(L: number[], R: number[] | null, fps: number): Array<{ at: number; red: boolean }> {
  const out: Array<{ at: number; red: boolean }> = [];
  const k = Math.max(1, Math.round(fps * 0.5));
  let last = 0;
  for (let i = 1; i < L.length; i++) {
    let lo = Infinity, loAt = i, hi = -Infinity, hiAt = i;
    for (let j = Math.max(0, i - k); j < i; j++) {
      if (L[j] < lo) (lo = L[j]), (loAt = j);
      if (L[j] > hi) (hi = L[j]), (hiAt = j);
    }
    const x = L[i];
    const up = x - lo >= THRESH && Math.min(x, lo) < DARK ? x - lo : 0;
    const down = hi - x >= THRESH && Math.min(x, hi) < DARK ? hi - x : 0;
    const dir = up > down ? 1 : down > 0 ? -1 : 0;
    if (dir === 0 || dir === last) continue;
    last = dir;
    const from = dir > 0 ? loAt : hiAt;
    out.push({ at: i, red: !!R && (R[i] >= RED || R[from] >= RED) });
  }
  return out;
}

export function analyzeFlashes(inp: FlashInput, limit = 3): FlashReport {
  const n = inp.luma.length;
  const cells = inp.cols * inp.rows;
  const per: Array<Array<{ at: number; red: boolean }>> = [];
  for (let c = 0; c < cells; c++) {
    const L = inp.luma.map((g) => g[c]);
    const R = inp.red ? inp.red.map((g) => g[c]) : null;
    per.push(transitions(L, R, inp.fps));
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
