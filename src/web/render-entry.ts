// Headless render page API (window.__ave), driven by the CLI through Playwright.
import '../core/registries.ts';
import { createFrameRenderer, ctx2d, newCanvas, outputSize, renderFrame, type FrameRenderer } from '../render/renderer.ts';
import { PageMedia } from './page-media.ts';
import { formatTime } from '../core/time.ts';
import { rgbaToI420 } from '../render/yuv.ts';
import { collectLayout, drawLayoutOverlay } from '../render/layout.ts';
import { checkLayout, type LayoutItem } from '../core/layout-check.ts';
import { drawSheetStrip, drawWaveImage, type WaveImageOpts, type WaveLane } from '../render/wave-draw.ts';
import type { RProject } from '../core/types.ts';

let project: RProject | null = null;
let media: PageMedia | null = null;
const renderers = new Map<number, FrameRenderer>();

function rendererFor(scale: number): FrameRenderer {
  let r = renderers.get(scale);
  if (!r) {
    r = createFrameRenderer(project!, media!, scale);
    renderers.set(scale, r);
  }
  return r;
}

function overlayBoxes(ctx: CanvasRenderingContext2D, frame: number, scale: number): void {
  const p = project!;
  const items = collectLayout(rendererFor(1), frame);
  const hot = new Set(checkLayout(items, p.width, p.height).flatMap((w) => w.ids));
  drawLayoutOverlay(ctx, items, scale, hot);
}

async function post(url: string, body: BodyInit): Promise<void> {
  const r = await fetch(url, { method: 'POST', body });
  if (!r.ok) throw new Error(`sink ${url} -> ${r.status} ${await r.text()}`);
}

function toBlob(c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), type, quality));
}

