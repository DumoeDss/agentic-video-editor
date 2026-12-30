// In-browser MP4 export powered by WebCodecs (VideoEncoder + AudioEncoder) + Mp4Writer.
// Steps frame-by-frame through the AVE preview renderer (covering video, image, text, WebGL
// effects/transitions, color grading, and JIZURA lyricMotion) and mixes audio via OfflineAudioContext.
import type { RClip, RProject } from '../core/types.ts';
import { Mp4Writer, type Mp4AudioConfig, type Mp4VideoConfig } from './webcodecs-mp4.ts';

export interface WebCodecsExportProgress {
  phase: 'prepare' | 'video' | 'audio' | 'mux';
  frame: number;
  totalFrames: number;
  fraction: number;
}

export interface WebCodecsExportOptions {
  project: RProject;
  /** Render exact full-resolution frame `frameIndex` and return the canvas holding the pixels. */
  renderFrame: (frameIndex: number) => Promise<HTMLCanvasElement>;
  /** Optional pre-decoded project audio buffer; if omitted, fetches /api/audio.wav when audio exists. */
  audioBuffer?: AudioBuffer | null;
  /** Video bitrate in bits/sec (default ~8 Mbps for 1080p, scaled by pixel count). */
  videoBitrate?: number;
  /** Audio bitrate in bits/sec (default 192 kbps). */
  audioBitrate?: number;
  signal?: AbortSignal;
  onProgress?: (p: WebCodecsExportProgress) => void;
}

/** Check whether a project contains any HTML iframe clips (which browsers cannot capture via VideoFrame). */
export function projectHasHtmlClips(project: RProject): boolean {
  const walk = (clips: RClip[]): boolean =>
    clips.some((c) => c.type === 'html' || (Array.isArray(c.children) && walk(c.children)));
  return project.tracks.some((t) => walk(t.clips));
}

export const HTML_CLIP_EXPORT_NOTICE =
  'This project contains HTML iframe clips, which cannot be captured via browser WebCodecs. Export with "ave render <project.json> -o out.mp4" (Playwright + FFmpeg) instead.';

async function pickVideoCodec(width: number, height: number, fps: number, bitrate: number): Promise<{ config: VideoEncoderConfig; muxCodec: Mp4VideoConfig['codec'] }> {
  const candidates: Array<{ codec: string; muxCodec: Mp4VideoConfig['codec']; avc?: { format: 'avc' }; hevc?: { format: 'hevc' } }> = [
    { codec: 'avc1.640028', muxCodec: 'avc', avc: { format: 'avc' } },
    { codec: 'avc1.4d0028', muxCodec: 'avc', avc: { format: 'avc' } },
    { codec: 'avc1.42001f', muxCodec: 'avc', avc: { format: 'avc' } },
    { codec: 'hvc1.1.6.L120.90', muxCodec: 'hevc', hevc: { format: 'hevc' } },
  ];
  for (const c of candidates) {
    const cfg: VideoEncoderConfig = {
      codec: c.codec,
      width,
      height,
      framerate: fps,
      bitrate,
      hardwareAcceleration: 'prefer-hardware',
      ...(c.avc ? { avc: c.avc } : {}),
      ...(c.hevc ? { hevc: c.hevc } : {}),
    } as VideoEncoderConfig;
    try {
      const support = await VideoEncoder.isConfigSupported(cfg);
      if (support.supported) return { config: support.config ?? cfg, muxCodec: c.muxCodec };
    } catch {
      /* try next */
    }
  }
  throw new Error('No supported H.264/HEVC WebCodecs VideoEncoder configuration found in this browser.');
}

async function pickAudioCodec(sampleRate: number, numberOfChannels: number, bitrate: number): Promise<{ config: AudioEncoderConfig; muxCodec: Mp4AudioConfig['codec'] } | null> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return null;
  const candidates: Array<{ codec: string; muxCodec: Mp4AudioConfig['codec'] }> = [
    { codec: 'mp4a.40.2', muxCodec: 'aac' },
    { codec: 'opus', muxCodec: 'opus' },
  ];
  for (const c of candidates) {
    const cfg: AudioEncoderConfig = { codec: c.codec, sampleRate, numberOfChannels, bitrate };
    try {
      const support = await AudioEncoder.isConfigSupported(cfg);
      if (support.supported) return { config: support.config ?? cfg, muxCodec: c.muxCodec };
    } catch {
      /* try next */
    }
  }
  return null;
}

/** Mix/resample an AudioBuffer through OfflineAudioContext to target sampleRate & 2 channels. */
async function mixAudioOffline(src: AudioBuffer, durationSec: number, sampleRate = 48000): Promise<AudioBuffer> {
  const frameCount = Math.max(1, Math.ceil(durationSec * sampleRate));
  const offline = new OfflineAudioContext(2, frameCount, sampleRate);
  const node = offline.createBufferSource();
  node.buffer = src;
  node.connect(offline.destination);
  node.start(0);
  return offline.startRendering();
}

async function loadProjectAudio(project: RProject, provided?: AudioBuffer | null): Promise<AudioBuffer | null> {
  if (provided) return mixAudioOffline(provided, project.duration, 48000);
  try {
    const resp = await fetch('/api/audio.wav');
    if (resp.status === 204 || !resp.ok) return null;
    const arr = await resp.arrayBuffer();
    if (arr.byteLength === 0) return null;
    const tmpCtx = new OfflineAudioContext(2, 1, 48000);
    const decoded = await tmpCtx.decodeAudioData(arr);
    return mixAudioOffline(decoded, project.duration, 48000);
  } catch {
    return null;
  }
}

