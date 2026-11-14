// Audio mixing. ffmpeg decodes (and time-stretches) each source segment to float PCM; the mix,
// volume keyframes and fades are computed here with the SAME keyframe/easing code the renderer
// uses, so a volume curve and a visual curve with the same keys line up exactly.
//
// Then the master stage (project field "audio"): optional loudness normalization to a target
// (measured on the whole program, so partial renders match) and a look-ahead limiter. Without an
// "audio" field the limiter is a 0 dBFS sample-peak safety limiter that only touches samples that
// would otherwise clip: audio that never exceeds 0 dBFS comes out bit-for-bit as before.
import { compProject } from '../plugins/clip-types/comp.ts';
import fs from 'node:fs';
import path from 'node:path';
import { FFMPEG, ffmpegLimiter, runOk } from './ffmpeg.ts';
import { cacheSubdir } from './paths.ts';
import { sha1 } from './probe.ts';
import { evalAnim } from '../core/anim.ts';
import { allClips } from '../core/resolve.ts';
import {
  dB,
  fromDb,
  integratedFromPrefix,
  kPowerPrefix,
  limit,
  loudnessRangeFromPrefix,
  loudnessSeries,
  maxWindowLoudness,
  samplePeak,
  truePeak,
  type LimiterResult,
} from '../core/loudness.ts';
import type { AnimV, AssetInfo, RClip, RProject, TrackMix } from '../core/types.ts';
import { applyCompressor, applyEq, duckGain, panGains, type EqBand } from '../core/dsp.ts';

export const SAMPLE_RATE = 48000;

interface Contribution {
  clip: RClip;
  trackId: string;
  asset: AssetInfo;
  /** seconds to seek in the file (container-relative, for ffmpeg -ss) */
  seek: number;
  speed: number;
  volume: AnimV<number>;
  trackVolume: AnimV<number>;
  fadeIn: number;
  fadeOut: number;
  /** placement on the mixed timeline (seconds / frames of the top project) */
  start: number;
  duration: number;
  startFrame: number;
  endFrame: number;
  /** clip-local time at the first sample (> 0 when a nested clip is trimmed by its composition) */
  localOffset: number;
  /** the clip's own length (for its fades) */
  clipDuration: number;
  /** time base of trackVolume keyframes: (track time) = trackTime0 + clip-local time */
  trackTime0: number;
  /** volume curves of enclosing composition clips, each with its local time at the first sample */
  outer: Array<{ volume: AnimV<number>; offset: number }>;
  /** cut by a composition: de-click the new edges */
  trimmed: boolean;
  /** clip balance (animatable, clip-local time) and EQ */
  pan?: AnimV<number>;
  eq?: EqBand[];
  /** equal-power crossfade windows (s): in = centered on the clip start, out = centered on its end */
  xIn?: number;
  xOut?: number;
  /** the track's mixer channel, when it has processing (or keys another track's ducking) */
  mix?: TrackMix;
}

function placed(c: RClip): Pick<Contribution, 'start' | 'duration' | 'startFrame' | 'endFrame' | 'localOffset' | 'clipDuration' | 'trackTime0' | 'outer' | 'trimmed'> {
  return { start: c.start, duration: c.duration, startFrame: c.startFrame, endFrame: c.endFrame, localOffset: 0, clipDuration: c.duration, trackTime0: c.start, outer: [], trimmed: false };
}

/** Extend the two clips of every audio crossfade by half the window each (the cut stays in the middle). */
function applyCrossfades(out: Contribution[], fps: number): void {
  for (const b of out) {
    const d = b.clip.props.crossfade as number | undefined;
    if (!d || b.clip.type !== 'audio' || b.trimmed) continue;
    const a = out.find((o) => o !== b && o.trackId === b.trackId && o.clip.type === 'audio' && !o.trimmed && o.endFrame === b.startFrame);
    if (!a) continue;
    const half = d / 2;
    // B starts early by up to half the window (as much source audio as there is before its in-point)
    const pre = Math.min(half, b.seek / b.speed);
    b.start -= pre;
    b.duration += pre;
    b.seek -= pre * b.speed;
    b.localOffset = -pre;
    b.startFrame = Math.round(b.start * fps);
    b.xIn = d;
    // A plays on for half the window (silence if its file ends)
    a.duration += half;
    a.endFrame = Math.round((a.start + a.duration) * fps);
    a.xOut = d;
  }
}

