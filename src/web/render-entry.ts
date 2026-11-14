// Headless render page API (window.__ave), driven by the CLI through Playwright.
import '../core/registries.ts';
import { createFrameRenderer, ctx2d, newCanvas, outputSize, renderFrame, takeGpuFinal, type FrameRenderer } from '../render/renderer.ts';
import { PageMedia } from './page-media.ts';
import { formatTime } from '../core/time.ts';
import { rgbaToI420 } from '../render/yuv.ts';
import { collectLayout, drawLayoutOverlay } from '../render/layout.ts';
import type { HtmlTextRun } from './html-clip.ts';
import { drawPixelGrid } from '../render/grid-overlay.ts';
import { checkLayout, problems, type LayoutItem } from '../core/layout-check.ts';
import { drawSheetStrip, drawWaveImage, type WaveImageOpts, type WaveLane } from '../render/wave-draw.ts';
import type { RClip, RProject } from '../core/types.ts';
import { gpu, gpuStats } from '../render/gpu/host.ts';
import { frameNeeds } from '../core/timeline.ts';
import { clipWarnings } from './modules.ts';
import { installColorApi } from './color-api.ts';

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
  const hot = new Set(problems(checkLayout(items, p.width, p.height)).flatMap((w) => w.ids));
  drawLayoutOverlay(ctx, items, scale, hot);
}

async function post(url: string, body: BodyInit): Promise<void> {
  const r = await fetch(url, { method: 'POST', body });
  if (!r.ok) throw new Error(`sink ${url} -> ${r.status} ${await r.text()}`);
}

// ------------------------------------------------------------------ frame upload
// An uploaded Blob's bytes live in the browser process's blob storage until the Blob's JS wrapper is
// garbage-collected. A render page creates almost no other garbage, so V8 never collects them and
// the storage grows by one frame per frame until Chrome's 2 GB cap: from then on every new Blob is
// broken and fetch() fails with "TypeError: Failed to fetch". The browser runs with --expose-gc and
// the page collects after every ~48 MB of uploads.
const forceGc = (globalThis as any).gc as undefined | (() => void);
let uploadedSinceGc = 0;
let gcCalls = 0;
function releaseUploads(force = false): void {
  if (forceGc && (force || uploadedSinceGc > 48e6)) {
    forceGc();
    gcCalls++;
    uploadedSinceGc = 0;
  }
}

/**
 * An error the CLI can classify: "[ave:<kind>:<retry|fatal>:<frame>] message". `retry` = sending
 * the same frames again may succeed (transport); `fatal` = it will fail the same way (module error…).
 */
