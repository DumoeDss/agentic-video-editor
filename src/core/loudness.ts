// Loudness measurement (ITU-R BS.1770-4 / EBU R128) and an offline peak limiter, for 48 kHz
// interleaved stereo float audio. Pure functions; cross-checked against ffmpeg's ebur128 filter in
// the tests.

export const RATE = 48000;

export const dB = (x: number): number => (x > 0 ? 20 * Math.log10(x) : -Infinity);
export const fromDb = (d: number): number => Math.pow(10, d / 20);

/** K-weighting (pre-filter + RLB high-pass) at 48 kHz, one channel of an interleaved buffer. */
function kWeight(x: Float32Array, ch: number, stride = 2): Float64Array {
  const n = Math.floor(x.length / stride);
  const out = new Float64Array(n);
  // stage 1: high shelf
  const b0 = 1.53512485958697, b1 = -2.69169618940638, b2 = 1.19839281085285;
  const a1 = -1.69065929318241, a2 = 0.73248077421585;
  // stage 2: high pass
  const c0 = 1.0, c1 = -2.0, c2 = 1.0;
  const d1 = -1.99004745483398, d2 = 0.99007225036621;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < n; i++) {
    const xi = x[i * stride + ch];
    const y = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = xi;
    y2 = y1;
    y1 = y;
    out[i] = y;
  }
  let u1 = 0, u2 = 0, z1 = 0, z2 = 0;
  for (let i = 0; i < n; i++) {
    const u = out[i];
    const z = c0 * u + c1 * u1 + c2 * u2 - d1 * z1 - d2 * z2;
    u2 = u1;
    u1 = u;
    z2 = z1;
    z1 = z;
    out[i] = z;
  }
  return out;
}

/** Prefix sums of the K-weighted channel powers (sum over channels of y²), length n + 1. */
export function kPowerPrefix(samples: Float32Array): Float64Array {
  const L = kWeight(samples, 0);
  const R = kWeight(samples, 1);
  const n = L.length;
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + L[i] * L[i] + R[i] * R[i];
  return pre;
}

const lufsOf = (meanPower: number) => (meanPower > 0 ? -0.691 + 10 * Math.log10(meanPower) : -Infinity);

/** Mean power of [a, b) frames from a prefix array. */
const meanPow = (pre: Float64Array, a: number, b: number) => (b > a ? (pre[b] - pre[a]) / (b - a) : 0);

/** Integrated loudness (LUFS) with absolute (-70) and relative (-10 LU) gating; -Infinity for silence. */
export function integratedFromPrefix(pre: Float64Array, a = 0, b = pre.length - 1): number {
  const n = b - a;
  if (n <= 0) return -Infinity;
  const block = Math.round(0.4 * RATE);
  const step = Math.round(0.1 * RATE);
  const powers: number[] = [];
  if (n < block) powers.push(meanPow(pre, a, b));
  else for (let s = a; s + block <= b; s += step) powers.push(meanPow(pre, s, s + block));
  const abs = powers.filter((z) => lufsOf(z) > -70);
  if (!abs.length) return -Infinity;
  const gate = lufsOf(abs.reduce((s, z) => s + z, 0) / abs.length) - 10;
  const rel = abs.filter((z) => lufsOf(z) > gate);
  if (!rel.length) return -Infinity;
  return lufsOf(rel.reduce((s, z) => s + z, 0) / rel.length);
}

/** Loudness range (EBU Tech 3342): spread of 3 s short-term loudness, 10th..95th percentile. */
export function loudnessRangeFromPrefix(pre: Float64Array): number {
  const n = pre.length - 1;
  const win = 3 * RATE;
  const step = Math.round(0.1 * RATE);
  const st: number[] = [];
  if (n < win) return 0;
  for (let s = 0; s + win <= n; s += step) st.push(meanPow(pre, s, s + win));
  const abs = st.filter((z) => lufsOf(z) > -70);
  if (abs.length < 2) return 0;
  const gate = lufsOf(abs.reduce((s, z) => s + z, 0) / abs.length) - 20;
  const vals = abs.map(lufsOf).filter((l) => l > gate).sort((x, y) => x - y);
  if (vals.length < 2) return 0;
  const q = (p: number) => vals[Math.min(vals.length - 1, Math.max(0, Math.round(p * (vals.length - 1))))];
  return q(0.95) - q(0.1);
}