function contributions(p: RProject): Contribution[] {
  const out: Contribution[] = [];
  // tracks that other tracks duck under need their own sum, like tracks with processing
  const keys = new Set<string>();
  for (const t of p.tracks) {
    const u = t.mix?.duck?.under;
    if (u !== undefined && !t.mix?.duck?.bypass) for (const k of Array.isArray(u) ? u : [u]) keys.add(k);
  }
  const mixOf = (t: RProject['tracks'][number]): TrackMix | undefined => t.mix ?? (keys.has(t.id) ? {} : undefined);
  for (const { clip: c, track: t } of allClips(p)) {
    if (c.type === 'comp') {
      // a nested composition's audio, placed at the comp clip and cut to its window (speed 1 only)
      const np0 = p.comps?.[c.asset!];
      const np = np0 && compProject(np0, c);
      if (!np || c.props.muted || (t.type === 'visual' && t.hidden) || Math.abs((c.props.speed ?? 1) - 1) > 1e-9) continue;
      const off = c.start - (c.props.in ?? 0);
      for (const nc of contributions(np)) {
        const s0 = nc.start + off;
        const a = Math.max(s0, c.start);
        const b = Math.min(s0 + nc.duration, c.end);
        if (b <= a) continue;
        const d0 = a - s0;
        out.push({
          ...nc,
          trackId: `${t.id}/${nc.trackId}`,
          start: a,
          duration: b - a,
          startFrame: Math.round(a * p.fps),
          endFrame: Math.round(b * p.fps),
          seek: nc.seek + d0 * nc.speed,
          localOffset: nc.localOffset + d0,
          outer: [...nc.outer.map((o) => ({ ...o, offset: o.offset + d0 })), { volume: c.props.volume ?? 1, offset: a - c.start }],
          trimmed: true, // nested: apply the composition volume and de-click the cut edges
        });
      }
      continue;
    }
    if (!c.asset) continue;
    const a = p.assets[c.asset];
    if (!a?.hasAudio) continue;
    const own = { pan: c.props.pan as AnimV<number> | undefined, eq: (c.props.eq as EqBand[] | undefined)?.length ? (c.props.eq as EqBand[]) : undefined, mix: mixOf(t) };
    if (t.type === 'audio' || c.type === 'audio') {
      // audio clips: on audio tracks, or inside a group on a visual track
      if (t.type === 'audio' ? t.muted : t.hidden || t.muted) continue;
      out.push({
        clip: c,
        trackId: t.id,
        asset: a,
        seek: c.props.in ?? 0,
        speed: c.props.speed ?? 1,
        volume: c.props.volume ?? 1,
        trackVolume: t.volume,
        fadeIn: c.props.fadeIn ?? 0,
        fadeOut: c.props.fadeOut ?? 0,
        ...placed(c),
        ...own,
      });
    } else if (c.type === 'video') {
      if (t.hidden || t.muted || c.props.muted) continue;
      // video source time 0 = first video frame; audio is taken from the same absolute time
      const seek = (a.videoStart ?? 0) - (a.formatStart ?? 0) + (c.props.in ?? 0);
      out.push({
        clip: c,
        trackId: t.id,
        asset: a,
        seek,
        speed: c.props.speed ?? 1,
        volume: c.props.volume ?? 1,
        trackVolume: t.volume,
        fadeIn: c.props.fadeIn ?? 0,
        fadeOut: c.props.fadeOut ?? 0,
        ...placed(c),
        ...own,
      });
    }
  }
  applyCrossfades(out, p.fps);
  return out;
}

/** The project's tracks that get their own sum and processing chain, by id. */
function mixTracks(p: RProject, list: Contribution[]): Map<string, { mix: TrackMix; volume: AnimV<number> }> {
  const m = new Map<string, { mix: TrackMix; volume: AnimV<number> }>();
  for (const c of list) if (c.mix && !m.has(c.trackId)) m.set(c.trackId, { mix: c.mix, volume: c.trackVolume });
  for (const t of p.tracks) if (t.mix && !m.has(t.id)) m.set(t.id, { mix: t.mix, volume: t.volume });
  return m;
}

function atempoChain(speed: number): string[] {
  const f: string[] = [];
  let s = speed;
  while (s > 2) {
    f.push('atempo=2');
    s /= 2;
  }
  while (s < 0.5) {
    f.push('atempo=0.5');
    s /= 0.5;
  }
  if (Math.abs(s - 1) > 1e-6) f.push(`atempo=${s.toFixed(6)}`);
  return f;
}

const pcmMemo = new Map<string, Promise<Float32Array>>();

/** Decode `dur` seconds of the clip's audio (after speed change) as interleaved stereo float. */
function decode(c: Contribution, dur: number): Promise<Float32Array> {
  const srcDur = dur * c.speed;
  const key = `${c.asset.id}|${c.asset.version}|${c.seek.toFixed(6)}|${srcDur.toFixed(6)}|${c.speed}`;
  let p = pcmMemo.get(key);
  if (!p) {
    p = ffmpegLimiter.run(async () => {
      const args = ['-v', 'error', '-nostdin'];
      if (c.seek > 0) args.push('-ss', c.seek.toFixed(6));
      args.push('-t', srcDur.toFixed(6), '-i', c.asset.path, '-map', '0:a:0');
      const af = [`aresample=${SAMPLE_RATE}`, ...atempoChain(c.speed)];
      args.push('-af', af.join(','), '-ac', '2', '-ar', String(SAMPLE_RATE), '-f', 'f32le', 'pipe:1');
      const r = await runOk(FFMPEG, args, `decoding audio of ${path.basename(c.asset.path)}`);
      const buf = r.stdout;
      return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + (buf.byteLength - (buf.byteLength % 8))));
    });
    if (pcmMemo.size > 64) pcmMemo.clear();
    pcmMemo.set(key, p);
    p.catch(() => pcmMemo.delete(key));
  }
  return p;
}

interface RawMix {
  samples: Float32Array;
  frames: number;
  sources: number;
  list: Contribution[];
  /** per-track sums (only with `detail`) */
  tracks?: Map<string, Float32Array>;
  /** per-clip loudness / peak of its own contribution (only with `detail`); short clips keep their K-weighted power (`pre`) from `offset` */
  clips?: Array<{ c: Contribution; integrated: number; peakDb: number; offset: number; pre?: Float64Array }>;
  /** per processed track: largest compressor / ducking gain reduction (dB) */
  trackInfo?: Record<string, { compressorMaxDb: number; duckMaxDb: number }>;
}

/** Clips up to this long (SFX, stings, hits, a voice line) are measured against the rest of the mix. */
const AGAINST_MAX_SEC = 8;

export interface Against {
  /** the middle of the clip's loudest 0.4 s (s) */
  at: number;
  /** the clip's loudness there (momentary, LUFS, before the master stage) */
  momentary: number | null;
  /** the other tracks together in the same 0.4 s, and over 3 s around it */
  rest: number | null;
  restShortTerm: number | null;
  /** momentary − rest (LU); null when either is silent */
  relative: number | null;
}

/**
 * Each short clip's loudest 0.4 s against everything else at that moment (the other tracks, after
 * their processing): how loud an effect sits over the music. Pre-master: the master gain moves both.
 */
