// Log-frequency STFT power spectrogram (20 Hz–20 kHz) and audio review analysis for
// `ave audio --spectrogram`: onset spikes, missing onsets near clip/marker timestamps,
// autocorrelation loop periods, clipping/silent intervals, and stereo L/R pan track.
// Pure MIT clean-room TypeScript with zero external dependencies.

export interface SpectrogramEvent {
  /** Timeline time in seconds */
  time: number;
  label: string;
  kind: 'clip' | 'marker';
}

export interface OnsetEvent {
  time: number;
  /** Normalized spectral-flux strength above local baseline */
  strength: number;
  /** Frame RMS level in dBFS */
  db: number;
}

export interface MissingOnset {
  time: number;
  label: string;
  kind: 'clip' | 'marker';
  nearestOnsetSec: number | null;
  nearestDeltaSec: number | null;
}

export interface LoopPeriod {
  periodSec: number;
  /** Normalized autocorrelation peak in [0, 1] */
  confidence: number;
  /** Equivalent tempo (60 / periodSec) */
  bpm: number;
  /** Suggested timeline tick positions (seconds) aligned to the strongest anchor */
  ticks: number[];
}

export interface ClippingInterval {
  start: number;
  end: number;
  duration: number;
  peakDb: number;
  clippedSamples: number;
}

export interface SilentInterval {
  start: number;
  end: number;
  duration: number;
  rmsDb: number;
}

export interface PanSummary {
  /** Weighted mean pan in [-1 (left), +1 (right)] */
  mean: number;
  min: number;
  max: number;
  bias: 'left' | 'center' | 'right';
}

export interface SpectrogramOptions {
  sampleRate?: number;
  channels?: 1 | 2;
  /** Power-of-two FFT window size (default 2048) */
  fftSize?: number;
  /** Hop size in samples (default 512, auto-widened if frames would exceed maxFrames) */
  hopSize?: number;
  /** Maximum STFT time frames to keep memory bounded on long files (default 2400) */
  maxFrames?: number;
  /** Number of log-spaced frequency bins between minFreq and maxFreq (default 128) */
  freqBins?: number;
  minFreq?: number;
  maxFreq?: number;
  dbFloor?: number;
  /** Start timestamp of samples[0] on the project timeline (seconds) */
  startTime?: number;
  /** Expected clip starts / markers to check for missing onsets */
  events?: SpectrogramEvent[];
  /** Allowed timing window around an expected event to match a detected onset (default 0.08 s) */
  onsetToleranceSec?: number;
  /** Silence threshold in dBFS (default -60) */
  silenceThresholdDb?: number;
  /** Minimum contiguous silence duration to report (default 0.25 s) */
  minSilenceSec?: number;
  /** Linear sample magnitude considered clipped (default 0.999) */
  clipThreshold?: number;
  /** Minimum autocorrelation loop period in seconds (default 0.4) */
  minLoopPeriodSec?: number;
  /** Maximum autocorrelation loop period in seconds (default 16) */
  maxLoopPeriodSec?: number;
  /** Autocorrelation threshold for loop detection (default 0.45) */
  loopConfidenceThreshold?: number;
}

export interface SpectrogramAnalysis {
  sampleRate: number;
  channels: 1 | 2;
  fftSize: number;
  hopSize: number;
  startTime: number;
  duration: number;
  minFreq: number;
  maxFreq: number;
  dbFloor: number;
  timeFrames: number;
  freqBins: number;
  /** Frame center timestamps in seconds (length = timeFrames) */
  times: Float32Array;
  /** Log-spaced bin center frequencies in Hz (length = freqBins) */
  freqs: Float32Array;
  /** Log-frequency power spectrogram in dBFS, row-major [t * freqBins + b] */
  powerDb: Float32Array;
  /** Per-frame RMS level in dBFS (length = timeFrames) */
  rmsDb: Float32Array;
  /** Half-wave rectified spectral flux novelty curve (length = timeFrames) */
  flux: Float32Array;
  /** Per-frame L/R stereo pan offset in [-1, +1] (length = timeFrames) */
  panTrack: Float32Array;
  pan: PanSummary;
  events: SpectrogramEvent[];
  onsets: OnsetEvent[];
  missingOnsets: MissingOnset[];
  loopPeriods: LoopPeriod[];
  clippingIntervals: ClippingInterval[];
  silentIntervals: SilentInterval[];
}

