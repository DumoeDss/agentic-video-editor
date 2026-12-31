// Pure Node zero-dependency PNG renderer for `ave audio --spectrogram` (and shared RGBA PNG
// encoder + bitmap text rasterizer reused by src/render/qc-sheet.ts).
// Matches wave-draw.ts dark studio aesthetic (#16181d / #0d1016). MIT clean-room.
import zlib from 'node:zlib';
import type { SpectrogramAnalysis } from '../core/spectrogram.ts';
import { formatTime } from '../core/time.ts';

export type RGBA = readonly [number, number, number, number];

// ------------------------------------------------------------------ pure Node PNG encoder
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  if (data.length) Buffer.from(data.buffer, data.byteOffset, data.byteLength).copy(out, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  out.writeUInt32BE(crc, 8 + data.length);
  return out;
}

/** Encode an RGBA8 buffer (`width * height * 4` bytes) as a standard PNG file buffer. */
export function encodePngRgba(rgba: Uint8Array, width: number, height: number): Buffer {
  if (width <= 0 || height <= 0) throw new Error(`invalid PNG size ${width}x${height}`);
  if (rgba.length < width * height * 4) throw new Error(`RGBA buffer too small for ${width}x${height}`);
  const rowBytes = width * 4;
  const raw = Buffer.alloc(height * (rowBytes + 1));
  for (let y = 0; y < height; y++) {
    const dst = y * (rowBytes + 1);
    raw[dst] = 0; // filter type None
    const src = y * rowBytes;
    raw.set(rgba.subarray(src, src + rowBytes), dst + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const idat = zlib.deflateSync(raw, { level: 6 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', new Uint8Array(0))]);
}

// ------------------------------------------------------------------ 5x7 ASCII bitmap font
// Each character is 7 rows of 5-bit masks (MSB = leftmost pixel).
const FONT_5X7: Record<string, readonly number[]> = {
  ' ': [0, 0, 0, 0, 0, 0, 0],
  '!': [4, 4, 4, 4, 4, 0, 4],
  '"': [10, 10, 0, 0, 0, 0, 0],
  '#': [10, 31, 10, 10, 31, 10, 0],
  '%': [25, 26, 4, 4, 11, 19, 0],
  '&': [12, 18, 20, 8, 21, 18, 13],
  "'": [4, 4, 0, 0, 0, 0, 0],
  '(': [2, 4, 8, 8, 8, 4, 2],
  ')': [8, 4, 2, 2, 2, 4, 8],
  '*': [0, 4, 21, 14, 21, 4, 0],
  '+': [0, 4, 4, 31, 4, 4, 0],
  ',': [0, 0, 0, 0, 4, 4, 8],
  '-': [0, 0, 0, 31, 0, 0, 0],
  '.': [0, 0, 0, 0, 0, 12, 12],
  '/': [1, 2, 2, 4, 8, 8, 16],
  '0': [14, 17, 19, 21, 25, 17, 14],
  '1': [4, 12, 4, 4, 4, 4, 14],
  '2': [14, 17, 1, 6, 8, 16, 31],
  '3': [31, 2, 4, 2, 1, 17, 14],
  '4': [2, 6, 10, 18, 31, 2, 2],
  '5': [31, 16, 30, 1, 1, 17, 14],
  '6': [6, 8, 16, 30, 17, 17, 14],
  '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14],
  '9': [14, 17, 17, 15, 1, 2, 12],
  ':': [0, 12, 12, 0, 12, 12, 0],
  ';': [0, 12, 12, 0, 12, 4, 8],
  '<': [2, 4, 8, 16, 8, 4, 2],
  '=': [0, 0, 31, 0, 31, 0, 0],
  '>': [8, 4, 2, 1, 2, 4, 8],
  '?': [14, 17, 1, 2, 4, 0, 4],
  '@': [14, 17, 23, 21, 23, 16, 14],
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [30, 17, 17, 30, 17, 17, 30],
  C: [14, 17, 16, 16, 16, 17, 14],
  D: [28, 18, 17, 17, 17, 18, 28],
  E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15],
  H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14],
  J: [7, 2, 2, 2, 2, 18, 12],
  K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 25, 21, 19, 17, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4],
  W: [17, 17, 17, 21, 21, 27, 17],
  X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4],
  Z: [31, 1, 2, 4, 8, 16, 31],
  '[': [14, 8, 8, 8, 8, 8, 14],
  '\\': [16, 8, 8, 4, 2, 2, 1],
  ']': [14, 2, 2, 2, 2, 2, 14],
  '^': [4, 10, 17, 0, 0, 0, 0],
  _: [0, 0, 0, 0, 0, 0, 31],
  a: [0, 0, 14, 1, 15, 17, 15],
  b: [16, 16, 22, 25, 17, 17, 30],
  c: [0, 0, 14, 16, 16, 17, 14],
  d: [1, 1, 13, 19, 17, 17, 15],
  e: [0, 0, 14, 17, 31, 16, 14],
  f: [6, 9, 8, 28, 8, 8, 8],
  g: [0, 15, 17, 17, 15, 1, 14],
  h: [16, 16, 22, 25, 17, 17, 17],
  i: [4, 0, 12, 4, 4, 4, 14],
  j: [2, 0, 6, 2, 2, 18, 12],
  k: [16, 16, 18, 20, 24, 20, 18],
  l: [12, 4, 4, 4, 4, 4, 14],
  m: [0, 0, 26, 21, 21, 21, 17],
  n: [0, 0, 22, 25, 17, 17, 17],
  o: [0, 0, 14, 17, 17, 17, 14],
  p: [0, 0, 30, 17, 30, 16, 16],
  q: [0, 0, 15, 17, 15, 1, 1],
  r: [0, 0, 22, 25, 16, 16, 16],
  s: [0, 0, 15, 16, 14, 1, 30],
  t: [8, 8, 28, 8, 8, 9, 6],
  u: [0, 0, 17, 17, 17, 19, 13],
  v: [0, 0, 17, 17, 17, 10, 4],
  w: [0, 0, 17, 17, 21, 21, 10],
  x: [0, 0, 17, 10, 4, 10, 17],
  y: [0, 0, 17, 17, 15, 1, 14],
  z: [0, 0, 31, 2, 4, 8, 31],
  '|': [4, 4, 4, 4, 4, 4, 4],
  '~': [0, 0, 8, 21, 2, 0, 0],
};