function againstRest(raw: RawMix, t0: number): Map<Contribution, Against> {
  const res = new Map<Contribution, Against>();
  const tracks = raw.tracks;
  const short = (raw.clips ?? []).filter((x) => x.pre);
  if (!tracks || !short.length) return res;
  const total = raw.frames;
  const win = Math.round(0.4 * SAMPLE_RATE);
  const step = Math.round(0.01 * SAMPLE_RATE);
  const lufs = (pow: number) => (pow > 0 ? -0.691 + 10 * Math.log10(pow) : -Infinity);
  const mean = (pre: Float64Array, a: number, b: number) => {
    const n = pre.length - 1;
    const x = Math.max(0, Math.min(n, a));
    const y = Math.max(0, Math.min(n, b));
    return y > x ? (pre[y] - pre[x]) / (y - x) : 0;
  };
  const restPre = new Map<string, Float64Array>();
  const trackPre = new Map<string, Float64Array>();
  for (const x of short) {
    const tid = x.c.trackId;
    let rp = restPre.get(tid);
    if (!rp) {
      const rest = new Float32Array(total * 2);
      for (const [id, b] of tracks) if (id !== tid) for (let i = 0; i < b.length; i++) rest[i] += b[i];
      restPre.set(tid, (rp = kPowerPrefix(rest)));
    }
    const len = x.pre!.length - 1;
    // the clip itself; on a track with its own chain (EQ, compressor, fader, ducking) the track after it, over the clip's span
    let pre = x.pre!;
    let base = 0;
    if (raw.trackInfo?.[tid]) {
      let tp = trackPre.get(tid);
      if (!tp) trackPre.set(tid, (tp = kPowerPrefix(tracks.get(tid)!)));
      pre = tp;
      base = x.offset;
    }
    let best = 0;
    let bestA = 0;
    if (len <= win) best = mean(pre, base, base + len);
    else
      for (let a = 0; a + win <= len; a += step) {
        const m = mean(pre, base + a, base + a + win);
        if (m > best) (best = m), (bestA = a);
      }
    const a0 = x.offset + bestA;
    const w = Math.min(win, len);
    const mid = a0 + w / 2;
    const clipL = lufs(best);
    const restL = lufs(mean(rp, a0, a0 + w));
    const restST = lufs(mean(rp, Math.round(mid - 1.5 * SAMPLE_RATE), Math.round(mid + 1.5 * SAMPLE_RATE)));
    const f = (v: number) => (Number.isFinite(v) && v > -70 ? Math.round(v * 10) / 10 : null);
    const m = f(clipL);
    const r = f(restL);
    res.set(x.c, { at: Math.round((t0 + mid / SAMPLE_RATE) * 1000) / 1000, momentary: m, rest: r, restShortTerm: f(restST), relative: m !== null && r !== null ? Math.round((m - r) * 10) / 10 : null });
  }
  return res;
}