export interface SpectrogramSummary {
  sampleRate: number;
  duration: number;
  startTime: number;
  freqRangeHz: [number, number];
  timeFrames: number;
  freqBins: number;
  onsetCount: number;
  onsets: OnsetEvent[];
  missingOnsets: MissingOnset[];
  loopPeriods: LoopPeriod[];
  clippingIntervals: ClippingInterval[];
  silentIntervals: SilentInterval[];
  pan: PanSummary;
}

const EPS = 1e-12;

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/** Iterative in-place radix-2 Cooley-Tukey FFT. Length must be a power of 2. */
export function fftRadix2(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (n <= 1) return;
  if ((n & (n - 1)) !== 0) throw new Error(`fftRadix2 length must be a power of 2, got ${n}`);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const theta = (-2 * Math.PI) / size;
    const wStepRe = Math.cos(theta);
    const wStepIm = Math.sin(theta);
    for (let start = 0; start < n; start += size) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k++) {
        const even = start + k;
        const odd = even + half;
        const oRe = re[odd] * wRe - im[odd] * wIm;
        const oIm = re[odd] * wIm + im[odd] * wRe;
        re[odd] = re[even] - oRe;
        im[odd] = im[even] - oIm;
        re[even] += oRe;
        im[even] += oIm;
        const nextRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextRe;
      }
    }
  }
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

function madOf(values: number[], med: number): number {
  if (values.length === 0) return 0;
  const dev = values.map((v) => Math.abs(v - med));
  return medianOf(dev);
}

/** Detect clipping intervals where |sample| >= clipThreshold on either channel. */
function detectClippingIntervals(
  samples: Float32Array,
  channels: 1 | 2,
  sampleRate: number,
  startTime: number,
  clipThreshold: number,
): ClippingInterval[] {
  const totalFrames = Math.floor(samples.length / channels);
  if (totalFrames === 0) return [];
  const mergeGapFrames = Math.round(0.05 * sampleRate);
  const out: ClippingInterval[] = [];
  let inRun = false;
  let runStart = 0;
  let lastClip = 0;
  let peak = 0;
  let count = 0;

  for (let i = 0; i < totalFrames; i++) {
    let mag: number;
    if (channels === 2) {
      mag = Math.max(Math.abs(samples[i * 2]), Math.abs(samples[i * 2 + 1]));
    } else {
      mag = Math.abs(samples[i]);
    }
    if (mag >= clipThreshold) {
      if (!inRun) {
        inRun = true;
        runStart = i;
        peak = mag;
        count = 1;
      } else {
        if (mag > peak) peak = mag;
        count++;
      }
      lastClip = i;
    } else if (inRun && i - lastClip > mergeGapFrames) {
      const s = startTime + runStart / sampleRate;
      const e = startTime + (lastClip + 1) / sampleRate;
      out.push({
        start: round3(s),
        end: round3(e),
        duration: round3(Math.max(1 / sampleRate, e - s)),
        peakDb: round2(20 * Math.log10(Math.max(peak, EPS))),
        clippedSamples: count,
      });
      inRun = false;
    }
  }
  if (inRun) {
    const s = startTime + runStart / sampleRate;
    const e = startTime + (lastClip + 1) / sampleRate;
    out.push({
      start: round3(s),
      end: round3(e),
      duration: round3(Math.max(1 / sampleRate, e - s)),
      peakDb: round2(20 * Math.log10(Math.max(peak, EPS))),
      clippedSamples: count,
    });
  }
  return out;
}

