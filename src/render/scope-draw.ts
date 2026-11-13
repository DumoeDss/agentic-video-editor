// Drawing of the video scopes (src/core/scopes.ts) with graticules: used by the color page and by
// `ave scope` (in the render page), so both show the same picture.
import { CHROMA_100, KB, KR, SKIN_LINE } from '../core/grade/hue.ts';
import { VEC_N, VEC_RANGE, type ScopeData, type ScopeKind } from '../core/scopes.ts';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const BG = '#0b0d10';
const GRID = 'rgba(150,160,180,0.22)';
const LABEL = '#7d8697';
const FONT = '10px "Cascadia Mono", Consolas, monospace';

/** density → 0..1 (log, so faint tones stay visible next to large flat areas) */
function densityScale(counts: Uint32Array): (c: number) => number {
  let max = 0;
  for (const c of counts) if (c > max) max = c;
  const k = Math.log1p(Math.max(1, max * 0.35));
  return (c) => (c ? Math.min(1, Math.log1p(c) / k) : 0);
}

function frame(ctx: CanvasRenderingContext2D, r: Rect, title: string): void {
  ctx.save();
  ctx.fillStyle = BG;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.fillStyle = LABEL;
  ctx.font = FONT;
  ctx.textBaseline = 'top';
  ctx.fillText(title, r.x + 6, r.y + 4);
  ctx.restore();
}

/** paint a cols × 256 density into the plot area with a tint */
function paintLevels(ctx: CanvasRenderingContext2D, area: Rect, counts: Uint32Array, cols: number, tint: [number, number, number], scale: (c: number) => number): void {
  const img = new ImageData(cols, 256);
  for (let c = 0; c < cols; c++) {
    for (let v = 0; v < 256; v++) {
      const d = scale(counts[c * 256 + v]);
      if (!d) continue;
      const o = ((255 - v) * cols + c) * 4;
      img.data[o] = tint[0];
      img.data[o + 1] = tint[1];
      img.data[o + 2] = tint[2];
      img.data[o + 3] = Math.round(255 * Math.min(1, d * 1.15));
    }
  }
  const tmp = document.createElement('canvas');
  tmp.width = cols;
  tmp.height = 256;
  tmp.getContext('2d')!.putImageData(img, 0, 0);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.globalCompositeOperation = 'lighter';
  ctx.drawImage(tmp, area.x, area.y, area.w, area.h);
  ctx.restore();
}

function levelGrid(ctx: CanvasRenderingContext2D, area: Rect, labels: boolean): void {
  ctx.save();
  ctx.strokeStyle = GRID;
  ctx.fillStyle = LABEL;
  ctx.font = FONT;
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 1;
  // labels every 20 %, every 50 % or none: never closer than 12 px (narrow panels)
  const step = area.h * 0.2 >= 12 ? 20 : area.h * 0.5 >= 12 ? 50 : 0;
  for (let p = 0; p <= 100; p += 10) {
    const y = Math.round(area.y + area.h * (1 - p / 100)) + 0.5;
    ctx.globalAlpha = p % 50 === 0 ? 1 : 0.55;
    ctx.beginPath();
    ctx.moveTo(area.x, y);
    ctx.lineTo(area.x + area.w, y);
    ctx.stroke();
    if (labels && step && p % step === 0) ctx.fillText(String(p), area.x - 22, y);
  }
  ctx.restore();
}

function plotArea(r: Rect): Rect {
  return { x: r.x + 28, y: r.y + 18, w: r.w - 36, h: r.h - 26 };
}

export function drawWaveform(ctx: CanvasRenderingContext2D, d: ScopeData, r: Rect): void {
  frame(ctx, r, 'waveform  Y′ %');
  const a = plotArea(r);
  levelGrid(ctx, a, true);
  paintLevels(ctx, a, d.wave, d.cols, [190, 235, 205], densityScale(d.wave));
}