function taggedError(kind: string, frame: string | number, retriable: boolean, msg: string): Error {
  return new Error(`[ave:${kind}:${retriable ? 'retry' : 'fatal'}:${frame}] ${msg}`);
}
const isTagged = (e: unknown) => /\[ave:\w+:(retry|fatal):/.test(String((e as Error)?.message ?? e));

/** Upload one frame; network failures are retried (a fresh body each time) and then explained. */
async function uploadFrame(url: string, name: string, size: number, makeBody: () => BodyInit): Promise<void> {
  const delays = [250, 1000, 2500];
  for (let attempt = 0; ; attempt++) {
    const body = makeBody();
    let res: Response;
    try {
      res = await fetch(url, { method: 'POST', body });
    } catch (e) {
      // which side failed? A Blob the browser could not store cannot even be read back
      let why = 'the connection to the local server failed or was cut';
      if (body instanceof Blob) {
        try {
          await body.slice(0, 1).arrayBuffer();
        } catch {
          why = 'the browser could not keep the frame in memory for the upload (its blob storage is full or out of memory)';
        }
      }
      releaseUploads(true);
      if (attempt >= delays.length)
        throw taggedError('upload', name, true, `browser side: could not send frame ${name} to the local server after ${attempt + 1} attempts: ${why} (${e})`);
      await new Promise((r) => setTimeout(r, delays[attempt]));
      continue;
    }
    if (res.ok) {
      // read the (tiny) answer: an unread response keeps its request — and the uploaded Blob — alive
      await res.arrayBuffer().catch(() => {});
      uploadedSinceGc += size;
      if (attempt > 0) console.error(`[ave] frame ${name}: upload succeeded on attempt ${attempt + 1}`);
      return;
    }
    const text = await res.text();
    // the server refused the frame on purpose (wrong size, encoder stopped): retrying cannot help
    throw taggedError('upload', name, false, `server side: the local server refused frame ${name}: HTTP ${res.status} ${text}`);
  }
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

  /**
   * The texts inside the HTML clips visible at each frame (title components included), boxes in the
   * clip box's pixels — `ave layout` maps them onto the canvas with the clip's corners.
   */
  async htmlTexts(opts: { frames: number[] }): Promise<Record<string, Array<{ path: string; runs: HtmlTextRun[] }>>> {
    const r = rendererFor(1);
    const out: Record<string, Array<{ path: string; runs: HtmlTextRun[] }>> = {};
    for (const f of opts.frames) {
      const found: Array<{ clip: RClip; local: number }> = [];
      collectLayout(r, f, (clip, local) => {
        if (clip.type === 'html' && clip.asset) found.push({ clip, local });
      });
      out[f] = [];
      for (const { clip, local } of found) {
        // the same texts a frame later: those whose opacity, place or size changes are animating
        const runs = await media!.modules.htmlText(clip, local, 1);
        const next = await media!.modules.htmlText(clip, local + 1 / project!.fps, 1);
        const used = new Set<number>();
        for (const run of runs) {
          const j = next.findIndex((n, k) => !used.has(k) && n.text === run.text);
          if (j < 0) {
            run.changing = true;
            continue;
          }
          used.add(j);
          const n = next[j];
          if (Math.abs(n.opacity - run.opacity) > 0.01 || Math.abs(n.x - run.x) + Math.abs(n.y - run.y) > 0.5 || Math.abs(n.w - run.w) + Math.abs(n.h - run.h) > 0.5 || n.color !== run.color) run.changing = true;
        }
        out[f].push({ path: clip.path, runs });
      }
    }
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
    /** a pixel grid with coordinates every `grid` canvas px */
    grid?: number;
    /** HTML clips without their texts (the readability check's picture behind them) */
    hideText?: boolean;
  }): Promise<Record<string, string>> {
    media!.modules.hideText = !!opts.hideText;
    const r = rendererFor(opts.scale);
    const { width, height } = outputSize(project!, opts.scale);
    const canvas = newCanvas(width, height);
    const ctx = ctx2d(canvas);
    const raw = opts.format === 'rgba' || opts.format === 'yuv420';
    // two I420 buffers: one may still be needed by the upload in flight (for a retry)
    const yuvBufs = opts.format === 'yuv420' ? [new Uint8Array((width * height * 3) / 2), new Uint8Array((width * height * 3) / 2)] : null;
    const hashes: Record<string, string> = {};
    let pending: Promise<void> | null = null;
    const LOOKAHEAD = 3;
    // cumulative over the batches this page renders (printed with AVE_PROFILE)
    const prof = ((api as any).lastProfile ??= { prepare: 0, draw: 0, read: 0, wait: 0, gc: 0 });
    media!.renderScale = opts.scale;
    try {
      for (let i = 0; i < opts.frames.length; i++) {
        const f = opts.frames[i];
        for (let j = 1; j <= LOOKAHEAD && i + j < opts.frames.length; j++) media!.prepare(opts.frames[i + j], { modules: false }).catch(() => {});
        let tp = performance.now();
        try {
          await media!.prepare(f);
        } catch (e) {
          if (isTagged(e)) throw e;
          throw taggedError('render', f, false, (e as Error).message ?? String(e));
        }
        prof.prepare += performance.now() - tp;
        tp = performance.now();
        // GPU projects exported as video: the frame may end on the GPU and is converted to YUV there
        const gpuYuv = !!yuvBufs && !!project!.gpu && !opts.boxes && !opts.grid && !opts.hash && width % 8 === 0 && height % 4 === 0;
        renderFrame(r, ctx, f, { keepGpu: gpuYuv });
        if (opts.boxes) overlayBoxes(ctx, f, opts.scale);
        if (opts.grid) drawPixelGrid(ctx, opts.grid, opts.scale, project!.width, project!.height);
        prof.draw += performance.now() - tp;
        tp = performance.now();
        const name = opts.names?.[i] ?? String(f);
        let makeBody: () => BodyInit;
        let size: number;
        if (gpuYuv) {
          // the same bytes rgbaToI420 computes from the canvas (integer math on the GPU), 1.5 bytes/pixel read back
          const bytes = yuvBufs![i % 2];
          let ok = false;
          if (!takeGpuFinal(r, f, (g, t) => (ok = g.readI420(t, bytes)))) {
            const g = gpu();
            const t = g.uploadRect(canvas, { x: 0, y: 0, w: width, h: height });
            try {
              ok = g.readI420(t, bytes);
            } finally {
              g.freeTex(t);
            }
          }
          if (!ok) throw taggedError('render', f, false, `GPU YUV conversion failed for a ${width}x${height} frame`);
          makeBody = () => new Blob([bytes as Uint8Array<ArrayBuffer>]);
          size = bytes.byteLength;
        } else if (raw || opts.hash) {
          const data = ctx.getImageData(0, 0, width, height).data;
          if (opts.hash) hashes[name] = await sha256(data);
          // a Blob body is ~10x faster to upload than a typed array in Chromium
          if (yuvBufs) {
            const bytes = rgbaToI420(data, width, height, yuvBufs[i % 2]) as Uint8Array<ArrayBuffer>;
            makeBody = () => new Blob([bytes]);
            size = bytes.byteLength;
          } else if (raw) {
            makeBody = () => new Blob([data]);
            size = data.byteLength;
          } else {
            const blob = await toBlob(canvas, `image/${opts.format}`, opts.quality);
            makeBody = () => blob;
            size = blob.size;
          }
        } else {
          const blob = await toBlob(canvas, `image/${opts.format}`, opts.quality);
          makeBody = () => blob;
          size = blob.size;
        }
        prof.read += performance.now() - tp;
        tp = performance.now();
        if (pending) await pending;
        prof.wait += performance.now() - tp;
        tp = performance.now();
        releaseUploads();
        prof.gc += performance.now() - tp;
        pending = uploadFrame(`${opts.sink}/${encodeURIComponent(name)}`, name, size, makeBody);
      }
      if (pending) await pending;
    } finally {
      // never leave a batch's uploads in blob storage (the warm daemon reuses this page)
      pending?.catch(() => {});
      releaseUploads(true);
      (prof as any).gcCalls = gcCalls;
      (prof as any).gcAvailable = !!forceGc;
    }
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
    releaseUploads(true);
  },
};

