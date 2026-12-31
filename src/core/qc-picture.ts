// Adaptive per-shot picture defect QC (MAD-normalized: 1.4826 * MAD + local median).
// Detects black_frame, repeated_frame (freeze vs intentional hold), flash/pop, flicker, and
// soft_frame using block luma/chroma, correlation, linear residual, and Laplacian sharpness.
// Pure MIT clean-room TypeScript with zero external dependencies.

export type PictureDefectKind = 'black_frame' | 'repeated_frame' | 'flash' | 'flicker' | 'soft_frame';

export interface DefectBbox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PictureDefect {
  kind: PictureDefectKind;
  severity: 'error' | 'warning';
  /** Start frame index (timeline coordinates, includes firstFrame) */
  frame: number;
  /** Inclusive end frame index */
  endFrame: number;
  /** Start timestamp in seconds */
  time: number;
  /** End timestamp in seconds */
  endTime: number;
  /** Duration in seconds */
  duration: number;
  /** 0-based shot index */
  shot: number;
  /** MAD-normalized anomaly score (higher = more anomalous) */
  score: number;
  /** Bounding box of the anomaly in frame pixel coordinates */
  bbox: DefectBbox;
  message: string;
  metrics: Record<string, number>;
}

export interface ShotSummary {
  index: number;
  startFrame: number;
  endFrame: number;
  startTime: number;
  endTime: number;
  medianLuma: number;
  medianDiff: number;
  medianSharpness: number;
  isStatic: boolean;
}

export interface HoldRange {
  startFrame: number;
  endFrame: number;
  reason?: string;
}

export interface PictureQcOptions {
  /** Spatial block size in pixels (default 16) */
  blockSize?: number;
  /** Sliding local window radius in frames for median/MAD baseline (default 7, window = 15) */
  localWindowRadius?: number;
  /** Whole-frame mean luma ceiling for black frames (0-255, default 12) */
  blackLumaMax?: number;
  /** 95th-percentile luma ceiling for black frames (0-255, default 22) */
  blackP95Max?: number;
  /** Minimum fraction of dark pixels (Y < 16) for black frames (default 0.95) */
  blackFractionMin?: number;
  /** Maximum mean frame-to-frame luma diff to treat as repeated frame (default 0.35) */
  freezeMeanDiffMax?: number;
  /** Maximum single-block luma diff to treat as repeated frame (default 2.0) */
  freezeMaxBlockDiffMax?: number;
  /** Minimum Pearson block correlation to treat as repeated frame (default 0.999) */
  freezeCorrMin?: number;
  /** Shot median frame diff below which a shot is treated as an intentional static hold (default 0.8) */
  movingShotDiffMin?: number;
  /** Minimum MAD z-score for flash/pop detection (default 4.5) */
  flashZMin?: number;
  /** Minimum absolute linear residual (0-255) for global flash detection (default 12) */
  flashAbsResidualMin?: number;
  /** Minimum MAD z-score for flicker oscillation (default 3.0) */
  flickerZMin?: number;
  /** Minimum alternating luma amplitude (0-255) for flicker detection (default 6) */
  flickerAmpMin?: number;
  /** Minimum MAD z-score drop for soft_frame detection (default 4.0) */
  softZMin?: number;
  /** Maximum ratio (frame sharpness / local median sharpness) for soft_frame (default 0.58) */
  softRatioMax?: number;
  /** Minimum shot Laplacian sharpness baseline to evaluate soft_frame (default 12) */
  minSharpnessBaseline?: number;
}

export interface PictureQcInput {
  width: number;
  height: number;
  fps: number;
  /** Raw RGB24 or RGBA32 frame buffers (length >= width*height*channels) */
  frames: Uint8Array[];
  /** Explicit pixel stride (auto-detected if omitted) */
  channels?: 3 | 4;
  /** Timeline frame index corresponding to frames[0] (default 0) */
  firstFrame?: number;
  /** Known shot cut timeline frame indices (e.g. from project.json clip boundaries) */
  shotCuts?: number[];
  /** Known intentional static hold ranges [startFrame, endFrame) */
  holdRanges?: HoldRange[];
  options?: PictureQcOptions;
}

export interface PictureQcReport {
  ok: boolean;
  frameCount: number;
  firstFrame: number;
  fps: number;
  width: number;
  height: number;
  shots: ShotSummary[];
  defects: PictureDefect[];
  counts: Record<PictureDefectKind, number>;
}