export async function exportProjectWebCodecs(opts: WebCodecsExportOptions): Promise<Blob> {
  const { project, renderFrame, signal, onProgress } = opts;

  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    throw new Error('WebCodecs (VideoEncoder / VideoFrame) is not supported in this browser.');
  }
  if (projectHasHtmlClips(project)) {
    throw new Error(HTML_CLIP_EXPORT_NOTICE);
  }

  const width = project.width & ~1;
  const height = project.height & ~1;
  const fps = project.fps;
  const totalFrames = Math.max(1, project.frameCount);
  const defaultBitrate = Math.max(2_000_000, Math.round((width * height) / (1920 * 1080) * 8_000_000));
  const videoBitrate = opts.videoBitrate ?? defaultBitrate;
  const audioBitrate = opts.audioBitrate ?? 192_000;

  onProgress?.({ phase: 'prepare', frame: 0, totalFrames, fraction: 0 });

  const videoPick = await pickVideoCodec(width, height, fps, videoBitrate);
  const mixedAudio = await loadProjectAudio(project, opts.audioBuffer);
  const audioPick = mixedAudio ? await pickAudioCodec(mixedAudio.sampleRate, mixedAudio.numberOfChannels, audioBitrate) : null;

  const writer = new Mp4Writer({
    video: { codec: videoPick.muxCodec, width, height, fps },
    audio: audioPick && mixedAudio ? { codec: audioPick.muxCodec, sampleRate: mixedAudio.sampleRate, numberOfChannels: mixedAudio.numberOfChannels } : undefined,
  });

  // ---- Video encoding
  let videoErr: Error | null = null;
  const frameDurUs = Math.round(1_000_000 / fps);
  const videoEncoder = new VideoEncoder({
    output(chunk, meta) {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      const rawDesc = meta?.decoderConfig?.description;
      const desc = rawDesc ? new Uint8Array(rawDesc instanceof ArrayBuffer ? rawDesc : (rawDesc as ArrayBufferView).buffer) : undefined;
      writer.addVideoSample(data, chunk.timestamp, chunk.duration ?? frameDurUs, chunk.type === 'key', desc);
    },
    error(e) {
      videoErr = e instanceof Error ? e : new Error(String(e));
    },
  });
  videoEncoder.configure(videoPick.config);

  const keyInterval = Math.max(1, Math.round(fps * 2));
  try {
    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
      if (videoErr) throw videoErr;

      const canvas = await renderFrame(i);
      const tsUs = Math.round((i * 1_000_000) / fps);
      const vf = new VideoFrame(canvas, { timestamp: tsUs, duration: frameDurUs });
      try {
        videoEncoder.encode(vf, { keyFrame: i % keyInterval === 0 });
      } finally {
        vf.close();
      }

      while (videoEncoder.encodeQueueSize > 8) {
        if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
        if (videoErr) throw videoErr;
        await new Promise((r) => setTimeout(r, 8));
      }

      onProgress?.({
        phase: 'video',
        frame: i + 1,
        totalFrames,
        fraction: ((i + 1) / totalFrames) * (audioPick && mixedAudio ? 0.85 : 0.95),
      });
    }
    await videoEncoder.flush();
    if (videoErr) throw videoErr;
  } finally {
    if (videoEncoder.state !== 'closed') videoEncoder.close();
  }

  // ---- Audio encoding (when present & supported)
  if (audioPick && mixedAudio) {
    if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
    onProgress?.({ phase: 'audio', frame: totalFrames, totalFrames, fraction: 0.88 });

    let audioErr: Error | null = null;
    const audioEncoder = new AudioEncoder({
      output(chunk, meta) {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        const rawDesc = meta?.decoderConfig?.description;
        const desc = rawDesc ? new Uint8Array(rawDesc instanceof ArrayBuffer ? rawDesc : (rawDesc as ArrayBufferView).buffer) : undefined;
        writer.addAudioSample(data, chunk.timestamp, chunk.duration ?? Math.round((1024 * 1_000_000) / mixedAudio.sampleRate), desc);
      },
      error(e) {
        audioErr = e instanceof Error ? e : new Error(String(e));
      },
    });
    audioEncoder.configure(audioPick.config);

    try {
      const chCount = mixedAudio.numberOfChannels;
      const sr = mixedAudio.sampleRate;
      const chunkFrames = 4096;
      const channels = Array.from({ length: chCount }, (_, c) => mixedAudio.getChannelData(c));
      for (let off = 0; off < mixedAudio.length; off += chunkFrames) {
        if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
        if (audioErr) throw audioErr;
        const n = Math.min(chunkFrames, mixedAudio.length - off);
        const planar = new Float32Array(n * chCount);
        for (let c = 0; c < chCount; c++) {
          planar.set(channels[c].subarray(off, off + n), c * n);
        }
        const ad = new AudioData({
          format: 'f32-planar',
          sampleRate: sr,
          numberOfFrames: n,
          numberOfChannels: chCount,
          timestamp: Math.round((off * 1_000_000) / sr),
          data: planar,
        });
        try {
          audioEncoder.encode(ad);
        } finally {
          ad.close();
        }
      }
      await audioEncoder.flush();
      if (audioErr) throw audioErr;
    } finally {
      if (audioEncoder.state !== 'closed') audioEncoder.close();
    }
  }

  onProgress?.({ phase: 'mux', frame: totalFrames, totalFrames, fraction: 0.98 });
  const bytes = writer.finalize();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: 'video/mp4' });
}

export function downloadMp4Blob(blob: Blob, filename = 'export.mp4'): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
