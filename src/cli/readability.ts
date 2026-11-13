// Is each text readable on the picture it is drawn on? (ave layout; docs/cli.md#layout)
// The frame is rendered twice — as it is, and without its texts (text clips and lyric motion clips
// invisible, the texts inside HTML clips transparent: the picture behind the texts) — and for every
// text on screen: its glyph fill (pixels that changed, of the text's own color), the ring of pixels right
// around the glyphs in the final frame (where a shadow, a stroke or a plate would be), the contrast
// between the two (WCAG ratio of relative luminance), the share of the ring as bright as the text, and
// how busy the picture behind it is. Where the texts are:
//   text clips          the glyph box `layout` measures, the clip's color
//   HTML clips          each element's text: its boxes and computed color from the document at that
//                       frame (title components are HTML clips), mapped onto the canvas
//   lyric motion        the pixels the layer changes inside its box ("mode": "layer" only)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FFMPEG } from '../server/ffmpeg.ts';
import { parseColor } from '../core/color.ts';
import type { LayoutItem, Rect } from '../core/layout-check.ts';
import { parseJsonc } from '../core/jsonc.ts';
import { expandProject } from '../core/expand.ts';
import { Reporter } from '../core/errors.ts';

/** One text to check: where it is on the canvas and what it should look like. */
export interface TextArea {
  /** the clip */
  id: string;
  source: 'text' | 'html' | 'lyricMotion';
  /** how the message names it: `"title"`, `text "Product" in HTML clip "title"` */
  label: string;
  /** canvas px */
  rect: Rect;
  /** the glyphs' color, when known */
  color?: string;
  /** glyph size in canvas px (default: the rect's height) */
  size?: number;
  /** line height in canvas px (the ring's radius follows it; default: the rect's height) */
  line?: number;
  /** the rect is only where to look: the text is the pixels that changed in it (lyric layers) */
  findInk?: boolean;
}

export interface ReadabilityNote {
  kind: 'contrast';
  id: string;
  source: TextArea['source'];
  /** HTML clips: the start of the text */
  text?: string;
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
      if (c.type === 'text' || c.type === 'lyricMotion') c.opacity = 0;
      walk(c.clips);
    }
  };
  for (const t of input?.tracks ?? []) walk(t.clips);
  const out = path.join(dir, `${path.basename(file, path.extname(file))}-textless.json`);
  fs.writeFileSync(out, JSON.stringify(input));
  return out;
}

/** A text that is on screen but not judged at this frame, and why (a later or earlier frame shows it fully). */
export interface ReadabilitySkip {
  id: string;
  source: TextArea['source'];
  /** HTML clips: the start of the text */
  text?: string;
  why: 'entering' | 'leaving' | 'fading' | 'in a transition' | 'animating';
  /** entering: the project time it is fully shown */
  until?: number;
}

/** Why a visible item is not judged now, or null when it is. */
function notNow(it: LayoutItem): Pick<ReadabilitySkip, 'why' | 'until'> | null {
  if (it.transition) return { why: 'in a transition' };
  if (it.animating) return it.animating.phase === 'in' ? { why: 'entering', until: it.animating.until } : { why: 'leaving' };
  if (it.fading) return { why: 'fading' };
  return null;
}

/** Texts on screen that are not judged at this frame: entering or leaving, fading, in a transition. */
export function readabilitySkips(items: LayoutItem[], htmlClips: Array<{ path: string; runs: Array<{ text: string; opacity: number; changing?: boolean }> }>, lyricOn: boolean): ReadabilitySkip[] {
  const out: ReadabilitySkip[] = [];
  for (const it of items) {
    if (it.decorative || it.opacity < 0.6) continue;
    if (it.type === 'text' && it.ink) {
      const w = notNow(it);
      if (w) out.push({ id: it.id, source: 'text', ...w });
    } else if (it.type === 'lyricMotion' && lyricOn) {
      const w = notNow(it);
      if (w) out.push({ id: it.id, source: 'lyricMotion', ...w });
    } else if (it.type === 'html') {
      const runs = htmlClips.find((c) => c.path === it.path)?.runs ?? [];
      const w = notNow(it);
      for (const r of runs)
        if (r.opacity * it.opacity >= 0.6 && (w || r.changing)) out.push({ id: it.id, source: 'html', text: r.text, ...(w ?? { why: 'animating' as const }) });
    }
  }
  return out;
}

/** The text clips of a frame as text areas (visible, fully shown — not entering, leaving, fading or in a transition — not decorative). */
export function textClipAreas(items: LayoutItem[], colorOf: (id: string) => string | undefined): TextArea[] {
  return items
    .filter((it) => it.type === 'text' && it.ink && it.opacity >= 0.6 && !notNow(it) && !it.decorative)
    .map((it) => ({ id: it.id, source: 'text' as const, label: `"${it.id}"`, rect: it.ink!, color: colorOf(it.id) }));
}

/**
 * The texts inside the HTML clips of a frame as text areas: `runs` are in the clip box's pixels
 * (from the render page), mapped onto the canvas with the clip's corners.
 */
