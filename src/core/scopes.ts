// Video scopes of a rendered frame (RGBA, display-referred Rec.709): waveform, RGB parade,
// vectorscope, histogram — and a numeric summary an agent can read instead of looking at the
// picture. Pure and isomorphic: the editor and `ave scope` compute the same numbers.
import { CHROMA_100, KB, KG, KR, SKIN_LINE } from './grade/hue.ts';

export const SCOPE_KINDS = ['waveform', 'parade', 'vector', 'histogram'] as const;
export type ScopeKind = (typeof SCOPE_KINDS)[number];

/** Vectorscope grid: Cb/Cr in [−VEC_RANGE, VEC_RANGE] over VEC_N bins. */
export const VEC_N = 256;
export const VEC_RANGE = 0.6;

export interface ScopeData {
  /** sampled region (frame pixels) */
  region: [number, number, number, number];
  pixels: number;
  cols: number;
  /** cols × 256 counts (column-major: col * 256 + level) */
  wave: Uint32Array;
  parade: [Uint32Array, Uint32Array, Uint32Array];
  /** VEC_N × VEC_N counts, row = Cr (top = +Cr), col = Cb */
  vector: Uint32Array;
  hist: { r: Uint32Array; g: Uint32Array; b: Uint32Array; y: Uint32Array };
  summary: ScopeSummary;
}

export interface BandBalance {
  /** share of the pixels in this band (%) */
  share: number;
  /** mean R, G, B (% of full scale) */
  rgb: [number, number, number];
  /** direction and strength of the mean color: vectorscope angle (°) and saturation (% of the 100 % circle) */
  hue: number;
  sat: number;
  /** the cast in words, e.g. "warm (orange) 6.2 %" or "neutral" */
  cast: string;
}

export interface ScopeSummary {
  pixels: number;
  /** luma Y' in % (0 = black, 100 = white): percentiles, mean */
  luma: { min: number; p1: number; p5: number; p25: number; p50: number; p75: number; p95: number; p99: number; max: number; mean: number; std: number };
  /** % of pixels: any channel at 255 / all channels at 0..1 */
  clipped: { white: number; black: number; r: number; g: number; b: number };
  balance: { shadows: BandBalance; midtones: BandBalance; highlights: BandBalance };
  /** saturation (1 = the 100 % circle of the vectorscope), % for shares */
  saturation: { mean: number; p50: number; p95: number; over100: number };
  /** strongest hue directions (vectorscope angle) weighted by saturation */
  huePeaks: Array<{ hue: number; share: number }>;
  /** pixels near the skin tone line (123° ± 15°, moderate saturation and luma) */
  skin: { share: number; meanHue: number | null; offset: number | null };
  /** human / agent readable lines */
  text: string[];
}

