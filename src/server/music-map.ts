// The music map of a song (ave beats --map / --write / --project): every beat where it really is (the
// tempo may drift), bars, sections with their energy and which ones repeat, stops (the music drops out),
// impacts (drops, breakdowns, isolated hits, returns after a stop, the last hit) and a 30 fps envelope.
// Offline and deterministic: the same file gives the same numbers.
//
//   beats:    dynamic-programming beat tracking (each beat one local period after the previous one, a
//             penalty for changing the period, onsets reward) on the onset curve of src/server/beats.ts,
//             with a local period from windowed autocorrelation, then every beat moved onto its attack
//   bars:     the beat phase (of beatsPerBar) with the most low-end attack and timbre change
//   sections: novelty of the bar self-similarity (chroma + timbre + loudness), grouped by how alike they are
//   envelope: 30 fps (hop = 1 video frame): loudness and low / mid / high band energy mapped to 0..1
//             (instant attack, ~0.1 s release) and the onset strength
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { FFMPEG } from './ffmpeg.ts';
import { BEAT_HOP, BEAT_RATE, analyzeBeats, detrend, features, fft } from './beats.ts';

export const ENV_FPS = 30;

export interface MusicMap {
  duration: number;
  /** tempo of the tracked beats (bpm): overall, at the start / end, the range, and how much it moves */
  tempo: { bpm: number; start: number; end: number; min: number; max: number; drift: number; steady: boolean; gridFit: number; confidence: number };
  /** the fixed grid ave beats prints (bpm + beatOffset) and how far it is from the real beats (ms) */
  fixedGrid: { bpm: number; beatOffset: number; error: { median: number; p90: number; max: number } };
  beatsPerBar: number;
  /** beat times from the first downbeat (beat 0) to the end of the music */
  beats: number[];
  /** beats before the first downbeat (a pickup) */
  pickup: number[];
  downbeats: number[];
  bars: Array<{ index: number; start: number; end: number; bpm: number }>;
  sections: Array<{ index: number; bar: number; bars: number; start: number; end: number; energy: number; group: string; like?: number[] }>;
  stops: Array<{ start: number; end: number; depth: number; kind: 'stop' | 'gap' }>;
  impacts: Array<{ time: number; kind: 'first_sound' | 'drop' | 'breakdown' | 'hit' | 'return' | 'section' | 'last_hit' | 'end'; strength: number; beat: number; onDownbeat: boolean }>;
  /** the sound starts / the last loud sound / silence */
  music: { start: number; end: number; silence: number | null };
}

export interface Envelope {
  fps: number;
  frames: number;
  rms: number[];
  low: number[];
  mid: number[];
  high: number[];
  onset: number[];
}

const hopT = BEAT_HOP / BEAT_RATE;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r2 = (v: number) => Math.round(v * 100) / 100;
const r1 = (v: number) => Math.round(v * 10) / 10;

function percentile(xs: ArrayLike<number>, p: number): number {
  const a = Array.from(xs).filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return 0;
  return a[Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))))];
}

// ---------------------------------------------------------------------------- 30 fps frames
interface Frames {
  n: number;
  db: Float64Array;
  low: Float64Array;
  mid: Float64Array;
  high: Float64Array;
  flux: Float64Array;
  chroma: Float64Array; // n × 12
}