/** Sum the contributions for timeline frames [fromFrame, toFrame) (no master stage). */
async function mixRaw(p: RProject, fromFrame: number, toFrame: number, detail = false): Promise<RawMix> {
  const fps = p.fps;
  const t0 = fromFrame / fps;
  const total = Math.max(0, Math.round(((toFrame - fromFrame) / fps) * SAMPLE_RATE));
  const out = new Float32Array(total * 2);
  const list = contributions(p).filter((c) => c.startFrame < toFrame && c.endFrame > fromFrame);
  const pcms = await Promise.all(list.map((c) => decode(c, c.duration)));
  const tracks = detail ? new Map<string, Float32Array>() : undefined;
  const clips: RawMix['clips'] = detail ? [] : undefined;
  const BLOCK = 64;
  const declick = 0.003;
  // tracks with a processing chain (or that key another track's ducking) are summed separately;
  // all other clips are added straight into the mix exactly as before (bit-identical output)
  const routed = mixTracks(p, list);
  const trackBufs = new Map<string, Float32Array>();
  for (const id of routed.keys()) trackBufs.set(id, new Float32Array(total * 2));
  list.forEach((c, ci) => {
    const pcm = pcms[ci];
    const clipStart = Math.round((c.start - t0) * SAMPLE_RATE);
    const len = Math.round(c.duration * SAMPLE_RATE);
    const avail = pcm.length / 2;
    const ownChain = trackBufs.get(c.trackId);
    const gainAt = (i: number) => {
      const local = i / SAMPLE_RATE + c.localOffset;
      // a routed track applies its volume after its chain (fader after the inserts)
      let g = ownChain ? (evalAnim(c.volume, local) as number) : (evalAnim(c.volume, local) as number) * (evalAnim(c.trackVolume, c.trackTime0 + local) as number);
      if (c.xIn) {
        // equal-power crossfade in, centered on the clip start (local 0)
        const u = Math.min(1, Math.max(0, (local + c.xIn / 2) / c.xIn));
        g *= Math.sin((u * Math.PI) / 2);
      } else {
        const fi = Math.max(c.fadeIn, declick);
        if (local < fi) g *= Math.max(0, local / fi);
      }
      if (c.xOut) {
        const u = Math.min(1, Math.max(0, (local - (c.clipDuration - c.xOut / 2)) / c.xOut));
        g *= Math.cos((u * Math.PI) / 2);
      } else {
        const fo = Math.max(c.fadeOut, declick);
        const rem = c.clipDuration - local;
        if (rem < fo) g *= Math.max(0, rem / fo);
      }
      if (c.trimmed || c.xIn || c.xOut) {
        for (const o of c.outer) g *= evalAnim(o.volume, o.offset + i / SAMPLE_RATE) as number;
        const e = i / SAMPLE_RATE;
        if (e < declick) g *= e / declick;
        if (c.duration - e < declick) g *= Math.max(0, (c.duration - e) / declick);
      }
      return g;
    };
    const iStart = Math.max(0, -clipStart);
    const iEnd = Math.min(len, total - clipStart, avail);
    // a clip with EQ (or detail output) is rendered into its own buffer first
    const needOwn = !!c.eq || detail;
    const own = needOwn ? new Float32Array(Math.max(0, iEnd - iStart) * 2) : undefined;
    const dest = ownChain ?? out;
    for (let b = iStart; b < iEnd; b += BLOCK) {
      const e = Math.min(iEnd, b + BLOCK);
      const g0 = gainAt(b);
      const g1 = gainAt(e);
      const n = e - b;
      let pl0 = 1, pr0 = 1, pl1 = 1, pr1 = 1;
      if (c.pan !== undefined) {
        [pl0, pr0] = panGains(evalAnim(c.pan, b / SAMPLE_RATE + c.localOffset) as number);
        [pl1, pr1] = panGains(evalAnim(c.pan, e / SAMPLE_RATE + c.localOffset) as number);
      }
      for (let i = b; i < e; i++) {
        const g = g0 + ((g1 - g0) * (i - b)) / n;
        let l = pcm[i * 2] * g;
        let r = pcm[i * 2 + 1] * g;
        if (c.pan !== undefined) {
          const k = (i - b) / n;
          l *= pl0 + (pl1 - pl0) * k;
          r *= pr0 + (pr1 - pr0) * k;
        }
        if (own) {
          own[(i - iStart) * 2] = l;
          own[(i - iStart) * 2 + 1] = r;
        }
        if (!c.eq) {
          const o = (clipStart + i) * 2;
          dest[o] += l;
          dest[o + 1] += r;
        }
      }
    }
    if (c.eq && own) {
      applyEq(own, c.eq, SAMPLE_RATE);
      for (let i = iStart; i < iEnd; i++) {
        const o = (clipStart + i) * 2;
        dest[o] += own[(i - iStart) * 2];
        dest[o + 1] += own[(i - iStart) * 2 + 1];
      }
    }
    if (detail && own) {
      if (!ownChain) {
        let tbuf = tracks!.get(c.trackId);
        if (!tbuf) tracks!.set(c.trackId, (tbuf = new Float32Array(total * 2)));
        for (let i = iStart; i < iEnd; i++) {
          const o = (clipStart + i) * 2;
          tbuf[o] += own[(i - iStart) * 2];
          tbuf[o + 1] += own[(i - iStart) * 2 + 1];
        }
      }
      const pre = kPowerPrefix(own);
      clips!.push({ c, integrated: integratedFromPrefix(pre), peakDb: samplePeak(own).db, offset: clipStart + iStart, ...(c.duration <= AGAINST_MAX_SEC ? { pre } : {}) });
    }
  });
  // ---- track chains: EQ → compressor → volume/pan, then ducking (keyed by other tracks' chain output)
  const trackInfo: RawMix['trackInfo'] = {};
  const preDuck = new Map<string, Float32Array>();
  for (const [id, { mix, volume }] of routed) {
    const buf = trackBufs.get(id)!;
    applyEq(buf, mix.eq, SAMPLE_RATE);
    const compDb = applyCompressor(buf, mix.compressor, SAMPLE_RATE);
    for (let b = 0; b < total; b += BLOCK) {
      const e = Math.min(total, b + BLOCK);
      const tb = t0 + b / SAMPLE_RATE;
      const te = t0 + e / SAMPLE_RATE;
      const v0 = evalAnim(volume, tb) as number;
      const v1 = evalAnim(volume, te) as number;
      const [pl0, pr0] = mix.pan !== undefined ? panGains(evalAnim(mix.pan, tb) as number) : [1, 1];
      const [pl1, pr1] = mix.pan !== undefined ? panGains(evalAnim(mix.pan, te) as number) : [1, 1];
      const n = e - b;
      for (let i = b; i < e; i++) {
        const k = (i - b) / n;
        const v = v0 + (v1 - v0) * k;
        buf[i * 2] *= v * (pl0 + (pl1 - pl0) * k);
        buf[i * 2 + 1] *= v * (pr0 + (pr1 - pr0) * k);
      }
    }
    preDuck.set(id, buf.slice());
    trackInfo[id] = { compressorMaxDb: compDb, duckMaxDb: 0 };
  }
  for (const [id, { mix }] of routed) {
    const d = mix.duck;
    if (!d || d.bypass) continue;
    const under = Array.isArray(d.under) ? d.under : [d.under];
    const key = new Float32Array(total * 2);
    for (const k of under) {
      const kb = preDuck.get(k);
      if (kb) for (let i = 0; i < kb.length; i++) key[i] += kb[i];
    }
    const g = duckGain(key, d, SAMPLE_RATE);
    const buf = trackBufs.get(id)!;
    let minG = 1;
    for (let i = 0; i < total; i++) {
      buf[i * 2] *= g[i];
      buf[i * 2 + 1] *= g[i];
      if (g[i] < minG) minG = g[i];
    }
    trackInfo[id].duckMaxDb = -dB(minG);
  }
  for (const [id, buf] of trackBufs) {
    for (let i = 0; i < buf.length; i++) out[i] += buf[i];
    if (tracks) tracks.set(id, buf);
  }
  return { samples: out, frames: total, sources: list.length, list, tracks, clips, trackInfo };
}

// ------------------------------------------------------------------ master stage
const gainMemo = new Map<string, Promise<number>>();

/**
 * Gain (linear) that brings the whole program to the target loudness; 1 without a target.
 * Measured on the full program (so partial renders get the same gain) and iterated through the
 * limiter: limiting peaky material lowers the loudness, so the gain is raised until the limited
 * result meets the target (within 0.2 LU, at most 12 dB beyond the plain gain). Cached on disk.
 */
