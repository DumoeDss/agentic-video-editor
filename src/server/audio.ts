// Audio mixing. ffmpeg decodes (and time-stretches) each source segment to float PCM; the mix,
// volume keyframes and fades are computed here with the SAME keyframe/easing code the renderer
// uses, so a volume curve and a visual curve with the same keys line up exactly.
import fs from 'node:fs';
import path from 'node:path';
import { FFMPEG, ffmpegLimiter, runOk } from './ffmpeg.ts';
import { cacheSubdir } from './paths.ts';
import { sha1 } from './probe.ts';
import { evalAnim } from '../core/anim.ts';
import type { AnimV, AssetInfo, RClip, RProject } from '../core/types.ts';

export const SAMPLE_RATE = 48000;

interface Contribution {
  clip: RClip;
  asset: AssetInfo;
  /** seconds to seek in the file (container-relative, for ffmpeg -ss) */
  seek: number;
  speed: number;
  volume: AnimV<number>;
  trackVolume: AnimV<number>;
  fadeIn: number;
  fadeOut: number;
}

function contributions(p: RProject): Contribution[] {
  const out: Contribution[] = [];
  for (const t of p.tracks) {
    for (const c of t.clips) {
      if (!c.asset) continue;
      const a = p.assets[c.asset];
      if (!a?.hasAudio) continue;
      if (t.type === 'audio') {
        if (t.muted) continue;
        out.push({
          clip: c,
          asset: a,
          seek: c.props.in ?? 0,
          speed: c.props.speed ?? 1,
          volume: c.props.volume ?? 1,
          trackVolume: t.volume,
          fadeIn: c.props.fadeIn ?? 0,
          fadeOut: c.props.fadeOut ?? 0,
        });
      } else if (c.type === 'video') {
        if (t.hidden || c.props.muted) continue;
        // video source time 0 = first video frame; audio is taken from the same absolute time
        const seek = (a.videoStart ?? 0) - (a.formatStart ?? 0) + (c.props.in ?? 0);
        out.push({
          clip: c,
          asset: a,
          seek,
          speed: c.props.speed ?? 1,
          volume: c.props.volume ?? 1,
          trackVolume: 1,
          fadeIn: c.props.fadeIn ?? 0,
          fadeOut: c.props.fadeOut ?? 0,
        });
      }
    }
  }
  return out;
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

export interface MixResult {
  /** interleaved stereo float samples */
  samples: Float32Array;
  frames: number;
  peak: number;
  clippedSamples: number;
  sources: number;
}

/** Mix the project's audio for timeline frames [fromFrame, toFrame). */
export async function mixAudio(p: RProject, fromFrame = 0, toFrame = p.frameCount): Promise<MixResult> {
  const fps = p.fps;
  const t0 = fromFrame / fps;
  const total = Math.max(0, Math.round(((toFrame - fromFrame) / fps) * SAMPLE_RATE));
  const out = new Float32Array(total * 2);
  const list = contributions(p).filter((c) => c.clip.startFrame < toFrame && c.clip.endFrame > fromFrame);
  const pcms = await Promise.all(list.map((c) => decode(c, c.clip.duration)));
  const BLOCK = 64;
  const declick = 0.003;
  list.forEach((c, ci) => {
    const pcm = pcms[ci];
    const clipStart = Math.round((c.clip.start - t0) * SAMPLE_RATE);
    const len = Math.round(c.clip.duration * SAMPLE_RATE);
    const avail = pcm.length / 2;
    const gainAt = (i: number) => {
      const local = i / SAMPLE_RATE;
      let g = (evalAnim(c.volume, local) as number) * (evalAnim(c.trackVolume, c.clip.start + local) as number);
      const fi = Math.max(c.fadeIn, declick);
      const fo = Math.max(c.fadeOut, declick);
      if (local < fi) g *= Math.max(0, local / fi);
      const rem = c.clip.duration - local;
      if (rem < fo) g *= Math.max(0, rem / fo);
      return g;
    };
    const iStart = Math.max(0, -clipStart);
    const iEnd = Math.min(len, total - clipStart, avail);
    for (let b = iStart; b < iEnd; b += BLOCK) {
      const e = Math.min(iEnd, b + BLOCK);
      const g0 = gainAt(b);
      const g1 = gainAt(e);
      const n = e - b;
      for (let i = b; i < e; i++) {
        const g = g0 + ((g1 - g0) * (i - b)) / n;
        const o = (clipStart + i) * 2;
        out[o] += pcm[i * 2] * g;
        out[o + 1] += pcm[i * 2 + 1] * g;
      }
    }
  });
  let peak = 0;
  let clipped = 0;
  for (let i = 0; i < out.length; i++) {
    const v = out[i];
    const a = Math.abs(v);
    if (a > peak) peak = a;
    if (a > 1) {
      clipped++;
      out[i] = v > 0 ? 1 : -1;
    }
  }
  return { samples: out, frames: total, peak, clippedSamples: clipped, sources: list.length };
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

/** Audio-relevant fingerprint of a project (for caching the preview mix). */
export function audioKey(p: RProject, fromFrame = 0, toFrame = p.frameCount): string {
  const parts = contributions(p).map((c) => [c.asset.id, c.asset.version, c.seek, c.speed, c.volume, c.trackVolume, c.fadeIn, c.fadeOut, c.clip.startFrame, c.clip.endFrame]);
  return sha1(JSON.stringify([p.fps, fromFrame, toFrame, parts]));
}

/** Write the mix to a cached WAV file and return its path (or null when the project is silent). */
export async function mixToWavFile(p: RProject, fromFrame = 0, toFrame = p.frameCount): Promise<{ file: string | null; mix?: MixResult }> {
  const key = audioKey(p, fromFrame, toFrame);
  const file = path.join(cacheSubdir('audio'), key + '.wav');
  const list = contributions(p).filter((c) => c.clip.startFrame < toFrame && c.clip.endFrame > fromFrame);
  if (list.length === 0) return { file: null };
  if (fs.existsSync(file)) return { file };
  const mix = await mixAudio(p, fromFrame, toFrame);
  const tmp = file + `.${process.pid}.tmp`;
  fs.writeFileSync(tmp, wavFromFloat(mix.samples));
  fs.renameSync(tmp, file);
  return { file, mix };
}
