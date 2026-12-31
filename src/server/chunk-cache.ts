// Content-addressed fMP4 chunk cache (.cache/chunks/<hash>.m4s) with atomic writes,
// LRU touch-on-hit, fMP4 chunk encoding, and zero-reencode final audio/faststart muxing.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { ChunkPlan, PlannedChunk } from '../core/chunk-plan.ts';
import { touchChunkFile } from './cache.ts';
import { FFMPEG, runOk } from './ffmpeg.ts';
import { cacheSubdir } from './paths.ts';
import { SAMPLE_RATE } from './audio.ts';

export interface ResolvedChunkEntry {
  chunk: PlannedChunk;
  /** True when the chunk was served directly from `.cache/chunks/<hash>.m4s`. */
  hit: boolean;
  /** Path to the `.m4s` chunk file once present (immediately set on hit; set after render on miss). */
  file?: string;
}

export interface ChunkCacheLookup {
  entries: ResolvedChunkEntry[];
  chunksTotal: number;
  chunksHit: number;
  chunksToRender: number;
  chunksUncacheable: number;
}

export function chunkCacheDir(overrideDir?: string): string {
  const dir = overrideDir ? path.resolve(overrideDir) : cacheSubdir('chunks');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function chunkFilePath(hash: string, overrideDir?: string): string {
  return path.join(chunkCacheDir(overrideDir), `${hash}.m4s`);
}

/** Check whether a non-empty cached fMP4 chunk exists for `hash`. */
export function hasChunk(hash: string, overrideDir?: string): boolean {
  const p = chunkFilePath(hash, overrideDir);
  try {
    const st = fs.statSync(p);
    return st.isFile() && st.size > 32;
  } catch {
    return false;
  }
}

/** Look up a cached fMP4 chunk by content hash; touches its mtime for LRU on hit. */
export function lookupChunk(hash: string, overrideDir?: string): string | null {
  const p = chunkFilePath(hash, overrideDir);
  try {
    const st = fs.statSync(p);
    if (!st.isFile() || st.size <= 32) return null;
    touchChunkFile(p);
    return p;
  } catch {
    return null;
  }
}

/** Create a unique temporary `.tmp.m4s` path inside the chunk cache (or temp) directory. */
export function tempChunkPath(hash: string, overrideDir?: string): string {
  const nonce = crypto.randomBytes(4).toString('hex');
  return path.join(chunkCacheDir(overrideDir), `${hash}.${process.pid}.${nonce}.tmp.m4s`);
}

/**
 * Atomically commit a freshly encoded fMP4 temp file into `.cache/chunks/<hash>.m4s`.
 * Returns the final cached path.
 */
export function storeChunkAtomic(hash: string, tempFile: string, overrideDir?: string): string {
  const st = fs.statSync(tempFile);
  if (!st.isFile() || st.size <= 32) {
    throw new Error(`refusing to cache invalid chunk file (${st.size} bytes): ${tempFile}`);
  }
  const dest = chunkFilePath(hash, overrideDir);
  try {
    fs.renameSync(tempFile, dest);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'EXDEV' || code === 'EPERM' || code === 'EEXIST') {
      fs.copyFileSync(tempFile, dest);
      fs.rmSync(tempFile, { force: true });
    } else {
      throw e;
    }
  }
  touchChunkFile(dest);
  return dest;
}

/** Match every planned chunk against the on-disk chunk cache. */
export function resolveChunkPlanWithCache(plan: ChunkPlan, overrideDir?: string): ChunkCacheLookup {
  let chunksHit = 0;
  let chunksUncacheable = 0;
  const entries: ResolvedChunkEntry[] = plan.chunks.map((chunk) => {
    if (!chunk.cacheable) {
      chunksUncacheable++;
      return { chunk, hit: false };
    }
    const cached = lookupChunk(chunk.hash, overrideDir);
    if (cached) {
      chunksHit++;
      return { chunk, hit: true, file: cached };
    }
    return { chunk, hit: false };
  });
  return {
    entries,
    chunksTotal: plan.chunks.length,
    chunksHit,
    chunksToRender: plan.chunks.length - chunksHit,
    chunksUncacheable,
  };
}

export interface Fmp4ChunkEncoderOpts {
  width: number;
  height: number;
  fps: number;
  crf: string | number;
  preset: string;
  outFile: string;
}

export interface Fmp4ChunkEncoderHandle {
  process: ChildProcess;
  stdin: NodeJS.WritableStream;
  done: Promise<number>;
  getStderr: () => string;
  getError: () => Error | null;
}

/**
 * Spawn an ffmpeg process that encodes raw I420 BT.709 frames from stdin into a single
 * fragmented MP4 chunk (`-bf 0 -movflags +empty_moov+default_base_moof+frag_keyframe`).
 */
export function spawnFmp4ChunkEncoder(opts: Fmp4ChunkEncoderOpts): Fmp4ChunkEncoderHandle {
  fs.mkdirSync(path.dirname(opts.outFile), { recursive: true });
  const args = [
    '-v', 'error', '-y',
    '-f', 'rawvideo',
    '-pix_fmt', 'yuv420p',
    '-s', `${opts.width}x${opts.height}`,
    '-framerate', String(opts.fps),
    '-colorspace', 'bt709',
    '-color_primaries', 'bt709',
    '-color_trc', 'bt709',
    '-color_range', 'tv',
    '-i', 'pipe:0',
    '-an',
    '-c:v', 'libx264',
    '-preset', opts.preset,
    '-crf', String(opts.crf),
    '-bf', '0',
    '-colorspace', 'bt709',
    '-color_primaries', 'bt709',
    '-color_trc', 'bt709',
    '-color_range', 'tv',
    '-movflags', '+empty_moov+default_base_moof+frag_keyframe',
    '-f', 'mp4',
    opts.outFile,
  ];
  const proc = spawn(FFMPEG, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  let ffErr = '';
  let encErr: Error | null = null;
  proc.stderr!.on('data', (d: Buffer) => {
    ffErr += d.toString();
  });
  proc.stdin!.on('error', (e) => {
    encErr = new Error(`ffmpeg chunk encoder stopped accepting frames (${e.message}): ${ffErr.trim().slice(-400)}`);
  });
  const done = new Promise<number>((resolve, reject) => {
    proc.on('error', (e) => reject(new Error(`cannot start ffmpeg: ${e.message}`)));
    proc.on('close', (code) => resolve(code ?? -1));
  });
  return {
    process: proc,
    stdin: proc.stdin!,
    done,
    getStderr: () => ffErr,
    getError: () => encErr,
  };
}

/**
 * Mux a joined video-only fMP4 file with an optional WAV audio track into the final faststart MP4.
 * Always copies the video stream (`-c:v copy`) — zero video re-encoding!
 */
export async function muxJoinedVideoWithAudio(opts: {
  joinedVideoFile: string;
  audioFile: string | null;
  outFile: string;
  preview: boolean;
}): Promise<void> {
  fs.mkdirSync(path.dirname(opts.outFile), { recursive: true });
  const args = ['-v', 'error', '-y', '-i', opts.joinedVideoFile];
  if (opts.audioFile) args.push('-i', opts.audioFile);
  args.push(
    '-map', '0:v:0',
    ...(opts.audioFile ? ['-map', '1:a:0'] : []),
    '-c:v', 'copy',
    ...(opts.audioFile ? ['-c:a', 'aac', '-b:a', opts.preview ? '128k' : '192k', '-ar', String(SAMPLE_RATE), '-shortest'] : []),
    '-movflags', '+faststart',
    opts.outFile,
  );
  await runOk(FFMPEG, args, 'mux joined video');
}
