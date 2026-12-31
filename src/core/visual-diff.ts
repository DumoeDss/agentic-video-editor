// Five-metric cross-GPU visual tolerance regression (0-255 RGB scale):
//   1. largest_block: max 16x16 block mean absolute RGB difference (0-255)
//   2. mean_block:    mean across all 16x16 blocks of block mean absolute RGB difference (0-255)
//   3. mean_pixel:    mean across all pixels of (|dR| + |dG| + |dB|) / 3 (0-255)
//   4. far_pixels:    fraction [0..1] of pixels where max(|dR|, |dG|, |dB|) >= 8
//   5. flicker:       max adjacent-frame signed 16x16 block diff delta across RGB channels (0-255)
// Pure MIT clean-room TypeScript with zero external dependencies.

export interface VisualDiffMetrics {
  /** Max 16x16 block mean absolute RGB diff (0-255 scale) */
  largest_block: number;
  /** Mean across 16x16 blocks of mean absolute RGB diff (0-255 scale) */
  mean_block: number;
  /** Whole-image mean absolute RGB diff per pixel channel (0-255 scale) */
  mean_pixel: number;
  /** Fraction [0..1] of pixels with any RGB channel diff >= farPixelChannelDelta (default 8) */
  far_pixels: number;
  /** Max adjacent-frame signed block diff delta across RGB channels (0-255 scale) */
  flicker: number;
}

export interface VisualToleranceThresholds {
  largest_block: number;
  mean_block: number;
  mean_pixel: number;
  far_pixels: number;
  flicker: number;
  /** Channel delta threshold defining a "far pixel" (default 8 on 0-255 scale) */
  farPixelChannelDelta: number;
  /** Spatial block size in pixels (default 16) */
  blockSize: number;
}

/** Default v1 cross-GPU visual tolerance thresholds (RGB 0-255 scale; far_pixels fraction 0..1). */
export const DEFAULT_VISUAL_TOLERANCE_V1: Readonly<VisualToleranceThresholds> = {
  largest_block: 6.0,
  mean_block: 1.5,
  mean_pixel: 1.5,
  far_pixels: 0.005,
  flicker: 4.0,
  farPixelChannelDelta: 8,
  blockSize: 16,
};

export interface VisualToleranceViolation {
  metric: keyof VisualDiffMetrics;
  value: number;
  limit: number;
}

export interface VisualToleranceResult {
  passed: boolean;
  thresholds: VisualToleranceThresholds;
  violations: VisualToleranceViolation[];
}

export interface WorstBlockInfo {
  bx: number;
  by: number;
  x: number;
  y: number;
  w: number;
  h: number;
  diff: number;
  /** Normalized center coordinates in [0, 1] */
  normX: number;
  normY: number;
}

export interface CompareFrameOptions {
  /** Pixel stride: 3 (RGB24) or 4 (RGBA32). Auto-detected from buffer size if omitted. */
  channels?: 3 | 4;
  /** Block size in pixels (default 16) */
  blockSize?: number;
  /** Channel delta for far_pixels (default 8) */
  farPixelChannelDelta?: number;
  /** Optional previous frame's signed block diffs (length = cols*rows*3) to compute flicker */
  prevSignedBlocks?: Float32Array | null;
  /** When true, also returns an RGBA8 diff heatmap buffer */
  includeHeatmap?: boolean;
  /** Amplification factor for heatmap brightness (default 8) */
  heatmapGain?: number;
}

export interface FrameVisualDiff {
  width: number;
  height: number;
  cols: number;
  rows: number;
  blockSize: number;
  metrics: VisualDiffMetrics;
  farPixelCount: number;
  totalPixels: number;
  worstBlock: WorstBlockInfo;
  /** Per-block mean absolute RGB diff (length = cols * rows) */
  blockDiffs: Float32Array;
  /** Per-block signed mean RGB diff (length = cols * rows * 3: R, G, B) for flicker computation */
  signedBlockDiffs: Float32Array;
  /** Optional RGBA8 diff heatmap buffer (width * height * 4) */
  heatmap?: Uint8Array;
}

export interface FlickerResult {
  flicker: number;
  worstBlock: { bx: number; by: number; x: number; y: number; channel: 'R' | 'G' | 'B'; delta: number };
}