export function drawParade(ctx: CanvasRenderingContext2D, d: ScopeData, r: Rect): void {
  frame(ctx, r, 'RGB parade  %');
  const a = plotArea(r);
  const gap = 6;
  const pw = (a.w - 2 * gap) / 3;
  const tints: Array<[number, number, number]> = [
    [255, 90, 80],
    [90, 230, 110],
    [90, 140, 255],
  ];
  let all = 0;
  for (const p of d.parade) for (const c of p) if (c > all) all = c;
  const k = Math.log1p(Math.max(1, all * 0.35));
  const scale = (c: number) => (c ? Math.min(1, Math.log1p(c) / k) : 0);
  for (let i = 0; i < 3; i++) {
    const pa = { x: a.x + i * (pw + gap), y: a.y, w: pw, h: a.h };
    levelGrid(ctx, pa, i === 0);
    paintLevels(ctx, pa, d.parade[i], d.cols, tints[i], scale);
  }
}

/** Cb/Cr of a color at a saturation (1 = 100 %) */
function target(r: number, g: number, b: number, k: number): [number, number] {
  const y = KR * r + (1 - KR - KB) * g + KB * b;
  return [((b - y) / (2 * (1 - KB))) * k, ((r - y) / (2 * (1 - KR))) * k];
}

export function drawVector(ctx: CanvasRenderingContext2D, d: ScopeData, r: Rect): void {
  frame(ctx, r, 'vectorscope  (skin line 123°)');
  const size = Math.min(r.w - 16, r.h - 24);
  const cx = r.x + r.w / 2;
  const cy = r.y + 18 + size / 2;
  const px = size / (2 * VEC_RANGE);
  // density, colored by where it is
  const scale = densityScale(d.vector);
  const img = new ImageData(VEC_N, VEC_N);
  for (let j = 0; j < VEC_N; j++) {
    for (let i = 0; i < VEC_N; i++) {
      const c = d.vector[j * VEC_N + i];
      if (!c) continue;
      const cb = (i + 0.5) / (VEC_N / (2 * VEC_RANGE)) - VEC_RANGE;
      const cr = VEC_RANGE - (j + 0.5) / (VEC_N / (2 * VEC_RANGE));
      const y = 0.62;
      const R = Math.max(0, Math.min(1, y + 1.5748 * cr * 1.6));
      const B = Math.max(0, Math.min(1, y + 1.8556 * cb * 1.6));
      const G = Math.max(0, Math.min(1, (y - KR * R - KB * B) / (1 - KR - KB)));
      const o = (j * VEC_N + i) * 4;
      const s = scale(c);
      img.data[o] = 120 + 135 * R;
      img.data[o + 1] = 120 + 135 * G;
      img.data[o + 2] = 120 + 135 * B;
      img.data[o + 3] = Math.round(255 * Math.min(1, s * 1.2));
    }
  }
  const tmp = document.createElement('canvas');
  tmp.width = VEC_N;
  tmp.height = VEC_N;
  tmp.getContext('2d')!.putImageData(img, 0, 0);
  ctx.save();
  ctx.strokeStyle = GRID;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, CHROMA_100 * px, 0, Math.PI * 2);
  ctx.moveTo(cx - size / 2, cy);
  ctx.lineTo(cx + size / 2, cy);
  ctx.moveTo(cx, cy - size / 2);
  ctx.lineTo(cx, cy + size / 2);
  ctx.stroke();
  // skin tone line
  ctx.strokeStyle = 'rgba(230,180,140,0.55)';
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  const a = (SKIN_LINE * Math.PI) / 180;
  ctx.lineTo(cx + Math.cos(a) * size * 0.48, cy - Math.sin(a) * size * 0.48);
  ctx.stroke();
  // 75 % and 100 % targets of the primaries / secondaries
  const T: Array<[string, number, number, number]> = [
    ['R', 1, 0, 0],
    ['Mg', 1, 0, 1],
    ['B', 0, 0, 1],
    ['Cy', 0, 1, 1],
    ['G', 0, 1, 0],
    ['Yl', 1, 1, 0],
  ];
  ctx.font = FONT;
  ctx.fillStyle = LABEL;
  ctx.textBaseline = 'middle';
  for (const [name, R, G, B] of T) {
    for (const k of [0.75, 1]) {
      const [cb, cr] = target(R, G, B, k);
      const x = cx + cb * px;
      const y = cy - cr * px;
      ctx.strokeStyle = k === 1 ? 'rgba(200,205,215,0.55)' : GRID;
      ctx.strokeRect(x - 4, y - 4, 8, 8);
      // names only where the targets are far enough apart to read them
      if (k === 1 && size >= 150) ctx.fillText(name, x + (cb >= 0 ? 7 : -19), y);
    }
  }
  ctx.globalCompositeOperation = 'lighter';
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(tmp, cx - size / 2, cy - size / 2, size, size);
  ctx.restore();
}