/** Detect contiguous silent intervals below silenceThresholdDb lasting >= minSilenceSec. */
function detectSilentIntervals(
  samples: Float32Array,
  channels: 1 | 2,
  sampleRate: number,
  startTime: number,
  silenceThresholdDb: number,
  minSilenceSec: number,
): SilentInterval[] {
  const totalFrames = Math.floor(samples.length / channels);
  if (totalFrames === 0) return [];
  const win = Math.max(1, Math.round(0.02 * sampleRate)); // 20 ms step
  const numWins = Math.ceil(totalFrames / win);
  const thrLinSq = Math.pow(10, silenceThresholdDb / 10);
  const out: SilentInterval[] = [];
  let inSilent = false;
  let sStart = 0;
  let powerSum = 0;
  let winCount = 0;

  const flush = (endWin: number) => {
    const s = startTime + (sStart * win) / sampleRate;
    const e = startTime + Math.min(totalFrames, endWin * win) / sampleRate;
    const dur = e - s;
    if (dur >= minSilenceSec) {
      const meanP = winCount > 0 ? powerSum / winCount : 0;
      const rmsDb = meanP > EPS ? 10 * Math.log10(meanP) : -120;
      out.push({ start: round3(s), end: round3(e), duration: round3(dur), rmsDb: round2(rmsDb) });
    }
  };

  for (let w = 0; w < numWins; w++) {
    const a = w * win;
    const b = Math.min(totalFrames, a + win);
    let p = 0;
    if (channels === 2) {
      for (let i = a; i < b; i++) {
        const l = samples[i * 2];
        const r = samples[i * 2 + 1];
        p += 0.5 * (l * l + r * r);
      }
    } else {
      for (let i = a; i < b; i++) {
        const v = samples[i];
        p += v * v;
      }
    }
    p /= Math.max(1, b - a);
    if (p <= thrLinSq) {
      if (!inSilent) {
        inSilent = true;
        sStart = w;
        powerSum = p;
        winCount = 1;
      } else {
        powerSum += p;
        winCount++;
      }
    } else if (inSilent) {
      flush(w);
      inSilent = false;
    }
  }
  if (inSilent) flush(numWins);
  return out;
}

/** Detect onset spikes from spectral flux + RMS level using local median/MAD adaptive thresholding. */
function detectOnsets(
  flux: Float32Array,
  rmsDb: Float32Array,
  times: Float32Array,
  frameRate: number,
  silenceThresholdDb: number,
): OnsetEvent[] {
  const n = flux.length;
  if (n === 0) return [];
  const halfWin = Math.max(4, Math.round(0.35 * frameRate));
  const minGapFrames = Math.max(2, Math.round(0.055 * frameRate));
  const minAbsFlux = 1.8; // dB average positive rise across log bins
  const out: OnsetEvent[] = [];
  let lastIdx = -minGapFrames - 1;

  for (let t = 0; t < n; t++) {
    if (rmsDb[t] < silenceThresholdDb + 5) continue;
    const v = flux[t];
    if (v < minAbsFlux) continue;
    // local peak check over ±2 frames
    let isPeak = true;
    for (let d = -2; d <= 2; d++) {
      if (d === 0) continue;
      const k = t + d;
      if (k >= 0 && k < n && flux[k] > v) {
        isPeak = false;
        break;
      }
    }
    if (!isPeak) continue;
    // local median + 1.4826 * MAD over window
    const lo = Math.max(0, t - halfWin);
    const hi = Math.min(n - 1, t + halfWin);
    const neighborhood: number[] = [];
    for (let k = lo; k <= hi; k++) neighborhood.push(flux[k]);
    const med = medianOf(neighborhood);
    const sigma = 1.4826 * madOf(neighborhood, med);
    const threshold = med + Math.max(minAbsFlux, 3.2 * sigma);
    if (v < threshold) continue;
    if (t - lastIdx < minGapFrames) {
      // keep the stronger of two very close peaks
      if (out.length > 0 && v > out[out.length - 1].strength * Math.max(1, sigma) + med) {
        out[out.length - 1] = {
          time: round3(times[t]),
          strength: round2((v - med) / Math.max(sigma, 0.5)),
          db: round2(rmsDb[t]),
        };
        lastIdx = t;
      }
      continue;
    }
    out.push({
      time: round3(times[t]),
      strength: round2((v - med) / Math.max(sigma, 0.5)),
      db: round2(rmsDb[t]),
    });
    lastIdx = t;
  }
  return out;
}

