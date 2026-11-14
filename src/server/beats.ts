// Beats, bars, sections and accents of a piece of music (ave beats): what a project needs to cut on the
// music — "bpm", "beatOffset" (the first downbeat) and markers for its sections and hits. Offline and
// deterministic (the same file gives the same numbers): the sound is decoded by ffmpeg and analysed here.
//   onsets: spectral flux of a short-time Fourier transform (1024 / hop 256 at 22.05 kHz, centered frames)
//   tempo: autocorrelation of the onsets with a prior around 120 BPM, then the period and phase of a fixed
//          grid that best fit the onsets over the whole piece (ave's beat grid is fixed: "bpm" + "beatOffset")
//   bars: which of the four beat phases has the most low-end attack and harmonic change (a 4/4 guess)
//   sections: bar lines where loudness and timbre change most between the bars before and after
//   accents: the strongest attacks
//   ending: the last strong hit (a loud attack: the level jumps ≥ 3 dB to near the loudest parts) and its
//           tail — where the sound starts to fall, where it is 20 dB down and where it is silent
import { spawn } from 'node:child_process';
import { FFMPEG } from './ffmpeg.ts';

export const BEAT_RATE = 22050;
const N = 1024;
const HOP = 256;
/** hop of the onset features (samples at BEAT_RATE) */
export const BEAT_HOP = HOP;

export interface BeatAnalysis {
  duration: number;
  bpm: number;
  /** 0..1: how well the onsets follow the grid */
  confidence: number;
  /** the first downbeat (seconds): "beatOffset" */
  beatOffset: number;
  beatsPerBar: 4;
  beats: number[];
  downbeats: number[];
  sections: Array<{ bar: number; start: number; end: number; loudness: number; change: number }>;
  accents: Array<{ time: number; beat: number; offBeat: number; bar: number; strength: number }>;
  /** how the music ends (seconds in the file) */
  ending: {
    /** the last loud attack (null: none found) and its level (dBFS, 0.2 s RMS) */
    lastHit: { time: number; beat: number; offBeat: number; bar: number; level: number } | null;
    /** the sound holds within 3 dB of that level until here, then falls */
    decay: number;
    /** from here on it stays 20 dB or more under that level (null: not in this file) */
    quiet: number | null;
    /** from here on it is silent: 50 dB under that level, or under -60 dBFS (null: sound to the end of the file) */
    silence: number | null;
  };
  /** fields for the project file */
  project: { bpm: number; beatOffset: number; markers: Record<string, string | number> };
}

/** The sound of a file, mono at 22.05 kHz. */
export function decodeMono(file: string): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-v', 'error', '-nostdin', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', String(BEAT_RATE), '-f', 'f32le', 'pipe:1'], { windowsHide: true });
    const chunks: Buffer[] = [];
    let err = '';
    p.stdout.on('data', (c: Buffer) => chunks.push(c));
    p.stderr.on('data', (c) => (err += c));
    p.on('error', reject);
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(`could not read the sound of ${file}: ${err.trim().slice(0, 300) || `ffmpeg exit ${code}`}`));
      const b = Buffer.concat(chunks);
      const out = new Float32Array(Math.floor(b.length / 4));
      for (let i = 0; i < out.length; i++) out[i] = b.readFloatLE(i * 4);
      resolve(out);
    });
  });
}