/** Short-time features at exactly 30 frames a second (hop 735 samples at 22.05 kHz, 2048 window). */
function frames30(x: Float32Array): Frames {
  const N = 2048;
  const hop = BEAT_RATE / ENV_FPS; // 735
  const n = Math.max(1, Math.ceil(x.length / hop));
  const win = new Float64Array(N).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const binHz = BEAT_RATE / N;
  const bLow = Math.round(150 / binHz);
  const bMid = Math.round(2000 / binHz);
  const b20 = Math.max(1, Math.round(20 / binHz));
  const out: Frames = { n, db: new Float64Array(n), low: new Float64Array(n), mid: new Float64Array(n), high: new Float64Array(n), flux: new Float64Array(n), chroma: new Float64Array(n * 12) };
  const pc = new Int16Array(N / 2).fill(-1);
  for (let k = 1; k < N / 2; k++) {
    const f = k * binHz;
    if (f < 65 || f > 2100) continue;
    pc[k] = (((Math.round(12 * Math.log2(f / 440)) + 9) % 12) + 12) % 12;
  }
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  let prev = new Float64Array(N / 2);
  for (let t = 0; t < n; t++) {
    const c = t * hop;
    let e = 0;
    let cnt = 0;
    for (let i = 0; i < N; i++) {
      const s = Math.round(c - N / 2 + i);
      const v = s >= 0 && s < x.length ? x[s] : 0;
      re[i] = v * win[i];
      im[i] = 0;
      if (i >= N / 2 - hop / 2 && i < N / 2 + hop / 2) {
        e += v * v;
        cnt++;
      }
    }
    out.db[t] = 10 * Math.log10(Math.max(1e-12, e / Math.max(1, cnt)));
    fft(re, im);
    const cur = new Float64Array(N / 2);
    let lo = 0, mi = 0, hi = 0, fl = 0;
    for (let k = 1; k < N / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      if (k >= b20 && k < bLow) lo += p;
      else if (k >= bLow && k < bMid) mi += p;
      else if (k >= bMid) hi += p;
      const m = Math.log1p(100 * Math.sqrt(p));
      cur[k] = m;
      const d = m - prev[k];
      if (d > 0) fl += d;
      if (pc[k] >= 0) out.chroma[t * 12 + pc[k]] += Math.sqrt(p);
    }
    prev = cur;
    out.low[t] = 10 * Math.log10(lo + 1e-12);
    out.mid[t] = 10 * Math.log10(mi + 1e-12);
    out.high[t] = 10 * Math.log10(hi + 1e-12);
    out.flux[t] = fl;
  }
  return out;
}

/** dB values → 0..1 between max(p5, p99.7 − 30 dB) and p99.7, instant attack, exponential release. */
function envelopeOf(db: Float64Array, releaseS: number, gate: Float64Array): number[] {
  const music = Array.from(db).filter((_, i) => gate[i] > -70);
  const hi = percentile(music, 0.997);
  const lo = Math.max(percentile(music, 0.05), hi - 30);
  const k = Math.exp(-1 / (releaseS * ENV_FPS));
  const out: number[] = [];
  let v = 0;
  for (let i = 0; i < db.length; i++) {
    const x = Math.max(0, Math.min(1, (db[i] - lo) / Math.max(1e-6, hi - lo)));
    v = x > v ? x : v * k + x * (1 - k);
    out.push(r3(v));
  }
  return out;
}

// ---------------------------------------------------------------------------- beat tracking
/**
 * Follow the beat through the song in windows of 8 beats: from an anchor beat the next 8 beats are
 * expected one period apart; each expected beat looks for an attack within ±12 % of a period (weighted
 * towards the expected time), and a weighted straight line through the attacks found gives the window's
 * beats and the new period (which may change by at most 3 % a window: the tempo may drift, slowly). A
 * window with too few attacks (a stop, a held chord) continues at the current period. A beat never jumps
 * half a beat to an off-beat accent: that attack is 50 % of a period away from where the beat is expected.
 * At the end every beat moves onto its own attack when one is within ±6 % of a period.
 */
