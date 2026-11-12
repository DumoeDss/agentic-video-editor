// Frame-accurate, deterministic video frame extraction with a disk cache.
//
// Source time 0 is the first presented video frame. The frame shown at source time t is the last
// frame whose pts <= t (see frameIndexAt in src/core/timeline.ts). Frame k is extracted by an
// accurate ffmpeg seek to just before pts[k] and taking frames in presentation order, so the
// same k always yields the same image no matter which batch it was decoded in.
import fs from 'node:fs';
import path from 'node:path';
import { FFMPEG, FFPROBE, ffmpegLimiter, runOk } from './ffmpeg.ts';
import { cacheSubdir } from './paths.ts';
import type { AssetInfo } from '../core/types.ts';

export interface PtsIndex {
  /** absolute pts (s) of the first presented frame */
  first: number;
  /** pts relative to `first`, ascending */
  pts: number[];
}

const indexMemo = new Map<string, Promise<PtsIndex>>();

function assetKey(a: AssetInfo): string {
  return `${a.id}-${a.version}`;
}

export function getPtsIndex(asset: AssetInfo): Promise<PtsIndex> {
  const key = assetKey(asset);
  let p = indexMemo.get(key);
  if (!p) {
    p = loadIndex(asset);
    indexMemo.set(key, p);
    p.catch(() => indexMemo.delete(key));
  }
  return p;
}

async function loadIndex(asset: AssetInfo): Promise<PtsIndex> {
  const file = path.join(cacheSubdir('vindex'), assetKey(asset) + '.json');
  if (fs.existsSync(file)) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      /* rebuild */
    }
  }
  const r = await runOk(
    FFPROBE,
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', asset.path],
    'ffprobe (frame index)',
  );
  const pts: number[] = [];
  for (const line of r.stdout.toString('utf8').split(/\r?\n/)) {
    if (!line) continue;
    const [t, flags = ''] = line.split(',');
    if (flags.includes('D')) continue; // discarded (edit-list pre-roll)
    const v = parseFloat(t);
    if (Number.isFinite(v)) pts.push(v);
  }
  let idx: PtsIndex;
  if (pts.length === 0) {
    // no timestamps in the container: assume constant frame rate
    const fps = asset.fps ?? 30;
    const n = Math.max(1, Math.round((asset.duration ?? 1) * fps));
    idx = { first: asset.videoStart ?? 0, pts: Array.from({ length: n }, (_, i) => i / fps) };
  } else {
    pts.sort((a, b) => a - b);
    const uniq: number[] = [];
    for (const v of pts) if (!uniq.length || v - uniq[uniq.length - 1] > 1e-6) uniq.push(v);
    const first = uniq[0];
    idx = { first, pts: uniq.map((v) => Math.round((v - first) * 1e6) / 1e6) };
  }
  fs.writeFileSync(file, JSON.stringify(idx));
  return idx;
}

// ------------------------------------------------------------------ extraction
const inflight = new Map<string, Promise<void>>();

function frameDir(asset: AssetInfo): string {
  const d = path.join(cacheSubdir('vframes'), assetKey(asset));
  fs.mkdirSync(d, { recursive: true });
  return d;
}

export function frameExt(asset: AssetInfo): 'jpg' | 'png' {
  return asset.hasAlpha ? 'png' : 'jpg';
}

export function framePath(asset: AssetInfo, k: number): string {
  return path.join(frameDir(asset), `${k}.${frameExt(asset)}`);
}

/** Make sure frames `ks` of the asset exist in the cache (batched, parallel, de-duplicated). */
export async function ensureFrames(asset: AssetInfo, ks: Iterable<number>): Promise<void> {
  const idx = await getPtsIndex(asset);
  const n = idx.pts.length;
  const want = [...new Set([...ks].map((k) => Math.max(0, Math.min(n - 1, k))))].sort((a, b) => a - b);
  const waits: Promise<void>[] = [];
  const missing: number[] = [];
  for (const k of want) {
    const f = inflight.get(`${assetKey(asset)}:${k}`);
    if (f) waits.push(f);
    else if (!fs.existsSync(framePath(asset, k))) missing.push(k);
  }
  // group into contiguous runs (small gaps are decoded through), capped in length for parallelism
  const GAP = 10;
  const MAX_RUN = 120;
  const runs: Array<[number, number]> = [];
  for (const k of missing) {
    const last = runs[runs.length - 1];
    if (last && k - last[1] <= GAP && k - last[0] < MAX_RUN) last[1] = k;
    else runs.push([k, k]);
  }
  for (const [a, b] of runs) {
    const p = ffmpegLimiter.run(() => extractRun(asset, idx, a, b));
    for (let k = a; k <= b; k++) inflight.set(`${assetKey(asset)}:${k}`, p);
    p.finally(() => {
      for (let k = a; k <= b; k++) if (inflight.get(`${assetKey(asset)}:${k}`) === p) inflight.delete(`${assetKey(asset)}:${k}`);
    }).catch(() => {});
    waits.push(p);
  }
  await Promise.all(waits);
}

let runCounter = 0;

async function extractRun(asset: AssetInfo, idx: PtsIndex, a: number, b: number): Promise<void> {
  const dir = frameDir(asset);
  const ext = frameExt(asset);
  const tmp = path.join(dir, `.tmp-${process.pid}-${++runCounter}`);
  fs.mkdirSync(tmp, { recursive: true });
  const count = b - a + 1;
  // seek target: absolute pts of frame a, minus half a millisecond, relative to the container start
  const seek = idx.first + idx.pts[a] - (asset.formatStart ?? 0) - 0.0005;
  const args = ['-v', 'error', '-nostdin'];
  if (a > 0 && seek > 0) args.push('-ss', seek.toFixed(6));
  args.push('-i', asset.path, '-map', '0:v:0', '-frames:v', String(count), '-fps_mode', 'passthrough');
  if (ext === 'jpg') {
    // full-range BT.601 is what browsers assume for JPEG; convert explicitly from the source matrix
    args.push('-vf', 'scale=out_color_matrix=bt601:out_range=pc:flags=accurate_rnd+full_chroma_int', '-pix_fmt', 'yuvj444p', '-q:v', '2');
  } else {
    args.push('-vf', 'format=rgba');
  }
  args.push('-start_number', String(a), path.join(tmp, `%d.${ext}`));
  try {
    await runOk(FFMPEG, args, `extracting frames ${a}-${b} of ${path.basename(asset.path)}`);
    let lastGood: string | null = null;
    for (let k = a; k <= b; k++) {
      const src = path.join(tmp, `${k}.${ext}`);
      const dst = framePath(asset, k);
      if (fs.existsSync(src)) {
        fs.renameSync(src, dst);
        lastGood = dst;
      } else if (lastGood) {
        // decoder produced fewer frames than the index promised (rare; truncated files): hold the last one
        fs.copyFileSync(lastGood, dst);
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