function normalizationGain(p: RProject): Promise<number> {
  const target = p.master.loudness;
  if (target === undefined) return Promise.resolve(1);
  const key = audioKey(p, 0, p.frameCount, 'gain');
  let pr = gainMemo.get(key);
  if (!pr) {
    pr = (async () => {
      const file = path.join(cacheSubdir('audio'), key + '.gain.json');
      try {
        const g = JSON.parse(fs.readFileSync(file, 'utf8')).gainDb;
        if (typeof g === 'number') return fromDb(g);
      } catch {
        /* measure */
      }
      const raw = await mixRaw(p, 0, p.frameCount);
      const l0 = integratedFromPrefix(kPowerPrefix(raw.samples));
      let gDb = Number.isFinite(l0) ? target - l0 : 0;
      if (Number.isFinite(l0) && p.master.limiter) {
        const ceil = fromDb(p.master.ceilingDb);
        for (let it = 0; it < 4; it++) {
          const s = Float32Array.from(raw.samples);
          const g = fromDb(gDb);
          for (let i = 0; i < s.length; i++) s[i] *= g;
          limit(s, ceil, p.master.truePeakMode);
          const d = target - integratedFromPrefix(kPowerPrefix(s));
          if (Math.abs(d) < 0.2 || gDb + d - (target - l0) > 12) break;
          gDb += d;
        }
      }
      fs.writeFileSync(file, JSON.stringify({ gainDb: gDb, measuredLufs: Number.isFinite(l0) ? l0 : null }));
      return fromDb(gDb);
    })();
    gainMemo.set(key, pr);
  }
  return pr;
}

export interface MixResult {
  /** interleaved stereo float samples (after the master stage) */
  samples: Float32Array;
  frames: number;
  /** sample peak before the master stage (linear) */
  peak: number;
  /** samples above 0 dBFS entering the limiter (after normalization) */
  clippedSamples: number;
  sources: number;
  /** normalization gain applied (dB) */
  gainDb: number;
  limiter: LimiterResult | null;
}

async function master(p: RProject, raw: RawMix): Promise<MixResult> {
  const s = raw.samples;
  const pre = samplePeak(s);
  const gain = await normalizationGain(p);
  if (gain !== 1) for (let i = 0; i < s.length; i++) s[i] *= gain;
  let overs = 0;
  for (let i = 0; i < s.length; i++) if (Math.abs(s[i]) > 1) overs++;
  let lim: LimiterResult | null = null;
  if (p.master.limiter) lim = limit(s, fromDb(p.master.ceilingDb), p.master.truePeakMode);
  else
    for (let i = 0; i < s.length; i++) {
      const v = s[i];
      if (Math.abs(v) > 1) s[i] = v > 0 ? 1 : -1;
    }
  return { samples: s, frames: raw.frames, peak: pre.peak, clippedSamples: overs, sources: raw.sources, gainDb: dB(gain), limiter: lim };
}

/** Mix the project's audio for timeline frames [fromFrame, toFrame), including the master stage. */
export async function mixAudio(p: RProject, fromFrame = 0, toFrame = p.frameCount): Promise<MixResult> {
  return master(p, await mixRaw(p, fromFrame, toFrame));
}

export function wavFromFloat(samples: Float32Array, channels = 2, rate = SAMPLE_RATE): Buffer {
  const dataBytes = samples.length * 4;
  const b = Buffer.alloc(44 + dataBytes);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + dataBytes, 4);
  b.write('WAVE', 8);
  b.write('fmt ', 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(3, 20); // IEEE float
  b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * channels * 4, 28);
  b.writeUInt16LE(channels * 4, 32);
  b.writeUInt16LE(32, 34);
  b.write('data', 36);
  b.writeUInt32LE(dataBytes, 40);
  Buffer.from(samples.buffer, samples.byteOffset, dataBytes).copy(b, 44);
  return b;
}

/** Audio-relevant fingerprint of a project (for caching mixes and analyses). */
export function audioKey(p: RProject, fromFrame = 0, toFrame = p.frameCount, what = 'mix'): string {
  const parts = contributions(p).map((c) => {
    const base: unknown[] = [c.asset.id, c.asset.version, c.seek, c.speed, c.volume, c.trackVolume, c.fadeIn, c.fadeOut, c.startFrame, c.endFrame, c.trackId, c.localOffset, c.outer];
    // mixing fields only when used: existing projects keep their cache keys
    if (c.pan !== undefined || c.eq || c.xIn || c.xOut || c.mix) base.push({ pan: c.pan, eq: c.eq, xIn: c.xIn, xOut: c.xOut, mix: c.mix });
    return base;
  });
  return sha1(JSON.stringify(['m4', what, p.fps, p.frameCount, fromFrame, toFrame, what === 'raw' ? null : p.master, parts]));
}

/** Write the mix to a cached WAV file and return its path (or null when the project is silent). */
export async function mixToWavFile(p: RProject, fromFrame = 0, toFrame = p.frameCount): Promise<{ file: string | null; mix?: MixResult }> {
  const key = audioKey(p, fromFrame, toFrame);
  const file = path.join(cacheSubdir('audio'), key + '.wav');
  const list = contributions(p).filter((c) => c.startFrame < toFrame && c.endFrame > fromFrame);
  if (list.length === 0) return { file: null };
  if (fs.existsSync(file)) return { file };
  const mix = await mixAudio(p, fromFrame, toFrame);
  const tmp = file + `.${process.pid}.tmp`;
  fs.writeFileSync(tmp, wavFromFloat(mix.samples));
  fs.renameSync(tmp, file);
  return { file, mix };
}

// ------------------------------------------------------------------ analysis (ave audio, warnings)
export interface LevelSeries {
  /** seconds per value */
  step: number;
  /** project time of the first value's window start */
  start: number;
  /** loudness (LUFS) per window; null = silence */
  mix: Array<number | null>;
  tracks: Record<string, Array<number | null>>;
}

export interface AudioReport {
  from: number;
  to: number;
  sources: number;
  master: { loudnessTarget: number | null; ceilingDb: number; ceilingKind: 'dBTP' | 'dBFS'; limiter: boolean; gainDb: number; limiterMaxReductionDb: number; limiterAt: number | null; limitedSeconds: number };
  /** the summed clips before the master stage */
  input: { integrated: number | null; samplePeakDb: number | null; samplePeakAt: number | null; oversBeforeLimiter: number };
  /** what is rendered */
  output: { integrated: number | null; loudnessRange: number; momentaryMax: number | null; shortTermMax: number | null; samplePeakDb: number | null; truePeakDb: number | null; truePeakAt: number | null };
  /** each track after its own processing (clip volume/pan/EQ, track EQ → compressor → volume/pan → duck) */
  tracks: Array<{ id: string; integrated: number | null; momentaryMax: number | null; shortTermMax: number | null; samplePeakDb: number | null; processing?: string[]; compressorMaxDb?: number; duckMaxDb?: number }>;
  /** `against`: clips up to 8 s — their loudest 0.4 s against the other tracks at that moment */
  clips: Array<{ id: string; track: string; start: number; end: number; integrated: number | null; samplePeakDb: number | null; against?: Against }>;
  levels: LevelSeries;
  warnings: string[];
}