/** Lightweight RGBA pixel buffer with alpha-blending primitives and 5x7 bitmap text. */
export class PixelCanvas {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;

  constructor(width: number, height: number, bg: RGBA = [22, 24, 29, 255]) {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.data = new Uint8Array(this.width * this.height * 4);
    this.fillRect(0, 0, this.width, this.height, bg);
  }

  blendPixel(x: number, y: number, r: number, g: number, b: number, a = 255): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height || a <= 0) return;
    const o = (iy * this.width + ix) * 4;
    if (a >= 255) {
      this.data[o] = r;
      this.data[o + 1] = g;
      this.data[o + 2] = b;
      this.data[o + 3] = 255;
      return;
    }
    const alpha = a / 255;
    const inv = 1 - alpha;
    this.data[o] = Math.round(r * alpha + this.data[o] * inv);
    this.data[o + 1] = Math.round(g * alpha + this.data[o + 1] * inv);
    this.data[o + 2] = Math.round(b * alpha + this.data[o + 2] * inv);
    this.data[o + 3] = 255;
  }

  fillRect(x: number, y: number, w: number, h: number, color: RGBA): void {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + w));
    const y1 = Math.min(this.height, Math.ceil(y + h));
    const [r, g, b, a] = color;
    if (a <= 0 || x1 <= x0 || y1 <= y0) return;
    if (a >= 255) {
      for (let py = y0; py < y1; py++) {
        let o = (py * this.width + x0) * 4;
        for (let px = x0; px < x1; px++) {
          this.data[o++] = r;
          this.data[o++] = g;
          this.data[o++] = b;
          this.data[o++] = 255;
        }
      }
      return;
    }
    const alpha = a / 255;
    const inv = 1 - alpha;
    for (let py = y0; py < y1; py++) {
      let o = (py * this.width + x0) * 4;
      for (let px = x0; px < x1; px++) {
        this.data[o] = Math.round(r * alpha + this.data[o] * inv);
        this.data[o + 1] = Math.round(g * alpha + this.data[o + 1] * inv);
        this.data[o + 2] = Math.round(b * alpha + this.data[o + 2] * inv);
        this.data[o + 3] = 255;
        o += 4;
      }
    }
  }

  strokeRect(x: number, y: number, w: number, h: number, color: RGBA, thickness = 1): void {
    const t = Math.max(1, Math.round(thickness));
    this.fillRect(x, y, w, t, color);
    this.fillRect(x, y + h - t, w, t, color);
    this.fillRect(x, y, t, h, color);
    this.fillRect(x + w - t, y, t, h, color);
  }

  drawLine(x0: number, y0: number, x1: number, y1: number, color: RGBA, dash?: readonly [number, number]): void {
    let ix0 = Math.round(x0);
    let iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0);
    const dy = Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx - dy;
    let step = 0;
    const period = dash ? dash[0] + dash[1] : 0;
    const [r, g, b, a] = color;
    for (;;) {
      if (!dash || step % period < dash[0]) this.blendPixel(ix0, iy0, r, g, b, a);
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        ix0 += sx;
      }
      if (e2 < dx) {
        err += dx;
        iy0 += sy;
      }
      step++;
    }
  }

  drawDiamond(cx: number, cy: number, radius: number, color: RGBA): void {
    const r = Math.max(1, Math.round(radius));
    for (let dy = -r; dy <= r; dy++) {
      const span = r - Math.abs(dy);
      this.fillRect(cx - span, cy + dy, span * 2 + 1, 1, color);
    }
  }

  drawText(text: string, x: number, y: number, color: RGBA, scale = 1, maxWidth?: number): number {
    const s = Math.max(1, Math.round(scale));
    const step = 6 * s;
    const [r, g, b, a] = color;
    let cx = Math.round(x);
    const cy = Math.round(y);
    const clean = text.replace(/[^\x20-\x7e]/g, (ch) => (ch === '–' || ch === '—' ? '-' : ch === '·' ? '.' : '?'));
    for (let i = 0; i < clean.length; i++) {
      if (maxWidth !== undefined && cx - x + 5 * s > maxWidth) break;
      const ch = clean[i];
      const glyph = FONT_5X7[ch] ?? FONT_5X7[ch.toUpperCase()] ?? FONT_5X7['?'];
      for (let row = 0; row < 7; row++) {
        const bits = glyph[row];
        if (!bits) continue;
        for (let col = 0; col < 5; col++) {
          if ((bits & (16 >> col)) !== 0) {
            if (s === 1) this.blendPixel(cx + col, cy + row, r, g, b, a);
            else this.fillRect(cx + col * s, cy + row * s, s, s, color);
          }
        }
      }
      cx += step;
    }
    return cx - Math.round(x);
  }

  measureText(text: string, scale = 1): number {
    const s = Math.max(1, Math.round(scale));
    return text.length === 0 ? 0 : text.length * 6 * s - s;
  }

  /** Blit a source RGB/RGBA buffer scaled via bilinear/nearest into [dx, dy, dw, dh]. */
  blitScaled(
    src: Uint8Array,
    sw: number,
    sh: number,
    channels: 3 | 4,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
    srcRect?: { x: number; y: number; w: number; h: number },
  ): void {
    const rx = srcRect ? srcRect.x : 0;
    const ry = srcRect ? srcRect.y : 0;
    const rw = srcRect ? srcRect.w : sw;
    const rh = srcRect ? srcRect.h : sh;
    if (dw <= 0 || dh <= 0 || rw <= 0 || rh <= 0) return;
    const x0 = Math.max(0, Math.floor(dx));
    const y0 = Math.max(0, Math.floor(dy));
    const x1 = Math.min(this.width, Math.ceil(dx + dw));
    const y1 = Math.min(this.height, Math.ceil(dy + dh));
    for (let py = y0; py < y1; py++) {
      const v = ((py - dy + 0.5) / dh) * rh + ry;
      const sy = Math.max(0, Math.min(sh - 1, Math.floor(v)));
      for (let px = x0; px < x1; px++) {
        const u = ((px - dx + 0.5) / dw) * rw + rx;
        const sx = Math.max(0, Math.min(sw - 1, Math.floor(u)));
        const si = (sy * sw + sx) * channels;
        const di = (py * this.width + px) * 4;
        this.data[di] = src[si];
        this.data[di + 1] = src[si + 1];
        this.data[di + 2] = src[si + 2];
        this.data[di + 3] = 255;
      }
    }
  }

  toPng(): Buffer {
    return encodePngRgba(this.data, this.width, this.height);
  }
}