export function htmlTextAreas(
  items: LayoutItem[],
  clips: Array<{ path: string; runs: Array<{ text: string; x: number; y: number; w: number; h: number; line: number; size: number; color: string; opacity: number; changing?: boolean }> }>,
): TextArea[] {
  const out: TextArea[] = [];
  for (const { path: p, runs } of clips) {
    const it = items.find((i) => i.path === p && i.type === 'html');
    if (!it || it.opacity < 0.6 || notNow(it) || it.decorative || it.corners.length !== 4) continue;
    const [c0, c1, , c3] = it.corners;
    const bw = it.size.w || 1;
    const bh = it.size.h || 1;
    const at = (u: number, v: number): [number, number] => [c0[0] + (u / bw) * (c1[0] - c0[0]) + (v / bh) * (c3[0] - c0[0]), c0[1] + (u / bw) * (c1[1] - c0[1]) + (v / bh) * (c3[1] - c0[1])];
    const k = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]) / bw;
    for (const r of runs) {
      if (r.opacity * it.opacity < 0.6 || r.changing) continue;
      const pts = [at(r.x, r.y), at(r.x + r.w, r.y), at(r.x + r.w, r.y + r.h), at(r.x, r.y + r.h)];
      const xs = pts.map((q) => q[0]);
      const ys = pts.map((q) => q[1]);
      const rect = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
      out.push({ id: it.id, source: 'html', label: `text "${r.text.length > 24 ? r.text.slice(0, 24) + '…' : r.text}" in HTML clip "${it.id}"`, rect, color: r.color, size: r.size * k, line: r.line * k });
    }
  }
  return out;
}

/** Lyric motion layers ("mode": "layer") of a frame as text areas: the pixels they change in their box. */
export function lyricAreas(items: LayoutItem[], W: number, H: number, isFull: (id: string) => boolean): TextArea[] {
  return items
    .filter((it) => it.type === 'lyricMotion' && it.opacity >= 0.6 && !notNow(it) && !it.decorative && !isFull(it.id))
    .map((it) => {
      const x = Math.max(0, it.bounds.x);
      const y = Math.max(0, it.bounds.y);
      return { id: it.id, source: 'lyricMotion' as const, label: `lyric motion clip "${it.id}"`, rect: { x, y, w: Math.min(W, it.bounds.x + it.bounds.w) - x, h: Math.min(H, it.bounds.y + it.bounds.h) - y }, findInk: true };
    });
}

/** Readability of the texts of one frame. `scale`: the size of the renders relative to the canvas. */
export function readability(
  areas: TextArea[],
  full: { w: number; h: number; px: Uint8Array },
  behind: { w: number; h: number; px: Uint8Array },
  canvasH: number,
  scale: number,
  frame: number,
  fps: number,
): ReadabilityNote[] {
  const notes: ReadabilityNote[] = [];
  const { w: W, h: H } = full;
  for (const a of areas) {
    let x0 = Math.max(0, Math.floor(a.rect.x * scale));
    let y0 = Math.max(0, Math.floor(a.rect.y * scale));
    let x1 = Math.min(W, Math.ceil((a.rect.x + a.rect.w) * scale));
    let y1 = Math.min(H, Math.ceil((a.rect.y + a.rect.h) * scale));
    if (x1 - x0 < 3 || y1 - y0 < 3) continue;
    let size = a.size;
    if (a.findInk) {
      // only where the layer changed the picture: the bounds of those pixels
      let nx0 = Infinity;
      let ny0 = Infinity;
      let nx1 = -Infinity;
      let ny1 = -Infinity;
      let n = 0;
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) {
          const i = (y * W + x) * 4;
          if (Math.abs(full.px[i] - behind.px[i]) + Math.abs(full.px[i + 1] - behind.px[i + 1]) + Math.abs(full.px[i + 2] - behind.px[i + 2]) <= 24) continue;
          n++;
          nx0 = Math.min(nx0, x);
          ny0 = Math.min(ny0, y);
          nx1 = Math.max(nx1, x + 1);
          ny1 = Math.max(ny1, y + 1);
        }
      if (n < 20) continue;
      [x0, y0, x1, y1] = [nx0, ny0, nx1, ny1];
      if (x1 - x0 < 3 || y1 - y0 < 3) continue;
      // a lyric line is big text: judge it as such
      size ??= Math.max(28 * (canvasH / 1080), (y1 - y0) / scale);
    }
    const bw = x1 - x0;
    const bh = y1 - y0;
    const rectC = { x: x0 / scale, y: y0 / scale, w: bw / scale, h: bh / scale };
    // the glyphs: pixels that changed, of the text's own color when it has one
    const col = a.color ? parseColor(a.color) : null;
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
    const r = Math.max(2, Math.round((a.line !== undefined ? a.line * scale : bh) * 0.06));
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
    const size1080 = (size ?? rectC.h) * (1080 / canvasH);
    const need = size1080 >= 28 ? 3 : 4.5;
    if (ratio >= need && touching <= 0.45) continue;
    const rect = { x: Math.round(rectC.x), y: Math.round(rectC.y), w: Math.round(rectC.w), h: Math.round(rectC.h) };
    const why = ratio < need ? `${ratio.toFixed(1)}:1 against the picture right around it (needs ${need}:1 for text this size)` : `its outline touches areas as bright as the text (${Math.round(touching * 100)} % of it)`;
    notes.push({
      kind: 'contrast',
      id: a.id,
      source: a.source,
      ...(a.source === 'html' ? { text: /^text "(.*)" in HTML clip/.exec(a.label)?.[1] ?? '' } : {}),
      frame,
      time: frame / fps,
      ratio: Math.round(ratio * 100) / 100,
      need,
      touching: Math.round(touching * 100) / 100,
      busy: Math.round(busy * 100) / 100,
      rect,
      message:
        `hard to read: ${a.label} ${why}${busy >= 0.25 ? ', over a busy picture' : ''} (x ${rect.x}–${rect.x + rect.w}, y ${rect.y}–${rect.y + rect.h}): ` +
        'add a shadow or a stroke, a plate or a dark scrim under it, darken the picture there, or move it',
    });
  }
  return notes;
}
