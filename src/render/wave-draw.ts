// Waveform drawing for `ave audio --waveform` and the contact-sheet audio strip (render page).
// The sample data is reduced to per-pixel-column min/max/RMS in Node (src/server/audio.ts).
import { formatTime } from '../core/time.ts';
import { ctx2d, newCanvas } from './renderer.ts';

export interface WaveLane {
  label: string;
  min: number[];
  max: number[];
  rms: number[];
  color?: string;
  /** clip spans on this lane (x in plot pixels) */
  spans?: Array<{ x0: number; x1: number; label: string }>;
  /** plot-pixel ranges to mark red (limiter active / clipping) */
  alerts?: Array<[number, number]>;
}

export interface WaveMarker {
  /** seconds */
  t: number;
  label: string;
}

export interface WaveImageOpts {
  title: string;
  /** plot width in pixels (= length of the column arrays) */
  width: number;
  laneHeight: number;
  from: number;
  to: number;
  lanes: WaveLane[];
  markers?: WaveMarker[];
}

const MONO = 'Consolas, "Cascadia Mono", monospace';
const LABEL_W = 110;

function niceStep(seconds: number, px: number): number {
  const target = (seconds / px) * 90; // ~90 px between labels
  for (const s of [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]) if (s >= target) return s;
  return 600;
}

/** Time ruler with ticks and labels across [x, x + w). */
export function drawRuler(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, from: number, to: number): void {
  const step = niceStep(to - from, w);
  ctx.save();
  ctx.fillStyle = '#9aa3b2';
  ctx.strokeStyle = '#3a404c';
  ctx.font = `12px ${MONO}`;
  ctx.textBaseline = 'middle';
  for (let t = Math.ceil(from / step - 1e-9) * step; t <= to + 1e-9; t += step) {
    const px = Math.round(x + ((t - from) / (to - from)) * w) + 0.5;
    ctx.beginPath();
    ctx.moveTo(px, y + h - 6);
    ctx.lineTo(px, y + h);
    ctx.stroke();
    const label = step < 1 ? `${t.toFixed(step < 0.5 ? 2 : 1)}s` : t >= 60 ? formatTime(t).replace(/\.000$/, '') : `${Math.round(t)}s`;
    if (px + 3 < x + w - 20) ctx.fillText(label, px + 3, y + h / 2 - 1);
  }
  ctx.restore();
}

/** One waveform lane: min/max envelope, RMS core, 0 dBFS lines, alerts, clip spans. */
export function drawLane(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, lane: WaveLane): void {
  const mid = y + h / 2;
  const amp = h / 2 - 2;
  ctx.save();
  ctx.fillStyle = '#0d1016';
  ctx.fillRect(x, y, w, h);
  for (const [a, b] of lane.alerts ?? []) {
    ctx.fillStyle = 'rgba(255,60,60,0.28)';
    ctx.fillRect(x + a, y, Math.max(1, b - a), h);
  }
  ctx.strokeStyle = '#2a303b';
  ctx.beginPath();
  ctx.moveTo(x, mid + 0.5);
  ctx.lineTo(x + w, mid + 0.5);
  ctx.stroke();
  // guide lines at -6 and -12 dBFS
  if (h >= 60) {
    ctx.setLineDash([2, 4]);
    ctx.strokeStyle = '#262b35';
    ctx.fillStyle = '#4a5160';
    ctx.font = `9px ${MONO}`;
    ctx.textBaseline = 'middle';
    for (const [a, label] of [[0.5, '-6'], [0.25, '-12']] as const) {
      for (const s of [-1, 1]) {
        const yy = Math.round(mid - s * a * amp) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, yy);
        ctx.lineTo(x + w, yy);
        ctx.stroke();
        if (s === 1) ctx.fillText(label, x + w - 18, yy);
      }
    }
    ctx.setLineDash([]);
  }
  const col = lane.color ?? '#5fd4c4';
  ctx.fillStyle = col;
  ctx.globalAlpha = 0.55;
  for (let i = 0; i < w && i < lane.max.length; i++) {
    const hi = Math.min(1, lane.max[i]);
    const lo = Math.max(-1, lane.min[i]);
    const top = mid - hi * amp;
    const bot = mid - lo * amp;
    ctx.fillRect(x + i, top, 1, Math.max(1, bot - top));
  }
  ctx.globalAlpha = 1;
  for (let i = 0; i < w && i < lane.rms.length; i++) {
    const r = Math.min(1, lane.rms[i]) * amp;
    if (r > 0.3) ctx.fillRect(x + i, mid - r, 1, 2 * r);
  }
  // clipping columns
  ctx.fillStyle = '#ff3b3b';
  for (let i = 0; i < w && i < lane.max.length; i++) if (lane.max[i] >= 0.999 || lane.min[i] <= -0.999) ctx.fillRect(x + i, y, 1, 3);
  for (const s of lane.spans ?? []) {
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fillRect(x + s.x0, y + h - 12, Math.max(1, s.x1 - s.x0), 12);
    ctx.fillStyle = '#c9ced8';
    ctx.font = `10px ${MONO}`;
    ctx.textBaseline = 'bottom';
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + s.x0, y + h - 12, Math.max(1, s.x1 - s.x0), 12);
    ctx.clip();
    ctx.fillText(s.label, x + s.x0 + 2, y + h - 1);
    ctx.restore();
  }
  ctx.restore();
}