/** Highest loudness over sliding windows of `winSec` (0.4 = momentary, 3 = short-term). */
export function maxWindowLoudness(pre: Float64Array, winSec: number): number {
  const n = pre.length - 1;
  const win = Math.round(winSec * RATE);
  const step = Math.round(0.1 * RATE);
  let best = 0;
  if (n < win) return lufsOf(meanPow(pre, 0, n));
  for (let s = 0; s + win <= n; s += step) best = Math.max(best, meanPow(pre, s, s + win));
  return lufsOf(best);
}

/** Loudness per window of `stepSec` (window length max(stepSec, 0.4 s), centered), for level overviews. */
export function loudnessSeries(pre: Float64Array, stepSec: number, startFrame = 0, count?: number): number[] {
  const n = pre.length - 1;
  const step = stepSec * RATE;
  const half = Math.max(step, 0.4 * RATE) / 2;
  const total = count ?? Math.ceil(n / step);
  const out: number[] = [];
  for (let k = 0; k < total; k++) {
    const c = startFrame + (k + 0.5) * step;
    const a = Math.max(0, Math.floor(c - half));
    const b = Math.min(n, Math.ceil(c + half));
    out.push(b > a ? lufsOf(meanPow(pre, a, b)) : -Infinity);
  }
  return out;
}

// ------------------------------------------------------------------ peaks
/** 4x oversampling interpolation filter of BS.1770-4 Annex 2 (4 phases × 12 taps). */
const TP_PHASES: number[][] = (() => {
  const p0 = [0.001708984375, 0.010986328125, -0.0196533203125, 0.033203125, -0.0594482421875, 0.1373291015625, 0.97216796875, -0.102294921875, 0.047607421875, -0.0266113281250, 0.014892578125, -0.00830078125];
  const p1 = [-0.0291748046875, 0.029296875, -0.0517578125, 0.089111328125, -0.166503906250, 0.465087890625, 0.77978515625, -0.2003173828125, 0.1015625, -0.0582275390625, 0.0330810546875, -0.0189208984375];
  return [p0, p1, [...p1].reverse(), [...p0].reverse()];
})();

export interface PeakInfo {
  /** linear peak */
  peak: number;
  db: number;
  /** frame index of the peak */
  at: number;
}

export function samplePeak(x: Float32Array): PeakInfo & { overs: number } {
  let peak = 0;
  let at = 0;
  let overs = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    if (a > 1) overs++;
    if (a > peak) {
      peak = a;
      at = i >> 1;
    }
  }
  return { peak, db: dB(peak), at, overs };
}

/** Per-frame true-peak estimate (max over both channels and the 4 oversampled phases). */
export function truePeakPerFrame(x: Float32Array): Float32Array {
  const n = x.length >> 1;
  const out = new Float32Array(n);
  for (let ch = 0; ch < 2; ch++) {
    for (let i = 0; i < n; i++) {
      let m = Math.abs(x[i * 2 + ch]);
      for (let ph = 0; ph < 4; ph++) {
        const h = TP_PHASES[ph];
        let y = 0;
        for (let k = 0; k < 12; k++) {
          const j = i - k;
          if (j < 0) break;
          y += h[k] * x[j * 2 + ch];
        }
        const a = Math.abs(y);
        if (a > m) m = a;
      }
      // the interpolated value sits between frames i-6 and i-5: attribute it to i-6 (filter delay)
      const at = Math.max(0, i - 6);
      if (m > out[at]) out[at] = m;
    }
  }
  return out;
}