const num = (v: number, d = 1): number | null => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

function chooseStep(seconds: number, maxCols: number): number {
  for (const s of [0.1, 0.25, 0.5, 1, 2, 5, 10, 30]) if (seconds / s <= maxCols) return s;
  return 60;
}

export interface Analysis {
  report: AudioReport;
  /** the processed (rendered) mix */
  samples: Float32Array;
  /** per-track pre-master sums */
  tracks: Map<string, Float32Array>;
}

/** Full analysis of [fromFrame, toFrame) (default the whole project); null when there is no audio. */
export async function analyzeAudio(p: RProject, fromFrame = 0, toFrame = p.frameCount, levelColumns = 100): Promise<Analysis | null> {
  const raw = await mixRaw(p, fromFrame, toFrame, true);
  if (!raw.sources) return null;
  const t0 = fromFrame / p.fps;
  const prePeak = samplePeak(raw.samples);
  const preInt = integratedFromPrefix(kPowerPrefix(raw.samples));
  const trackBufs = raw.tracks!;
  const trackStats = [...trackBufs].map(([id, buf]) => ({ id, pre: kPowerPrefix(buf), peak: samplePeak(buf).db }));
  const against = trackBufs.size > 1 ? againstRest(raw, t0) : new Map<Contribution, Against>();
  const mixed = await master(p, { ...raw, samples: raw.samples });
  const s = mixed.samples;
  const outPre = kPowerPrefix(s);
  const tp = truePeak(s);
  const sp = samplePeak(s);
  const seconds = (toFrame - fromFrame) / p.fps;
  const step = chooseStep(seconds, levelColumns);
  const count = Math.max(1, Math.ceil(seconds / step - 1e-9));
  const series = (pre: Float64Array) => loudnessSeries(pre, step, 0, count).map((v) => num(v));
  const m = p.master;
  const report: AudioReport = {
    from: t0,
    to: toFrame / p.fps,
    sources: raw.sources,
    master: {
      loudnessTarget: m.loudness ?? null,
      ceilingDb: m.ceilingDb,
      ceilingKind: m.truePeakMode ? 'dBTP' : 'dBFS',
      limiter: m.limiter,
      gainDb: num(mixed.gainDb, 2) ?? 0,
      limiterMaxReductionDb: num(mixed.limiter?.maxReductionDb ?? 0, 2) ?? 0,
      limiterAt: mixed.limiter && mixed.limiter.maxReductionDb > 0 ? num(t0 + mixed.limiter.at / SAMPLE_RATE, 3) : null,
      limitedSeconds: num((mixed.limiter?.limitedFrames ?? 0) / SAMPLE_RATE, 3) ?? 0,
    },
    input: { integrated: num(preInt), samplePeakDb: num(prePeak.db, 2), samplePeakAt: prePeak.peak > 0 ? num(t0 + prePeak.at / SAMPLE_RATE, 3) : null, oversBeforeLimiter: mixed.clippedSamples },
    output: {
      integrated: num(integratedFromPrefix(outPre)),
      loudnessRange: num(loudnessRangeFromPrefix(outPre)) ?? 0,
      momentaryMax: num(maxWindowLoudness(outPre, 0.4)),
      shortTermMax: num(maxWindowLoudness(outPre, 3)),
      samplePeakDb: num(sp.db, 2),
      truePeakDb: num(tp.db, 2),
      truePeakAt: tp.peak > 0 ? num(t0 + tp.at / SAMPLE_RATE, 3) : null,
    },
    tracks: trackStats.map((t) => {
      const info = raw.trackInfo?.[t.id];
      const processing = describeProcessing(p, t.id, info);
      return {
        id: t.id,
        integrated: num(integratedFromPrefix(t.pre)),
        momentaryMax: num(maxWindowLoudness(t.pre, 0.4)),
        shortTermMax: num(maxWindowLoudness(t.pre, 3)),
        samplePeakDb: num(t.peak, 2),
        ...(processing.length ? { processing } : {}),
        ...(info ? { compressorMaxDb: num(info.compressorMaxDb, 1) ?? 0, duckMaxDb: num(info.duckMaxDb, 1) ?? 0 } : {}),
      };
    }),
    clips: raw.clips!.map(({ c, integrated, peakDb }) => {
      const ag = against.get(c);
      return { id: c.clip.id, track: c.trackId, start: c.start, end: c.start + c.duration, integrated: num(integrated), samplePeakDb: num(peakDb, 2), ...(ag ? { against: ag } : {}) };
    }),
    levels: { step, start: t0, mix: series(outPre), tracks: Object.fromEntries(trackStats.map((t) => [t.id, series(t.pre)])) },
    warnings: [],
  };
  report.warnings = audioWarnings(report);
  return { report, samples: s, tracks: trackBufs };
}

