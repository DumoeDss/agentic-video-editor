// Mixing DSP on interleaved stereo float buffers (48 kHz): EQ (RBJ biquads), a feed-forward
// compressor, ducking (side-chain gain from another track's level) and stereo balance (pan).
// Plain TypeScript with no allocation per sample, so the CLI render and the editor's monitoring mix
// (both computed by the server) are the same samples.

export interface EqBand {
  type: 'highpass' | 'lowpass' | 'lowshelf' | 'highshelf' | 'peak';
  freq: number;
  /** dB, shelves and peak */
  gain?: number;
  q?: number;
  bypass?: boolean;
}

export interface CompressorSpec {
  threshold?: number;
  ratio?: number;
  /** ms */
  attack?: number;
  /** ms */
  release?: number;
  /** dB */
  knee?: number;
  /** dB */
  makeup?: number;
  bypass?: boolean;
}

export interface DuckSpec {
  /** id(s) of the track(s) whose sound pushes this track down */
  under: string | string[];
  /** dB (negative) */
  amount?: number;
  /** key level (dBFS, RMS over 10 ms) above which ducking engages */
  threshold?: number;
  /** seconds to go down / come back */
  attack?: number;
  release?: number;
  bypass?: boolean;
}

export const COMP_DEFAULTS = { threshold: -18, ratio: 3, attack: 10, release: 150, knee: 6, makeup: 0 };
export const DUCK_DEFAULTS = { amount: -12, threshold: -40, attack: 0.08, release: 0.5 };

/** Biquad coefficients (RBJ audio EQ cookbook), normalized so a0 = 1. */
export function biquad(b: EqBand, rate: number): [number, number, number, number, number] {
  const f = Math.min(Math.max(b.freq, 10), rate * 0.49);
  const w = (2 * Math.PI * f) / rate;
  const cos = Math.cos(w);
  const sin = Math.sin(w);
  const q = b.q ?? (b.type === 'peak' ? 1 : Math.SQRT1_2);
  const alpha = sin / (2 * q);
  const A = Math.pow(10, (b.gain ?? 0) / 40);
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
  switch (b.type) {
    case 'highpass':
      b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'lowpass':
      b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'peak':
      b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
      break;
    case 'lowshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - (A - 1) * cos + s); b1 = 2 * A * (A - 1 - (A + 1) * cos); b2 = A * (A + 1 - (A - 1) * cos - s);
      a0 = A + 1 + (A - 1) * cos + s; a1 = -2 * (A - 1 + (A + 1) * cos); a2 = A + 1 + (A - 1) * cos - s;
      break;
    }
    case 'highshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cos + s); b1 = -2 * A * (A - 1 + (A + 1) * cos); b2 = A * (A + 1 + (A - 1) * cos - s);
      a0 = A + 1 - (A - 1) * cos + s; a1 = 2 * (A - 1 - (A + 1) * cos); a2 = A + 1 - (A - 1) * cos - s;
      break;
    }
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

/** Magnitude response (dB) of a set of bands at frequency f — for drawing the EQ curve. */
export function eqResponseDb(bands: EqBand[], f: number, rate = 48000): number {
  let db = 0;
  const w = (2 * Math.PI * f) / rate;
  for (const band of bands) {
    if (band.bypass) continue;
    const [b0, b1, b2, a1, a2] = biquad(band, rate);
    // |H(e^jw)|
    const cr = Math.cos(w), ci = -Math.sin(w), c2r = Math.cos(2 * w), c2i = -Math.sin(2 * w);
    const nr = b0 + b1 * cr + b2 * c2r, ni = b1 * ci + b2 * c2i;
    const dr = 1 + a1 * cr + a2 * c2r, di = a1 * ci + a2 * c2i;
    db += 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
  }
  return db;
}