// ------------------------------------------------------------------ magma-inspired perceptual colormap
const COLOR_STOPS: ReadonlyArray<readonly [number, number, number, number]> = [
  [0.0, 10, 12, 22],
  [0.18, 38, 16, 78],
  [0.38, 114, 29, 126],
  [0.58, 192, 54, 104],
  [0.78, 244, 124, 56],
  [0.92, 253, 206, 112],
  [1.0, 254, 250, 224],
];

export function spectrogramColor(t: number): readonly [number, number, number] {
  const u = Math.max(0, Math.min(1, t));
  for (let i = 1; i < COLOR_STOPS.length; i++) {
    const [u1, r1, g1, b1] = COLOR_STOPS[i];
    if (u <= u1) {
      const [u0, r0, g0, b0] = COLOR_STOPS[i - 1];
      const f = u1 > u0 ? (u - u0) / (u1 - u0) : 0;
      return [
        Math.round(r0 + (r1 - r0) * f),
        Math.round(g0 + (g1 - g0) * f),
        Math.round(b0 + (b1 - b0) * f),
      ];
    }
  }
  return [254, 250, 224];
}

export interface SpectrogramDrawOptions {
  /** Plot width in pixels (default 1400) */
  width?: number;
  /** Spectrogram plot height in pixels (default 360) */
  height?: number;
  /** Pan strip height in pixels (default 72) */
  panHeight?: number;
  /** Header title text */
  title?: string;
}