function trackBeats(c: Float64Array, period: number, anchor: number, from: number, to: number): number[] {
  const n = c.length;
  const localMax = (i: number, w: number) => {
    let m = 0;
    for (let k = Math.max(0, Math.round(i - w)); k < Math.min(n, Math.round(i + w)); k++) m = Math.max(m, c[k]);
    return m;
  };
  /** the attack (sub-frame onset peak) near `pred`, within ±w frames, weighted towards pred; or null */
  const attack = (pred: number, w: number, sig: number) => {
    let best = -1;
    let bestV = 0;
    for (let i = Math.max(1, Math.floor(pred - w)); i <= Math.min(n - 2, Math.ceil(pred + w)); i++) {
      if (c[i] < c[i - 1] || c[i] < c[i + 1]) continue; // attacks are peaks of the onset curve
      const v = c[i] * Math.exp(-0.5 * ((i - pred) / sig) ** 2);
      if (v > bestV) {
        bestV = v;
        best = i;
      }
    }
    if (best < 0) return null;
    const den = c[best - 1] - 2 * c[best] + c[best + 1];
    return { t: best + (den < 0 ? (0.5 * (c[best - 1] - c[best + 1])) / den : 0), v: c[best] };
  };
  const W = 8;
  const walk = (dir: 1 | -1, limit: number) => {
    const out: number[] = [];
    let last = anchor;
    let p = period;
    for (;;) {
      // the window's expected beats and their attacks
      const pts: Array<{ j: number; t: number; w: number }> = [];
      const ref = localMax(last + dir * p * W * 0.5, p * W);
      for (let j = 1; j <= W; j++) {
        const pred = last + dir * j * p;
        const a = attack(pred, 0.12 * p, 0.06 * p);
        if (a && a.v >= 0.15 * ref) pts.push({ j, t: a.t, w: a.v });
      }
      let a0 = last;
      let slope = dir * p;
      if (pts.length >= 3) {
        // weighted least squares t = a0 + slope · j, through the anchor (weight 2) and the attacks
        let sw = 2, sj = 0, st = 2 * last, sjj = 0, sjt = 0;
        for (const q of pts) (sw += q.w), (sj += q.w * q.j), (st += q.w * q.t), (sjj += q.w * q.j * q.j), (sjt += q.w * q.j * q.t);
        const d = sw * sjj - sj * sj;
        if (Math.abs(d) > 1e-9) {
          const b = (sw * sjt - sj * st) / d;
          const a = (st - b * sj) / sw;
          const lim = Math.max(period * 0.85, Math.min(period * 1.15, Math.max(p * 0.98, Math.min(p * 1.02, Math.abs(b)))));
          slope = dir * lim;
          // keep the window continuous with the last beat: shift at most 2 % of a period
          a0 = last + Math.max(-0.02 * p, Math.min(0.02 * p, a - last));
          p = lim;
        }
      }
      let stop = false;
      for (let j = 1; j <= W; j++) {
        const t = a0 + slope * j;
        if (dir > 0 ? t > limit : t < limit) {
          stop = true;
          break;
        }
        out.push(t);
      }
      if (stop || !out.length) break;
      last = out[out.length - 1];
    }
    return out;
  };
  const fwd = walk(1, to);
  const bwd = walk(-1, from).reverse();
  const beats = [...bwd, anchor, ...fwd];
  // every beat onto its own attack (±6 % of a period)
  return beats.map((b, i) => {
    const p = i + 1 < beats.length ? beats[i + 1] - b : i > 0 ? b - beats[i - 1] : period;
    const a = attack(b, 0.06 * p, 0.04 * p);
    const keep = !a || a.v < 0.2 * localMax(b, p);
    return (keep ? b : a!.t) * hopT;
  });
}

// ---------------------------------------------------------------------------- the map
export interface MapOptions {
  beatsPerBar?: number;
}