const MAD_SCALE = 1.4826;

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function medianOf(arr: number[]): number {
  if (arr.length === 0) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

function robustStats(arr: number[]): { median: number; mad: number; sigma: number } {
  if (arr.length === 0) return { median: 0, mad: 0, sigma: 0 };
  const median = medianOf(arr);
  const devs = arr.map((v) => Math.abs(v - median));
  const mad = medianOf(devs);
  return { median, mad, sigma: MAD_SCALE * mad };
}

/** Leave-one-out local robust baseline within [sStart, sEnd). */
function localBaseline(
  series: Float64Array,
  idx: number,
  sStart: number,
  sEnd: number,
  radius: number,
  skip?: Uint8Array,
): { median: number; mad: number; sigma: number; count: number } {
  const lo = Math.max(sStart, idx - radius);
  const hi = Math.min(sEnd - 1, idx + radius);
  const vals: number[] = [];
  for (let i = lo; i <= hi; i++) {
    if (i === idx) continue;
    if (skip && skip[i]) continue;
    vals.push(series[i]);
  }
  if (vals.length < 3) {
    // widen to whole shot if local window had too few valid neighbors
    vals.length = 0;
    for (let i = sStart; i < sEnd; i++) {
      if (i === idx) continue;
      if (skip && skip[i]) continue;
      vals.push(series[i]);
    }
  }
  if (vals.length === 0) return { median: series[idx], mad: 0, sigma: 0, count: 0 };
  const st = robustStats(vals);
  return { ...st, count: vals.length };
}

interface FrameFeatures {
  meanY: number;
  p95Y: number;
  blackFrac: number;
  sharpness: number;
  luma: Float32Array;
  blockY: Float32Array;
  blockCb: Float32Array;
  blockCr: Float32Array;
  blockLap: Float32Array;
}

function extractFrameFeatures(
  data: Uint8Array,
  w: number,
  h: number,
  ch: 3 | 4,
  blockSize: number,
  cols: number,
  rows: number,
): FrameFeatures {
  const totalPixels = w * h;
  const luma = new Float32Array(totalPixels);
  const hist = new Uint32Array(256);
  const numBlocks = cols * rows;
  const blockY = new Float32Array(numBlocks);
  const blockCb = new Float32Array(numBlocks);
  const blockCr = new Float32Array(numBlocks);
  const blockLap = new Float32Array(numBlocks);
  const blockCounts = new Uint32Array(numBlocks);

  let sumY = 0;
  let blackCount = 0;

  for (let y = 0; y < h; y++) {
    const by = Math.min(rows - 1, Math.floor(y / blockSize));
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const pi = rowOff + x;
      const o = pi * ch;
      const r = data[o];
      const g = data[o + 1];
      const b = data[o + 2];
      const yVal = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const cb = -0.1146 * r - 0.3854 * g + 0.5 * b;
      const cr = 0.5 * r - 0.4542 * g - 0.0458 * b;
      luma[pi] = yVal;
      sumY += yVal;
      const yBin = Math.max(0, Math.min(255, Math.round(yVal)));
      hist[yBin]++;
      if (yVal < 16) blackCount++;

      const bx = Math.min(cols - 1, Math.floor(x / blockSize));
      const bi = by * cols + bx;
      blockY[bi] += yVal;
      blockCb[bi] += cb;
      blockCr[bi] += cr;
      blockCounts[bi]++;
    }
  }

  // 95th percentile luma from histogram
  const target95 = Math.ceil(totalPixels * 0.95);
  let acc = 0;
  let p95Y = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= target95) {
      p95Y = i;
      break;
    }
  }

  // Discrete 3x3 Laplacian variance (sharpness), whole frame & per block
  let lapSumSq = 0;
  let lapCount = 0;
  const blockLapCounts = new Uint32Array(numBlocks);
  for (let y = 1; y < h - 1; y++) {
    const by = Math.min(rows - 1, Math.floor(y / blockSize));
    const rowOff = y * w;
    for (let x = 1; x < w - 1; x++) {
      const pi = rowOff + x;
      const lap = luma[pi - 1] + luma[pi + 1] + luma[pi - w] + luma[pi + w] - 4 * luma[pi];
      const sq = lap * lap;
      lapSumSq += sq;
      lapCount++;
      const bx = Math.min(cols - 1, Math.floor(x / blockSize));
      const bi = by * cols + bx;
      blockLap[bi] += sq;
      blockLapCounts[bi]++;
    }
  }

  for (let bi = 0; bi < numBlocks; bi++) {
    const c = Math.max(1, blockCounts[bi]);
    blockY[bi] /= c;
    blockCb[bi] /= c;
    blockCr[bi] /= c;
    blockLap[bi] = blockLapCounts[bi] > 0 ? blockLap[bi] / blockLapCounts[bi] : 0;
  }

  return {
    meanY: sumY / Math.max(1, totalPixels),
    p95Y,
    blackFrac: blackCount / Math.max(1, totalPixels),
    sharpness: lapCount > 0 ? lapSumSq / lapCount : 0,
    luma,
    blockY,
    blockCb,
    blockCr,
    blockLap,
  };
}

