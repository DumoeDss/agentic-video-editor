// Is each text readable on the picture it is drawn on? (ave layout; docs/cli.md#layout)
// The frame is rendered twice — as it is, and with every text clip invisible (the picture behind the
// texts) — and for every text clip on screen: its glyph fill (pixels that changed, of the text's own
// color), the ring of pixels right around the glyphs in the final frame (where a shadow, a stroke or a
// plate would be), the contrast between the two (WCAG ratio of relative luminance), the share of the
// ring as bright as the text, and how busy the picture behind it is. Geometry is what `layout` measures.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FFMPEG } from '../server/ffmpeg.ts';
import { parseColor } from '../core/color.ts';
import type { LayoutItem, Rect } from '../core/layout-check.ts';
import { parseJsonc } from '../core/jsonc.ts';
import { expandProject } from '../core/expand.ts';
import { Reporter } from '../core/errors.ts';

export interface ReadabilityNote {
  kind: 'contrast';
  id: string;
  frame: number;
  time: number;
  /** contrast between the glyphs and the picture right around them (1…21) */
  ratio: number;
  /** what text of this size needs */
  need: number;
  /** share of the ring around the glyphs about as bright as the text (0…1) */
  touching: number;
  /** detail of the picture behind the text (mean luminance gradient, 0…1) */
  busy: number;
  rect: Rect;
  message: string;
}

/** Decode an image file to RGBA. */
export function readRgba(file: string): { w: number; h: number; px: Uint8Array } {
  const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8', windowsHide: true });
  const [w, h] = probe.stdout.trim().split(',').map(Number);
  const r = spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { windowsHide: true, maxBuffer: 1 << 28 });
  return { w, h, px: new Uint8Array(r.stdout as Buffer) };
}

const lin = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
};
const LUT = Float64Array.from({ length: 256 }, (_, i) => lin(i));
const lum = (px: Uint8Array, i: number) => 0.2126 * LUT[px[i]] + 0.7152 * LUT[px[i + 1]] + 0.0722 * LUT[px[i + 2]];
const ratioOf = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/**
 * A project file like `file` with every text clip invisible (opacity 0; its place in the layout kept),
 * written into `dir` with its file references made absolute (the project's folder is not touched).
 */