/** "eq: hp 80 Hz, peak 3 kHz +2 dB", "compressor -18 dB 3:1 (max -4.2 dB)", "volume", "pan", "duck under voice -12 dB (max -11.8 dB)" */
function describeProcessing(p: RProject, id: string, info?: { compressorMaxDb: number; duckMaxDb: number }): string[] {
  const t = p.tracks.find((x) => x.id === id);
  if (!t) return [];
  const out: string[] = [];
  const hz = (f: number) => (f >= 1000 ? `${+(f / 1000).toFixed(2)} kHz` : `${Math.round(f)} Hz`);
  const sgn = (g: number) => `${g > 0 ? '+' : ''}${g} dB`;
  const clipsEq = t.clips.filter((c) => (c.props.eq as EqBand[] | undefined)?.length || c.props.pan !== undefined).length;
  if (clipsEq) out.push(`${clipsEq} clip(s) with own pan/EQ`);
  const m = t.mix;
  if (m?.eq?.length)
    out.push(
      `eq ${m.eq
        .filter((b) => !b.bypass)
        .map((b) => (b.type === 'highpass' ? `hp ${hz(b.freq)}` : b.type === 'lowpass' ? `lp ${hz(b.freq)}` : `${b.type === 'peak' ? 'peak' : b.type === 'lowshelf' ? 'low shelf' : 'high shelf'} ${hz(b.freq)} ${sgn(b.gain ?? 0)}`))
        .join(', ')}`,
    );
  if (m?.compressor && !m.compressor.bypass) {
    const c = { threshold: -18, ratio: 3, ...m.compressor };
    out.push(`compressor ${c.threshold} dB ${c.ratio}:1${info ? ` (max -${info.compressorMaxDb.toFixed(1)} dB)` : ''}`);
  }
  if (m) out.push(`volume${m.pan !== undefined ? ' + pan' : ''}`);
  if (m?.duck && !m.duck.bypass) {
    const u = Array.isArray(m.duck.under) ? m.duck.under.join(', ') : m.duck.under;
    out.push(`duck under ${u} ${m.duck.amount ?? -12} dB${info ? ` (max -${info.duckMaxDb.toFixed(1)} dB)` : ''}`);
  }
  return out;
}

const fmtDb = (v: number | null, unit: string) => (v === null ? `-inf ${unit}` : `${v > 0 ? '+' : ''}${v.toFixed(1)} ${unit}`);

/** Problems worth a warning in validate / render / audio. */
export function audioWarnings(r: AudioReport): string[] {
  const w: string[] = [];
  const target = r.master.loudnessTarget;
  const L = r.output.integrated;
  // with a loudness target, peaks above 0 dBFS after the gain are the limiter's job (reported below if it works hard)
  if (r.input.oversBeforeLimiter > 0 && target === null) {
    const where = r.input.samplePeakAt !== null ? ` at ${r.input.samplePeakAt.toFixed(2)}s` : '';
    if (r.master.limiter)
      w.push(
        `the mix goes above 0 dBFS (peak ${fmtDb(r.input.samplePeakDb, 'dBFS')}${where}, ${r.input.oversBeforeLimiter} samples); the limiter reduces it by up to ${r.master.limiterMaxReductionDb.toFixed(1)} dB — lower clip/track volumes, or set "audio": {"loudness": -14} to have the level managed`,
      );
    else w.push(`the mix clips: ${r.input.oversBeforeLimiter} samples above 0 dBFS are hard-clipped (peak ${fmtDb(r.input.samplePeakDb, 'dBFS')}${where}); remove "limiter": false or lower volumes`);
  }
  if (target === null && L !== null && L < -20)
    w.push(
      `the mix is quiet: ${L.toFixed(1)} LUFS integrated, true peak ${fmtDb(r.output.truePeakDb, 'dBTP')} (online video plays at about -14 LUFS); add "audio": {"loudness": -14} to normalize it`,
    );
  if (target === null && L !== null && L > -9) w.push(`the mix is very loud: ${L.toFixed(1)} LUFS integrated; add "audio": {"loudness": -14} to normalize it`);
  if (target !== null && L !== null && Math.abs(L - target) > 1)
    w.push(
      `loudness ${L.toFixed(1)} LUFS misses the target ${target} LUFS: the limiter (ceiling ${r.master.ceilingDb} ${r.master.ceilingKind}) had to reduce peaks by up to ${r.master.limiterMaxReductionDb.toFixed(1)} dB; the mix is very peaky — lower the loudest short sounds`,
    );
  else if (target !== null && r.master.limiterMaxReductionDb > 8)
    w.push(`to reach ${target} LUFS the limiter reduces peaks by up to ${r.master.limiterMaxReductionDb.toFixed(1)} dB (at ${r.master.limiterAt}s); transients may sound squashed — lower the loudest short sounds`);
  if (r.output.truePeakDb !== null && r.output.truePeakDb > 0)
    w.push(`true peak ${fmtDb(r.output.truePeakDb, 'dBTP')}: lossy encoding (AAC) may clip between samples; set "audio": {"truePeak": -1}`);
  return w;
}

// ------------------------------------------------------------------ editor monitoring
export interface MonitorMix {
  /** the final mix (what render writes), interleaved stereo */
  samples: Float32Array;
  /** meter values per second */
  meterRate: number;
  /** per track (after its processing), dBFS per meter window (-120 = silence) */
  tracks: Record<string, { peak: number[]; rms: number[] }>;
  master: { peak: number[]; rms: number[]; shortTerm: number[]; momentary: number[]; limiterDb: number[] };
  integrated: number | null;
  truePeakDb: number | null;
  gainDb: number;
  limiterMaxReductionDb: number;
  /** per processed track: compressor / ducking reduction (dB) */
  trackInfo: Record<string, { compressorMaxDb: number; duckMaxDb: number }>;
}

const FLOOR = -120;
function meters(buf: Float32Array, rate: number, frames: number): { peak: number[]; rms: number[] } {
  const per = SAMPLE_RATE / rate;
  const peak: number[] = [];
  const rms: number[] = [];
  for (let w = 0; w < frames; w++) {
    const a = Math.floor(w * per);
    const b = Math.min(buf.length / 2, Math.floor((w + 1) * per));
    let pk = 0;
    let sq = 0;
    for (let i = a; i < b; i++) {
      const l = buf[i * 2];
      const r = buf[i * 2 + 1];
      const m = Math.max(Math.abs(l), Math.abs(r));
      if (m > pk) pk = m;
      sq += (l * l + r * r) / 2;
    }
    peak.push(Math.max(FLOOR, Math.round(dB(pk) * 10) / 10));
    rms.push(Math.max(FLOOR, Math.round(dB(Math.sqrt(sq / Math.max(1, b - a))) * 10) / 10));
  }
  return { peak, rms };
}