function pearsonCorrYCbCr(a: FrameFeatures, b: FrameFeatures): number {
  const n = a.blockY.length;
  if (n === 0) return 1;
  let maY = 0, mbY = 0, maCb = 0, mbCb = 0, maCr = 0, mbCr = 0;
  for (let i = 0; i < n; i++) {
    maY += a.blockY[i]; mbY += b.blockY[i];
    maCb += a.blockCb[i]; mbCb += b.blockCb[i];
    maCr += a.blockCr[i]; mbCr += b.blockCr[i];
  }
  maY /= n; mbY /= n; maCb /= n; mbCb /= n; maCr /= n; mbCr /= n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    const ya = a.blockY[i] - maY, yb = b.blockY[i] - mbY;
    const cba = a.blockCb[i] - maCb, cbb = b.blockCb[i] - mbCb;
    const cra = a.blockCr[i] - maCr, crb = b.blockCr[i] - mbCr;
    num += ya * yb + cba * cbb + cra * crb;
    da += ya * ya + cba * cba + cra * cra;
    db += yb * yb + cbb * cbb + crb * crb;
  }
  if (da < 1e-4 && db < 1e-4) {
    return Math.abs(maY - mbY) + Math.abs(maCb - mbCb) + Math.abs(maCr - mbCr) < 2.0 ? 1 : 0;
  }
  if (da < 1e-4 || db < 1e-4) return 0;
  return num / Math.sqrt(da * db);
}

function pixelLumaDiffStats(a: Float32Array, b: Float32Array, w: number, h: number, blockSize: number, cols: number, rows: number): { mean: number; maxBlock: number } {
  const total = a.length;
  let sumAll = 0;
  let maxBlock = 0;
  for (let by = 0; by < rows; by++) {
    const y0 = by * blockSize;
    const y1 = Math.min(h, y0 + blockSize);
    for (let bx = 0; bx < cols; bx++) {
      const x0 = bx * blockSize;
      const x1 = Math.min(w, x0 + blockSize);
      let bSum = 0;
      let bCnt = 0;
      for (let y = y0; y < y1; y++) {
        const ro = y * w;
        for (let x = x0; x < x1; x++) {
          const d = Math.abs(b[ro + x] - a[ro + x]);
          bSum += d;
          bCnt++;
        }
      }
      sumAll += bSum;
      const bm = bCnt > 0 ? bSum / bCnt : 0;
      if (bm > maxBlock) maxBlock = bm;
    }
  }
  return { mean: total > 0 ? sumAll / total : 0, maxBlock };
}

function bboxFromScores(
  scores: Float32Array,
  cols: number,
  rows: number,
  blockSize: number,
  width: number,
  height: number,
  minVal: number,
): DefectBbox {
  let maxV = 0;
  let maxIdx = 0;
  for (let i = 0; i < scores.length; i++) {
    if (scores[i] > maxV) {
      maxV = scores[i];
      maxIdx = i;
    }
  }
  if (maxV <= 0) return { x: 0, y: 0, w: width, h: height };
  const thr = Math.max(minVal, maxV * 0.5);
  let minBx = cols;
  let minBy = rows;
  let maxBx = -1;
  let maxBy = -1;
  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) {
      if (scores[by * cols + bx] >= thr) {
        if (bx < minBx) minBx = bx;
        if (by < minBy) minBy = by;
        if (bx > maxBx) maxBx = bx;
        if (by > maxBy) maxBy = by;
      }
    }
  }
  if (maxBx < minBx) {
    minBx = maxBx = maxIdx % cols;
    minBy = maxBy = Math.floor(maxIdx / cols);
  }
  const x = minBx * blockSize;
  const y = minBy * blockSize;
  const x2 = Math.min(width, (maxBx + 1) * blockSize);
  const y2 = Math.min(height, (maxBy + 1) * blockSize);
  return { x, y, w: Math.max(1, x2 - x), h: Math.max(1, y2 - y) };
}

function isInHold(absFrame: number, holds: HoldRange[]): boolean {
  for (const h of holds) {
    if (absFrame >= h.startFrame && absFrame < h.endFrame) return true;
  }
  return false;
}