async function sha256(data: ArrayBufferView): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const api = {
  async init(): Promise<{ fontErrors: string[] }> {
    const r = await fetch('/api/project');
    const j = await r.json();
    if (!j.project) throw new Error('project failed to load: ' + JSON.stringify(j.issues?.slice(0, 5)));
    project = j.project as RProject;
    media?.dispose();
    media = new PageMedia(project);
    renderers.clear(); // renderers hold the previous project/media (the warm daemon re-inits pages)
    const fontErrors = await media.loadFonts();
    return { fontErrors };
  },

  /**
   * Render frames and POST each to `${sink}/${name}`.
   * format "rgba": raw RGBA bytes; "yuv420": raw I420 BT.709 limited range (for ffmpeg); "png"/"jpeg": encoded image.
   */
  /** Boxes of every visible clip at each frame (canvas pixels), for `ave layout`. */
  async layout(opts: { frames: number[] }): Promise<Record<string, LayoutItem[]>> {
    const r = rendererFor(1);
    const out: Record<string, LayoutItem[]> = {};
    for (const f of opts.frames) out[f] = collectLayout(r, f);
    return out;
  },

  async renderFrames(opts: {
    frames: number[];
    names?: string[];
    scale: number;
    sink: string;
    format: 'rgba' | 'yuv420' | 'png' | 'jpeg';
    quality?: number;
    hash?: boolean;
    /** draw every clip's box and id over the frame (debug) */
    boxes?: boolean;
  }): Promise<Record<string, string>> {
    const r = rendererFor(opts.scale);
    const { width, height } = outputSize(project!, opts.scale);
    const canvas = newCanvas(width, height);
    const ctx = ctx2d(canvas);
    const raw = opts.format === 'rgba' || opts.format === 'yuv420';
    const yuv = opts.format === 'yuv420' ? new Uint8Array((width * height * 3) / 2) : null;
    const hashes: Record<string, string> = {};
    let pending: Promise<void> | null = null;
    const LOOKAHEAD = 3;
    const prof = { prepare: 0, draw: 0, read: 0, wait: 0 };
    (api as any).lastProfile = prof;
    media!.renderScale = opts.scale;
    for (let i = 0; i < opts.frames.length; i++) {
      const f = opts.frames[i];
      for (let j = 1; j <= LOOKAHEAD && i + j < opts.frames.length; j++) media!.prepare(opts.frames[i + j], { modules: false }).catch(() => {});
      let tp = performance.now();
      await media!.prepare(f);
      prof.prepare += performance.now() - tp;
      tp = performance.now();
      renderFrame(r, ctx, f);
      if (opts.boxes) overlayBoxes(ctx, f, opts.scale);
      prof.draw += performance.now() - tp;
      tp = performance.now();
      const name = opts.names?.[i] ?? String(f);
      let body: BodyInit;
      if (raw || opts.hash) {
        const data = ctx.getImageData(0, 0, width, height).data;
        if (opts.hash) hashes[name] = await sha256(data);
        // a Blob body is ~10x faster to upload than a typed array in Chromium
        if (yuv) body = new Blob([rgbaToI420(data, width, height, yuv) as Uint8Array<ArrayBuffer>]);
        else if (raw) body = new Blob([data]);
        else body = await toBlob(canvas, `image/${opts.format}`, opts.quality);
      } else body = await toBlob(canvas, `image/${opts.format}`, opts.quality);
      prof.read += performance.now() - tp;
      tp = performance.now();
      if (pending) await pending;
      prof.wait += performance.now() - tp;
      pending = post(`${opts.sink}/${encodeURIComponent(name)}`, body);
    }
    if (pending) await pending;
    return hashes;
  },

  /** Render a standalone waveform image and POST it as PNG to `sink`. */
  async waveform(opts: { sink: string; image: WaveImageOpts }): Promise<void> {
    await post(opts.sink, await toBlob(drawWaveImage(opts.image), 'image/png'));
  },

  /** Render a contact sheet (grid of frames with timestamps) and POST it as PNG to `sink`. */
  async contactSheet(opts: {
    frames: number[];
    thumbWidth: number;
    cols: number;
    sink: string;
    title: string;
    /** extra label per thumbnail (why it was picked) */
    labels?: string[];
    boxes?: boolean;
    /** audio strip: per-column data for the strip width, over [from, to] seconds */
    wave?: { from: number; to: number; lane: WaveLane };
  }): Promise<void> {
    const p = project!;
    const scale = opts.thumbWidth / p.width;
    const { width: tw, height: th } = outputSize(p, scale);
    const r = rendererFor(scale);
    const cols = Math.max(1, Math.min(opts.cols, opts.frames.length));
    const rows = Math.ceil(opts.frames.length / cols);
    const pad = 10;
    const labelH = opts.labels ? 40 : 24;
    const headerH = 34;
    const stripH = opts.wave ? 96 : 0;
    const sheet = newCanvas(pad + cols * (tw + pad), headerH + rows * (th + labelH + pad) + pad + (stripH ? stripH + pad : 0));
    const sctx = ctx2d(sheet);
    sctx.fillStyle = '#16181d';
    sctx.fillRect(0, 0, sheet.width, sheet.height);
    sctx.fillStyle = '#e6e6e6';
    sctx.font = '600 15px Consolas, "Cascadia Mono", monospace';
    sctx.textBaseline = 'middle';
    sctx.fillText(opts.title, pad, headerH / 2 + 2);
    const thumb = newCanvas(tw, th);
    const tctx = ctx2d(thumb);
    media!.renderScale = scale;
    for (let i = 0; i < opts.frames.length; i++) {
      const f = opts.frames[i];
      const nf = opts.frames[i + 1];
      if (nf !== undefined) media!.prepare(nf, { modules: false }).catch(() => {});
      await media!.prepare(f);
      renderFrame(r, tctx, f);
      if (opts.boxes) overlayBoxes(tctx, f, scale);
      const cx = pad + (i % cols) * (tw + pad);
      const cy = headerH + Math.floor(i / cols) * (th + labelH + pad);
      sctx.drawImage(thumb, cx, cy);
      sctx.strokeStyle = '#3a3f4b';
      sctx.lineWidth = 1;
      sctx.strokeRect(cx - 0.5, cy - 0.5, tw + 1, th + 1);
      sctx.fillStyle = '#cfd3dc';
      sctx.font = '13px Consolas, "Cascadia Mono", monospace';
      const num = opts.wave || opts.labels ? `#${i + 1}  ` : '';
      sctx.fillText(`${num}${formatTime(f / p.fps)}  f${f}`, cx + 2, cy + th + 12 + 1);
      if (opts.labels?.[i]) {
        sctx.save();
        sctx.beginPath();
        sctx.rect(cx, cy + th + 20, tw, 20);
        sctx.clip();
        sctx.fillStyle = '#8fa3c0';
        sctx.font = '12px Consolas, "Cascadia Mono", monospace';
        sctx.fillText(opts.labels[i], cx + 2, cy + th + 30);
        sctx.restore();
      }
    }
    if (opts.wave) {
      const y = headerH + rows * (th + labelH + pad);
      const markers = opts.frames.map((f, i) => ({ t: f / p.fps, label: `#${i + 1}` }));
      drawSheetStrip(sctx, pad, y, sheet.width - 2 * pad, stripH, opts.wave.from, opts.wave.to, opts.wave.lane, markers);
    }
    await post(opts.sink, await toBlob(sheet, 'image/png'));
  },
};

(window as any).__ave = api;
(window as any).__aveReady = true;