function niceStep(seconds: number, px: number): number {
  const target = (seconds / Math.max(1, px)) * 95;
  for (const s of [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]) if (s >= target) return s;
  return 600;
}

function fmtFreq(hz: number): string {
  return hz >= 1000 ? `${hz / 1000}k` : `${hz}`;
}

/** Render a complete spectrogram audio review sheet as a pure-Node PNG buffer. */
export function drawSpectrogramPng(a: SpectrogramAnalysis, opts: SpectrogramDrawOptions = {}): Buffer {
  const plotW = Math.max(200, Math.min(8000, Math.round(opts.width ?? 1400)));
  const specH = Math.max(120, Math.min(1200, Math.round(opts.height ?? 360)));
  const panH = Math.max(48, Math.round(opts.panHeight ?? 72));

  const pad = 12;
  const leftAxisW = 54;
  const rightBarW = 46;
  const titleH = 38;
  const rulerH = 22;
  const gap = 12;
  const panTitleH = 14;
  const legendH = 24;

  const totalW = pad + leftAxisW + plotW + 10 + rightBarW + pad;
  const totalH = pad + titleH + rulerH + specH + gap + panTitleH + panH + gap + legendH + pad;
  const canvas = new PixelCanvas(totalW, totalH, [22, 24, 29, 255]);

  const plotX = pad + leftAxisW;
  const rulerY = pad + titleH;
  const specY = rulerY + rulerH;
  const panLabelY = specY + specH + gap;
  const panY = panLabelY + panTitleH;
  const legendY = panY + panH + gap;

  const from = a.startTime;
  const dur = Math.max(1e-6, a.duration);
  const to = from + dur;
  const timeToX = (t: number) => plotX + Math.round(((t - from) / dur) * (plotW - 1));
  const freqToY = (hz: number) => {
    const ratio = Math.log(Math.max(a.minFreq, Math.min(a.maxFreq, hz)) / a.minFreq) / Math.log(a.maxFreq / a.minFreq);
    return specY + specH - 1 - Math.round(ratio * (specH - 1));
  };

  // Header & summary badges
  const title =
    opts.title ??
    `Spectrogram  ${formatTime(from)}-${formatTime(to)}  (${a.duration.toFixed(2)}s, ${a.minFreq}Hz-${Math.round(a.maxFreq / 1000)}kHz)`;
  canvas.drawText(title, pad, pad + 4, [232, 236, 244, 255], 2, totalW - pad * 2);

  const summaryLine = [
    `onsets:${a.onsets.length}`,
    `missing:${a.missingOnsets.length}`,
    a.loopPeriods.length ? `loop:${a.loopPeriods[0].periodSec.toFixed(2)}s (${a.loopPeriods[0].bpm.toFixed(0)}bpm)` : 'loop:none',
    `clip:${a.clippingIntervals.length}`,
    `silence:${a.silentIntervals.length}`,
    `pan:${a.pan.mean >= 0 ? '+' : ''}${a.pan.mean.toFixed(2)} (${a.pan.bias})`,
  ].join('   ');
  canvas.drawText(summaryLine, pad, pad + 24, [154, 166, 184, 255], 1, totalW - pad * 2);

  // Time ruler
  const step = niceStep(dur, plotW);
  canvas.fillRect(plotX, rulerY, plotW, rulerH, [18, 21, 28, 255]);
  for (let t = Math.ceil(from / step - 1e-9) * step; t <= to + 1e-9; t += step) {
    const x = timeToX(t);
    canvas.drawLine(x, rulerY + rulerH - 6, x, rulerY + rulerH - 1, [90, 102, 120, 255]);
    const label = step < 1 ? `${t.toFixed(step < 0.5 ? 2 : 1)}s` : t >= 60 ? formatTime(t).replace(/\.000$/, '') : `${Math.round(t)}s`;
    if (x + 3 < plotX + plotW - 24) canvas.drawText(label, x + 3, rulerY + 6, [154, 163, 178, 255], 1);
  }

  // Spectrogram body
  canvas.fillRect(plotX, specY, plotW, specH, [13, 16, 22, 255]);
  if (a.timeFrames > 0 && a.freqBins > 0) {
    const dbRange = Math.max(1, -a.dbFloor);
    for (let px = 0; px < plotW; px++) {
      const tf = a.timeFrames > 1 ? (px / (plotW - 1)) * (a.timeFrames - 1) : 0;
      const t0 = Math.floor(tf);
      const t1 = Math.min(a.timeFrames - 1, t0 + 1);
      const ft = tf - t0;
      const o0 = t0 * a.freqBins;
      const o1 = t1 * a.freqBins;
      for (let py = 0; py < specH; py++) {
        const bf = a.freqBins > 1 ? ((specH - 1 - py) / (specH - 1)) * (a.freqBins - 1) : 0;
        const b0 = Math.floor(bf);
        const b1 = Math.min(a.freqBins - 1, b0 + 1);
        const fb = bf - b0;
        const v00 = a.powerDb[o0 + b0];
        const v10 = a.powerDb[o1 + b0];
        const v01 = a.powerDb[o0 + b1];
        const v11 = a.powerDb[o1 + b1];
        const db = (v00 * (1 - ft) + v10 * ft) * (1 - fb) + (v01 * (1 - ft) + v11 * ft) * fb;
        const norm = (db - a.dbFloor) / dbRange;
        const [r, g, b] = spectrogramColor(norm);
        const idx = ((specY + py) * canvas.width + (plotX + px)) * 4;
        canvas.data[idx] = r;
        canvas.data[idx + 1] = g;
        canvas.data[idx + 2] = b;
        canvas.data[idx + 3] = 255;
      }
    }
  }

  // Silent intervals overlay (bottom slate tint + bar)
  for (const s of a.silentIntervals) {
    const x0 = Math.max(plotX, timeToX(s.start));
    const x1 = Math.min(plotX + plotW - 1, timeToX(s.end));
    const w = Math.max(2, x1 - x0);
    canvas.fillRect(x0, specY, w, specH, [70, 120, 180, 48]);
    canvas.fillRect(x0, specY + specH - 5, w, 5, [96, 165, 250, 210]);
  }

  // Clipping intervals overlay (top bright red bar + subtle tint)
  for (const c of a.clippingIntervals) {
    const x0 = Math.max(plotX, timeToX(c.start));
    const x1 = Math.min(plotX + plotW - 1, timeToX(c.end));
    const w = Math.max(2, x1 - x0);
    canvas.fillRect(x0, specY, w, specH, [255, 50, 50, 55]);
    canvas.fillRect(x0, specY, w, 5, [255, 59, 59, 240]);
  }

  // Horizontal log-frequency axis grid lines & labels
  const freqTicks = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].filter(
    (f) => f >= a.minFreq * 0.99 && f <= a.maxFreq * 1.01,
  );
  for (const hz of freqTicks) {
    const y = freqToY(hz);
    canvas.drawLine(plotX, y, plotX + plotW - 1, y, [255, 255, 255, 36], [2, 4]);
    const label = fmtFreq(hz);
    const tw = canvas.measureText(label, 1);
    canvas.drawText(label, plotX - tw - 6, y - 3, [154, 163, 178, 255], 1);
  }
  canvas.drawText('Hz', pad, specY + 2, [104, 114, 130, 255], 1);

  // Detected onset spikes (small bright cyan ticks along bottom edge)
  for (const o of a.onsets) {
    const x = timeToX(o.time);
    if (x < plotX || x >= plotX + plotW) continue;
    canvas.drawLine(x, specY + specH - 12, x, specY + specH - 1, [94, 234, 212, 220]);
  }

  // Loop-period orange ticks (primary detected loop period)
  if (a.loopPeriods.length > 0) {
    const primary = a.loopPeriods[0];
    for (const t of primary.ticks) {
      const x = timeToX(t);
      if (x < plotX || x >= plotX + plotW) continue;
      canvas.drawLine(x, specY, x, specY + 18, [251, 146, 60, 255]);
      canvas.drawLine(x, specY + 18, x, specY + specH - 1, [251, 146, 60, 110], [4, 4]);
      canvas.drawDiamond(x, specY + 9, 3, [251, 146, 60, 255]);
    }
  }

  // Expected clip / marker event ticks (gold/cyan dashed lines + top labels)
  const missingSet = new Set(a.missingOnsets.map((m) => `${m.kind}:${m.label}:${m.time}`));
  for (const ev of a.events) {
    const x = timeToX(ev.time);
    if (x < plotX || x >= plotX + plotW) continue;
    const isMissing = missingSet.has(`${ev.kind}:${ev.label}:${Math.round(ev.time * 1000) / 1000}`);
    if (isMissing) continue; // drawn prominently in red below
    const col: RGBA = ev.kind === 'marker' ? [255, 214, 102, 220] : [125, 211, 252, 210];
    canvas.drawLine(x, specY, x, specY + specH - 1, col, [3, 3]);
    const tag = ev.label.slice(0, 14);
    const tw = canvas.measureText(tag, 1) + 4;
    if (x + tw < plotX + plotW) {
      canvas.fillRect(x + 2, specY + 6, tw, 11, [12, 14, 20, 200]);
      canvas.drawText(tag, x + 4, specY + 8, col, 1);
    }
  }

  // Missing-onset red markers (bright red vertical line + diamond + tag)
  for (const m of a.missingOnsets) {
    const x = timeToX(m.time);
    if (x < plotX || x >= plotX + plotW) continue;
    const red: RGBA = [255, 68, 68, 255];
    canvas.drawLine(x, specY, x, specY + specH - 1, red);
    canvas.drawLine(x + 1, specY, x + 1, specY + specH - 1, [255, 68, 68, 130]);
    canvas.drawDiamond(x, specY + 24, 5, red);
    const tag = `!${m.label.slice(0, 12)}`;
    const tw = canvas.measureText(tag, 1) + 6;
    const tx = x + tw + 6 < plotX + plotW ? x + 5 : Math.max(plotX + 2, x - tw - 5);
    canvas.fillRect(tx, specY + 19, tw, 11, [120, 18, 18, 230]);
    canvas.drawText(tag, tx + 3, specY + 21, [255, 235, 235, 255], 1);
  }

  canvas.strokeRect(plotX, specY, plotW, specH, [58, 64, 76, 255]);

  // Right-side dB colorbar
  const barX = plotX + plotW + 10;
  const barW = 12;
  for (let py = 0; py < specH; py++) {
    const norm = 1 - py / Math.max(1, specH - 1);
    const [r, g, b] = spectrogramColor(norm);
    canvas.fillRect(barX, specY + py, barW, 1, [r, g, b, 255]);
  }
  canvas.strokeRect(barX, specY, barW, specH, [58, 64, 76, 255]);
  for (const db of [0, -30, -60, Math.round(a.dbFloor)]) {
    const norm = Math.max(0, Math.min(1, (db - a.dbFloor) / Math.max(1, -a.dbFloor)));
    const y = specY + specH - 1 - Math.round(norm * (specH - 1));
    canvas.drawText(`${db}`, barX + barW + 4, Math.min(specY + specH - 8, Math.max(specY, y - 3)), [154, 163, 178, 255], 1);
  }

  // L/R Stereo Pan Track panel
  canvas.drawText(
    `L/R STEREO PAN   mean ${a.pan.mean >= 0 ? '+' : ''}${a.pan.mean.toFixed(2)} (${a.pan.bias})   range [${a.pan.min.toFixed(2)}, ${a.pan.max.toFixed(2)}]`,
    plotX,
    panLabelY + 2,
    [186, 196, 212, 255],
    1,
  );
  canvas.fillRect(plotX, panY, plotW, panH, [13, 16, 22, 255]);
  const panMidY = panY + Math.floor(panH / 2);
  canvas.drawLine(plotX, panMidY, plotX + plotW - 1, panMidY, [66, 76, 94, 255]);
  canvas.drawLine(plotX, panY + Math.floor(panH * 0.25), plotX + plotW - 1, panY + Math.floor(panH * 0.25), [38, 44, 56, 255], [2, 4]);
  canvas.drawLine(plotX, panY + Math.floor(panH * 0.75), plotX + plotW - 1, panY + Math.floor(panH * 0.75), [38, 44, 56, 255], [2, 4]);
  canvas.drawText('L -1', plotX - 30, panY + 3, [125, 211, 252, 255], 1);
  canvas.drawText('C  0', plotX - 30, panMidY - 3, [154, 163, 178, 255], 1);
  canvas.drawText('R +1', plotX - 30, panY + panH - 10, [251, 191, 36, 255], 1);

  if (a.timeFrames > 0) {
    const amp = panH * 0.5 - 4;
    let prevY = panMidY;
    for (let px = 0; px < plotW; px++) {
      const idx = a.timeFrames > 1 ? Math.round((px / (plotW - 1)) * (a.timeFrames - 1)) : 0;
      const pv = a.panTrack[idx];
      const y = Math.round(panMidY + pv * amp);
      const col: RGBA = pv < -0.05 ? [94, 212, 250, 230] : pv > 0.05 ? [251, 191, 36, 230] : [148, 163, 184, 190];
      const yTop = Math.min(panMidY, y);
      const yBot = Math.max(panMidY, y);
      canvas.fillRect(plotX + px, yTop, 1, Math.max(1, yBot - yTop), [col[0], col[1], col[2], 70]);
      if (px > 0) canvas.drawLine(plotX + px - 1, prevY, plotX + px, y, col);
      else canvas.blendPixel(plotX + px, y, col[0], col[1], col[2], 255);
      prevY = y;
    }
  }
  canvas.strokeRect(plotX, panY, plotW, panH, [58, 64, 76, 255]);

  // Legend row
  const legendItems: Array<{ label: string; color: RGBA }> = [
    { label: 'EVENT/MARKER', color: [255, 214, 102, 255] },
    { label: 'MISSING ONSET', color: [255, 68, 68, 255] },
    { label: 'LOOP PERIOD', color: [251, 146, 60, 255] },
    { label: 'ONSET', color: [94, 234, 212, 255] },
    { label: 'CLIPPING', color: [255, 59, 59, 255] },
    { label: 'SILENCE', color: [96, 165, 250, 255] },
  ];
  let lx = plotX;
  for (const item of legendItems) {
    canvas.fillRect(lx, legendY + 4, 10, 8, item.color);
    lx += 14;
    lx += canvas.drawText(item.label, lx, legendY + 5, [196, 204, 218, 255], 1) + 18;
  }

  return canvas.toPng();
}