export interface SequenceVisualDiff {
  width: number;
  height: number;
  frameCount: number;
  perFrame: Array<{ index: number; metrics: VisualDiffMetrics; worstBlock: WorstBlockInfo; passed: boolean }>;
  /** Worst (maximum) value of each of the 5 metrics across all frames */
  worst: VisualDiffMetrics;
  /** Frame index that produced the worst value for each metric */
  worstFrameIndex: Record<keyof VisualDiffMetrics, number>;
  tolerance: VisualToleranceResult;
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

function round6(v: number): number {
  return Math.round(v * 1000000) / 1000000;
}

function resolveChannels(buf: Uint8Array, width: number, height: number, explicit?: 3 | 4): 3 | 4 {
  if (explicit) return explicit;
  const pixels = width * height;
  if (buf.length >= pixels * 4) return 4;
  if (buf.length >= pixels * 3) return 3;
  throw new Error(`buffer length ${buf.length} is too small for ${width}x${height} RGB/RGBA image`);
}

export function resolveThresholds(overrides?: Partial<VisualToleranceThresholds>): VisualToleranceThresholds {
  return { ...DEFAULT_VISUAL_TOLERANCE_V1, ...overrides };
}

/** Compare a 5-metric result against visual tolerance thresholds. */
export function evaluateVisualTolerance(
  metrics: VisualDiffMetrics,
  overrides?: Partial<VisualToleranceThresholds>,
): VisualToleranceResult {
  const thresholds = resolveThresholds(overrides);
  const violations: VisualToleranceViolation[] = [];
  const keys: Array<keyof VisualDiffMetrics> = ['largest_block', 'mean_block', 'mean_pixel', 'far_pixels', 'flicker'];
  for (const metric of keys) {
    const value = metrics[metric];
    const limit = thresholds[metric];
    if (value > limit) violations.push({ metric, value, limit });
  }
  return { passed: violations.length === 0, thresholds, violations };
}

/**
 * Compute adjacent-frame flicker from two consecutive frames' signed 16x16 block RGB diffs.
 * Returns the maximum |signed_t(b, c) - signed_{t-1}(b, c)| across all blocks and RGB channels.
 */
export function computeBlockFlicker(
  prevSignedBlocks: Float32Array,
  currSignedBlocks: Float32Array,
  cols: number,
  rows: number,
  blockSize = 16,
): FlickerResult {
  const n = Math.min(prevSignedBlocks.length, currSignedBlocks.length);
  const channelNames: readonly ('R' | 'G' | 'B')[] = ['R', 'G', 'B'];
  let maxDelta = 0;
  let worstBx = 0;
  let worstBy = 0;
  let worstCh: 'R' | 'G' | 'B' = 'R';
  for (let i = 0; i < n; i++) {
    const delta = Math.abs(currSignedBlocks[i] - prevSignedBlocks[i]);
    if (delta > maxDelta) {
      maxDelta = delta;
      const bi = Math.floor(i / 3);
      worstBx = bi % cols;
      worstBy = Math.floor(bi / cols);
      worstCh = channelNames[i % 3];
    }
  }
  return {
    flicker: round4(maxDelta),
    worstBlock: {
      bx: worstBx,
      by: worstBy,
      x: worstBx * blockSize,
      y: worstBy * blockSize,
      channel: worstCh,
      delta: round4(maxDelta),
    },
  };
}

/**
 * Build an RGBA8 visual diff heatmap buffer from two RGB/RGBA frames.
 * Exact pixels render dark desaturated grayscale; small diffs glow cyan/amber; far pixels (>= threshold) glow bright red/white.
 */
export function buildDiffHeatmap(
  a: Uint8Array,
  b: Uint8Array,
  width: number,
  height: number,
  opts: { channels?: 3 | 4; farPixelChannelDelta?: number; gain?: number } = {},
): Uint8Array {
  const chA = resolveChannels(a, width, height, opts.channels);
  const chB = resolveChannels(b, width, height, opts.channels);
  const farThr = opts.farPixelChannelDelta ?? DEFAULT_VISUAL_TOLERANCE_V1.farPixelChannelDelta;
  const gain = opts.gain ?? 8;
  const total = width * height;
  const out = new Uint8Array(total * 4);

  for (let i = 0; i < total; i++) {
    const oa = i * chA;
    const ob = i * chB;
    const dr = Math.abs(a[oa] - b[ob]);
    const dg = Math.abs(a[oa + 1] - b[ob + 1]);
    const db = Math.abs(a[oa + 2] - b[ob + 2]);
    const maxD = Math.max(dr, dg, db);
    const meanD = (dr + dg + db) / 3;
    const di = i * 4;
    if (maxD === 0) {
      // Dim context from reference luma
      const y = Math.round((0.2126 * a[oa] + 0.7152 * a[oa + 1] + 0.0722 * a[oa + 2]) * 0.22);
      out[di] = y;
      out[di + 1] = y;
      out[di + 2] = Math.min(255, y + 6);
      out[di + 3] = 255;
    } else if (maxD >= farThr) {
      const hot = Math.min(255, Math.round(140 + maxD * 2.5));
      out[di] = 255;
      out[di + 1] = Math.min(255, Math.max(30, Math.round((maxD - farThr) * 4)));
      out[di + 2] = maxD > 48 ? Math.min(255, hot) : 32;
      out[di + 3] = 255;
    } else {
      const amp = Math.min(255, Math.round(meanD * gain + 40));
      out[di] = Math.min(255, Math.round(amp * 0.25));
      out[di + 1] = amp;
      out[di + 2] = Math.min(255, Math.round(amp * 0.9 + 30));
      out[di + 3] = 255;
    }
  }
  return out;
}

/**
 * Compare two RGB/RGBA frames using the 5-metric visual tolerance suite (0-255 RGB scale).
 */
export function compareFrameRgb(
  a: Uint8Array,
  b: Uint8Array,
  width: number,
  height: number,
  opts: CompareFrameOptions = {},
): FrameVisualDiff {
  if (width <= 0 || height <= 0) throw new Error(`invalid dimensions ${width}x${height}`);
  const chA = resolveChannels(a, width, height, opts.channels);
  const chB = resolveChannels(b, width, height, opts.channels);
  const blockSize = Math.max(1, opts.blockSize ?? DEFAULT_VISUAL_TOLERANCE_V1.blockSize);
  const farThr = opts.farPixelChannelDelta ?? DEFAULT_VISUAL_TOLERANCE_V1.farPixelChannelDelta;

  const cols = Math.ceil(width / blockSize);
  const rows = Math.ceil(height / blockSize);
  const numBlocks = cols * rows;
  const blockDiffs = new Float32Array(numBlocks);
  const signedBlockDiffs = new Float32Array(numBlocks * 3);

  let totalAbsRgb = 0;
  let farPixelCount = 0;
  let sumBlockDiffs = 0;
  let largestBlock = 0;
  let worstBx = 0;
  let worstBy = 0;
  let worstW = blockSize;
  let worstH = blockSize;

  for (let by = 0; by < rows; by++) {
    const y0 = by * blockSize;
    const y1 = Math.min(height, y0 + blockSize);
    for (let bx = 0; bx < cols; bx++) {
      const x0 = bx * blockSize;
      const x1 = Math.min(width, x0 + blockSize);
      let absSum = 0;
      let sR = 0;
      let sG = 0;
      let sB = 0;
      let count = 0;

      for (let y = y0; y < y1; y++) {
        const rowOff = y * width;
        for (let x = x0; x < x1; x++) {
          const pi = rowOff + x;
          const oa = pi * chA;
          const ob = pi * chB;
          const dr = a[oa] - b[ob];
          const dg = a[oa + 1] - b[ob + 1];
          const db = a[oa + 2] - b[ob + 2];
          const adr = dr < 0 ? -dr : dr;
          const adg = dg < 0 ? -dg : dg;
          const adb = db < 0 ? -db : db;
          absSum += adr + adg + adb;
          sR += dr;
          sG += dg;
          sB += db;
          if (adr >= farThr || adg >= farThr || adb >= farThr) farPixelCount++;
          count++;
        }
      }

      totalAbsRgb += absSum;
      const bi = by * cols + bx;
      const meanBlockRgb = count > 0 ? absSum / (3 * count) : 0;
      blockDiffs[bi] = meanBlockRgb;
      signedBlockDiffs[bi * 3] = count > 0 ? sR / count : 0;
      signedBlockDiffs[bi * 3 + 1] = count > 0 ? sG / count : 0;
      signedBlockDiffs[bi * 3 + 2] = count > 0 ? sB / count : 0;
      sumBlockDiffs += meanBlockRgb;
      if (meanBlockRgb > largestBlock) {
        largestBlock = meanBlockRgb;
        worstBx = bx;
        worstBy = by;
        worstW = x1 - x0;
        worstH = y1 - y0;
      }
    }
  }

  const totalPixels = width * height;
  const meanPixel = totalPixels > 0 ? totalAbsRgb / (3 * totalPixels) : 0;
  const meanBlock = numBlocks > 0 ? sumBlockDiffs / numBlocks : 0;
  const farPixels = totalPixels > 0 ? farPixelCount / totalPixels : 0;
  const flicker = opts.prevSignedBlocks
    ? computeBlockFlicker(opts.prevSignedBlocks, signedBlockDiffs, cols, rows, blockSize).flicker
    : 0;

  const wx = worstBx * blockSize;
  const wy = worstBy * blockSize;
  const worstBlock: WorstBlockInfo = {
    bx: worstBx,
    by: worstBy,
    x: wx,
    y: wy,
    w: worstW,
    h: worstH,
    diff: round4(largestBlock),
    normX: round4((wx + worstW * 0.5) / width),
    normY: round4((wy + worstH * 0.5) / height),
  };

  const metrics: VisualDiffMetrics = {
    largest_block: round4(largestBlock),
    mean_block: round4(meanBlock),
    mean_pixel: round4(meanPixel),
    far_pixels: round6(farPixels),
    flicker: round4(flicker),
  };

  const heatmap = opts.includeHeatmap
    ? buildDiffHeatmap(a, b, width, height, {
        channels: chA === chB ? chA : undefined,
        farPixelChannelDelta: farThr,
        gain: opts.heatmapGain,
      })
    : undefined;

  return {
    width,
    height,
    cols,
    rows,
    blockSize,
    metrics,
    farPixelCount,
    totalPixels,
    worstBlock,
    blockDiffs,
    signedBlockDiffs,
    ...(heatmap ? { heatmap } : {}),
  };
}

/** Compare two equal-length sequences of RGB/RGBA frames across all 5 metrics including flicker. */
export function compareSequenceRgb(
  seqA: Uint8Array[],
  seqB: Uint8Array[],
  width: number,
  height: number,
  opts: { channels?: 3 | 4; thresholds?: Partial<VisualToleranceThresholds> } = {},
): SequenceVisualDiff {
  const n = Math.min(seqA.length, seqB.length);
  const thresholds = resolveThresholds(opts.thresholds);
  const perFrame: SequenceVisualDiff['perFrame'] = [];
  const worst: VisualDiffMetrics = { largest_block: 0, mean_block: 0, mean_pixel: 0, far_pixels: 0, flicker: 0 };
  const worstFrameIndex: Record<keyof VisualDiffMetrics, number> = {
    largest_block: 0,
    mean_block: 0,
    mean_pixel: 0,
    far_pixels: 0,
    flicker: 0,
  };

  let prevSigned: Float32Array | null = null;
  for (let i = 0; i < n; i++) {
    const r = compareFrameRgb(seqA[i], seqB[i], width, height, {
      channels: opts.channels,
      blockSize: thresholds.blockSize,
      farPixelChannelDelta: thresholds.farPixelChannelDelta,
      prevSignedBlocks: prevSigned,
    });
    prevSigned = r.signedBlockDiffs;
    const ev = evaluateVisualTolerance(r.metrics, thresholds);
    perFrame.push({ index: i, metrics: r.metrics, worstBlock: r.worstBlock, passed: ev.passed });
    for (const key of ['largest_block', 'mean_block', 'mean_pixel', 'far_pixels', 'flicker'] as const) {
      if (r.metrics[key] > worst[key]) {
        worst[key] = r.metrics[key];
        worstFrameIndex[key] = i;
      }
    }
  }

  return {
    width,
    height,
    frameCount: n,
    perFrame,
    worst,
    worstFrameIndex,
    tolerance: evaluateVisualTolerance(worst, thresholds),
  };
}