/**
 * Run adaptive per-shot MAD-normalized video defect QC on a sequence of RGB/RGBA frames.
 */
export function analyzePictureQc(input: PictureQcInput): PictureQcReport {
  const { width, height, fps, frames } = input;
  const firstFrame = input.firstFrame ?? 0;
  const n = frames.length;
  const counts: Record<PictureDefectKind, number> = {
    black_frame: 0,
    repeated_frame: 0,
    flash: 0,
    flicker: 0,
    soft_frame: 0,
  };
  if (n === 0 || width <= 0 || height <= 0) {
    return { ok: true, frameCount: n, firstFrame, fps, width, height, shots: [], defects: [], counts };
  }

  const ch: 3 | 4 = input.channels ?? (frames[0].length >= width * height * 4 ? 4 : 3);
  const o = input.options ?? {};
  const blockSize = Math.max(4, Math.min(o.blockSize ?? 16, Math.floor(Math.min(width, height) / 2)));
  const cols = Math.max(1, Math.ceil(width / blockSize));
  const rows = Math.max(1, Math.ceil(height / blockSize));
  const numBlocks = cols * rows;
  const localRadius = o.localWindowRadius ?? 7;
  const blackLumaMax = o.blackLumaMax ?? 12;
  const blackP95Max = o.blackP95Max ?? 22;
  const blackFractionMin = o.blackFractionMin ?? 0.95;
  const freezeMeanDiffMax = o.freezeMeanDiffMax ?? 0.35;
  const freezeMaxBlockDiffMax = o.freezeMaxBlockDiffMax ?? 2.0;
  const freezeCorrMin = o.freezeCorrMin ?? 0.999;
  const movingShotDiffMin = o.movingShotDiffMin ?? 0.8;
  const flashZMin = o.flashZMin ?? 4.5;
  const flashAbsResidualMin = o.flashAbsResidualMin ?? 12;
  const flickerZMin = o.flickerZMin ?? 3.0;
  const flickerAmpMin = o.flickerAmpMin ?? 6;
  const softZMin = o.softZMin ?? 4.0;
  const softRatioMax = o.softRatioMax ?? 0.58;
  const minSharpnessBaseline = o.minSharpnessBaseline ?? 12;
  const holds = input.holdRanges ?? [];

  // 1. Extract per-frame block & sharpness features
  const feats: FrameFeatures[] = new Array(n);
  const meanY = new Float64Array(n);
  const sharp = new Float64Array(n);
  const isNearBlack = new Uint8Array(n);
  for (let t = 0; t < n; t++) {
    const f = extractFrameFeatures(frames[t], width, height, ch, blockSize, cols, rows);
    feats[t] = f;
    meanY[t] = f.meanY;
    sharp[t] = f.sharpness;
    if (f.meanY <= blackLumaMax && f.p95Y <= blackP95Max && f.blackFrac >= blackFractionMin) {
      isNearBlack[t] = 1;
    }
  }

  // 2. Pairwise & triplet temporal metrics
  const diffMean = new Float64Array(n);
  const blockDiffMean = new Float64Array(n);
  const diffMaxBlock = new Float64Array(n);
  const corrPrev = new Float64Array(n);
  const deltaY = new Float64Array(n);
  const linResMean = new Float64Array(n);
  const linResMax = new Float64Array(n);
  const corrSkip = new Float64Array(n);
  const skipMeanDiff = new Float64Array(n);
  const skipMaxBlockDiff = new Float64Array(n);
  const linResBlocks: Array<Float32Array | null> = new Array(n).fill(null);

  corrPrev[0] = 1;
  for (let t = 1; t < n; t++) {
    const a = feats[t - 1];
    const b = feats[t];
    let sumBlockD = 0;
    let maxBlockD = 0;
    for (let bi = 0; bi < numBlocks; bi++) {
      const dy = Math.abs(b.blockY[bi] - a.blockY[bi]);
      const dc = 0.5 * (Math.abs(b.blockCb[bi] - a.blockCb[bi]) + Math.abs(b.blockCr[bi] - a.blockCr[bi]));
      const d = dy + dc;
      sumBlockD += d;
      if (d > maxBlockD) maxBlockD = d;
    }
    const pix = pixelLumaDiffStats(a.luma, b.luma, width, height, blockSize, cols, rows);
    blockDiffMean[t] = sumBlockD / numBlocks;
    diffMean[t] = Math.max(pix.mean, blockDiffMean[t]);
    diffMaxBlock[t] = Math.max(pix.maxBlock, maxBlockD);
    corrPrev[t] = pearsonCorrYCbCr(a, b);
    deltaY[t] = b.meanY - a.meanY;
  }

  for (let t = 1; t < n - 1; t++) {
    const prev = feats[t - 1];
    const curr = feats[t];
    const next = feats[t + 1];
    corrSkip[t] = pearsonCorrYCbCr(prev, next);
    const res = new Float32Array(numBlocks);
    let sumRes = 0;
    let maxRes = 0;
    let sumSkip = 0;
    let maxSkip = 0;
    for (let bi = 0; bi < numBlocks; bi++) {
      const interpY = 0.5 * (prev.blockY[bi] + next.blockY[bi]);
      const interpCb = 0.5 * (prev.blockCb[bi] + next.blockCb[bi]);
      const interpCr = 0.5 * (prev.blockCr[bi] + next.blockCr[bi]);
      const ry = Math.abs(curr.blockY[bi] - interpY);
      const rc = 0.5 * (Math.abs(curr.blockCb[bi] - interpCb) + Math.abs(curr.blockCr[bi] - interpCr));
      const r = ry + 0.5 * rc;
      res[bi] = r;
      sumRes += r;
      if (r > maxRes) maxRes = r;
      const sd = Math.abs(next.blockY[bi] - prev.blockY[bi]) +
        0.5 * (Math.abs(next.blockCb[bi] - prev.blockCb[bi]) + Math.abs(next.blockCr[bi] - prev.blockCr[bi]));
      sumSkip += sd;
      if (sd > maxSkip) maxSkip = sd;
    }
    linResMean[t] = sumRes / numBlocks;
    linResMax[t] = maxRes;
    skipMeanDiff[t] = sumSkip / numBlocks;
    skipMaxBlockDiff[t] = maxSkip;
    linResBlocks[t] = res;
  }

  // 3. Shot segmentation (provided cuts + auto-detected step cuts, never splitting on 1-frame spikes)
  const cutSet = new Set<number>([0]);
  for (const absCut of input.shotCuts ?? []) {
    const local = absCut - firstFrame;
    if (local > 0 && local < n) cutSet.add(local);
  }
  for (let t = 1; t < n; t++) {
    if (cutSet.has(t)) continue;
    // Step cut: large block Y/Cb/Cr jump from t-1 to t that persists into t+1 (structural or color shift)
    const structuralCut = blockDiffMean[t] > 20 && corrPrev[t] < 0.78;
    const colorStepCut = t + 1 < n && blockDiffMean[t] > 25 && blockDiffMean[t] > Math.max(8, blockDiffMean[t + 1] * 3);
    if (structuralCut || colorStepCut) {
      if (t === n - 1) continue;
      // Ignore 1-frame black dropout or 1-frame flash where t-1 and t+1 match
      if (isNearBlack[t] && !isNearBlack[t + 1]) continue;
      if (skipMeanDiff[t] < blockDiffMean[t] * 0.55) continue;
      if (structuralCut && !colorStepCut && corrSkip[t] > 0.78) continue;
      // Verify the new shot stabilizes at t+1
      if (blockDiffMean[t + 1] < blockDiffMean[t] * 0.65 || corrPrev[t + 1] > 0.78) {
        cutSet.add(t);
      }
    }
  }
  const cutStarts = [...cutSet].sort((a, b) => a - b);
  const shots: ShotSummary[] = [];
  const defects: PictureDefect[] = [];
  const fullBbox: DefectBbox = { x: 0, y: 0, w: width, h: height };

  for (let si = 0; si < cutStarts.length; si++) {
    const sStart = cutStarts[si];
    const sEnd = si + 1 < cutStarts.length ? cutStarts[si + 1] : n;
    const sLen = sEnd - sStart;
    if (sLen <= 0) continue;

    const shotLumas: number[] = [];
    const shotDiffs: number[] = [];
    const shotSharps: number[] = [];
    for (let t = sStart; t < sEnd; t++) {
      shotLumas.push(meanY[t]);
      if (t > sStart) shotDiffs.push(diffMean[t]);
      if (!isNearBlack[t]) shotSharps.push(sharp[t]);
    }
    const stLuma = robustStats(shotLumas);
    const stDiff = robustStats(shotDiffs);
    const stSharp = robustStats(shotSharps);
    const isStatic = shotDiffs.length === 0 || stDiff.median < movingShotDiffMin;

    shots.push({
      index: si,
      startFrame: firstFrame + sStart,
      endFrame: firstFrame + sEnd - 1,
      startTime: round3((firstFrame + sStart) / fps),
      endTime: round3((firstFrame + sEnd) / fps),
      medianLuma: round2(stLuma.median),
      medianDiff: round2(stDiff.median),
      medianSharpness: round2(stSharp.median),
      isStatic,
    });

    // ---- Defect 1: black_frame
    const blackMask = new Uint8Array(n);
    if (stLuma.median > blackLumaMax * 1.5 && sLen >= 3) {
      let t = sStart;
      while (t < sEnd) {
        if (!isNearBlack[t]) {
          t++;
          continue;
        }
        const runStart = t;
        while (t < sEnd && isNearBlack[t]) t++;
        const runEnd = t - 1;
        // Exclude gentle fade-in at shot start or fade-out at shot end
        const atShotStart = runStart === sStart && runEnd + 1 < sEnd && meanY[runEnd + 1] < 40;
        const atShotEnd = runEnd === sEnd - 1 && runStart > sStart && meanY[runStart - 1] < 40;
        if (atShotStart || atShotEnd) continue;

        const base = localBaseline(meanY, runStart, sStart, sEnd, localRadius, isNearBlack);
        const drop = base.median - meanY[runStart];
        const score = drop / Math.max(base.sigma, 2.0);
        if (base.median >= 20 && score >= 4.0) {
          for (let k = runStart; k <= runEnd; k++) blackMask[k] = 1;
          const af = firstFrame + runStart;
          const ae = firstFrame + runEnd;
          defects.push({
            kind: 'black_frame',
            severity: 'error',
            frame: af,
            endFrame: ae,
            time: round3(af / fps),
            endTime: round3((ae + 1) / fps),
            duration: round3((ae - af + 1) / fps),
            shot: si,
            score: round2(score),
            bbox: fullBbox,
            message: `unexpected black frame${ae > af ? `s (${ae - af + 1}f)` : ''} (mean luma ${meanY[runStart].toFixed(1)} vs shot baseline ${base.median.toFixed(1)})`,
            metrics: { meanLuma: round2(meanY[runStart]), baselineLuma: round2(base.median), p95Luma: round2(feats[runStart].p95Y), zScore: round2(score) },
          });
          counts.black_frame++;
        }
      }
    }

    // ---- Defect 2: repeated_frame (freeze vs intentional hold)
    if (!isStatic && sLen >= 3) {
      let t = sStart + 1;
      while (t < sEnd) {
        const repeated =
          !isNearBlack[t] &&
          !isInHold(firstFrame + t, holds) &&
          diffMean[t] <= freezeMeanDiffMax &&
          diffMaxBlock[t] <= freezeMaxBlockDiffMax &&
          corrPrev[t] >= freezeCorrMin;
        if (!repeated) {
          t++;
          continue;
        }
        const runStart = t;
        while (
          t < sEnd &&
          !isNearBlack[t] &&
          !isInHold(firstFrame + t, holds) &&
          diffMean[t] <= freezeMeanDiffMax &&
          diffMaxBlock[t] <= freezeMaxBlockDiffMax &&
          corrPrev[t] >= freezeCorrMin
        ) {
          t++;
        }
        const runEnd = t - 1;
        const repLen = runEnd - runStart + 1;
        const score = (stDiff.median - diffMean[runStart]) / Math.max(stDiff.sigma, 0.2);
        const af = firstFrame + runStart;
        const ae = firstFrame + runEnd;
        defects.push({
          kind: 'repeated_frame',
          severity: repLen >= 2 ? 'error' : 'warning',
          frame: af,
          endFrame: ae,
          time: round3(af / fps),
          endTime: round3((ae + 1) / fps),
          duration: round3(repLen / fps),
          shot: si,
          score: round2(Math.max(1, score)),
          bbox: fullBbox,
          message: `freeze / ${repLen} repeated frame${repLen > 1 ? 's' : ''} in moving shot (diff ${diffMean[runStart].toFixed(2)} vs shot median ${stDiff.median.toFixed(2)})`,
          metrics: { meanDiff: round3(diffMean[runStart]), shotMedianDiff: round2(stDiff.median), correlation: round3(corrPrev[runStart]), repeatedFrames: repLen },
        });
        counts.repeated_frame++;
      }
    }

    // ---- Defect 3: flash / pop (linear residual anomaly)
    const flashMask = new Uint8Array(n);
    if (sLen >= 3) {
      const flashHits: Array<{ t: number; score: number; resMean: number; resMax: number; bbox: DefectBbox }> = [];
      for (let t = sStart + 1; t < sEnd - 1; t++) {
        if (blackMask[t] || isNearBlack[t]) continue;
        const baseMean = localBaseline(linResMean, t, sStart + 1, sEnd - 1, localRadius, blackMask);
        const baseMax = localBaseline(linResMax, t, sStart + 1, sEnd - 1, localRadius, blackMask);
        const zMean = (linResMean[t] - baseMean.median) / Math.max(baseMean.sigma, 1.0);
        const zMax = (linResMax[t] - baseMax.median) / Math.max(baseMax.sigma, 2.0);
        const globalFlash = zMean >= flashZMin && linResMean[t] >= flashAbsResidualMin && skipMeanDiff[t] < linResMean[t] * 0.9;
        const localPop = zMax >= flashZMin + 1.0 && linResMax[t] >= flashAbsResidualMin * 2.2 && skipMaxBlockDiff[t] < linResMax[t] * 0.85;
        if (globalFlash || localPop) {
          const resBuf = linResBlocks[t]!;
          const bbox = globalFlash && linResMean[t] >= linResMax[t] * 0.65
            ? fullBbox
            : bboxFromScores(resBuf, cols, rows, blockSize, width, height, flashAbsResidualMin * 0.8);
          flashHits.push({ t, score: Math.max(zMean, zMax), resMean: linResMean[t], resMax: linResMax[t], bbox });
          flashMask[t] = 1;
        }
      }
      // Group consecutive flash hits (e.g., 1-2 frame pops)
      let i = 0;
      while (i < flashHits.length) {
        let j = i;
        let best = flashHits[i];
        while (j + 1 < flashHits.length && flashHits[j + 1].t === flashHits[j].t + 1) {
          j++;
          if (flashHits[j].score > best.score) best = flashHits[j];
        }
        // Only emit as flash if short pulse (<= 2 frames); longer oscillations belong to flicker
        const runLen = flashHits[j].t - flashHits[i].t + 1;
        if (runLen <= 2) {
          const af = firstFrame + flashHits[i].t;
          const ae = firstFrame + flashHits[j].t;
          const isLocal = best.bbox.w < width * 0.8 || best.bbox.h < height * 0.8;
          defects.push({
            kind: 'flash',
            severity: 'error',
            frame: af,
            endFrame: ae,
            time: round3(af / fps),
            endTime: round3((ae + 1) / fps),
            duration: round3((ae - af + 1) / fps),
            shot: si,
            score: round2(best.score),
            bbox: best.bbox,
            message: `${isLocal ? 'localized pop' : 'flash'} (linear residual mean ${best.resMean.toFixed(1)}, max block ${best.resMax.toFixed(1)}, z=${best.score.toFixed(1)})`,
            metrics: { linResMean: round2(best.resMean), linResMax: round2(best.resMax), zScore: round2(best.score) },
          });
          counts.flash++;
        } else {
          // clear flashMask for long runs so flicker detector claims them cleanly
          for (let k = i; k <= j; k++) flashMask[flashHits[k].t] = 0;
        }
        i = j + 1;
      }
    }

    // ---- Defect 4: flicker (sustained alternating luma oscillation >= 3 reversals)
    if (sLen >= 5) {
      const absDelta = new Float64Array(n);
      for (let t = sStart + 1; t < sEnd; t++) absDelta[t] = Math.abs(deltaY[t]);
      // Estimate quiet baseline from non-oscillating deltas in this shot
      const nonOscDeltas: number[] = [];
      for (let t = sStart + 2; t < sEnd; t++) {
        if (deltaY[t] * deltaY[t - 1] >= 0) nonOscDeltas.push(absDelta[t]);
      }
      const quietBase = nonOscDeltas.length >= 2 ? robustStats(nonOscDeltas) : { median: 0.5, mad: 0.5, sigma: 1.0 };

      let t = sStart + 2;
      while (t < sEnd) {
        const alt =
          !blackMask[t] &&
          !blackMask[t - 1] &&
          !flashMask[t] &&
          deltaY[t] * deltaY[t - 1] < 0 &&
          Math.min(absDelta[t], absDelta[t - 1]) >= flickerAmpMin;
        if (!alt) {
          t++;
          continue;
        }
        const runStart = t - 1;
        let revCount = 0;
        let ampSum = 0;
        let maxAmp = 0;
        while (
          t < sEnd &&
          !blackMask[t] &&
          !flashMask[t] &&
          deltaY[t] * deltaY[t - 1] < 0 &&
          Math.min(absDelta[t], absDelta[t - 1]) >= flickerAmpMin
        ) {
          revCount++;
          const amp = Math.min(absDelta[t], absDelta[t - 1]);
          ampSum += amp;
          if (amp > maxAmp) maxAmp = amp;
          t++;
        }
        const runEnd = t - 1;
        if (revCount >= 3) {
          const meanAmp = ampSum / revCount;
          const score = (meanAmp - quietBase.median) / Math.max(quietBase.sigma, 1.0);
          if (score >= flickerZMin) {
            const af = firstFrame + runStart;
            const ae = firstFrame + runEnd;
            defects.push({
              kind: 'flicker',
              severity: 'error',
              frame: af,
              endFrame: ae,
              time: round3(af / fps),
              endTime: round3((ae + 1) / fps),
              duration: round3((ae - af + 1) / fps),
              shot: si,
              score: round2(score),
              bbox: fullBbox,
              message: `flicker over ${ae - af + 1} frames (${revCount} reversals, avg luma swing ${meanAmp.toFixed(1)}, z=${score.toFixed(1)})`,
              metrics: { reversals: revCount, meanAmplitude: round2(meanAmp), maxAmplitude: round2(maxAmp), zScore: round2(score) },
            });
            counts.flicker++;
          }
        }
      }
    }

    // ---- Defect 5: soft_frame (Laplacian sharpness drop vs per-shot MAD baseline)
    if (stSharp.median >= minSharpnessBaseline && sLen >= 3) {
      const skipSharp = new Uint8Array(n);
      for (let t = sStart; t < sEnd; t++) if (isNearBlack[t] || blackMask[t] || flashMask[t]) skipSharp[t] = 1;
      const softHits: Array<{ t: number; score: number; ratio: number; baseline: number; bbox: DefectBbox }> = [];
      for (let t = sStart; t < sEnd; t++) {
        if (skipSharp[t]) continue;
        const base = localBaseline(sharp, t, sStart, sEnd, localRadius, skipSharp);
        if (base.median < minSharpnessBaseline) continue;
        const ratio = sharp[t] / base.median;
        const zDrop = (base.median - sharp[t]) / Math.max(base.sigma, base.median * 0.04);
        if (zDrop >= softZMin && ratio <= softRatioMax) {
          // Localize which blocks lost sharpness compared to neighbors
          const dropScores = new Float32Array(numBlocks);
          const refA = t > sStart && !skipSharp[t - 1] ? feats[t - 1].blockLap : null;
          const refB = t + 1 < sEnd && !skipSharp[t + 1] ? feats[t + 1].blockLap : null;
          for (let bi = 0; bi < numBlocks; bi++) {
            const refLap = refA && refB ? 0.5 * (refA[bi] + refB[bi]) : refA ? refA[bi] : refB ? refB[bi] : base.median;
            dropScores[bi] = Math.max(0, refLap - feats[t].blockLap[bi]);
          }
          const bbox = bboxFromScores(dropScores, cols, rows, blockSize, width, height, base.median * 0.2);
          softHits.push({ t, score: zDrop, ratio, baseline: base.median, bbox });
        }
      }
      let i = 0;
      while (i < softHits.length) {
        let j = i;
        let worst = softHits[i];
        while (j + 1 < softHits.length && softHits[j + 1].t === softHits[j].t + 1) {
          j++;
          if (softHits[j].score > worst.score) worst = softHits[j];
        }
        const af = firstFrame + softHits[i].t;
        const ae = firstFrame + softHits[j].t;
        defects.push({
          kind: 'soft_frame',
          severity: 'warning',
          frame: af,
          endFrame: ae,
          time: round3(af / fps),
          endTime: round3((ae + 1) / fps),
          duration: round3((ae - af + 1) / fps),
          shot: si,
          score: round2(worst.score),
          bbox: worst.bbox,
          message: `soft/blurred frame${ae > af ? `s (${ae - af + 1}f)` : ''} (sharpness ${sharp[worst.t].toFixed(1)} = ${(worst.ratio * 100).toFixed(0)}% of baseline ${worst.baseline.toFixed(1)}, z=${worst.score.toFixed(1)})`,
          metrics: { sharpness: round2(sharp[worst.t]), baselineSharpness: round2(worst.baseline), ratio: round3(worst.ratio), zScore: round2(worst.score) },
        });
        counts.soft_frame++;
        i = j + 1;
      }
    }
  }

  defects.sort((a, b) => a.frame - b.frame || b.score - a.score);
  const ok = defects.length === 0;
  return { ok, frameCount: n, firstFrame, fps, width, height, shots, defects, counts };
}