function drawMarkers(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, from: number, to: number, markers: WaveMarker[]): void {
  ctx.save();
  ctx.font = `600 11px ${MONO}`;
  ctx.textBaseline = 'top';
  for (const m of markers) {
    const px = Math.round(x + ((m.t - from) / (to - from)) * w) + 0.5;
    ctx.strokeStyle = 'rgba(255,214,102,0.9)';
    ctx.beginPath();
    ctx.moveTo(px, y);
    ctx.lineTo(px, y + h);
    ctx.stroke();
    const tw = ctx.measureText(m.label).width + 4;
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(px + 1, y + 1, tw, 13);
    ctx.fillStyle = '#ffd666';
    ctx.fillText(m.label, px + 3, y + 2);
  }
  ctx.restore();
}

/** Standalone waveform image: title, ruler, one lane per entry (mix first), markers. */
export function drawWaveImage(o: WaveImageOpts): HTMLCanvasElement {
  const pad = 10;
  const titleH = 30;
  const rulerH = 20;
  const gap = 6;
  const W = LABEL_W + o.width + pad * 2;
  const H = titleH + rulerH + o.lanes.length * (o.laneHeight + gap) + pad;
  const c = newCanvas(W, H);
  const ctx = ctx2d(c);
  ctx.fillStyle = '#16181d';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#e6e6e6';
  ctx.font = `600 14px ${MONO}`;
  ctx.textBaseline = 'middle';
  ctx.fillText(o.title, pad, titleH / 2 + 2);
  const px = pad + LABEL_W;
  drawRuler(ctx, px, titleH, o.width, rulerH, o.from, o.to);
  o.lanes.forEach((lane, i) => {
    const y = titleH + rulerH + i * (o.laneHeight + gap);
    ctx.fillStyle = '#cfd3dc';
    ctx.font = `12px ${MONO}`;
    ctx.textBaseline = 'middle';
    ctx.save();
    ctx.beginPath();
    ctx.rect(pad, y, LABEL_W - 8, o.laneHeight);
    ctx.clip();
    ctx.fillText(lane.label, pad, y + o.laneHeight / 2);
    ctx.restore();
    drawLane(ctx, px, y, o.width, o.laneHeight, lane);
  });
  if (o.markers?.length) drawMarkers(ctx, px, titleH, o.width, H - titleH - pad, o.from, o.to, o.markers);
  return c;
}

/** Audio strip under a contact sheet: ruler + mix waveform + numbered thumbnail markers. */
export function drawSheetStrip(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, from: number, to: number, lane: WaveLane, markers: WaveMarker[]): void {
  const rulerH = 18;
  ctx.save();
  ctx.fillStyle = '#9aa3b2';
  ctx.font = `11px ${MONO}`;
  ctx.textBaseline = 'top';
  drawRuler(ctx, x, y, w, rulerH, from, to);
  drawLane(ctx, x, y + rulerH, w, h - rulerH, lane);
  drawMarkers(ctx, x, y + rulerH, w, h - rulerH, from, to, markers);
  ctx.restore();
}
