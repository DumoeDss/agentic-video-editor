// Render-page API of color grading (window.__ave.*), driven by the CLI: `ave scope`, `ave color
// sample`, `ave frame --grade off|split`, and the numeric checks of the grading engine (acceptance).
import { reg } from '../core/hub.ts';
import { allClips } from '../core/resolve.ts';
import { keySpatial, keyWithoutSpatial } from '../core/grade/key.ts';
import { clipKey } from '../core/types.ts';
import type { RProject } from '../core/types.ts';
import { computeScopes, SCOPE_KINDS, type ScopeKind } from '../core/scopes.ts';
import { drawScopeSheet } from '../render/scope-draw.ts';
import { ctx2d, newCanvas, outputSize, renderFrame, type FrameRenderer } from '../render/renderer.ts';
import { gradeView } from '../render/grade/apply.ts';
import { runGrade, type ActiveLayer } from '../render/grade/engine.ts';
import { odtCpu, resolveInputSpace } from '../core/grade/spaces.ts';
import { gpu } from '../render/gpu/host.ts';
import type { PageMedia } from './page-media.ts';
import { lutStore } from '../core/grade/lut-store.ts';
import { describeCube, lutError, sampleColors, type CubeLut, type LutError } from '../core/grade/cube.ts';

interface Host {
  project(): RProject;
  media(): PageMedia;
  rendererFor(scale: number): FrameRenderer;
}

function toBlob(c: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), type, quality));
}
async function post(url: string, body: BodyInit): Promise<void> {
  const r = await fetch(url, { method: 'POST', body });
  if (!r.ok) throw new Error(`sink ${url} -> ${r.status} ${await r.text()}`);
  await r.arrayBuffer().catch(() => {});
}

/** Run with the project's grades switched off (monitor-only, like the editor's compare). */
async function withBypass<T>(off: boolean, fn: () => Promise<T> | T): Promise<T> {
  const prev = gradeView.bypass;
  if (off) gradeView.bypass = 'all';
  try {
    return await fn();
  } finally {
    gradeView.bypass = prev;
  }
}

/** Validated layers (defaults filled in) → active layers of the engine ("asset": set by the loader, kept). */
function activeLayers(grade: unknown[]): ActiveLayer[] {
  const out: ActiveLayer[] = [];
  grade.forEach((raw: any, index) => {
    const def = reg().gradeLayers.require(raw.type);
    const { asset, ...own } = raw;
    const p = def.schema().parse(own) as Record<string, any>;
    if (asset !== undefined) p.asset = asset;
    if (p.enabled === false) return;
    out.push({ index, def, p, opacity: p.opacity ?? 1 });
  });
  return out;
}