/** In-place radix-2 FFT. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    const wr = Math.cos(a);
    const wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const xr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const xi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - xr;
        im[i + k + len / 2] = im[i + k] - xi;
        re[i + k] += xr;
        im[i + k] += xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

const BANDS = 12;

/** Per frame: spectral flux (all, low end), energy, a band vector (timbre). */
export function features(x: Float32Array) {
  const frames = Math.max(1, Math.floor(x.length / HOP));
  const win = new Float64Array(N).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const bins = N / 2;
  const lowBins = Math.max(2, Math.round((180 / BEAT_RATE) * N));
  // band edges, log-spaced 60 Hz … 8 kHz
  const edges = Array.from({ length: BANDS + 1 }, (_, i) => Math.max(1, Math.round(((60 * Math.pow(8000 / 60, i / BANDS)) / BEAT_RATE) * N)));
  const flux = new Float64Array(frames);
  const low = new Float64Array(frames);
  const energy = new Float64Array(frames);
  const bands = new Float64Array(frames * BANDS);
  let prev = new Float64Array(bins);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let t = 0; t < frames; t++) {
    const c = t * HOP; // centered: the window covers c − N/2 … c + N/2
    let e = 0;
    for (let i = 0; i < N; i++) {
      const s = c - N / 2 + i;
      const v = s >= 0 && s < x.length ? x[s] : 0;
      re[i] = v * win[i];
      im[i] = 0;
      e += v * v;
    }
    energy[t] = e / N;
    fft(re, im);
    const cur = new Float64Array(bins);
    let f = 0;
    let fl = 0;
    for (let k = 1; k < bins; k++) {
      const m = Math.log1p(100 * Math.hypot(re[k], im[k]));
      cur[k] = m;
      const d = m - prev[k];
      if (d > 0) {
        f += d;
        if (k < lowBins) fl += d;
      }
    }
    for (let b = 0; b < BANDS; b++) {
      let s = 0;
      for (let k = edges[b]; k < Math.max(edges[b] + 1, edges[b + 1]); k++) s += cur[k] ?? 0;
      bands[t * BANDS + b] = s / Math.max(1, edges[b + 1] - edges[b]);
    }
    flux[t] = f;
    low[t] = fl;
    prev = cur;
  }
  return { frames, flux, low, energy, bands };
}

/** x − its centered moving average (2w + 1 frames), half-wave rectified, scaled to a maximum of 1. */
export function detrend(x: Float64Array, w: number): Float64Array {
  const pre = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) pre[i + 1] = pre[i] + x[i];
  const out = new Float64Array(x.length);
  let max = 0;
  for (let i = 0; i < x.length; i++) {
    const lo = Math.max(0, i - w);
    const hi = Math.min(x.length, i + w + 1);
    const v = Math.max(0, x[i] - (pre[hi] - pre[lo]) / (hi - lo));
    out[i] = v;
    if (v > max) max = v;
  }
  if (max > 0) for (let i = 0; i < out.length; i++) out[i] /= max;
  return out;
}

const at = (o: Float64Array, t: number, w = 2) => {
  const c = Math.round(t);
  let m = 0;
  for (let i = c - w; i <= c + w; i++) if (i >= 0 && i < o.length && o[i] > m) m = o[i];
  return m;
};

export interface BeatOptions {
  /** how many accents to list (default 5) */
  accents?: number;
}