/** Apply EQ bands in place to interleaved stereo [from, to) frames. */
export function applyEq(buf: Float32Array, bands: EqBand[] | undefined, rate: number, from = 0, to = buf.length / 2): void {
  if (!bands?.length) return;
  for (const band of bands) {
    if (band.bypass) continue;
    const [b0, b1, b2, a1, a2] = biquad(band, rate);
    for (let ch = 0; ch < 2; ch++) {
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = from; i < to; i++) {
        const k = i * 2 + ch;
        const x = buf[k];
        const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1; x1 = x; y2 = y1; y1 = y;
        buf[k] = y;
      }
    }
  }
}

/**
 * Feed-forward compressor, stereo-linked (peak detector on max(|L|,|R|), soft knee, attack/release
 * smoothing of the gain in dB). Returns the largest gain reduction (dB, positive).
 */
export function applyCompressor(buf: Float32Array, spec: CompressorSpec | undefined, rate: number, gr?: Float32Array): number {
  if (!spec || spec.bypass) return 0;
  const c = { ...COMP_DEFAULTS, ...spec };
  const att = Math.exp(-1 / ((c.attack / 1000) * rate));
  const rel = Math.exp(-1 / ((c.release / 1000) * rate));
  const makeup = Math.pow(10, c.makeup / 20);
  const n = buf.length / 2;
  let env = 0; // current gain reduction, dB (>= 0)
  let maxGr = 0;
  const T = c.threshold;
  const R = c.ratio;
  const W = c.knee;
  for (let i = 0; i < n; i++) {
    const l = buf[i * 2];
    const r = buf[i * 2 + 1];
    const peak = Math.max(Math.abs(l), Math.abs(r));
    const x = peak > 1e-9 ? 20 * Math.log10(peak) : -180;
    let target: number;
    if (2 * (x - T) < -W) target = 0;
    else if (2 * Math.abs(x - T) <= W && W > 0) target = -((1 / R - 1) * (x - T + W / 2) ** 2) / (2 * W);
    else target = (x - T) * (1 - 1 / R);
    env = target > env ? att * env + (1 - att) * target : rel * env + (1 - rel) * target;
    if (env > maxGr) maxGr = env;
    const g = Math.pow(10, -env / 20) * makeup;
    buf[i * 2] = l * g;
    buf[i * 2 + 1] = r * g;
    if (gr) gr[i] = env;
  }
  return maxGr;
}

/**
 * Ducking gain (linear, one value per frame) from a key signal: when the key's 10 ms RMS is above
 * `threshold`, the gain moves towards `amount` dB with the attack time, otherwise back to 0 dB with
 * the release time.
 */
export function duckGain(key: Float32Array, spec: DuckSpec, rate: number): Float32Array {
  const d = { ...DUCK_DEFAULTS, ...spec };
  const n = key.length / 2;
  const out = new Float32Array(n);
  const win = Math.max(1, Math.round(rate * 0.01));
  const thr = Math.pow(10, d.threshold / 20);
  const thrSq = thr * thr;
  // per-sample coefficient for an exponential approach covering ~95 % of the way in the given time
  const att = Math.exp(-3 / Math.max(1, d.attack * rate));
  const rel = Math.exp(-3 / Math.max(1, d.release * rate));
  let sum = 0;
  let cur = 0; // dB (<= 0)
  for (let i = 0; i < n; i++) {
    const l = key[i * 2];
    const r = key[i * 2 + 1];
    sum += (l * l + r * r) / 2;
    if (i >= win) {
      const ol = key[(i - win) * 2];
      const or = key[(i - win) * 2 + 1];
      sum -= (ol * ol + or * or) / 2;
    }
    const ms = Math.max(0, sum) / Math.min(win, i + 1);
    const target = ms > thrSq ? d.amount : 0;
    cur = target < cur ? att * cur + (1 - att) * target : rel * cur + (1 - rel) * target;
    out[i] = Math.pow(10, cur / 20);
  }
  return out;
}

/** Stereo balance: 0 = unchanged; -1 = left only (right side faded out), +1 = right only. Never boosts. */
export function panGains(p: number): [number, number] {
  const v = Math.max(-1, Math.min(1, p));
  return [v > 0 ? Math.cos((v * Math.PI) / 2) : 1, v < 0 ? Math.cos((-v * Math.PI) / 2) : 1];
}
