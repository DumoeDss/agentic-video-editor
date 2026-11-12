// Headless render page API (window.__ave), driven by the CLI through Playwright.
import '../core/registries.ts';
import { createFrameRenderer, ctx2d, newCanvas, outputSize, renderFrame, type FrameRenderer } from '../render/renderer.ts';
import { PageMedia } from './page-media.ts';
import { formatTime } from '../core/time.ts';
import { rgbaToI420 } from '../render/yuv.ts';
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
  async renderFrames(opts: { frames: number[]; names?: string[]; scale: number; sink: string; format: 'rgba' | 'yuv420' | 'png' | 'jpeg'; quality?: number; hash?: boolean }): Promise<Record<string, string>> {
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
    for (let i = 0; i < opts.frames.length; i++) {
      const f = opts.frames[i];
      for (let j = 1; j <= LOOKAHEAD && i + j < opts.frames.length; j++) media!.prepare(opts.frames[i + j]).catch(() => {});
      let tp = performance.now();
      await media!.prepare(f);
      prof.prepare += performance.now() - tp;
      tp = performance.now();
      renderFrame(r, ctx, f);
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

  /** Render a contact sheet (grid of frames with timestamps) and POST it as PNG to `sink`. */
  async contactSheet(opts: { frames: number[]; thumbWidth: number; cols: number; sink: string; title: string }): Promise<void> {
    const p = project!;
    const scale = opts.thumbWidth / p.width;
    const { width: tw, height: th } = outputSize(p, scale);
    const r = rendererFor(scale);
    const cols = Math.max(1, Math.min(opts.cols, opts.frames.length));
    const rows = Math.ceil(opts.frames.length / cols);
    const pad = 10;
    const labelH = 24;
    const headerH = 34;
    const sheet = newCanvas(pad + cols * (tw + pad), headerH + rows * (th + labelH + pad) + pad);
    const sctx = ctx2d(sheet);
    sctx.fillStyle = '#16181d';
    sctx.fillRect(0, 0, sheet.width, sheet.height);
    sctx.fillStyle = '#e6e6e6';
    sctx.font = '600 15px Consolas, "Cascadia Mono", monospace';
    sctx.textBaseline = 'middle';
    sctx.fillText(opts.title, pad, headerH / 2 + 2);
    const thumb = newCanvas(tw, th);
    const tctx = ctx2d(thumb);
    for (let i = 0; i < opts.frames.length; i++) {
      const f = opts.frames[i];
      const nf = opts.frames[i + 1];
      if (nf !== undefined) media!.prepare(nf).catch(() => {});
      await media!.prepare(f);
      renderFrame(r, tctx, f);
      const cx = pad + (i % cols) * (tw + pad);
      const cy = headerH + Math.floor(i / cols) * (th + labelH + pad);
      sctx.drawImage(thumb, cx, cy);
      sctx.strokeStyle = '#3a3f4b';
      sctx.lineWidth = 1;
      sctx.strokeRect(cx - 0.5, cy - 0.5, tw + 1, th + 1);
      sctx.fillStyle = '#cfd3dc';
      sctx.font = '13px Consolas, "Cascadia Mono", monospace';
      sctx.fillText(`${formatTime(f / p.fps)}  f${f}`, cx + 2, cy + th + labelH / 2 + 1);
    }
    await post(opts.sink, await toBlob(sheet, 'image/png'));
  },
};

(window as any).__ave = api;
(window as any).__aveReady = true;