export function analyzeBeats(x: Float32Array, opts: BeatOptions = {}): BeatAnalysis {
  const accentCount = Math.max(1, Math.round(opts.accents ?? 5));
  const duration = x.length / BEAT_RATE;
  const hopT = HOP / BEAT_RATE;
  const f = features(x);
  const o = detrend(f.flux, 8);
  const lo = detrend(f.low, 8);
  // the beat is carried by the low end (kick, bass): onsets weighted towards it, so off-beat hats do not win the phase
  const c = new Float64Array(f.frames);
  for (let i = 0; i < c.length; i++) c[i] = (o[i] + 2 * lo[i]) / 3;
  const n = f.frames;
  // ---- tempo: autocorrelation with a prior (log-normal around 120 BPM, one octave wide)
  const lagOf = (bpm: number) => 60 / bpm / hopT;
  let best = { lag: lagOf(120), score: -1 };
  for (let lag = Math.floor(lagOf(200)); lag <= Math.ceil(lagOf(60)) && lag < n / 2; lag++) {
    let r = 0;
    for (let t = 0; t + lag < n; t++) r += o[t] * o[t + lag];
    r /= n - lag;
    const bpm = 60 / (lag * hopT);
    const s = r * Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120), 2));
    if (s > best.score) best = { lag, score: s };
  }
  // ---- the fixed grid (period, phase) that fits the onsets best
  let grid = { period: best.lag, phase: 0, score: -1 };
  for (let p = best.lag - 1.5; p <= best.lag + 1.5; p += 0.01) {
    for (let ph = 0; ph < p; ph += 0.5) {
      let s = 0;
      let k = 0;
      for (let t = ph; t < n; t += p, k++) s += at(c, t);
      s /= Math.max(1, k);
      if (s > grid.score) grid = { period: p, phase: ph, score: s };
    }
  }
  // refine: the attack nearest every grid beat (sub-frame, parabolic), then a weighted straight line through them
  for (let pass = 0; pass < 3; pass++) {
    let sw = 0, sk = 0, st = 0, skk = 0, skt = 0;
    let k = 0;
    for (let t = grid.phase; t < n - 1; t += grid.period, k++) {
      let m = Math.round(t);
      for (let i = Math.round(t) - 3; i <= Math.round(t) + 3; i++) if (i > 0 && i < n - 1 && c[i] > c[m]) m = i;
      if (m <= 0 || m >= n - 1 || c[m] < 0.15) continue;
      const den = c[m - 1] - 2 * c[m] + c[m + 1];
      const tm = m + (den < 0 ? (0.5 * (c[m - 1] - c[m + 1])) / den : 0);
      const w = c[m];
      sw += w; sk += w * k; st += w * tm; skk += w * k * k; skt += w * k * tm;
    }
    const d = sw * skk - sk * sk;
    if (sw <= 0 || Math.abs(d) < 1e-9) break;
    const period = (sw * skt - sk * st) / d;
    const phase = (st - period * sk) / sw;
    if (!(period > 0)) break;
    grid = { period, phase: ((phase % period) + period) % period, score: grid.score };
  }
  const mean = c.reduce((a, b) => a + b, 0) / Math.max(1, n);
  // how periodic the attacks are at the beat (normalized autocorrelation at one period; speech and free-time music are low)
  const L = Math.round(grid.period);
  let r0 = 0;
  let rL = 0;
  for (let t = 0; t + L < n; t++) (r0 += (c[t] - mean) ** 2), (rL += (c[t] - mean) * (c[t + L] - mean));
  const confidence = Math.max(0, Math.min(1, (rL / Math.max(1e-9, r0) - 0.02) / 0.25));
  const beatT = grid.period * hopT;
  const beats: number[] = [];
  // a phase just under a period is a beat just before 0: the grid starts there (a first beat at ~0 s)
  const first = grid.phase > grid.period * 0.85 ? grid.phase - grid.period : grid.phase;
  for (let t = first; t * hopT < duration; t += grid.period) beats.push(Math.max(0, t * hopT));
  // ---- bars: the beat phase (of 4) with the most low-end attack and harmonic change
  const bandAt = (t0: number, t1: number) => {
    const v = new Float64Array(BANDS);
    let c = 0;
    for (let t = Math.max(0, Math.round(t0 / hopT)); t < Math.min(n, Math.round(t1 / hopT)); t++, c++) for (let b = 0; b < BANDS; b++) v[b] += f.bands[t * BANDS + b];
    if (c) for (let b = 0; b < BANDS; b++) v[b] /= c;
    return v;
  };
  const dist = (a: Float64Array, b: Float64Array) => {
    let ab = 0;
    let aa = 0;
    let bb = 0;
    for (let i = 0; i < BANDS; i++) (ab += a[i] * b[i]), (aa += a[i] * a[i]), (bb += b[i] * b[i]);
    return aa && bb ? 1 - ab / Math.sqrt(aa * bb) : 0;
  };
  const change = beats.map((b, k) => (k === 0 ? 0 : dist(bandAt(beats[k - 1], b), bandAt(b, b + beatT))));
  const maxChange = Math.max(1e-9, ...change);
  const phaseScore = [0, 1, 2, 3].map((m) => {
    let s = 0;
    let c = 0;
    for (let k = m; k < beats.length; k += 4, c++) s += at(lo, beats[k] / hopT) + change[k] / maxChange;
    return c ? s / c : 0;
  });
  const m0 = phaseScore.indexOf(Math.max(...phaseScore));
  const beatOffset = beats[m0] ?? 0;
  const downbeats = beats.filter((_, k) => k >= m0 && (k - m0) % 4 === 0);
  // ---- sections: bar lines where the four bars before and after differ most (loudness, timbre)
  const barT = beatT * 4;
  const bars = downbeats.map((t) => {
    let e = 0;
    let c = 0;
    for (let i = Math.round(t / hopT); i < Math.min(n, Math.round((t + barT) / hopT)); i++, c++) e += f.energy[i];
    return { t, db: 10 * Math.log10(Math.max(1e-10, c ? e / c : 0)), v: bandAt(t, t + barT) };
  });
  const W = 4;
  const novelty = bars.map((_, j) => {
    if (j < 2 || j > bars.length - 2) return 0;
    const before = bars.slice(Math.max(0, j - W), j);
    const after = bars.slice(j, j + W);
    const md = (xs: typeof bars) => xs.reduce((a, b) => a + b.db, 0) / xs.length;
    const mv = (xs: typeof bars) => {
      const v = new Float64Array(BANDS);
      for (const x of xs) for (let b = 0; b < BANDS; b++) v[b] += x.v[b] / xs.length;
      return v;
    };
    return Math.abs(md(after) - md(before)) / 6 + 4 * dist(mv(before), mv(after));
  });
  const cut = [0];
  const order = novelty.map((v, j) => ({ v: v * (j % 4 === 0 ? 1.15 : 1), j })).sort((a, b) => b.v - a.v);
  for (const { v, j } of order) if (v > 0.35 && cut.every((c) => Math.abs(c - j) >= 4)) cut.push(j);
  cut.sort((a, b) => a - b);
  const sections = cut.map((j, i) => {
    const end = i + 1 < cut.length ? bars[cut[i + 1]].t : duration;
    const span = bars.slice(j, i + 1 < cut.length ? cut[i + 1] : bars.length);
    return { bar: j, start: round3(bars[j]?.t ?? 0), end: round3(end), loudness: round1(span.reduce((a, b) => a + b.db, 0) / Math.max(1, span.length)), change: round2(novelty[j] ?? 0) };
  });
  // ---- accents: the strongest attacks (raw flux peaks, at least a second apart)
  const peaks: Array<{ t: number; s: number }> = [];
  for (let t = 2; t < n - 2; t++) if (f.flux[t] > 0 && f.flux[t] >= f.flux[t - 1] && f.flux[t] >= f.flux[t + 1] && f.flux[t] >= f.flux[t - 2] && f.flux[t] >= f.flux[t + 2]) peaks.push({ t, s: f.flux[t] * (1 + lo[t]) });
  peaks.sort((a, b) => b.s - a.s);
  const picked: typeof peaks = [];
  for (const p of peaks) {
    if (picked.length >= accentCount) break;
    if (picked.every((q) => Math.abs(q.t - p.t) * hopT >= 1)) picked.push(p);
  }
  const top = picked[0]?.s || 1;
  const accents = picked.map((p) => {
    const time = p.t * hopT;
    const beat = Math.round((time - beatOffset) / beatT);
    return { time: round3(time), beat, offBeat: round3(time - (beatOffset + beat * beatT)), bar: Math.floor(beat / 4), strength: round2(p.s / top) };
  });
  // ---- the ending: the level in 0.2 s windows (dBFS RMS)
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + f.energy[i];
  const dbOver = (a: number, b: number) => {
    const i0 = Math.max(0, Math.min(n, a));
    const i1 = Math.max(i0 + 1, Math.min(n, b));
    return 10 * Math.log10(Math.max(1e-12, (prefix[i1] - prefix[i0]) / (i1 - i0)));
  };
  const half = Math.max(1, Math.round(0.1 / hopT));
  const env = Float64Array.from({ length: n }, (_, t) => dbOver(t - half, t + half + 1));
  const sounding = [...env].filter((v) => v > -70).sort((a, b) => a - b);
  const loud = sounding.length ? sounding[Math.floor(0.9 * (sounding.length - 1))] : -70;
  // the last attack where the level jumps ≥ 3 dB to within 6 dB of the loud parts; attacks less than
  // 0.35 s apart are one hit (its echoes and doubled transients): its first attack with (nearly) the
  // biggest jump
  const hits: Array<{ t: number; rise: number }> = [];
  for (const t of peaks.map((p) => p.t).sort((a, b) => a - b)) {
    const after = dbOver(t, t + Math.round(0.15 / hopT));
    const rise = after - dbOver(t - Math.round(0.35 / hopT), t - Math.round(0.05 / hopT));
    if (rise >= 3 && after >= loud - 6) hits.push({ t, rise });
  }
  let k0 = hits.length - 1;
  while (k0 > 0 && (hits[k0].t - hits[k0 - 1].t) * hopT < 0.35) k0--;
  const lastCluster = hits.slice(Math.max(0, k0));
  const maxRise = Math.max(...lastCluster.map((h) => h.rise));
  const hitFrame = lastCluster.find((h) => h.rise >= maxRise - 2)?.t ?? -1;
  let level0 = loud;
  let from = 0;
  if (hitFrame >= 0) {
    level0 = -Infinity;
    for (let t = hitFrame; t < Math.min(n, hitFrame + Math.round(0.3 / hopT)); t++) level0 = Math.max(level0, env[t]);
    from = hitFrame;
  }
  let decayFrame = from;
  for (let t = from; t < n; t++) if (env[t] >= level0 - 3) decayFrame = t;
  const sufMax = new Float64Array(n + 1).fill(-Infinity);
  for (let t = n - 1; t >= 0; t--) sufMax[t] = Math.max(sufMax[t + 1], env[t]);
  const firstBelow = (lim: number) => {
    for (let t = decayFrame; t < n; t++) if (sufMax[t] < lim) return round3(t * hopT);
    return null;
  };
  const ending: BeatAnalysis['ending'] = {
    lastHit:
      hitFrame >= 0
        ? (() => {
            const time = hitFrame * hopT;
            const beat = Math.round((time - beatOffset) / beatT);
            return { time: round3(time), beat, offBeat: round3(time - (beatOffset + beat * beatT)), bar: Math.floor(beat / 4), level: round1(level0) };
          })()
        : null,
    decay: round3(decayFrame * hopT),
    quiet: firstBelow(level0 - 20),
    silence: firstBelow(Math.max(level0 - 50, -60)),
  };
  // ---- for the project
  const bpmRaw = 60 / beatT;
  const bpm = Math.abs(bpmRaw - Math.round(bpmRaw)) < 0.15 ? Math.round(bpmRaw) : round2(bpmRaw);
  const markers: Record<string, string | number> = {};
  sections.slice(1).forEach((s, i) => (markers[`section${i + 2}`] = `${s.bar}bar`));
  if (accents[0]) markers.hit = Math.abs(accents[0].offBeat) <= 0.05 ? `${accents[0].beat}b` : accents[0].time;
  const last = ending.lastHit;
  if (last) markers.lastHit =Math.abs(last.offBeat) <= 0.05 ? `${last.beat}b` : last.time;
  return {
    duration: round3(duration),
    bpm,
    confidence: round2(confidence),
    beatOffset: round3(beatOffset),
    beatsPerBar: 4,
    beats: beats.map(round3),
    downbeats: downbeats.map(round3),
    sections,
    accents,
    ending,
    project: { bpm, beatOffset: round3(beatOffset), markers },
  };
}

function round1(v: number) {
  return Math.round(v * 10) / 10;
}
function round2(v: number) {
  return Math.round(v * 100) / 100;
}
function round3(v: number) {
  return Math.round(v * 1000) / 1000;
}
