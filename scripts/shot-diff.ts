// How two screenshots of the interface differ — sensitive to a small new button or label, not to JPEG
// noise: both are scaled to the same 800 px wide RGB picture, cut into 16x16 tiles, and evaluated
// with src/core/visual-diff.ts (five-metric RGB tolerance + 4% tile-change rule). A different size or
// aspect is a change by itself. Used by the acceptance for the Chinese manual's screenshots
// (scripts/acceptance.ts) and runnable on its own:
//   node scripts/shot-diff.ts a.jpg b.jpg [--tolerance] [--heatmap out.png]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  compareFrameRgb,
  evaluateVisualTolerance,
  type VisualDiffMetrics,
  type VisualToleranceResult,
  type VisualToleranceThresholds,
} from '../src/core/visual-diff.ts';
import { encodePngRgba } from '../src/render/spectrogram-draw.ts';

const W = 800;
const TILE = 16;
const TILE_LIMIT_RGB = 0.04 * 255;

function size(file: string): [number, number] {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8', windowsHide: true });
  const [w, h] = r.stdout.trim().split(',').map(Number);
  return [w, h];
}

function rgb24(file: string, w: number, h: number): Buffer {
  return spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `scale=${w}:${h}:flags=area,format=rgb24`, '-f', 'rawvideo', '-'], { windowsHide: true, maxBuffer: 1 << 26 }).stdout as Buffer;
}

export interface ShotDiffOptions {
  /** Use 5-metric cross-GPU visual tolerance mode instead of the 4% tile threshold */
  tolerance?: boolean | Partial<VisualToleranceThresholds>;
  /** Optional path to write an RGBA diff heatmap PNG */
  heatmapOut?: string;
}

export interface ShotDiff {
  /** the pictures have different sizes (another layout) */
  resized: boolean;
  /** tiles whose look changed (> 4% mean RGB diff) */
  tiles: number;
  /** their share of the picture (%) */
  area: number;
  /** the largest tile difference (%) and where it is (fractions of the picture) */
  worst: number;
  at: [number, number];
  /** mean difference over the whole picture (%) */
  mean: number;
  changed: boolean;
  /** Five-metric RGB visual diff (0-255 scale; far_pixels fraction 0..1) */
  metrics: VisualDiffMetrics;
  /** Evaluation against visual tolerance thresholds (v1 defaults or custom) */
  tolerance: VisualToleranceResult;
}

export function shotDiff(a: string, b: string, opts: ShotDiffOptions = {}): ShotDiff {
  const [aw, ah] = size(a);
  const [bw, bh] = size(b);
  const resized = Math.abs(aw / ah - bw / bh) > 0.01 || Math.abs(aw - bw) > 2;
  const h = Math.max(TILE, Math.round((W * ah) / aw / TILE) * TILE);
  const pa = rgb24(a, W, h);
  const pb = rgb24(b, W, h);

  const tolOverrides = typeof opts.tolerance === 'object' ? opts.tolerance : undefined;
  const cmp = compareFrameRgb(pa, pb, W, h, {
    channels: 3,
    blockSize: TILE,
    farPixelChannelDelta: tolOverrides?.farPixelChannelDelta,
    includeHeatmap: Boolean(opts.heatmapOut),
  });

  if (opts.heatmapOut && cmp.heatmap) {
    const outPath = path.resolve(opts.heatmapOut);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, encodePngRgba(cmp.heatmap, W, h));
  }

  let tiles = 0;
  for (let i = 0; i < cmp.blockDiffs.length; i++) {
    if (cmp.blockDiffs[i] > TILE_LIMIT_RGB) tiles++;
  }
  const area = (tiles / Math.max(1, cmp.blockDiffs.length)) * 100;
  const tol = evaluateVisualTolerance(cmp.metrics, tolOverrides);
  const changed = opts.tolerance ? resized || !tol.passed : resized || tiles > 0;

  return {
    resized,
    tiles,
    area: +area.toFixed(1),
    worst: +((cmp.metrics.largest_block / 255) * 100).toFixed(1),
    at: [+cmp.worstBlock.normX.toFixed(2), +cmp.worstBlock.normY.toFixed(2)],
    mean: +((cmp.metrics.mean_pixel / 255) * 100).toFixed(2),
    changed,
    metrics: cmp.metrics,
    tolerance: tol,
  };
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('shot-diff.ts')) {
  const args = process.argv.slice(2);
  const files: string[] = [];
  let tolerance = false;
  let heatmapOut: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--tolerance') tolerance = true;
    else if (arg === '--heatmap' && i + 1 < args.length) heatmapOut = args[++i];
    else files.push(arg);
  }
  const [a, b] = files;
  if (a && b) {
    const res = shotDiff(a, b, { tolerance, heatmapOut });
    console.log(JSON.stringify(res));
    if (tolerance && res.changed) process.exit(1);
  }
}