export function textlessProject(file: string, dir: string): string {
  const base = path.dirname(path.resolve(file));
  // styles, constants and repeats expanded (a text clip may get its type from a style), nothing else changed
  const raw = parseJsonc(fs.readFileSync(file, 'utf8'));
  const input: any = expandProject(raw, new Reporter(raw)).value;
  delete input.styles;
  delete input.constants;
  const abs = (s: unknown) => (typeof s === 'string' && s && !path.isAbsolute(s) && !/^[a-z]+:\/\//i.test(s) ? path.resolve(base, s) : s);
  // every file reference: "src" (clips, masks, fonts, fontMap entries), "lyricsFile", plain fontMap paths
  const deep = (v: any): void => {
    if (Array.isArray(v)) v.forEach(deep);
    else if (v && typeof v === 'object')
      for (const k of Object.keys(v)) {
        if ((k === 'src' || k === 'lyricsFile') && typeof v[k] === 'string') v[k] = abs(v[k]);
        else deep(v[k]);
      }
  };
  deep(input);
  if (input?.fontMap) for (const [k, e] of Object.entries(input.fontMap)) input.fontMap[k] = Array.isArray(e) ? e.map((x) => (typeof x === 'string' ? abs(x) : x)) : typeof e === 'string' ? abs(e) : e;
  const walk = (clips: any[] | undefined) => {
    for (const c of clips ?? []) {
      if (!c || typeof c !== 'object') continue;
      if (c.type === 'text') c.opacity = 0;
      walk(c.clips);
    }
  };
  for (const t of input?.tracks ?? []) walk(t.clips);
  const out = path.join(dir, `${path.basename(file, path.extname(file))}-textless.json`);
  fs.writeFileSync(out, JSON.stringify(input));
  return out;
}

/** Readability of the text clips of one frame. `scale`: the size of the renders relative to the canvas. */
export function readability(
  items: LayoutItem[],
  full: { w: number; h: number; px: Uint8Array },
  behind: { w: number; h: number; px: Uint8Array },
  canvasH: number,
  scale: number,
  colorOf: (id: string) => string | undefined,
  frame: number,
  fps: number,
): ReadabilityNote[] {
  const notes: ReadabilityNote[] = [];
  const { w: W, h: H } = full;
  for (const it of items) {
    if (it.type !== 'text' || !it.ink || it.opacity < 0.6 || it.transition || it.decorative) continue;
    const x0 = Math.max(0, Math.floor(it.ink.x * scale));
    const y0 = Math.max(0, Math.floor(it.ink.y * scale));
    const x1 = Math.min(W, Math.ceil((it.ink.x + it.ink.w) * scale));
    const y1 = Math.min(H, Math.ceil((it.ink.y + it.ink.h) * scale));
    if (x1 - x0 < 3 || y1 - y0 < 3) continue;
    const bw = x1 - x0;
    const bh = y1 - y0;
    // the glyphs: pixels that changed, of the text's own color when it has one
    const declared = colorOf(it.id);
    const col = declared ? parseColor(declared) : null;
    const changed = new Uint8Array(bw * bh);
    const fill = new Uint8Array(bw * bh);
    let nChanged = 0;
    let nFill = 0;
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const i = (y * W + x) * 4;
        const d = Math.abs(full.px[i] - behind.px[i]) + Math.abs(full.px[i + 1] - behind.px[i + 1]) + Math.abs(full.px[i + 2] - behind.px[i + 2]);
        if (d <= 24) continue;
        const k = (y - y0) * bw + (x - x0);
        changed[k] = 1;
        nChanged++;
        if (!col || Math.abs(full.px[i] - col[0]) + Math.abs(full.px[i + 1] - col[1]) + Math.abs(full.px[i + 2] - col[2]) < 70) (fill[k] = 1), nFill++;
      }
    if (nChanged < 20) continue;
    if (nFill < nChanged * 0.15) {
      fill.set(changed);
      nFill = nChanged;
    }
    // the ring right around the glyphs (radius ~6 % of the line height): a box-dilation of the fill
    const r = Math.max(2, Math.round(bh * 0.06));
    const dil = new Uint8Array(bw * bh);
    const rowMax = new Uint8Array(bw * bh);
    for (let y = 0; y < bh; y++)
      for (let x = 0; x < bw; x++) {
        let m = 0;
        for (let dx = -r; dx <= r && !m; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < bw && fill[y * bw + xx]) m = 1;
        }
        rowMax[y * bw + x] = m;
      }
    for (let y = 0; y < bh; y++)
      for (let x = 0; x < bw; x++) {
        let m = 0;
        for (let dy = -r; dy <= r && !m; dy++) {
          const yy = y + dy;
          if (yy >= 0 && yy < bh && rowMax[yy * bw + x]) m = 1;
        }
        dil[y * bw + x] = m;
      }
    let lf = 0;
    const ring: number[] = [];
    let grad = 0;
    let ng = 0;
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const k = (y - y0) * bw + (x - x0);
        const i = (y * W + x) * 4;
        if (fill[k]) lf += lum(full.px, i);
        else if (dil[k]) ring.push(lum(full.px, i));
        if (x + 1 < x1 && y + 1 < y1) {
          const l = lum(behind.px, i);
          grad += Math.abs(lum(behind.px, i + 4) - l) + Math.abs(lum(behind.px, i + W * 4) - l);
          ng++;
        }
      }
    if (!ring.length) continue;
    lf /= nFill;
    ring.sort((a, b) => a - b);
    const median = ring[Math.floor(ring.length / 2)];
    const ratio = ratioOf(lf, median);
    const touching = ring.filter((l) => ratioOf(lf, l) < 2).length / ring.length;
    const busy = Math.min(1, (grad / Math.max(1, ng)) * 4);
    const size1080 = it.ink.h * (1080 / canvasH);
    const need = size1080 >= 28 ? 3 : 4.5;
    if (ratio >= need && touching <= 0.45) continue;
    const rect = { x: Math.round(it.ink.x), y: Math.round(it.ink.y), w: Math.round(it.ink.w), h: Math.round(it.ink.h) };
    const why = ratio < need ? `${ratio.toFixed(1)}:1 against the picture right around it (needs ${need}:1 for text this size)` : `its outline touches areas as bright as the text (${Math.round(touching * 100)} % of it)`;
    notes.push({
      kind: 'contrast',
      id: it.id,
      frame,
      time: frame / fps,
      ratio: Math.round(ratio * 100) / 100,
      need,
      touching: Math.round(touching * 100) / 100,
      busy: Math.round(busy * 100) / 100,
      rect,
      message:
        `hard to read: "${it.id}" ${why}${busy >= 0.25 ? ', over a busy picture' : ''} (x ${rect.x}–${rect.x + rect.w}, y ${rect.y}–${rect.y + rect.h}): ` +
        'add a shadow or a stroke, a plate or a dark scrim under it, darken the picture there, or move it',
    });
  }
  return notes;
}