export function analyzeMusic(x: Float32Array, opts: MapOptions = {}): { map: MusicMap; envelope: Envelope } {
  const bpb = opts.beatsPerBar ?? 4;
  const duration = x.length / BEAT_RATE;
  const fixed = analyzeBeats(x, { accents: 12 });
  const f = features(x);
  const o = detrend(f.flux, 8);
  const lo = detrend(f.low, 8);
  const c = new Float64Array(f.frames);
  for (let i = 0; i < c.length; i++) c[i] = (o[i] + 2 * lo[i]) / 3;
  const F = frames30(x);

  // where the music is: from the first sound to the last sound 30 dB under the loud parts
  const loud = percentile(F.db.filter((v) => v > -70), 0.9);
  let first = 0;
  while (first < F.n - 1 && F.db[first] < loud - 30) first++;
  let last = F.n - 1;
  while (last > first && F.db[last] < loud - 30) last--;
  const musicStart = first / ENV_FPS;
  const musicEnd = (last + 1) / ENV_FPS;

  // beats: tracked, kept inside the music (one beat of slack)
  const period = 60 / fixed.bpm / hopT;
  const spb = 60 / fixed.bpm;
  // anchor: the first downbeat of the fixed grid, moved onto its attack
  let anchorF = fixed.beatOffset / hopT;
  {
    let m = Math.round(anchorF);
    for (let i = Math.round(anchorF - 0.1 * period); i <= Math.round(anchorF + 0.1 * period); i++) if (i > 0 && i < c.length && c[i] > c[m]) m = i;
    anchorF = m;
  }
  const tracked = trackBeats(c, period, anchorF, (musicStart - 0.5 * spb) / hopT, (musicEnd + 0.25 * spb) / hopT);
  // steady tempo? the fixed grid's beats sit on attacks in (nearly) every 16-beat window: then the grid,
  // each beat moved onto its own attack, is the beat map (a tracker could only lose its phase)
  const gridBeats: number[] = [];
  for (let k = Math.ceil((musicStart - 0.5 * spb - fixed.beatOffset) / spb); fixed.beatOffset + k * spb <= musicEnd + 0.25 * spb; k++) gridBeats.push(fixed.beatOffset + k * spb);
  const nearAttack = (t: number, tol: number) => {
    const i0 = Math.round((t - tol) / hopT), i1 = Math.round((t + tol) / hopT);
    let best = -1;
    for (let i = Math.max(1, i0); i <= Math.min(c.length - 2, i1); i++) if (c[i] >= c[i - 1] && c[i] >= c[i + 1] && (best < 0 || c[i] > c[best])) best = i;
    return best;
  };
  // the tracked tempo against the grid's: 8-beat windows of the tracked beats
  const trIbi = tracked.slice(1).map((t, i) => t - tracked[i]);
  const trBpm: number[] = [];
  for (let i = 0; i + 8 <= trIbi.length; i += 4) trBpm.push(60 / (trIbi.slice(i, i + 8).reduce((x, y) => x + y, 0) / 8));
  const gridErr = tracked.map((t) => {
    const k = Math.round((t - fixed.beatOffset) / spb);
    return Math.abs(t - (fixed.beatOffset + k * spb));
  });
  // a produced song keeps one tempo: the grid is right when the tracker's tempo stays within ±1.5 % of it
  // and most tracked beats lie on it (a tracker can lose its phase to off-beat accents; the grid cannot)
  const within = trBpm.filter((b) => Math.abs(b / fixed.bpm - 1) <= 0.015).length;
  const steady = trBpm.length > 0 && within >= 0.9 * trBpm.length && percentile(gridErr, 0.5) <= 0.06 * spb;
  const gridFitShare = trBpm.length ? within / trBpm.length : 0;
  const snapped = gridBeats.map((t) => {
    const a = nearAttack(t, 0.06 * spb);
    if (a < 0) return t;
    let lm = 0;
    for (let i = Math.max(0, a - Math.round(spb / hopT)); i < Math.min(c.length, a + Math.round(spb / hopT)); i++) lm = Math.max(lm, c[i]);
    if (c[a] < 0.2 * lm) return t;
    const den = c[a - 1] - 2 * c[a] + c[a + 1];
    return (a + (den < 0 ? (0.5 * (c[a - 1] - c[a + 1])) / den : 0)) * hopT;
  });
  let all = steady ? snapped : tracked;
  if (all.length < 4) all = fixed.beats.filter((t) => t >= musicStart - 0.5 * spb && t <= musicEnd);
  // bar phase: low-end attack + timbre change at each beat
  const BANDS = 12;
  const bandAt = (t0: number, t1: number) => {
    const v = new Float64Array(BANDS);
    let k = 0;
    for (let t = Math.max(0, Math.round(t0 / hopT)); t < Math.min(f.frames, Math.round(t1 / hopT)); t++, k++) for (let b = 0; b < BANDS; b++) v[b] += f.bands[t * BANDS + b];
    if (k) for (let b = 0; b < BANDS; b++) v[b] /= k;
    return v;
  };
  const cos = (a: ArrayLike<number>, b: ArrayLike<number>) => {
    let ab = 0, aa = 0, bb = 0;
    for (let i = 0; i < a.length; i++) (ab += a[i] * b[i]), (aa += a[i] * a[i]), (bb += b[i] * b[i]);
    return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
  };
  const peakNear = (arr: Float64Array, t: number) => {
    const ci = Math.round(t / hopT);
    let m = 0;
    for (let i = ci - 2; i <= ci + 2; i++) if (i >= 0 && i < arr.length) m = Math.max(m, arr[i]);
    return m;
  };
  const change = all.map((b, k) => (k === 0 ? 0 : 1 - cos(bandAt(all[k - 1], b), bandAt(b, all[k + 1] ?? b + spb))));
  const maxChange = Math.max(1e-9, ...change);
  const phaseScore = Array.from({ length: bpb }, (_, m) => {
    let s = 0, k = 0;
    for (let i = m; i < all.length; i += bpb, k++) s += peakNear(lo, all[i]) + change[i] / maxChange;
    return k ? s / k : 0;
  });
  const m0 = phaseScore.indexOf(Math.max(...phaseScore));
  const pickup = all.slice(0, m0).map(r3);
  const beats = all.slice(m0).map(r3);
  const downbeats = beats.filter((_, i) => i % bpb === 0);
  const bars = downbeats.map((t, i) => {
    const end = downbeats[i + 1] ?? (beats[(i + 1) * bpb] ?? Math.min(duration, t + bpb * spb));
    return { index: i, start: t, end: r3(end), bpm: r1((60 * bpb) / Math.max(1e-6, end - t)) };
  });
  const lastFull = bars.length && bars[bars.length - 1].end - bars[bars.length - 1].start < 0.75 * bpb * spb ? bars.length - 1 : bars.length;

  // tempo over the song (8-beat windows)
  const ibi = beats.slice(1).map((t, i) => t - beats[i]);
  const winBpm: number[] = [];
  for (let i = 0; i + 8 <= ibi.length; i += 4) winBpm.push(60 / (ibi.slice(i, i + 8).reduce((a, b) => a + b, 0) / 8));
  const medBpm = (a: number[]) => (a.length ? [...a].sort((p, q) => p - q)[a.length >> 1] : fixed.bpm);
  const tStart = medBpm(winBpm.slice(0, 4));
  const tEnd = medBpm(winBpm.slice(-4));
  const tMin = winBpm.length ? percentile(winBpm, 0.05) : fixed.bpm;
  const tMax = winBpm.length ? percentile(winBpm, 0.95) : fixed.bpm;
  const overall = beats.length > 1 ? (60 * (beats.length - 1)) / (beats[beats.length - 1] - beats[0]) : fixed.bpm;
  // the fixed grid against the real beats
  const fixedErr = beats.map((t) => {
    const k = Math.round((t - fixed.beatOffset) / spb);
    return Math.abs(t - (fixed.beatOffset + k * spb)) * 1000;
  });

  // ---- sections: bar self-similarity (chroma + timbre + loudness)
  const barFeat = bars.slice(0, Math.max(1, lastFull)).map((b) => {
    const i0 = Math.max(0, Math.round(b.start * ENV_FPS));
    const i1 = Math.max(i0 + 1, Math.min(F.n, Math.round(b.end * ENV_FPS)));
    const ch = new Float64Array(12);
    let e = 0;
    for (let i = i0; i < i1; i++) {
      for (let k = 0; k < 12; k++) ch[k] += F.chroma[i * 12 + k];
      e += Math.pow(10, F.db[i] / 10);
    }
    const s = Math.max(1e-12, Math.max(...ch));
    return { chroma: Array.from(ch, (v) => v / s), timbre: bandAt(b.start, b.end), db: 10 * Math.log10(Math.max(1e-12, e / (i1 - i0))) };
  });
  const nb = barFeat.length;
  const sim = (i: number, j: number) => 0.6 * cos(barFeat[i].chroma, barFeat[j].chroma) + 0.4 * cos(barFeat[i].timbre, barFeat[j].timbre) - Math.min(1, Math.abs(barFeat[i].db - barFeat[j].db) / 12) * 0.5;
  const K = 4;
  const novelty = new Float64Array(nb);
  for (let j = 2; j < nb - 1; j++) {
    let within = 0, across = 0, wn = 0, an = 0;
    for (let a = Math.max(0, j - K); a < j; a++)
      for (let b = j; b < Math.min(nb, j + K); b++) {
        across += sim(a, b);
        an++;
      }
    for (const [s0, s1] of [[Math.max(0, j - K), j], [j, Math.min(nb, j + K)]] as const)
      for (let a = s0; a < s1; a++)
        for (let b = a + 1; b < s1; b++) {
          within += sim(a, b);
          wn++;
        }
    novelty[j] = (wn ? within / wn : 0) - (an ? across / an : 0);
  }
  const nv = Array.from(novelty).filter((v, j) => j >= 2 && j < nb - 1);
  const nMean = nv.reduce((a, b) => a + b, 0) / Math.max(1, nv.length);
  const nSd = Math.sqrt(nv.reduce((a, b) => a + (b - nMean) ** 2, 0) / Math.max(1, nv.length)) || 1;
  const cand = Array.from(novelty, (v, j) => ({ v: v + (j % 4 === 0 ? 0.15 * nSd : 0) + (j % 8 === 0 ? 0.1 * nSd : 0), j }))
    .filter(({ v, j }) => j >= 2 && j < nb - 1 && v > nMean + 0.5 * nSd && v >= novelty[j - 1] && v >= (novelty[j + 1] ?? -Infinity))
    .sort((a, b) => b.v - a.v);
  const cuts = [0];
  for (const { j } of cand) if (cuts.every((q) => Math.abs(q - j) >= 4)) cuts.push(j);
  cuts.sort((a, b) => a - b);
  const loudest = Math.max(...barFeat.map((b) => b.db));
  const secs = cuts.map((j, i) => {
    const jEnd = i + 1 < cuts.length ? cuts[i + 1] : nb;
    const db = 10 * Math.log10(barFeat.slice(j, jEnd).reduce((a, b) => a + Math.pow(10, b.db / 10), 0) / Math.max(1, jEnd - j));
    return { j, jEnd, db };
  });
  // groups: sections whose bars are alike, bar by bar from their starts
  const secSim = (a: (typeof secs)[0], b: (typeof secs)[0]) => {
    const L = Math.min(a.jEnd - a.j, b.jEnd - b.j);
    let s = 0;
    for (let k = 0; k < L; k++) s += sim(a.j + k, b.j + k);
    return L ? s / L : 0;
  };
  // alike = clearly more alike than sections of this song usually are (a dense pop song is similar
  // everywhere): mean + 1 standard deviation of the pairs of sections of 4 bars or more, at least 0.9
  const pairs: number[] = [];
  const long = secs.filter((s) => s.jEnd - s.j >= 4);
  for (let i = 0; i < long.length; i++) for (let k = 0; k < i; k++) pairs.push(secSim(long[i], long[k]));
  const pm = pairs.reduce((a, b) => a + b, 0) / Math.max(1, pairs.length);
  const psd = Math.sqrt(pairs.reduce((a, b) => a + (b - pm) ** 2, 0) / Math.max(1, pairs.length));
  const alike = Math.max(0.9, pm + psd);
  const groupOf: string[] = [];
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let nextGroup = 0;
  secs.forEach((s, i) => {
    let g = '';
    let best = alike;
    for (let k = 0; k < i; k++) {
      const v = secSim(s, secs[k]);
      if (v > best && Math.abs(secs[k].db - s.db) < 4) {
        best = v;
        g = groupOf[k];
      }
    }
    groupOf.push(g || letters[nextGroup++ % 26]);
  });
  const sections = secs.map((s, i) => {
    const like = secs.map((_, k) => k).filter((k) => k !== i && groupOf[k] === groupOf[i]);
    return {
      index: i,
      bar: s.j,
      bars: s.jEnd - s.j,
      start: bars[s.j].start,
      end: i + 1 < secs.length ? bars[secs[i + 1].j].start : r3(musicEnd),
      energy: r1(s.db - loudest),
      group: groupOf[i],
      ...(like.length ? { like } : {}),
    };
  });

  // ---- stops: the level drops ≥ 9 dB under the local 80th percentile (±3 s), inside the music
  const R = Math.round(3 * ENV_FPS);
  const stops: MusicMap['stops'] = [];
  {
    const ref = new Float64Array(F.n);
    for (let i = 0; i < F.n; i += 3) {
      const v = percentile(F.db.subarray(Math.max(0, i - R), Math.min(F.n, i + R)), 0.8);
      for (let k = i; k < Math.min(F.n, i + 3); k++) ref[k] = v;
    }
    let i = first + 1;
    while (i < last) {
      if (ref[i] - F.db[i] >= 9) {
        let j = i;
        let depth = 0;
        while (j < last && ref[j] - F.db[j] >= 9) {
          depth = Math.max(depth, ref[j] - F.db[j]);
          j++;
        }
        const len = (j - i) / ENV_FPS;
        if (j - i >= 3 && j < last) stops.push({ start: r3(i / ENV_FPS), end: r3(j / ENV_FPS), depth: r1(depth), kind: (depth >= 13 && len >= 0.14) || len >= 0.3 ? 'stop' : 'gap' });
        i = j + 1;
      } else i++;
    }
  }

  // ---- impacts
  const bIndex = (t: number) => {
    if (!beats.length) return 0;
    if (t <= beats[0]) return r2((t - beats[0]) / spb);
    let k = 0;
    while (k + 1 < beats.length && beats[k + 1] <= t) k++;
    const nxt = beats[k + 1] ?? beats[k] + spb;
    return r2(k + (t - beats[k]) / (nxt - beats[k]));
  };
  const onDown = (t: number) => {
    const x = bIndex(t);
    const k = Math.round(x);
    return Math.abs(x - k) < 0.15 && k % bpb === 0;
  };
  const impacts: MusicMap['impacts'] = [];
  const add = (time: number, kind: MusicMap['impacts'][0]['kind'], strength: number) => impacts.push({ time: r3(time), kind, strength: r2(Math.max(0, Math.min(1, strength))), beat: bIndex(time), onDownbeat: onDown(time) });
  add(musicStart, 'first_sound', 1);
  // the low end coming in (drop) and dropping out (breakdown): 1 s before vs 0.5–1 s after
  {
    const mean = (a: Float64Array, i0: number, i1: number) => {
      let s = 0, k = 0;
      for (let i = Math.max(0, i0); i < Math.min(a.length, i1); i++, k++) s += Math.pow(10, a[i] / 10);
      return 10 * Math.log10(Math.max(1e-12, s / Math.max(1, k)));
    };
    const lowLoud = percentile(F.low.subarray(first, last), 0.9);
    const ups: Array<{ i: number; v: number }> = [];
    const downs: Array<{ i: number; v: number }> = [];
    for (let i = first + ENV_FPS; i < last - ENV_FPS; i++) {
      const before = mean(F.low, i - ENV_FPS, i);
      const after = mean(F.low, i, i + ENV_FPS / 2);
      const afterLong = mean(F.low, i, i + ENV_FPS);
      if (after - before >= 9 && after >= lowLoud - 6) ups.push({ i, v: after - before });
      if (afterLong - before <= -9 && before >= lowLoud - 8) downs.push({ i, v: before - afterLong });
    }
    const peaks = (xs: Array<{ i: number; v: number }>) => {
      const out: Array<{ i: number; v: number }> = [];
      for (const p of [...xs].sort((a, b) => b.v - a.v)) if (out.every((q) => Math.abs(q.i - p.i) > 2 * ENV_FPS)) out.push(p);
      return out;
    };
    // a drop lands on its attack: the beat nearest to where the low end rose
    const nearestBeat = (t: number) => {
      let best = t;
      for (const b of beats) if (Math.abs(b - t) < Math.abs(best - t) || best === t) if (Math.abs(b - t) < 0.12) best = b;
      return best;
    };
    for (const p of peaks(ups)) add(nearestBeat(p.i / ENV_FPS), 'drop', p.v / 20);
    for (const p of peaks(downs)) add(p.i / ENV_FPS, 'breakdown', p.v / 20);
  }
  for (const a of fixed.accents) add(a.time, 'hit', a.strength);
  for (const s of stops) if (s.kind === 'stop') add(s.end, 'return', Math.min(1, s.depth / 24));
  for (const s of sections.slice(1)) add(s.start, 'section', Math.min(1, 0.5 + Math.abs(s.energy) / 20));
  if (fixed.ending.lastHit) add(fixed.ending.lastHit.time, 'last_hit', 1);
  add(fixed.ending.silence ?? musicEnd, 'end', 1);
  impacts.sort((a, b) => a.time - b.time || a.kind.localeCompare(b.kind));

  // ---- envelope
  const gate = F.db;
  const onsetHi = percentile(F.flux, 0.995) || 1;
  const envelope: Envelope = {
    fps: ENV_FPS,
    frames: F.n,
    rms: envelopeOf(F.db, 0.11, gate),
    low: envelopeOf(F.low, 0.09, gate),
    mid: envelopeOf(F.mid, 0.09, gate),
    high: envelopeOf(F.high, 0.09, gate),
    onset: Array.from(F.flux, (v) => r3(Math.min(1, v / onsetHi))),
  };

  const map: MusicMap = {
    duration: r3(duration),
    tempo: { bpm: r2(overall), start: r1(tStart), end: r1(tEnd), min: r1(tMin), max: r1(tMax), drift: r1(((tMax - tMin) / overall) * 100), steady, gridFit: r2(gridFitShare), confidence: fixed.confidence },
    fixedGrid: { bpm: fixed.bpm, beatOffset: fixed.beatOffset, error: { median: Math.round(percentile(fixedErr, 0.5)), p90: Math.round(percentile(fixedErr, 0.9)), max: Math.round(Math.max(0, ...fixedErr)) } },
    beatsPerBar: bpb,
    beats,
    pickup,
    downbeats,
    bars,
    sections,
    stops,
    impacts,
    music: { start: r3(musicStart), end: r3(musicEnd), silence: fixed.ending.silence },
  };
  return { map, envelope };
}

