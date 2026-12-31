// Adaptive sound defect QC: detects sound_empty, sound_length, sound_silent,
// sound_clipping (>=3 consecutive full-scale samples), sound_true_peak,
// sound_gap (30-1000 ms drop >=20 dB vs 2s rolling median), and sound_jump
// (100 ms level jump correlated with project cuts).
// Reuses BS.1770 loudness & true-peak helpers from src/core/loudness.ts. MIT clean-room.
import { dB, integratedFromPrefix, kPowerPrefix, samplePeak, truePeak } from './loudness.ts';

export type SoundDefectKind =
  | 'sound_empty'
  | 'sound_length'
  | 'sound_silent'
  | 'sound_clipping'
  | 'sound_true_peak'
  | 'sound_gap'
  | 'sound_jump';

export interface SoundDefect {
  kind: SoundDefectKind;
  severity: 'error' | 'warning';
  /** Start timestamp in seconds */
  time: number;
  /** End timestamp in seconds */
  endTime: number;
  /** Duration in seconds */
  duration: number;
  message: string;
  /** Nearest correlated project cut timestamp (for sound_jump) */
  correlatedCut?: number | null;
  metrics: Record<string, number>;
}

export interface SoundLevelStrip {
  stepSec: number;
  startTime: number;
  rmsDb: number[];
  rollingMedianDb: number[];
}

export interface SoundQcOptions {
  /** Allowed audio-vs-video duration mismatch in seconds (default 0.15) */
  lengthToleranceSec?: number;
  /** Integrated loudness floor below which track is silent (default -65 LUFS) */
  silentThresholdLufs?: number;
  /** Sample peak ceiling below which track is silent (default -60 dBFS) */
  silentPeakDb?: number;
  /** Linear full-scale clipping threshold (default 0.999) */
  clipThreshold?: number;
  /** Minimum consecutive clipped samples to flag sound_clipping (default 3) */
  clipMinConsecutive?: number;
  /** True peak ceiling in dBTP (default -1.0) */
  truePeakLimitDb?: number;
  /** Drop below 2s rolling median to flag sound_gap in dB (default 20) */
  gapDropDb?: number;
  /** Minimum dropout gap length in ms (default 30) */
  gapMinMs?: number;
  /** Maximum dropout gap length in ms (default 1000) */
  gapMaxMs?: number;
  /** Minimum rolling-median level for active audio when detecting gaps (default -45 dBFS) */
  gapActiveFloorDb?: number;
  /** 100 ms level jump threshold in dB (default 12) */
  jumpThresholdDb?: number;
  /** Window around a project cut to correlate a level jump in seconds (default 0.15) */
  jumpCutWindowSec?: number;
}

export interface SoundQcInput {
  /** Interleaved float PCM (stereo default), or null/empty when missing */
  samples: Float32Array | null;
  sampleRate?: number;
  channels?: 1 | 2;
  /** Start timestamp of samples[0] on project timeline (seconds, default 0) */
  startTime?: number;
  /** Expected video duration in seconds (for sound_length mismatch check) */
  videoDurationSec?: number;
  /** Project cut timestamps in seconds (for sound_jump correlation) */
  cuts?: number[];
  options?: SoundQcOptions;
}

export interface SoundQcReport {
  ok: boolean;
  sampleRate: number;
  duration: number;
  videoDuration: number | null;
  integratedLufs: number | null;
  samplePeakDb: number | null;
  truePeakDb: number | null;
  truePeakAt: number | null;
  defects: SoundDefect[];
  counts: Record<SoundDefectKind, number>;
  levelStrip: SoundLevelStrip;
}

const FLOOR_DB = -96;

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function finiteOrNull(v: number, digits = 2): number | null {
  if (!Number.isFinite(v)) return null;
  const f = Math.pow(10, digits);
  return Math.round(v * f) / f;
}

function ensureStereo(samples: Float32Array, channels: 1 | 2): Float32Array {
  if (channels === 2) return samples;
  const out = new Float32Array(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    out[i * 2] = samples[i];
    out[i * 2 + 1] = samples[i];
  }
  return out;
}

