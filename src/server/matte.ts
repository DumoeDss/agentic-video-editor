// ave matte: a picture on a flat background (a green / magenta screen from an image generator, a white
// sheet) → a transparent PNG. The background color is read from the picture's border (or given); pixels
// near it become transparent, a soft band in between gets partial alpha, the colors in that band are
// un-mixed from the background (C = a·F + (1 − a)·K → F) and the background's tint is taken out of the
// edges (spill), so no green or magenta fringe remains. Pixels and files go through ffmpeg (no image library).
import { spawn } from 'node:child_process';
import { FFMPEG } from './ffmpeg.ts';
import { probe } from './probe.ts';

export interface MatteOptions {
  /** the background color "#rrggbb", or "auto" (the median of the picture's border) */
  key?: string;
  /** distance (0..1, in RGB) under which a pixel is background */
  tolerance?: number;
  /** width of the soft band above it */
  softness?: number;
  /** only background connected to the border is removed (white / grey sheets: keeps the whites of eyes) */
  connected?: boolean;
  /** crop to the content plus this margin (px); undefined = keep the size */
  trim?: number;
}

export interface MatteReport {
  width: number;
  height: number;
  key: string;
  /** share of pixels that are transparent / opaque / in between */
  transparent: number;
  opaque: number;
  soft: number;
  /** the subject touches these edges of the picture (cut off by the frame?) */
  touches: Array<'top' | 'right' | 'bottom' | 'left'>;
  /** opaque pixels that still look like the key color (a leftover patch?) */
  keyLike: number;
  /** after trimming */
  out: { width: number; height: number; x: number; y: number };
}

function runFfmpeg(args: string[], input?: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-v', 'error', '-nostdin', ...args], { windowsHide: true });
    const chunks: Buffer[] = [];
    let e = '';
    p.stdout.on('data', (c: Buffer) => chunks.push(c));
    p.stderr.on('data', (c) => (e += c));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`ffmpeg: ${e.trim().slice(0, 300) || `exit ${code}`}`))));
    if (input) p.stdin.end(input);
    else p.stdin.end();
  });
}