/** GPU transitions/effects: time spent uploading, in shader passes and reading back (AVE_PROFILE) */
(api as any).gpuStats = () => gpuStats();

/**
 * `ave check`: render frames in the given order; for each, the sha256 of the whole frame and of the
 * picture of every module / HTML clip shown in it (so a difference can be traced to a clip).
 */
(api as any).checkFrames = async (opts: { frames: number[]; scale: number }) => {
  const r = rendererFor(opts.scale);
  const { width, height } = outputSize(project!, opts.scale);
  const canvas = newCanvas(width, height);
  const ctx = ctx2d(canvas);
  media!.renderScale = opts.scale;
  const out: Record<number, { frame: string; clips: Record<string, string> }> = {};
  const tmp = newCanvas(2, 2);
  const tctx = ctx2d(tmp);
  const clipsById = new Map<string, any>();
  const walk = (p: RProject) => {
    for (const t of p.tracks) {
      const rec = (list: any[]) => list.forEach((c) => (clipsById.set(`${c.scope ?? ''}/${c.id}`, c), c.children && rec(c.children)));
      rec(t.clips);
    }
  };
  walk(project!);
  for (const cp of Object.values(project!.comps ?? {})) walk(cp);
  for (const f of opts.frames) {
    await media!.prepare(f);
    renderFrame(r, ctx, f);
    const clips: Record<string, string> = {};
    for (const n of frameNeeds(project!, f)) {
      if (n.kind !== 'module') continue;
      const c = clipsById.get(n.clip);
      const pic = c ? (media!.modules.frame(c, n.time, opts.scale, true) as HTMLCanvasElement | null) : null;
      if (!pic) continue;
      if (tmp.width !== pic.width || tmp.height !== pic.height) {
        tmp.width = pic.width;
        tmp.height = pic.height;
      }
      tctx.clearRect(0, 0, tmp.width, tmp.height);
      tctx.drawImage(pic, 0, 0);
      clips[n.clip] = await sha256(tctx.getImageData(0, 0, tmp.width, tmp.height).data);
    }
    out[f] = { frame: await sha256(ctx.getImageData(0, 0, width, height).data), clips };
  }
  return out;
};