/** Compute rolling median over [i - halfWin, i + halfWin] using a maintained sorted array. */
function rollingMedian(values: Float64Array, halfWin: number): Float64Array {
  const n = values.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  const sorted: number[] = [];

  const insertSorted = (v: number) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    sorted.splice(lo, 0, v);
  };

  const removeSorted = (v: number) => {
    let lo = 0;
    let hi = sorted.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] < v) lo = mid + 1;
      else if (sorted[mid] > v) hi = mid - 1;
      else {
        sorted.splice(mid, 1);
        return;
      }
    }
  };

  let lo = 0;
  let hi = -1;
  for (let i = 0; i < n; i++) {
    const targetLo = Math.max(0, i - halfWin);
    const targetHi = Math.min(n - 1, i + halfWin);
    while (hi < targetHi) insertSorted(values[++hi]);
    while (lo < targetLo) removeSorted(values[lo++]);
    const m = sorted.length >> 1;
    out[i] = sorted.length % 2 === 1 ? sorted[m] : 0.5 * (sorted[m - 1] + sorted[m]);
  }
  return out;
}

/**
 * Run adaptive audio defect QC on interleaved PCM samples.
 */
export function analyzeSoundQc(input: SoundQcInput): SoundQcReport {
  const sampleRate = input.sampleRate ?? 48000;
  const channels = input.channels ?? 2;
  const startTime = input.startTime ?? 0;
  const videoDuration = input.videoDurationSec ?? null;
  const cuts = (input.cuts ?? []).slice().sort((a, b) => a - b);
  const o = input.options ?? {};

  const lengthToleranceSec = o.lengthToleranceSec ?? 0.15;
  const silentThresholdLufs = o.silentThresholdLufs ?? -65;
  const silentPeakDb = o.silentPeakDb ?? -60;
  const clipThreshold = o.clipThreshold ?? 0.999;
  const clipMinConsecutive = o.clipMinConsecutive ?? 3;
  const truePeakLimitDb = o.truePeakLimitDb ?? -1.0;
  const gapDropDb = o.gapDropDb ?? 20;
  const gapMinMs = o.gapMinMs ?? 30;
  const gapMaxMs = o.gapMaxMs ?? 1000;
  const gapActiveFloorDb = o.gapActiveFloorDb ?? -45;
  const jumpThresholdDb = o.jumpThresholdDb ?? 12;
  const jumpCutWindowSec = o.jumpCutWindowSec ?? 0.15;

  const counts: Record<SoundDefectKind, number> = {
    sound_empty: 0,
    sound_length: 0,
    sound_silent: 0,
    sound_clipping: 0,
    sound_true_peak: 0,
    sound_gap: 0,
    sound_jump: 0,
  };
  const defects: SoundDefect[] = [];
  const emptyStrip: SoundLevelStrip = { stepSec: 0.01, startTime, rmsDb: [], rollingMedianDb: [] };

  // 1. sound_empty
  if (!input.samples || input.samples.length < channels) {
    defects.push({
      kind: 'sound_empty',
      severity: 'error',
      time: round3(startTime),
      endTime: round3(startTime + (videoDuration ?? 0)),
      duration: round3(videoDuration ?? 0),
      message: 'audio stream is empty or missing',
      metrics: { samples: 0 },
    });
    counts.sound_empty++;
    return {
      ok: false,
      sampleRate,
      duration: 0,
      videoDuration,
      integratedLufs: null,
      samplePeakDb: null,
      truePeakDb: null,
      truePeakAt: null,
      defects,
      counts,
      levelStrip: emptyStrip,
    };
  }

  const stereo = ensureStereo(input.samples, channels);
  const totalFrames = stereo.length >> 1;
  const duration = totalFrames / sampleRate;

  // 2. sound_length
  if (videoDuration !== null && videoDuration > 0 && Math.abs(duration - videoDuration) > lengthToleranceSec) {
    const delta = duration - videoDuration;
    defects.push({
      kind: 'sound_length',
      severity: 'error',
      time: round3(startTime + Math.min(duration, videoDuration)),
      endTime: round3(startTime + Math.max(duration, videoDuration)),
      duration: round3(Math.abs(delta)),
      message: `audio duration ${duration.toFixed(3)}s differs from video duration ${videoDuration.toFixed(3)}s by ${delta > 0 ? '+' : ''}${delta.toFixed(3)}s`,
      metrics: { audioDuration: round3(duration), videoDuration: round3(videoDuration), deltaSec: round3(delta) },
    });
    counts.sound_length++;
  }

  // Loudness & peak analysis
  const sp = samplePeak(stereo);
  const tp = truePeak(stereo);
  const lufs = integratedFromPrefix(kPowerPrefix(stereo));

  // Build 10 ms RMS power & dB series + 2 s rolling median for strip, gaps, and jumps
  const stepSec = 0.01;
  const stepFrames = Math.max(1, Math.round(stepSec * sampleRate));
  const numWins = Math.ceil(totalFrames / stepFrames);
  const winPower = new Float64Array(numWins);
  const winDb = new Float64Array(numWins);
  for (let w = 0; w < numWins; w++) {
    const a = w * stepFrames;
    const b = Math.min(totalFrames, a + stepFrames);
    let p = 0;
    for (let i = a; i < b; i++) {
      const l = stereo[i * 2];
      const r = stereo[i * 2 + 1];
      p += 0.5 * (l * l + r * r);
    }
    p /= Math.max(1, b - a);
    winPower[w] = p;
    winDb[w] = p > 1e-12 ? Math.max(FLOOR_DB, 10 * Math.log10(p)) : FLOOR_DB;
  }
  const medHalfWin = Math.max(1, Math.round(1.0 / stepSec)); // 2.0 s total window (±1.0 s)
  const rollMed = rollingMedian(winDb, medHalfWin);
  const levelStrip: SoundLevelStrip = {
    stepSec,
    startTime: round3(startTime),
    rmsDb: Array.from(winDb, (v) => round2(v)),
    rollingMedianDb: Array.from(rollMed, (v) => round2(v)),
  };

  // 3. sound_silent
  const isSilent = !Number.isFinite(sp.db) || sp.db < silentPeakDb || (!Number.isFinite(lufs) && sp.db < -50) || (Number.isFinite(lufs) && lufs < silentThresholdLufs && sp.db < -50);
  if (isSilent) {
    defects.push({
      kind: 'sound_silent',
      severity: 'error',
      time: round3(startTime),
      endTime: round3(startTime + duration),
      duration: round3(duration),
      message: `audio track is effectively silent (peak ${Number.isFinite(sp.db) ? sp.db.toFixed(1) : '-inf'} dBFS, integrated ${Number.isFinite(lufs) ? lufs.toFixed(1) : '-inf'} LUFS)`,
      metrics: { samplePeakDb: finiteOrNull(sp.db, 2) ?? -120, integratedLufs: finiteOrNull(lufs, 2) ?? -120 },
    });
    counts.sound_silent++;
    return {
      ok: false,
      sampleRate,
      duration: round3(duration),
      videoDuration: videoDuration !== null ? round3(videoDuration) : null,
      integratedLufs: finiteOrNull(lufs, 1),
      samplePeakDb: finiteOrNull(sp.db, 2),
      truePeakDb: finiteOrNull(tp.db, 2),
      truePeakAt: tp.peak > 0 ? round3(startTime + tp.at / sampleRate) : null,
      defects,
      counts,
      levelStrip,
    };
  }

  // 4. sound_clipping (>= clipMinConsecutive consecutive full-scale samples on either channel)
  interface ClipRun {
    startFrame: number;
    endFrame: number;
    maxConsecutive: number;
    clippedSamples: number;
    peak: number;
  }
  const rawClipRuns: ClipRun[] = [];
  for (let ch = 0; ch < 2; ch++) {
    let run = 0;
    let runStart = 0;
    let peak = 0;
    for (let i = 0; i <= totalFrames; i++) {
      const mag = i < totalFrames ? Math.abs(stereo[i * 2 + ch]) : 0;
      if (i < totalFrames && mag >= clipThreshold) {
        if (run === 0) {
          runStart = i;
          peak = mag;
        } else if (mag > peak) {
          peak = mag;
        }
        run++;
      } else {
        if (run >= clipMinConsecutive) {
          rawClipRuns.push({
            startFrame: runStart,
            endFrame: i - 1,
            maxConsecutive: run,
            clippedSamples: run,
            peak,
          });
        }
        run = 0;
      }
    }
  }
  rawClipRuns.sort((a, b) => a.startFrame - b.startFrame);
  const mergeClipGap = Math.round(0.1 * sampleRate);
  const mergedClips: ClipRun[] = [];
  for (const r of rawClipRuns) {
    const prev = mergedClips[mergedClips.length - 1];
    if (prev && r.startFrame <= prev.endFrame + mergeClipGap) {
      prev.endFrame = Math.max(prev.endFrame, r.endFrame);
      prev.maxConsecutive = Math.max(prev.maxConsecutive, r.maxConsecutive);
      prev.clippedSamples += r.clippedSamples;
      prev.peak = Math.max(prev.peak, r.peak);
    } else {
      mergedClips.push({ ...r });
    }
  }
  for (const c of mergedClips) {
    const t0 = startTime + c.startFrame / sampleRate;
    const t1 = startTime + (c.endFrame + 1) / sampleRate;
    defects.push({
      kind: 'sound_clipping',
      severity: 'error',
      time: round3(t0),
      endTime: round3(t1),
      duration: round3(Math.max(1 / sampleRate, t1 - t0)),
      message: `digital clipping (${c.maxConsecutive} consecutive full-scale samples, ${c.clippedSamples} total, peak ${dB(c.peak).toFixed(2)} dBFS)`,
      metrics: { maxConsecutive: c.maxConsecutive, clippedSamples: c.clippedSamples, peakDb: round2(dB(c.peak)) },
    });
    counts.sound_clipping++;
  }

  // 5. sound_true_peak
  if (Number.isFinite(tp.db) && tp.db > truePeakLimitDb) {
    const at = startTime + tp.at / sampleRate;
    defects.push({
      kind: 'sound_true_peak',
      severity: tp.db > 0 ? 'error' : 'warning',
      time: round3(at),
      endTime: round3(at + 0.01),
      duration: 0.01,
      message: `true peak ${tp.db.toFixed(2)} dBTP exceeds limit ${truePeakLimitDb.toFixed(1)} dBTP at ${at.toFixed(2)}s`,
      metrics: { truePeakDb: round2(tp.db), limitDb: round2(truePeakLimitDb), samplePeakDb: round2(sp.db) },
    });
    counts.sound_true_peak++;
  }

  // 6. sound_gap (30-1000 ms drop >= 20 dB vs 2s rolling median, bounded by active audio on both sides)
  const minGapWins = Math.max(1, Math.round(gapMinMs / (stepSec * 1000)));
  const maxGapWins = Math.max(minGapWins, Math.round(gapMaxMs / (stepSec * 1000)));
  let w = 0;
  while (w < numWins) {
    const isDrop = rollMed[w] >= gapActiveFloorDb && rollMed[w] - winDb[w] >= gapDropDb;
    if (!isDrop) {
      w++;
      continue;
    }
    const gStart = w;
    let maxDrop = 0;
    let minLevel = 0;
    let baseLevel = 0;
    while (w < numWins && rollMed[w] >= gapActiveFloorDb && rollMed[w] - winDb[w] >= gapDropDb) {
      const drop = rollMed[w] - winDb[w];
      if (drop > maxDrop) {
        maxDrop = drop;
        minLevel = winDb[w];
        baseLevel = rollMed[w];
      }
      w++;
    }
    const gEnd = w;
    const lenWins = gEnd - gStart;
    // Must be bounded on both sides by active audio (not a start/end silence trim)
    const hasBefore = gStart > 0 && winDb[gStart - 1] > rollMed[gStart - 1] - gapDropDb * 0.6;
    const hasAfter = gEnd < numWins && winDb[gEnd] > rollMed[gEnd] - gapDropDb * 0.6;
    if (lenWins >= minGapWins && lenWins <= maxGapWins && hasBefore && hasAfter) {
      const t0 = startTime + gStart * stepSec;
      const t1 = startTime + Math.min(duration, gEnd * stepSec);
      const durMs = Math.round((t1 - t0) * 1000);
      defects.push({
        kind: 'sound_gap',
        severity: 'error',
        time: round3(t0),
        endTime: round3(t1),
        duration: round3(t1 - t0),
        message: `audio dropout gap of ${durMs} ms (-${maxDrop.toFixed(1)} dB below 2s rolling median ${baseLevel.toFixed(1)} dBFS)`,
        metrics: { durationMs: durMs, dropDb: round2(maxDrop), minLevelDb: round2(minLevel), rollingMedianDb: round2(baseLevel) },
      });
      counts.sound_gap++;
    }
  }

  // 7. sound_jump (100 ms level jump correlated with project cuts)
  const jumpWins = Math.max(1, Math.round(0.1 / stepSec)); // 10 windows = 100 ms
  if (numWins >= jumpWins * 2) {
    // Prefix sum of 10 ms mean powers for O(1) 100 ms RMS queries
    const pPre = new Float64Array(numWins + 1);
    for (let i = 0; i < numWins; i++) pPre[i + 1] = pPre[i] + winPower[i];
    const dbWindow = (a: number, b: number): number => {
      const p = (pPre[b] - pPre[a]) / Math.max(1, b - a);
      return p > 1e-12 ? Math.max(FLOOR_DB, 10 * Math.log10(p)) : FLOOR_DB;
    };

    const jumpDelta = new Float64Array(numWins);
    const jumpBefore = new Float64Array(numWins);
    const jumpAfter = new Float64Array(numWins);
    for (let i = jumpWins; i <= numWins - jumpWins; i++) {
      const before = dbWindow(i - jumpWins, i);
      const after = dbWindow(i, i + jumpWins);
      jumpBefore[i] = before;
      jumpAfter[i] = after;
      // Both sides must be active (ignore fade-in from silence or fade-out to silence)
      if (before > -55 && after > -55) {
        jumpDelta[i] = after - before;
      }
    }

    const peakRad = Math.max(2, Math.round(0.15 / stepSec));
    let lastJumpIdx = -peakRad - 1;
    for (let i = jumpWins; i <= numWins - jumpWins; i++) {
      const d = jumpDelta[i];
      const absD = Math.abs(d);
      if (absD < jumpThresholdDb) continue;
      // Local extremum within ±150 ms
      let isPeak = true;
      for (let k = Math.max(jumpWins, i - peakRad); k <= Math.min(numWins - jumpWins, i + peakRad); k++) {
        if (k !== i && Math.abs(jumpDelta[k]) > absD) {
          isPeak = false;
          break;
        }
      }
      if (!isPeak || i - lastJumpIdx < peakRad) continue;

      const t = startTime + i * stepSec;
      let nearestCut: number | null = null;
      let nearestDelta = Infinity;
      for (const c of cuts) {
        const diff = Math.abs(t - c);
        if (diff < nearestDelta) {
          nearestDelta = diff;
          nearestCut = c;
        }
      }
      const correlated = nearestCut !== null && nearestDelta <= jumpCutWindowSec;
      // When project cuts are supplied, report cut-correlated jumps at jumpThresholdDb,
      // and also catch severe unmotivated mid-shot jumps (+4 dB higher threshold).
      if (cuts.length > 0 && !correlated && absD < jumpThresholdDb + 4) continue;

      lastJumpIdx = i;
      defects.push({
        kind: 'sound_jump',
        severity: correlated || absD >= jumpThresholdDb + 4 ? 'error' : 'warning',
        time: round3(t),
        endTime: round3(t + 0.1),
        duration: 0.1,
        correlatedCut: correlated ? round3(nearestCut!) : null,
        message:
          `100ms level jump of ${d > 0 ? '+' : ''}${d.toFixed(1)} dB (${jumpBefore[i].toFixed(1)} -> ${jumpAfter[i].toFixed(1)} dBFS)` +
          (correlated ? ` correlated with cut at ${nearestCut!.toFixed(2)}s` : ''),
        metrics: {
          deltaDb: round2(d),
          beforeDb: round2(jumpBefore[i]),
          afterDb: round2(jumpAfter[i]),
          ...(correlated ? { cutDeltaSec: round3(t - nearestCut!) } : {}),
        },
      });
      counts.sound_jump++;
    }
  }

  defects.sort((a, b) => a.time - b.time);
  const ok = defects.length === 0;
  return {
    ok,
    sampleRate,
    duration: round3(duration),
    videoDuration: videoDuration !== null ? round3(videoDuration) : null,
    integratedLufs: finiteOrNull(lufs, 1),
    samplePeakDb: finiteOrNull(sp.db, 2),
    truePeakDb: finiteOrNull(tp.db, 2),
    truePeakAt: tp.peak > 0 ? round3(startTime + tp.at / sampleRate) : null,
    defects,
    counts,
    levelStrip,
  };
}