export function truePeak(x: Float32Array): PeakInfo {
  const tp = truePeakPerFrame(x);
  let peak = 0;
  let at = 0;
  for (let i = 0; i < tp.length; i++) if (tp[i] > peak) ((peak = tp[i]), (at = i));
  return { peak, db: dB(peak), at };
}

// ------------------------------------------------------------------ limiter
export interface LimiterResult {
  /** largest gain reduction applied (dB, >= 0) */
  maxReductionDb: number;
  /** frames where the gain was below 1 */
  limitedFrames: number;
  /** frame of the largest reduction */
  at: number;
}

/**
 * Offline look-ahead peak limiter, in place. The gain envelope is the windowed minimum of the
 * required gain, smoothed by a moving average over the same window (so it never lets a peak through
 * and starts reducing ~2 ms before it), with an 80 ms release. Where no peak needs limiting the gain
 * is exactly 1: audio that never exceeds the ceiling is returned bit-for-bit unchanged.
 */
export function limit(x: Float32Array, ceiling: number, truePeakMode: boolean): LimiterResult {
  const n = x.length >> 1;
  const res: LimiterResult = { maxReductionDb: 0, limitedFrames: 0, at: 0 };
  /** cumulative gain per frame over all passes (allocated on first use) */
  let cum: Float32Array | null = null;
  for (let pass = 0; pass < (truePeakMode ? 3 : 1); pass++) {
    const tp = truePeakMode ? truePeakPerFrame(x) : null;
    const target = truePeakMode ? ceiling * 0.999 : ceiling;
    let need = false;
    const r = new Float64Array(n).fill(1);
    for (let i = 0; i < n; i++) {
      let pk = Math.max(Math.abs(x[2 * i]), Math.abs(x[2 * i + 1]));
      if (tp && tp[i] > pk) pk = tp[i];
      if (pk > target) {
        r[i] = target / pk;
        need = true;
      }
    }
    if (!need) break;
    const A = Math.round(0.002 * RATE);
    // windowed minimum over [i-A, i+A] (monotonic deque)
    const mm = new Float64Array(n);
    const dq = new Int32Array(n);
    let head = 0;
    let tail = 0;
    let next = 0;
    for (let i = 0; i < n; i++) {
      const hi = Math.min(n - 1, i + A);
      while (next <= hi) {
        while (tail > head && r[dq[tail - 1]] >= r[next]) tail--;
        dq[tail++] = next++;
      }
      while (dq[head] < i - A) head++;
      mm[i] = r[dq[head]];
    }
    // moving average of mm over [i-A, i+A]; never above the required gain
    const g = new Float64Array(n);
    let sum = 0;
    let lo = 0;
    let hi2 = -1;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - A);
      const b = Math.min(n - 1, i + A);
      while (hi2 < b) sum += mm[++hi2];
      while (lo < a) sum -= mm[lo++];
      const avg = sum / (b - a + 1);
      g[i] = Math.min(avg, r[i]);
    }
    // release
    const k = 1 - Math.exp(-1 / (0.08 * RATE));
    let prev = 1;
    cum ??= new Float32Array(n).fill(1);
    for (let i = 0; i < n; i++) {
      let rel = prev + (1 - prev) * k;
      if (rel > 1 - 1e-7) rel = 1;
      const gi = Math.min(g[i], rel);
      prev = gi;
      if (gi < 1) {
        x[2 * i] *= gi;
        x[2 * i + 1] *= gi;
        cum[i] *= gi;
      }
    }
  }
  if (cum)
    for (let i = 0; i < n; i++) {
      if (cum[i] >= 1) continue;
      res.limitedFrames++;
      const red = -dB(cum[i]);
      if (red > res.maxReductionDb) {
        res.maxReductionDb = red;
        res.at = i;
      }
    }
  return res;
}