/**
 * Flash safety (ave check): every asked frame rendered small, as a grid of cells — the relative luminance
 * (linear) of each cell and its red share r / (r + g + b). Row-major, rounded to 4 decimals.
 */
(api as any).lumaGrid = async (opts: { frames: number[]; scale: number; cols: number; rows: number }) => {
  const r = rendererFor(opts.scale);
  const { width, height } = outputSize(project!, opts.scale);
  const canvas = newCanvas(width, height);
  const ctx = ctx2d(canvas);
  media!.renderScale = opts.scale;
  const lin = new Float32Array(256).map((_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : Math.pow((v / 255 + 0.055) / 1.055, 2.4)));
  const luma: number[][] = [];
  const red: number[][] = [];
  for (const f of opts.frames) {
    await media!.prepare(f);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    renderFrame(r, ctx, f);
    const d = ctx.getImageData(0, 0, width, height).data;
    const L: number[] = [];
    const R: number[] = [];
    for (let cy = 0; cy < opts.rows; cy++)
      for (let cx = 0; cx < opts.cols; cx++) {
        const x0 = Math.floor((cx * width) / opts.cols), x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * width) / opts.cols));
        const y0 = Math.floor((cy * height) / opts.rows), y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * height) / opts.rows));
        let sr = 0, sg = 0, sb = 0, n = 0;
        for (let y = y0; y < y1; y++)
          for (let x = x0; x < x1; x++) {
            const i = (y * width + x) * 4;
            const a = d[i + 3] / 255; // (over black, like the exported video)
            sr += lin[d[i]] * a;
            sg += lin[d[i + 1]] * a;
            sb += lin[d[i + 2]] * a;
            n++;
          }
        sr /= n;
        sg /= n;
        sb /= n;
        L.push(Math.round((0.2126 * sr + 0.7152 * sg + 0.0722 * sb) * 1e4) / 1e4);
        R.push(sr + sg + sb > 0.05 ? Math.round((sr / (sr + sg + sb)) * 1e4) / 1e4 : 0);
      }
    luma.push(L);
    red.push(R);
  }
  return { luma, red };
};

/** Warnings module / HTML clips reported in this page (ctx.warn, determinism checks). */
(api as any).clipWarnings = () => [...clipWarnings];

/** HTML clip timings (AVE_PROFILE / benchmarks): per clip, ms spent seeking, cloning, decoding, drawing. */
(api as any).htmlStats = () => media?.modules.htmlStats() ?? {};

/** Color grading: scopes, color samples, before/after frames, engine checks (src/web/color-api.ts). */
installColorApi(api as any, { project: () => project!, media: () => media!, rendererFor });

(window as any).__ave = api;
(window as any).__aveReady = true;