/** Decode a picture to RGBA pixels. */
export async function readRgba(file: string): Promise<{ w: number; h: number; px: Uint8Array }> {
  const info = await probe(file);
  if (info.kind !== 'image' && !info.hasVideo) throw new Error(`${file} is not a picture`);
  const w = info.width!;
  const h = info.height!;
  const buf = await runFfmpeg(['-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
  if (buf.length < w * h * 4) throw new Error(`${file}: could not decode the picture`);
  return { w, h, px: new Uint8Array(buf.buffer, buf.byteOffset, w * h * 4) };
}

/** Encode RGBA pixels as a PNG file. */
export async function writePng(file: string, w: number, h: number, px: Uint8Array): Promise<void> {
  await runFfmpeg(['-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-i', 'pipe:0', '-frames:v', '1', '-c:v', 'png', '-pix_fmt', 'rgba', file], Buffer.from(px.buffer, px.byteOffset, px.byteLength));
}

const hex = (c: [number, number, number]) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

function parseHex(s: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(s.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Key a picture: RGBA pixels with the background transparent (in place), and a report. */
export function keyPixels(w: number, h: number, px: Uint8Array, o: MatteOptions = {}): MatteReport {
  // ---- the key color: given, or the median of the border
  let K = o.key && o.key !== 'auto' ? parseHex(o.key) : null;
  if (o.key && o.key !== 'auto' && !K) throw new Error(`--key ${o.key}: a color like #00ff00, or auto`);
  if (!K) {
    const rs: number[] = [], gs: number[] = [], bs: number[] = [];
    const take = (x: number, y: number) => {
      const i = (y * w + x) * 4;
      rs.push(px[i]);
      gs.push(px[i + 1]);
      bs.push(px[i + 2]);
    };
    for (let x = 0; x < w; x++) take(x, 0), take(x, h - 1);
    for (let y = 0; y < h; y++) take(0, y), take(w - 1, y);
    const med = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1];
    K = [med(rs), med(gs), med(bs)];
  }
  const tol = (o.tolerance ?? 0.16) * 441.7; // as a share of the RGB diagonal
  const soft = Math.max(1, (o.softness ?? 0.14) * 441.7);
  const n = w * h;
  const alpha = new Float32Array(n);
  const dist = (i: number) => Math.hypot(px[i * 4] - K![0], px[i * 4 + 1] - K![1], px[i * 4 + 2] - K![2]);
  // 1. background: close to the key (with `connected`: and reachable from the border)
  const bg = new Uint8Array(n);
  if (o.connected) {
    const stack: number[] = [];
    for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
    for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
    while (stack.length) {
      const i = stack.pop()!;
      if (bg[i] || dist(i) > tol) continue;
      bg[i] = 1;
      const x = i % w, y = (i / w) | 0;
      if (x > 0) stack.push(i - 1);
      if (x < w - 1) stack.push(i + 1);
      if (y > 0) stack.push(i - w);
      if (y < h - 1) stack.push(i + w);
    }
  } else for (let i = 0; i < n; i++) if (dist(i) <= tol) bg[i] = 1;
  // 2. the edge: everything within 3 px of the background is a mix of subject and background; the
  //    subject's own color there is the nearest pixel further inside (the "core"), found within 8 px
  const edge = new Uint8Array(n);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!bg[i]) continue;
      for (let dy = -3; dy <= 3; dy++)
        for (let dx = -3; dx <= 3; dx++) {
          const xx = x + dx, yy = y + dy;
          if (dx * dx + dy * dy <= 10 && xx >= 0 && yy >= 0 && xx < w && yy < h && !bg[yy * w + xx]) edge[yy * w + xx] = 1;
        }
    }
  const src = new Int32Array(n).fill(-1); // nearest core pixel of each edge pixel
  let front: number[] = [];
  for (let i = 0; i < n; i++) if (!bg[i] && !edge[i]) {
    src[i] = i;
    front.push(i);
  }
  for (let step = 0; step < 8 && front.length; step++) {
    const next: number[] = [];
    for (const i of front) {
      const x = i % w, y = (i / w) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j < 0 || src[j] >= 0 || !edge[j]) continue;
        src[j] = src[i];
        next.push(j);
      }
    }
    front = next;
  }
  // 3. alpha: background 0, core 1; an edge pixel C between the key K and its subject color F:
  //    C = a·F + (1 − a)·K → a = (C − K)·(F − K) / |F − K|²; without a core nearby (thin hair), by distance
  const color = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const c0 = px[i * 4], c1 = px[i * 4 + 1], c2 = px[i * 4 + 2];
    let a: number;
    let r = c0, g = c1, b = c2;
    if (bg[i]) a = 0;
    else if (!edge[i]) a = 1;
    else if (src[i] >= 0) {
      const s = src[i];
      const f0 = px[s * 4] - K[0], f1 = px[s * 4 + 1] - K[1], f2 = px[s * 4 + 2] - K[2];
      const ff = f0 * f0 + f1 * f1 + f2 * f2;
      a = ff > 100 ? Math.max(0, Math.min(1, ((c0 - K[0]) * f0 + (c1 - K[1]) * f1 + (c2 - K[2]) * f2) / ff)) : 1;
    } else {
      const t = Math.min(1, Math.max(0, (dist(i) - tol) / soft));
      a = t * t * (3 - 2 * t);
    }
    if (a > 0.02 && a < 0.999) {
      // un-mix: the subject's color without the background in it
      r = (c0 - (1 - a) * K[0]) / a;
      g = (c1 - (1 - a) * K[1]) / a;
      b = (c2 - (1 - a) * K[2]) / a;
    }
    alpha[i] = a * (px[i * 4 + 3] / 255);
    color[i * 3] = r;
    color[i * 3 + 1] = g;
    color[i * 3 + 2] = b;
  }
  // the key's dominant channels (green: G; magenta: R and B; blue: B …): spill taken out of the edge
  const kmax = Math.max(...K);
  const dom = K.map((v) => v >= kmax * 0.6 && v > 80);
  const chroma = Math.max(...K) - Math.min(...K) > 80;
  let tr = 0, op = 0, sf = 0, keyLike = 0;
  for (let i = 0; i < n; i++) {
    const a = alpha[i];
    let r = color[i * 3], g = color[i * 3 + 1], b = color[i * 3 + 2];
    if (edge[i] && chroma && a > 0.02) {
      const c = [r, g, b];
      const others = c.filter((_, k) => !dom[k]);
      const cap = others.length ? Math.max(...others) : Math.min(...c);
      for (let k = 0; k < 3; k++) if (dom[k] && c[k] > cap) c[k] = cap;
      [r, g, b] = c;
    }
    if (a <= 0.001) {
      tr++;
      r = g = b = 0;
    } else if (a >= 0.999) op++;
    else sf++;
    if (a > 0.5 && !edge[i] && dist(i) < tol * 1.6) keyLike++;
    px[i * 4] = Math.max(0, Math.min(255, Math.round(r)));
    px[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(g)));
    px[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(b)));
    px[i * 4 + 3] = Math.round(a * 255);
  }
  // transparent pixels take the color of the nearest content (no dark fringe when the picture is scaled)
  bleed(w, h, px);
  // where the subject is, and whether it touches the frame
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (px[(y * w + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  const touches: MatteReport['touches'] = [];
  if (x1 >= 0) {
    if (y0 === 0) touches.push('top');
    if (x1 === w - 1) touches.push('right');
    if (y1 === h - 1) touches.push('bottom');
    if (x0 === 0) touches.push('left');
  }
  const m = o.trim;
  const outBox = x1 < 0 || m === undefined ? { x: 0, y: 0, width: w, height: h } : { x: Math.max(0, x0 - m), y: Math.max(0, y0 - m), width: Math.min(w, x1 + m + 1) - Math.max(0, x0 - m), height: Math.min(h, y1 + m + 1) - Math.max(0, y0 - m) };
  return { width: w, height: h, key: hex(K), transparent: tr / n, opaque: op / n, soft: sf / n, touches, keyLike: keyLike / n, out: outBox };
}

/** Give fully transparent pixels the color of an opaque neighbour (a few passes): clean edges when scaled. */
function bleed(w: number, h: number, px: Uint8Array): void {
  for (let pass = 0; pass < 4; pass++) {
    const src = px.slice();
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (src[i + 3] > 0 || (src[i] | src[i + 1] | src[i + 2]) !== 0) continue;
        let r = 0, g = 0, b = 0, c = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = (yy * w + xx) * 4;
          if (src[j + 3] > 0 || (src[j] | src[j + 1] | src[j + 2]) !== 0) {
            r += src[j];
            g += src[j + 1];
            b += src[j + 2];
            c++;
          }
        }
        if (c) {
          px[i] = Math.round(r / c);
          px[i + 1] = Math.round(g / c);
          px[i + 2] = Math.round(b / c);
        }
      }
  }
}

/** Crop RGBA pixels. */
export function crop(w: number, px: Uint8Array, box: { x: number; y: number; width: number; height: number }): Uint8Array {
  const out = new Uint8Array(box.width * box.height * 4);
  for (let y = 0; y < box.height; y++) out.set(px.subarray(((box.y + y) * w + box.x) * 4, ((box.y + y) * w + box.x + box.width) * 4), y * box.width * 4);
  return out;
}

/** A check picture: the cut-out over black, white and orange, side by side (edges show on one of them). */
export function previewSheet(w: number, h: number, px: Uint8Array): { w: number; h: number; px: Uint8Array } {
  const bgs: Array<[number, number, number]> = [[0, 0, 0], [255, 255, 255], [255, 140, 40]];
  const W = w * 3;
  const out = new Uint8Array(W * h * 4);
  bgs.forEach((bg, k) => {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const o = (y * W + k * w + x) * 4;
        const a = px[i + 3] / 255;
        for (let c = 0; c < 3; c++) out[o + c] = Math.round(px[i + c] * a + bg[c] * (1 - a));
        out[o + 3] = 255;
      }
  });
  return { w: W, h, px: out };
}