export function drawHistogram(ctx: CanvasRenderingContext2D, d: ScopeData, r: Rect): void {
  frame(ctx, r, 'histogram  (R G B, luma outline)');
  const a = plotArea(r);
  ctx.save();
  ctx.strokeStyle = GRID;
  for (let p = 0; p <= 100; p += 25) {
    const x = Math.round(a.x + (a.w * p) / 100) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, a.y);
    ctx.lineTo(x, a.y + a.h);
    ctx.stroke();
  }
  let max = 1;
  for (const k of ['r', 'g', 'b', 'y'] as const) for (let i = 1; i < 255; i++) max = Math.max(max, d.hist[k][i]);
  const yOf = (c: number) => a.y + a.h - a.h * Math.min(1, Math.sqrt(c / max));
  const path = (h: Uint32Array) => {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y + a.h);
    for (let i = 0; i < 256; i++) ctx.lineTo(a.x + (a.w * i) / 255, yOf(h[i]));
    ctx.lineTo(a.x + a.w, a.y + a.h);
    ctx.closePath();
  };
  ctx.globalCompositeOperation = 'lighter';
  const fills: Array<['r' | 'g' | 'b', string]> = [
    ['r', 'rgba(255,80,70,0.45)'],
    ['g', 'rgba(80,220,100,0.45)'],
    ['b', 'rgba(80,130,255,0.45)'],
  ];
  for (const [k, c] of fills) {
    path(d.hist[k]);
    ctx.fillStyle = c;
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  path(d.hist.y);
  ctx.strokeStyle = 'rgba(230,232,236,0.8)';
  ctx.stroke();
  ctx.restore();
}

export const DRAW: Record<ScopeKind, (ctx: CanvasRenderingContext2D, d: ScopeData, r: Rect) => void> = {
  waveform: drawWaveform,
  parade: drawParade,
  vector: drawVector,
  histogram: drawHistogram,
};

/** One image with the chosen scopes in a grid (2 per row), each `pw` × `ph`. */
export function drawScopeSheet(d: ScopeData, kinds: ScopeKind[], title: string, pw = 520, ph = 300): HTMLCanvasElement {
  const cols = kinds.length > 1 ? 2 : 1;
  const rows = Math.ceil(kinds.length / cols);
  const pad = 8;
  const head = 26;
  const c = document.createElement('canvas');
  c.width = pad + cols * (pw + pad);
  c.height = head + rows * (ph + pad) + pad;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#16181d';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#e6e8ec';
  ctx.font = '600 12px "Cascadia Mono", Consolas, monospace';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, pad, head / 2 + 2);
  kinds.forEach((k, i) => DRAW[k](ctx, d, { x: pad + (i % cols) * (pw + pad), y: head + Math.floor(i / cols) * (ph + pad), w: pw, h: ph }));
  return c;
}