export function installColorApi(api: Record<string, any>, h: Host): void {
  async function frameCanvas(frame: number, gradeOff: boolean): Promise<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }> {
    const p = h.project();
    const { width, height } = outputSize(p, 1);
    const canvas = newCanvas(width, height);
    const ctx = ctx2d(canvas);
    const m = h.media();
    m.renderScale = 1;
    await m.prepare(frame);
    await withBypass(gradeOff, () => renderFrame(h.rendererFor(1), ctx, frame));
    return { canvas, ctx };
  }

  /** `ave scope`: scopes of a frame (numbers; and a PNG of the chosen scopes when `sink` is given). */
  api.scope = async (o: { frame: number; kinds?: ScopeKind[]; region?: [number, number, number, number]; gradeOff?: boolean; sink?: string; noImage?: boolean; title?: string }) => {
    const { canvas, ctx } = await frameCanvas(o.frame, !!o.gradeOff);
    const d = computeScopes(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { region: o.region });
    if (o.sink && !o.noImage) await post(o.sink, await toBlob(drawScopeSheet(d, o.kinds?.length ? o.kinds : [...SCOPE_KINDS], o.title ?? `frame ${o.frame}`)));
    return { region: d.region, summary: d.summary };
  };

  /**
   * `ave color sample`: the color at a point/area of the frame, traced through the grade of one
   * clip (input → after each layer), plus what the finished frame shows there.
   */
  api.colorSample = async (o: { frame: number; clip: string; x: number; y: number; w: number; h: number; suggestAt?: number }) => {
    gradeView.trace = { clip: o.clip, x: o.x, y: o.y, w: o.w, h: o.h, suggestAt: o.suggestAt };
    try {
      const { ctx } = await frameCanvas(o.frame, false);
      const x = Math.max(0, Math.round(o.x));
      const y = Math.max(0, Math.round(o.y));
      const px = ctx.getImageData(x, y, Math.max(1, Math.round(o.w)), Math.max(1, Math.round(o.h))).data;
      const avg = [0, 0, 0];
      for (let i = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) avg[c] += px[i + c];
      const n = px.length / 4;
      const shown = avg.map((v) => v / n / 255);
      const before = await frameCanvas(o.frame, true);
      const bx = before.ctx.getImageData(x, y, Math.max(1, Math.round(o.w)), Math.max(1, Math.round(o.h))).data;
      const b = [0, 0, 0];
      for (let i = 0; i < bx.length; i += 4) for (let c = 0; c < 3; c++) b[c] += bx[i + c];
      // the frame's own pixels there (an ungraded clip: the eyedropper reads these)
      const framePixels: number[][] = [];
      if (o.suggestAt !== undefined) for (let i = 0; i < px.length; i += 4 * Math.max(1, Math.floor(px.length / 4 / 4096))) framePixels.push([px[i] / 255, px[i + 1] / 255, px[i + 2] / 255]);
      return { trace: gradeView.trace?.result ?? null, shown, shownWithoutGrades: b.map((v) => v / n / 255), framePixels };
    } finally {
      gradeView.trace = null;
    }
  };

  /** `ave frame --grade off|split`: frames without the grades, or original | graded side by side. */
  api.compareFrames = async (o: { frames: number[]; names: string[]; scale: number; sink: string; format: 'png' | 'jpeg'; mode: 'off' | 'split' }) => {
    const p = h.project();
    const { width, height } = outputSize(p, o.scale);
    const a = newCanvas(width, height);
    const actx = ctx2d(a);
    const b = newCanvas(width, height);
    const bctx = ctx2d(b);
    const m = h.media();
    m.renderScale = o.scale;
    for (let i = 0; i < o.frames.length; i++) {
      const f = o.frames[i];
      await m.prepare(f);
      await withBypass(true, () => renderFrame(h.rendererFor(o.scale), actx, f));
      if (o.mode === 'split') {
        renderFrame(h.rendererFor(o.scale), bctx, f);
        // left half: without grades, right half: graded; a thin divider
        actx.drawImage(b, width / 2, 0, width - width / 2, height, width / 2, 0, width - width / 2, height);
        actx.fillStyle = 'rgba(255,255,255,0.85)';
        actx.fillRect(Math.floor(width / 2) - 1, 0, 2, height);
      }
      await post(`${o.sink}/${encodeURIComponent(o.names[i])}`, await toBlob(a, `image/${o.format}`, 0.92));
    }
    return {};
  };

  /**
   * Numeric checks of the engine (acceptance): run a grade stack on given float colors (one pixel
   * each, straight 0..1 in `space`) and return the working space after every layer and the final
   * 8-bit output, without involving the renderer.
   */
  api.gradeProbe = (o: { grade: unknown[]; space?: unknown; colors: number[][]; frame?: number }) => {
    const layers = activeLayers(o.grade);
    const g = gpu();
    const n = o.colors.length;
    const data = new Float32Array(n * 4);
    o.colors.forEach((c, i) => data.set([c[0], c[1], c[2], 1], i * 4));
    const input = g.uploadFloat(data, n, 1);
    const base = { layers, space: resolveInputSpace(o.space), input, inputStraight: true, mix: 1, frame: o.frame ?? 0, local: 0, seed: 7, offset: [0, 0] as [number, number], project: h.project(), where: 'probe', pxScale: 1 };
    try {
      const stages: number[][][] = [];
      for (let k = 0; k <= layers.length; k++) {
        const t = runGrade(g, { ...base, stopAfter: k });
        const v = g.readFloat(t, 0, 0, n, 1);
        g.freeTex(t);
        stages.push(o.colors.map((_, i) => [v[i * 4], v[i * 4 + 1], v[i * 4 + 2]]));
      }
      const t = runGrade(g, base);
      const out = g.readFloat(t, 0, 0, n, 1);
      g.freeTex(t);
      return { stages, out: o.colors.map((_, i) => [Math.round(out[i * 4] * 255), Math.round(out[i * 4 + 1] * 255), Math.round(out[i * 4 + 2] * 255)]) };
    } finally {
      g.freeTex(input);
    }
  };

  /**
   * Numeric checks of keys (scripts/color-key-check.ts): a width × height raster of colors (one per
   * pixel, cycled; straight 0..1 in \`space\`) whose pixels map to box px by \`box\`, graded by the
   * engine. Returns, row by row from the top: \`key\` (with \`matte\`: the float key of that layer),
   * else \`out\` (the dithered 8-bit output, RGB).
   */
  api.gradeRaster = (o: { grade: unknown[]; space?: unknown; colors: number[][]; width: number; height: number; box: [number, number, number, number, number, number]; boxSize?: [number, number]; matte?: number; frame?: number }) => {
    const layers = activeLayers(o.grade);
    const g = gpu();
    const n = o.width * o.height;
    const data = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const c = o.colors[i % o.colors.length];
      data.set([c[0], c[1], c[2], 1], i * 4);
    }
    const input = g.uploadFloat(data, o.width, o.height);
    try {
      const jb = { layers, space: resolveInputSpace(o.space), input, inputStraight: true, mix: 1, frame: o.frame ?? 0, local: 0, seed: 7, offset: [0, 0] as [number, number], project: h.project(), where: 'key probe', pxScale: 1, box: o.box, boxSize: o.boxSize };
      if (o.matte !== undefined) {
        const t = runGrade(g, { ...jb, matte: { index: o.matte, mode: 'bw', float: true } });
        const v = g.readFloat(t, 0, 0, o.width, o.height);
        g.freeTex(t);
        return { key: Array.from({ length: n }, (_, i) => v[i * 4]) };
      }
      const t = runGrade(g, jb);
      const c = newCanvas(o.width, o.height);
      const cx = ctx2d(c);
      g.materialize(t, cx, 0, 0);
      g.freeTex(t);
      const px = cx.getImageData(0, 0, o.width, o.height).data;
      const out: number[] = new Array(n * 3);
      for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) out[i * 3 + k] = px[i * 4 + k];
      return { out };
    } finally {
      g.freeTex(input);
    }
  };

  /** `ave frame --matte`: frames that show the key of one layer of one clip (docs/color.md). */
  api.matteFrames = async (o: { frames: number[]; names: string[]; scale: number; sink: string; format: 'png' | 'jpeg'; clip: string; layer: number; mode: 'bw' | 'highlight' }) => {
    const p = h.project();
    const target = [...allClips(p)].map((x) => x.clip).find((c) => c.id === o.clip);
    if (!target) throw new Error(`no clip "${o.clip}"`);
    const { width, height } = outputSize(p, o.scale);
    const canvas = newCanvas(width, height);
    const ctx = ctx2d(canvas);
    const m = h.media();
    m.renderScale = o.scale;
    gradeView.matte = { clip: clipKey(target), index: o.layer, mode: o.mode };
    try {
      for (let i = 0; i < o.frames.length; i++) {
        await m.prepare(o.frames[i]);
        renderFrame(h.rendererFor(o.scale), ctx, o.frames[i]);
        await post(`${o.sink}/${encodeURIComponent(o.names[i])}`, await toBlob(canvas, `image/${o.format}`, 0.92));
      }
    } finally {
      gradeView.matte = null;
    }
    return {};
  };

  /** Put a .cube text into the LUT store (tests: layers that name it by "asset"). */
  api.loadLut = (o: { id: string; version: string; text: string }) => describeCube(lutStore.load(o.id, o.version, o.text));

  /**
   * `ave lut export`: the grade layers evaluated on a size³ lattice of input values (in `input`, the
   * encoding the LUT will be fed with), output = the display picture (Rec.709 gamma 2.4, clipped to
   * 0..1). Same engine as the render; layers with a spatial part fail unless `skipSpatial`.
   */
  api.lutBake = async (o: { grade: unknown[]; input?: unknown; size: number; skipSpatial?: boolean; samples?: number }) => {
    await h.media().loadLuts();
    const layers = activeLayers(o.grade);
    const skipped: string[] = [];
    for (const l of layers) {
      const s = l.def.spatial?.(l.p);
      if (s) {
        if (!o.skipSpatial) throw new Error(`grade layer ${l.index} (${l.def.name}): ${s} needs neighbouring pixels, which a LUT cannot hold (--skip-spatial leaves that part out)`);
        skipped.push(`layer ${l.index} ${l.def.name}: ${s}`);
        l.p = l.def.withoutSpatial!(l.p);
      }
      // its key: windows (where a pixel is) and the blur / denoise of a qualifier (its neighbours)
      const k = keySpatial(l.p);
      if (k) {
        if (!o.skipSpatial) throw new Error(`grade layer ${l.index} (${l.def.name}): its ${k} depend on where a pixel is or on its neighbours, which a LUT cannot hold (--skip-spatial leaves them out; the qualifier's ranges stay)`);
        skipped.push(`layer ${l.index} ${l.def.name}: ${k}`);
        l.p = keyWithoutSpatial(l.p);
      }
    }
    const n = o.size;
    const g = gpu();
    const lattice = new Float32Array(n * n * n * 4);
    for (let b = 0; b < n; b++) for (let gg = 0; gg < n; gg++) for (let r = 0; r < n; r++) lattice.set([r / (n - 1), gg / (n - 1), b / (n - 1), 1], ((b * n + gg) * n + r) * 4);
    // the grade on input values laid out as a w × h picture → display values (clipped), same engine as the render
    const evaluate = (values: Float32Array, w: number, hgt: number): Float32Array => {
      const input = g.uploadFloat(values, w, hgt);
      try {
        const t = runGrade(g, { layers, space: resolveInputSpace(o.input), input, inputStraight: true, mix: 1, frame: 0, local: 0, seed: 0, offset: [0, 0], project: h.project(), where: 'lut export', pxScale: 1, stopAfter: layers.length });
        const v = g.readFloat(t, 0, 0, w, hgt);
        g.freeTex(t);
        const out = new Float32Array(w * hgt * 3);
        for (let i = 0; i < w * hgt; i++) {
          const d = odtCpu([v[i * 4], v[i * 4 + 1], v[i * 4 + 2]]);
          for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.max(0, Math.min(1, d[c]));
        }
        return out;
      } finally {
        g.freeTex(input);
      }
    };
    const data = evaluate(lattice, n * n, n);
    // how close the LUT follows the grade between its grid points: the grade itself on random colors
    let sampled: LutError | null = null;
    if (o.samples) {
      const colors = sampleColors(o.samples);
      const w = Math.min(colors.length, 1024);
      const hgt = Math.ceil(colors.length / w);
      const values = new Float32Array(w * hgt * 4);
      colors.forEach((c, i) => values.set([c[0], c[1], c[2], 1], i * 4));
      const want = evaluate(values, w, hgt);
      const lut: CubeLut = { size3: n, data3: data, min1: [0, 0, 0], max1: [1, 1, 1], min3: [0, 0, 0], max3: [1, 1, 1] };
      sampled = lutError(lut, colors, colors.map((_, i) => [want[i * 3], want[i * 3 + 1], want[i * 3 + 2]]));
    }
    return { data: Array.from(data), skipped, sampled };
  };

  /**
   * The banding proof (acceptance): a smooth ramp (float input, `width` px, `rows` rows of the same
   * ramp so the dither can be averaged) through the whole stack in one float chain, and through the
   * same layers one by one with 8-bit results in between ("8-bit chain"). Returns 8-bit codes.
   */
  api.gradeRamp = (o: { grade: unknown[]; width: number; rows: number; lo?: number; hi?: number; frame?: number }) => {
    const layers = activeLayers(o.grade);
    const g = gpu();
    const W = o.width;
    const H = o.rows;
    const lo = o.lo ?? 0;
    const hi = o.hi ?? 1;
    const data = new Float32Array(W * H * 4);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const v = lo + ((hi - lo) * x) / (W - 1);
        data.set([v, v, v, 1], (y * W + x) * 4);
      }
    const input = g.uploadFloat(data, W, H);
    const base = { space: resolveInputSpace('rec709'), inputStraight: true, mix: 1, frame: o.frame ?? 0, local: 0, seed: 11, offset: [0, 0] as [number, number], project: h.project(), where: 'ramp', pxScale: 1 };
    const codes = (t: ReturnType<typeof runGrade>) => {
      const v = g.readFloat(t, 0, 0, W, H);
      const out = new Array<number>(W * H);
      for (let i = 0; i < W * H; i++) out[i] = Math.round(v[i * 4] * 255);
      return out;
    };
    try {
      const t = runGrade(g, { ...base, layers, input });
      const float = codes(t);
      g.freeTex(t);
      // the same layers with an 8-bit picture between them (no dither: what an 8-bit pipeline does)
      let cur = input;
      for (const l of layers) {
        // the layer in float, then its display picture rounded to 8 bits (no dither)
        const tw = runGrade(g, { ...base, layers: [l], input: cur, stopAfter: 1 });
        const v = g.readFloat(tw, 0, 0, W, H);
        g.freeTex(tw);
        const q = new Float32Array(W * H * 4);
        for (let i = 0; i < W * H; i++) {
          const d = odtCpu([v[i * 4], v[i * 4 + 1], v[i * 4 + 2]]).map((c) => Math.round(Math.max(0, Math.min(1, c)) * 255) / 255);
          q.set([d[0], d[1], d[2], 1], i * 4);
        }
        if (cur !== input) g.freeTex(cur);
        cur = g.uploadFloat(q, W, H);
      }
      const chain8 = codes(cur);
      if (cur !== input) g.freeTex(cur);
      return { float, chain8 };
    } finally {
      g.freeTex(input);
    }
  };
}