/** Detect periodic loops via normalized autocorrelation of the onset novelty envelope. */
function detectLoopPeriods(
  flux: Float32Array,
  rmsDb: Float32Array,
  times: Float32Array,
  frameRate: number,
  startTime: number,
  duration: number,
  minPeriodSec: number,
  maxPeriodSec: number,
  confidenceThreshold: number,
  onsets: OnsetEvent[],
): LoopPeriod[] {
  const n = flux.length;
  if (n < 16 || duration < minPeriodSec * 1.6) return [];

  // Combine spectral flux and positive energy changes into an envelope for robust periodicity
  const env = new Float64Array(n);
  let mean = 0;
  for (let t = 0; t < n; t++) {
    const prevRms = t > 0 ? rmsDb[t - 1] : rmsDb[t];
    const rise = Math.max(0, rmsDb[t] - prevRms);
    env[t] = flux[t] + 0.5 * rise;
    mean += env[t];
  }
  mean /= n;
  let totalVar = 0;
  for (let t = 0; t < n; t++) {
    env[t] -= mean;
    totalVar += env[t] * env[t];
  }
  if (totalVar < 1e-6) return [];

  const minLag = Math.max(4, Math.round(minPeriodSec * frameRate));
  const maxLag = Math.min(Math.floor(n * 0.55), Math.round(maxPeriodSec * frameRate));
  if (maxLag <= minLag) return [];

  const corr = new Float64Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    const len = n - lag;
    if (len < Math.max(4, Math.floor(lag * 0.65))) break;
    let dot = 0;
    let e1 = 0;
    let e2 = 0;
    for (let t = 0; t < len; t++) {
      const a = env[t];
      const b = env[t + lag];
      dot += a * b;
      e1 += a * a;
      e2 += b * b;
    }
    const denom = Math.sqrt(e1 * e2);
    corr[lag] = denom > EPS ? dot / denom : 0;
  }

  // Pick local maxima above threshold
  const rawPeaks: Array<{ lag: number; val: number }> = [];
  const peakRadius = Math.max(2, Math.round(0.06 * frameRate));
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    const v = corr[lag];
    if (v < confidenceThreshold) continue;
    let best = true;
    for (let d = -peakRadius; d <= peakRadius; d++) {
      if (d === 0) continue;
      const k = lag + d;
      if (k >= minLag && k <= maxLag && corr[k] > v) {
        best = false;
        break;
      }
    }
    if (!best) continue;
    // Parabolic refinement around [lag-1, lag, lag+1]
    const y0 = corr[lag - 1];
    const y1 = v;
    const y2 = corr[lag + 1];
    const denom = y0 - 2 * y1 + y2;
    const delta = Math.abs(denom) > 1e-9 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / denom)) : 0;
    rawPeaks.push({ lag: lag + delta, val: v });
  }

  rawPeaks.sort((a, b) => b.val - a.val);
  // Prefer the shortest fundamental period when an integer multiple (2x-4x) has comparable correlation.
  const promoted: Array<{ lag: number; val: number }> = [];
  for (const p of rawPeaks) {
    // Check if there is a shorter fundamental factor (divisors 2, 3, 4) with nearly as high correlation
    let fundamental = p;
    for (const div of [4, 3, 2]) {
      const targetLag = p.lag / div;
      if (targetLag < minLag) continue;
      const cand = rawPeaks.find((q) => Math.abs(q.lag - targetLag) <= Math.max(2, targetLag * 0.05) && q.val >= p.val - 0.12);
      if (cand) {
        fundamental = cand;
        break;
      }
    }
    if (!promoted.some((x) => Math.abs(x.lag - fundamental.lag) <= Math.max(2, fundamental.lag * 0.05))) {
      promoted.push(fundamental);
    }
  }
  // Deduplicate close harmonics when a stronger fundamental already explains it
  const chosen: Array<{ periodSec: number; confidence: number }> = [];
  for (const p of promoted) {
    const periodSec = p.lag / frameRate;
    const isDuplicate = chosen.some((c) => {
      const ratio = periodSec > c.periodSec ? periodSec / c.periodSec : c.periodSec / periodSec;
      const nearestInt = Math.round(ratio);
      return nearestInt >= 1 && nearestInt <= 4 && Math.abs(ratio - nearestInt) < 0.06 && c.confidence >= p.val - 0.12;
    });
    if (isDuplicate) continue;
    chosen.push({ periodSec, confidence: p.val });
    if (chosen.length >= 3) break;
  }

  const anchor = onsets.length > 0 ? onsets[0].time : times[0] ?? startTime;
  const endTime = startTime + duration;
  return chosen.map((c) => {
    const ticks: number[] = [];
    // Walk backward from anchor to cover startTime, then forward to endTime
    let t = anchor;
    while (t - c.periodSec >= startTime - 1e-6) t -= c.periodSec;
    for (; t <= endTime + 1e-6; t += c.periodSec) {
      if (t >= startTime - 1e-6 && t <= endTime + 1e-6) ticks.push(round3(t));
      if (ticks.length > 500) break;
    }
    return {
      periodSec: round3(c.periodSec),
      confidence: round3(Math.min(1, Math.max(0, c.confidence))),
      bpm: round2(60 / c.periodSec),
      ticks,
    };
  });
}