// vectorscope angles of the named colors (Rec.709): see hueTable() in src/core/grade/hue.ts
const HUE_NAMES: Array<[number, string]> = [
  [25, 'purple'],
  [50, 'magenta'],
  [103, 'red'],
  [123, 'skin'],
  [138, 'orange'],
  [175, 'yellow'],
  [205, 'yellow-green'],
  [230, 'green'],
  [283, 'cyan'],
  [318, 'sky blue'],
  [355, 'blue'],
];
export function hueName(h: number): string {
  let best = HUE_NAMES[0][1];
  let bd = 999;
  for (const [a, n] of HUE_NAMES) {
    const d = Math.abs(((h - a + 540) % 360) - 180);
    if (d < bd) {
      bd = d;
      best = n;
    }
  }
  return best;
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;

function percentile(hist: Uint32Array, total: number, q: number): number {
  const want = q * (total - 1);
  let acc = 0;
  for (let i = 0; i < hist.length; i++) {
    acc += hist[i];
    if (acc > want) return i;
  }
  return hist.length - 1;
}

/**
 * Scopes of an RGBA frame. `region` [x, y, w, h] in pixels (default: whole frame); `cols`: waveform
 * columns (default min(512, w)); `step`: sample every step-th pixel in both directions (default 1).
 */
export function computeScopes(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, opts: { region?: [number, number, number, number]; cols?: number; step?: number } = {}): ScopeData {
  const [rx, ry, rw, rh] = opts.region ?? [0, 0, width, height];
  const x0 = Math.max(0, Math.min(width - 1, Math.round(rx)));
  const y0 = Math.max(0, Math.min(height - 1, Math.round(ry)));
  const w = Math.max(1, Math.min(width - x0, Math.round(rw)));
  const h = Math.max(1, Math.min(height - y0, Math.round(rh)));
  const step = Math.max(1, Math.round(opts.step ?? 1));
  const cols = Math.max(1, Math.min(opts.cols ?? 512, w));
  const wave = new Uint32Array(cols * 256);
  const parade: [Uint32Array, Uint32Array, Uint32Array] = [new Uint32Array(cols * 256), new Uint32Array(cols * 256), new Uint32Array(cols * 256)];
  const vector = new Uint32Array(VEC_N * VEC_N);
  const hist = { r: new Uint32Array(256), g: new Uint32Array(256), b: new Uint32Array(256), y: new Uint32Array(256) };
  const satHist = new Uint32Array(400);
  const hueW = new Float64Array(36);
  const band = [0, 1, 2].map(() => ({ n: 0, r: 0, g: 0, b: 0 }));
  let n = 0;
  let ySum = 0;
  let y2Sum = 0;
  let white = 0;
  let black = 0;
  const clip = [0, 0, 0];
  let satSum = 0;
  let over = 0;
  let satW = 0;
  let skinN = 0;
  let skinSin = 0;
  let skinCos = 0;
  const vs = VEC_N / (2 * VEC_RANGE);
  for (let y = y0; y < y0 + h; y += step) {
    for (let x = x0; x < x0 + w; x += step) {
      const i = (y * width + x) * 4;
      const R = rgba[i];
      const G = rgba[i + 1];
      const B = rgba[i + 2];
      const r = R / 255;
      const g = G / 255;
      const b = B / 255;
      const Y = KR * r + KG * g + KB * b;
      const yl = Math.min(255, Math.round(Y * 255));
      const col = Math.min(cols - 1, Math.floor(((x - x0) * cols) / w));
      wave[col * 256 + yl]++;
      parade[0][col * 256 + R]++;
      parade[1][col * 256 + G]++;
      parade[2][col * 256 + B]++;
      hist.r[R]++;
      hist.g[G]++;
      hist.b[B]++;
      hist.y[yl]++;
      const cb = (b - Y) / (2 * (1 - KB));
      const cr = (r - Y) / (2 * (1 - KR));
      const vx = Math.floor((cb + VEC_RANGE) * vs);
      const vy = Math.floor((VEC_RANGE - cr) * vs);
      if (vx >= 0 && vx < VEC_N && vy >= 0 && vy < VEC_N) vector[vy * VEC_N + vx]++;
      const sat = Math.hypot(cb, cr) / CHROMA_100;
      satHist[Math.min(399, Math.floor(sat * 200))]++;
      satSum += sat;
      if (sat > 1) over++;
      let hue = (Math.atan2(cr, cb) * 180) / Math.PI;
      if (hue < 0) hue += 360;
      if (sat > 0.08) {
        hueW[Math.floor(hue / 10) % 36] += sat;
        satW += sat;
      }
      const lp = Y * 100;
      if (sat > 0.08 && sat < 0.7 && lp > 15 && lp < 90 && Math.abs(((hue - SKIN_LINE + 540) % 360) - 180) < 15) {
        skinN++;
        skinSin += Math.sin((hue * Math.PI) / 180);
        skinCos += Math.cos((hue * Math.PI) / 180);
      }
      const k = Y < 0.25 ? 0 : Y <= 0.75 ? 1 : 2;
      band[k].n++;
      band[k].r += r;
      band[k].g += g;
      band[k].b += b;
      if (R >= 255 || G >= 255 || B >= 255) white++;
      if (R <= 1 && G <= 1 && B <= 1) black++;
      if (R >= 255) clip[0]++;
      if (G >= 255) clip[1]++;
      if (B >= 255) clip[2]++;
      ySum += Y;
      y2Sum += Y * Y;
      n++;
    }
  }
  const pct = (c: number) => r2((100 * c) / Math.max(1, n));
  const lv = (q: number) => r1((percentile(hist.y, n, q) / 255) * 100);
  const mean = ySum / Math.max(1, n);
  const luma = {
    min: lv(0),
    p1: lv(0.01),
    p5: lv(0.05),
    p25: lv(0.25),
    p50: lv(0.5),
    p75: lv(0.75),
    p95: lv(0.95),
    p99: lv(0.99),
    max: lv(1),
    mean: r1(mean * 100),
    std: r1(Math.sqrt(Math.max(0, y2Sum / Math.max(1, n) - mean * mean)) * 100),
  };
  const bal = (k: number): BandBalance => {
    const b = band[k];
    if (!b.n) return { share: 0, rgb: [0, 0, 0], hue: 0, sat: 0, cast: 'no pixels' };
    const r = b.r / b.n;
    const g = b.g / b.n;
    const bb = b.b / b.n;
    const Y = KR * r + KG * g + KB * bb;
    const cb = (bb - Y) / (2 * (1 - KB));
    const cr = (r - Y) / (2 * (1 - KR));
    let hue = (Math.atan2(cr, cb) * 180) / Math.PI;
    if (hue < 0) hue += 360;
    const sat = (Math.hypot(cb, cr) / CHROMA_100) * 100;
    return { share: pct(b.n), rgb: [r1(r * 100), r1(g * 100), r1(bb * 100)], hue: Math.round(hue), sat: r1(sat), cast: sat < 1.5 ? 'neutral' : `${hueName(hue)} ${r1(sat)} %` };
  };
  const satQ = (q: number) => r2(percentile(satHist, n, q) / 200);
  const peaks: Array<{ hue: number; share: number }> = [];
  const used = new Set<number>();
  for (let t = 0; t < 3 && satW > 0; t++) {
    let bi = -1;
    for (let i = 0; i < 36; i++) if (!used.has(i) && (bi < 0 || hueW[i] > hueW[bi])) bi = i;
    if (bi < 0 || hueW[bi] <= 0) break;
    used.add(bi);
    used.add((bi + 1) % 36);
    used.add((bi + 35) % 36);
    peaks.push({ hue: bi * 10 + 5, share: r1((100 * hueW[bi]) / satW) });
  }
  const skinHue = skinN ? (Math.atan2(skinSin / skinN, skinCos / skinN) * 180) / Math.PI : null;
  const sh = skinHue === null ? null : r1(skinHue < 0 ? skinHue + 360 : skinHue);
  const summary: ScopeSummary = {
    pixels: n,
    luma,
    clipped: { white: pct(white), black: pct(black), r: pct(clip[0]), g: pct(clip[1]), b: pct(clip[2]) },
    balance: { shadows: bal(0), midtones: bal(1), highlights: bal(2) },
    saturation: { mean: r2(satSum / Math.max(1, n)), p50: satQ(0.5), p95: satQ(0.95), over100: pct(over) },
    huePeaks: peaks,
    skin: { share: pct(skinN), meanHue: sh, offset: sh === null ? null : r1(sh - SKIN_LINE) },
    text: [],
  };
  const B = summary.balance;
  summary.text = [
    `luma  black ${luma.p1}% · shadows ${luma.p5}–${luma.p25}% · median ${luma.p50}% · highlights ${luma.p75}–${luma.p95}% · peak ${luma.p99}% (mean ${luma.mean}%, contrast p95−p5 ${r1(luma.p95 - luma.p5)}%)`,
    `clip  white ${summary.clipped.white}% of pixels (R ${summary.clipped.r} G ${summary.clipped.g} B ${summary.clipped.b}) · crushed black ${summary.clipped.black}%`,
    `cast  shadows ${B.shadows.cast} · midtones ${B.midtones.cast} · highlights ${B.highlights.cast}`,
    `sat   mean ${summary.saturation.mean} · median ${summary.saturation.p50} · p95 ${summary.saturation.p95} (1 = 100 % circle; over it: ${summary.saturation.over100}%)`,
    `hues  ${peaks.map((p) => `${p.hue}° ${hueName(p.hue)} ${p.share}%`).join(' · ') || 'none (nearly gray)'}`,
    `skin  ${summary.skin.share}% of pixels near the skin line${sh === null ? '' : `, mean ${sh}° (${summary.skin.offset! >= 0 ? '+' : ''}${summary.skin.offset}° from 123°: ${Math.abs(summary.skin.offset!) < 4 ? 'on the line' : summary.skin.offset! > 0 ? 'toward yellow' : 'toward red/magenta'})`}`,
  ];
  return { region: [x0, y0, w, h], pixels: n, cols, wave, parade, vector, hist, summary };
}