// ---------------------------------------------------------------------------- the song with clicks
/** Write the song with clicks on its beats (1 kHz) and bar lines (1.6 kHz) mixed in: a WAV to listen to. */
export async function writeClickTrack(song: string, map: MusicMap, out: string, tmp: string): Promise<void> {
  const R = 44100;
  const n = Math.ceil((map.duration + 1) * R);
  const pcm = new Int16Array(n);
  map.beats.forEach((t, i) => {
    const f = i % map.beatsPerBar === 0 ? 1600 : 1000;
    const s0 = Math.round(t * R);
    for (let k = 0; k < 0.04 * R && s0 + k < n; k++) pcm[s0 + k] = Math.round(0.5 * 32767 * Math.exp(-k / (0.008 * R)) * Math.sin((2 * Math.PI * f * k) / R));
  });
  const hdr = Buffer.alloc(44);
  hdr.write('RIFF', 0);
  hdr.writeUInt32LE(36 + n * 2, 4);
  hdr.write('WAVEfmt ', 8);
  hdr.writeUInt32LE(16, 16);
  hdr.writeUInt16LE(1, 20);
  hdr.writeUInt16LE(1, 22);
  hdr.writeUInt32LE(R, 24);
  hdr.writeUInt32LE(R * 2, 28);
  hdr.writeUInt16LE(2, 32);
  hdr.writeUInt16LE(16, 34);
  hdr.write('data', 36);
  hdr.writeUInt32LE(n * 2, 40);
  fs.writeFileSync(tmp, Buffer.concat([hdr, Buffer.from(pcm.buffer)]));
  await new Promise<void>((resolve, reject) => {
    const p = spawn(FFMPEG, ['-v', 'error', '-y', '-nostdin', '-i', song, '-i', tmp, '-filter_complex', '[0:a]volume=-4dB[a];[a][1:a]amix=inputs=2:normalize=0:duration=first', '-ar', '44100', out], { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg could not write ${out}: ${err.trim().slice(0, 300)}`))));
  });
}