/**
 * Compute a 20 Hz–20 kHz log-frequency STFT power spectrogram and full audio review annotations
 * (onsets, missing onsets, autocorrelation loop periods, clipping/silence intervals, L/R pan).
 */
export function analyzeSpectrogram(samples: Float32Array, opts: SpectrogramOptions = {}): SpectrogramAnalysis {
  const sampleRate = opts.sampleRate ?? 48000;
  const channels = opts.channels ?? 2;
  const fftSize = opts.fftSize ?? 2048;
  if ((fftSize & (fftSize - 1)) !== 0 || fftSize < 64) {
    throw new Error(`fftSize must be a power of 2 >= 64, got ${fftSize}`);
  }
  const freqBins = opts.freqBins ?? 128;
  const minFreq = Math.max(1, opts.minFreq ?? 20);
  const maxFreq = Math.min(sampleRate * 0.5, opts.maxFreq ?? 20000);
  const dbFloor = opts.dbFloor ?? -90;
  const startTime = opts.startTime ?? 0;
  const maxFrames = opts.maxFrames ?? 2400;
  const onsetToleranceSec = opts.onsetToleranceSec ?? 0.08;
  const silenceThresholdDb = opts.silenceThresholdDb ?? -60;
  const minSilenceSec = opts.minSilenceSec ?? 0.25;
  const clipThreshold = opts.clipThreshold ?? 0.999;
  const minLoopPeriodSec = opts.minLoopPeriodSec ?? 0.4;
  const maxLoopPeriodSec = opts.maxLoopPeriodSec ?? 16;
  const loopConfidenceThreshold = opts.loopConfidenceThreshold ?? 0.45;
  const events = (opts.events ?? []).slice().sort((a, b) => a.time - b.time);

  const totalFrames = Math.floor(samples.length / channels);
  const duration = totalFrames / sampleRate;

  const freqs = new Float32Array(freqBins);
  const logRatio = maxFreq / minFreq;
  for (let b = 0; b < freqBins; b++) {
    freqs[b] = minFreq * Math.pow(logRatio, freqBins > 1 ? b / (freqBins - 1) : 0);
  }

  if (totalFrames === 0) {
    return {
      sampleRate,
      channels,
      fftSize,
      hopSize: opts.hopSize ?? 512,
      startTime,
      duration: 0,
      minFreq,
      maxFreq,
      dbFloor,
      timeFrames: 0,
      freqBins,
      times: new Float32Array(0),
      freqs,
      powerDb: new Float32Array(0),
      rmsDb: new Float32Array(0),
      flux: new Float32Array(0),
      panTrack: new Float32Array(0),
      pan: { mean: 0, min: 0, max: 0, bias: 'center' },
      events,
      onsets: [],
      missingOnsets: events.map((ev) => ({
        time: round3(ev.time),
        label: ev.label,
        kind: ev.kind,
        nearestOnsetSec: null,
        nearestDeltaSec: null,
      })),
      loopPeriods: [],
      clippingIntervals: [],
      silentIntervals: [],
    };
  }

  let hopSize = opts.hopSize ?? 512;
  if (Math.ceil(totalFrames / hopSize) > maxFrames) {
    hopSize = Math.max(hopSize, Math.ceil(totalFrames / maxFrames));
  }
  const timeFrames = Math.max(1, Math.ceil(totalFrames / hopSize));

  // Hann window + coherent-gain power normalization so a 0 dBFS sine reads ~0 dBFS
  const win = new Float64Array(fftSize);
  let winSum = 0;
  for (let i = 0; i < fftSize; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / fftSize));
    win[i] = w;
    winSum += w;
  }
  const powerNorm = (winSum * 0.5) * (winSum * 0.5);

  // Precompute FFT bin ranges for each log-spaced frequency band
  const halfFft = fftSize >> 1;
  const binLo = new Float64Array(freqBins);
  const binHi = new Float64Array(freqBins);
  const binCenter = new Float64Array(freqBins);
  for (let b = 0; b < freqBins; b++) {
    const u0 = freqBins > 1 ? Math.max(0, (b - 0.5) / (freqBins - 1)) : 0;
    const u1 = freqBins > 1 ? Math.min(1, (b + 0.5) / (freqBins - 1)) : 1;
    const f0 = minFreq * Math.pow(logRatio, u0);
    const f1 = minFreq * Math.pow(logRatio, u1);
    binLo[b] = Math.min(halfFft, (f0 * fftSize) / sampleRate);
    binHi[b] = Math.min(halfFft, (f1 * fftSize) / sampleRate);
    binCenter[b] = Math.min(halfFft, (freqs[b] * fftSize) / sampleRate);
  }

  const times = new Float32Array(timeFrames);
  const powerDb = new Float32Array(timeFrames * freqBins);
  const rmsDb = new Float32Array(timeFrames);
  const flux = new Float32Array(timeFrames);
  const panTrack = new Float32Array(timeFrames);

  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const magPow = new Float64Array(halfFft + 1);

  let panWeightedSum = 0;
  let panWeightTotal = 0;
  let panMin = 1;
  let panMax = -1;
  let activePanFrames = 0;

  for (let t = 0; t < timeFrames; t++) {
    const center = Math.min(totalFrames - 1, t * hopSize);
    times[t] = startTime + center / sampleRate;
    const winStart = center - halfFft;

    let sumL = 0;
    let sumR = 0;
    let sumMono = 0;
    let validCount = 0;

    for (let i = 0; i < fftSize; i++) {
      const idx = winStart + i;
      im[i] = 0;
      if (idx >= 0 && idx < totalFrames) {
        let mono: number;
        if (channels === 2) {
          const l = samples[idx * 2];
          const r = samples[idx * 2 + 1];
          sumL += l * l;
          sumR += r * r;
          mono = 0.5 * (l + r);
        } else {
          const v = samples[idx];
          sumL += v * v;
          sumR += v * v;
          mono = v;
        }
        sumMono += mono * mono;
        validCount++;
        re[i] = mono * win[i];
      } else {
        re[i] = 0;
      }
    }

    const denom = Math.max(1, validCount);
    const rmsL = Math.sqrt(sumL / denom);
    const rmsR = Math.sqrt(sumR / denom);
    const rmsAll = Math.sqrt((0.5 * (sumL + sumR)) / denom);
    rmsDb[t] = rmsAll > EPS ? Math.max(dbFloor, 20 * Math.log10(rmsAll)) : dbFloor;

    const lrSum = rmsL + rmsR;
    if (channels === 2 && lrSum > 1e-4) {
      const panVal = Math.max(-1, Math.min(1, (rmsR - rmsL) / lrSum));
      panTrack[t] = panVal;
      const w = rmsAll;
      panWeightedSum += panVal * w;
      panWeightTotal += w;
      if (panVal < panMin) panMin = panVal;
      if (panVal > panMax) panMax = panVal;
      activePanFrames++;
    } else {
      panTrack[t] = 0;
    }

    fftRadix2(re, im);

    for (let k = 0; k <= halfFft; k++) {
      magPow[k] = (re[k] * re[k] + im[k] * im[k]) / powerNorm;
    }

    const rowOffset = t * freqBins;
    let fluxAcc = 0;
    for (let b = 0; b < freqBins; b++) {
      const k0 = Math.ceil(binLo[b]);
      const k1 = Math.floor(binHi[b]);
      let p = 0;
      if (k1 >= k0) {
        for (let k = k0; k <= k1; k++) {
          if (magPow[k] > p) p = magPow[k];
        }
      } else {
        const kc = binCenter[b];
        const i0 = Math.min(halfFft, Math.floor(kc));
        const i1 = Math.min(halfFft, i0 + 1);
        const frac = kc - i0;
        p = magPow[i0] * (1 - frac) + magPow[i1] * frac;
      }
      const db = p > EPS ? Math.max(dbFloor, Math.min(6, 10 * Math.log10(p))) : dbFloor;
      powerDb[rowOffset + b] = db;
      const prevDb = t > 0 ? powerDb[(t - 1) * freqBins + b] : dbFloor;
      if (db > prevDb) fluxAcc += db - prevDb;
    }
    flux[t] = fluxAcc / freqBins;
  }

  const frameRate = sampleRate / hopSize;
  const onsets = detectOnsets(flux, rmsDb, times, frameRate, silenceThresholdDb);

  // Match expected clip/marker timestamps against detected onsets
  const missingOnsets: MissingOnset[] = [];
  for (const ev of events) {
    if (ev.time < startTime - onsetToleranceSec || ev.time > startTime + duration + onsetToleranceSec) continue;
    let nearest: OnsetEvent | null = null;
    let bestAbs = Infinity;
    for (const o of onsets) {
      const d = Math.abs(o.time - ev.time);
      if (d < bestAbs) {
        bestAbs = d;
        nearest = o;
      }
    }
    if (bestAbs > onsetToleranceSec) {
      missingOnsets.push({
        time: round3(ev.time),
        label: ev.label,
        kind: ev.kind,
        nearestOnsetSec: nearest ? nearest.time : null,
        nearestDeltaSec: nearest ? round3(nearest.time - ev.time) : null,
      });
    }
  }

  const loopPeriods = detectLoopPeriods(
    flux,
    rmsDb,
    times,
    frameRate,
    startTime,
    duration,
    minLoopPeriodSec,
    maxLoopPeriodSec,
    loopConfidenceThreshold,
    onsets,
  );
  const clippingIntervals = detectClippingIntervals(samples, channels, sampleRate, startTime, clipThreshold);
  const silentIntervals = detectSilentIntervals(samples, channels, sampleRate, startTime, silenceThresholdDb, minSilenceSec);

  const meanPan = panWeightTotal > 0 ? panWeightedSum / panWeightTotal : 0;
  const pan: PanSummary = {
    mean: round3(meanPan),
    min: activePanFrames > 0 ? round3(panMin) : 0,
    max: activePanFrames > 0 ? round3(panMax) : 0,
    bias: meanPan < -0.1 ? 'left' : meanPan > 0.1 ? 'right' : 'center',
  };

  return {
    sampleRate,
    channels,
    fftSize,
    hopSize,
    startTime,
    duration: round3(duration),
    minFreq,
    maxFreq,
    dbFloor,
    timeFrames,
    freqBins,
    times,
    freqs,
    powerDb,
    rmsDb,
    flux,
    panTrack,
    pan,
    events,
    onsets,
    missingOnsets,
    loopPeriods,
    clippingIntervals,
    silentIntervals,
  };
}

/** Compact JSON-serializable summary of a spectrogram analysis (omits the dense STFT matrix). */
export function spectrogramSummary(a: SpectrogramAnalysis): SpectrogramSummary {
  return {
    sampleRate: a.sampleRate,
    duration: a.duration,
    startTime: round3(a.startTime),
    freqRangeHz: [Math.round(a.minFreq), Math.round(a.maxFreq)],
    timeFrames: a.timeFrames,
    freqBins: a.freqBins,
    onsetCount: a.onsets.length,
    onsets: a.onsets,
    missingOnsets: a.missingOnsets,
    loopPeriods: a.loopPeriods,
    clippingIntervals: a.clippingIntervals,
    silentIntervals: a.silentIntervals,
    pan: a.pan,
  };
}