/** The whole mix plus meter series for the editor (levels per track, master loudness, limiter activity). */
export async function monitorMix(p: RProject, meterRate = 30): Promise<MonitorMix | null> {
  const raw = await mixRaw(p, 0, p.frameCount, true);
  if (!raw.sources) return null;
  const pre = raw.samples.slice();
  const mixed = await master(p, raw);
  const s = mixed.samples;
  const n = s.length / 2;
  const windows = Math.ceil((n / SAMPLE_RATE) * meterRate);
  const per = SAMPLE_RATE / meterRate;
  const g = fromDb(mixed.gainDb);
  const limiterDb: number[] = [];
  for (let w = 0; w < windows; w++) {
    let worst = 0;
    for (let i = Math.floor(w * per) * 2; i < Math.min(n, Math.floor((w + 1) * per)) * 2; i++) {
      const before = Math.abs(pre[i] * g);
      if (before > 1e-4) {
        const red = dB(before / Math.max(1e-9, Math.abs(s[i])));
        if (red > worst) worst = red;
      }
    }
    limiterDb.push(Math.round(worst * 10) / 10);
  }
  const kp = kPowerPrefix(s);
  const lufsAt = (w: number, win: number) => {
    const b = Math.min(n, Math.round(((w + 1) / meterRate) * SAMPLE_RATE));
    const a = Math.max(0, b - Math.round(win * SAMPLE_RATE));
    if (b <= a) return FLOOR;
    const v = -0.691 + 10 * Math.log10((kp[b] - kp[a]) / (b - a) + 1e-30);
    return Math.max(FLOOR, Math.round(v * 10) / 10);
  };
  const m = meters(s, meterRate, windows);
  const tp = truePeak(s);
  return {
    samples: s,
    meterRate,
    tracks: Object.fromEntries([...raw.tracks!].map(([id, buf]) => [id, meters(buf, meterRate, windows)])),
    master: {
      ...m,
      shortTerm: Array.from({ length: windows }, (_, w) => lufsAt(w, 3)),
      momentary: Array.from({ length: windows }, (_, w) => lufsAt(w, 0.4)),
      limiterDb,
    },
    integrated: num(integratedFromPrefix(kp)),
    truePeakDb: num(tp.db, 2),
    gainDb: num(mixed.gainDb, 2) ?? 0,
    limiterMaxReductionDb: num(mixed.limiter?.maxReductionDb ?? 0, 2) ?? 0,
    trackInfo: raw.trackInfo ?? {},
  };
}

/** Waveform peaks of a media file's audio (min/max per 1/`rate` s, mono mix of the channels), cached on disk. */
export async function assetPeaks(a: AssetInfo, rate = 200): Promise<{ rate: number; min: number[]; max: number[] }> {
  const file = path.join(cacheSubdir('audio'), `peaks-${a.id}-${a.version}-${rate}.json`);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    /* compute */
  }
  const r = await ffmpegLimiter.run(() =>
    runOk(FFMPEG, ['-v', 'error', '-nostdin', '-i', a.path, '-map', '0:a:0', '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 'f32le', 'pipe:1'], `reading the audio of ${path.basename(a.path)}`),
  );
  const buf = r.stdout;
  const x = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + (buf.byteLength - (buf.byteLength % 4))));
  const per = SAMPLE_RATE / rate;
  const min: number[] = [];
  const max: number[] = [];
  for (let w = 0; w * per < x.length; w++) {
    let lo = 0;
    let hi = 0;
    for (let i = Math.floor(w * per); i < Math.min(x.length, Math.floor((w + 1) * per)); i++) {
      if (x[i] < lo) lo = x[i];
      if (x[i] > hi) hi = x[i];
    }
    min.push(Math.round(lo * 1000) / 1000);
    max.push(Math.round(hi * 1000) / 1000);
  }
  const out = { rate, min, max };
  fs.writeFileSync(file, JSON.stringify(out));
  return out;
}

/** Min/max/RMS per pixel column of [0, samples) for waveform drawing. */
export function waveColumns(samples: Float32Array, width: number): { min: number[]; max: number[]; rms: number[] } {
  const n = samples.length >> 1;
  const min: number[] = [];
  const max: number[] = [];
  const rms: number[] = [];
  for (let x = 0; x < width; x++) {
    const a = Math.floor((x * n) / width);
    const b = Math.max(a + 1, Math.floor(((x + 1) * n) / width));
    let lo = 0;
    let hi = 0;
    let sq = 0;
    for (let i = a; i < b && i < n; i++) {
      const l = samples[2 * i];
      const r = samples[2 * i + 1];
      if (l < lo) lo = l;
      if (r < lo) lo = r;
      if (l > hi) hi = l;
      if (r > hi) hi = r;
      sq += (l * l + r * r) / 2;
    }
    min.push(Math.round(lo * 1000) / 1000);
    max.push(Math.round(hi * 1000) / 1000);
    rms.push(Math.round(Math.sqrt(sq / Math.max(1, b - a)) * 1000) / 1000);
  }
  return { min, max, rms };
}

const reportMemo = new Map<string, Promise<AudioReport | null>>();

/** Whole-project report, cached on disk (used by validate/render warnings). */
export function cachedReport(p: RProject): Promise<AudioReport | null> {
  if (!contributions(p).length) return Promise.resolve(null);
  const key = audioKey(p, 0, p.frameCount, 'report');
  let pr = reportMemo.get(key);
  if (!pr) {
    pr = (async () => {
      const file = path.join(cacheSubdir('audio'), key + '.report.json');
      try {
        return JSON.parse(fs.readFileSync(file, 'utf8')) as AudioReport;
      } catch {
        /* analyze */
      }
      const a = await analyzeAudio(p);
      if (a) fs.writeFileSync(file, JSON.stringify(a.report));
      return a?.report ?? null;
    })();
    reportMemo.set(key, pr);
  }
  return pr;
}
