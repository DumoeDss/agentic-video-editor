// Quiet areas of a picture: where words can sit and be read — flat (no windows, wires, stars, cloud edges under
// them) and of the right brightness for the text (dark for light words, light for dark words).
//
// A picture is measured once (rendered small by ave, decoded by ffmpeg) into a coarse map of cells:
//   d  flat and dark        → light words read on it
//   l  flat and light       → dark words read on it
//   m  flat, middle grey    → either, with a soft shadow
//   b  busy (detail: edges, lit windows, stars, wires) or very bright (the sun) → no words here
// The storyboard maps the cells through each shot's camera and looks for the biggest box of a lyric engine
// aspect that is (nearly) all quiet, away from the subject.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

/** How to call ave: AVE_CMD ("node <ave>/ave.mjs"), else `ave` on PATH. */
export function aveCmd() {
  return process.env.AVE_CMD ? process.env.AVE_CMD.split(' ') : ['ave'];
}

/** Run a command; returns { ok, stdout, stderr } (stdout as a Buffer when binary). */
export function run(cmd, args, { binary = false } = {}) {
  const r = spawnSync(cmd[0], [...cmd.slice(1), ...args], { encoding: binary ? 'buffer' : 'utf8', maxBuffer: 1 << 30, windowsHide: true, shell: process.platform === 'win32' && cmd[0] === 'ave' });
  return { ok: r.status === 0, stdout: r.stdout, stderr: String(r.stderr ?? ''), status: r.status };
}

/** A PNG → { w, h, rgb } (ffmpeg decodes it). */
export function decodePng(file) {
  const probe = run(['ffprobe'], ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]);
  if (!probe.ok) throw new Error(`ffprobe ${file}: ${probe.stderr.slice(0, 200)}`);
  const [w, h] = probe.stdout.trim().split(',').map(Number);
  const r = run(['ffmpeg'], ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { binary: true });
  if (!r.ok) throw new Error(`ffmpeg ${file}: ${r.stderr.slice(0, 200)}`);
  return { w, h, rgb: r.stdout };
}

/** Luma 0..1 of each pixel. */
export function lumaOf({ w, h, rgb }) {
  const L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = (0.2126 * rgb[i * 3] + 0.7152 * rgb[i * 3 + 1] + 0.0722 * rgb[i * 3 + 2]) / 255;
  return L;
}

/** Detail of each pixel: the largest luma step to a neighbour (edges, windows, stars, wires light up). */
export function detailOf(L, w, h) {
  const D = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      D[i] = Math.max(Math.abs(L[i + 1] - L[i - 1]), Math.abs(L[i + w] - L[i - w])) / 2;
    }
  return D;
}

/**
 * The map of a picture: `cols` × `rows` cells, one letter each (d, l, m, b — see the top of this file). A cell
 * is busy when a tenth of its pixels have a step above 0.06 (a lit window, a wire, a star, a cloud edge), or
 * its brightest pixels are near white (the sun).
 */
export function quietMap(img, cols = 96, rows = 54) {
  const { w, h } = img;
  const L = lumaOf(img);
  const D = detailOf(L, w, h);
  let s = '';
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x0 = Math.floor((c * w) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((c + 1) * w) / cols));
      const y0 = Math.floor((r * h) / rows);
      const y1 = Math.max(y0 + 1, Math.floor(((r + 1) * h) / rows));
      let n = 0;
      let edgy = 0;
      let sum = 0;
      let max = 0;
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) {
          const i = y * w + x;
          n++;
          sum += L[i];
          if (L[i] > max) max = L[i];
          if (D[i] > 0.06) edgy++;
        }
      const mean = sum / n;
      s += edgy / n > 0.1 || max > 0.93 ? 'b' : mean < 0.42 ? 'd' : mean > 0.6 ? 'l' : 'm';
    }
  return { cols, rows, map: s };
}

/** Render a picture (an image or an SVG) small with ave and measure it. */
export function measurePicture(file, tmpPng, width = 480) {
  // the picture's own width: an SVG's from its root element (ffprobe does not know it), others from ffprobe
  let own = 0;
  if (/\.svg$/i.test(file)) own = Number(/<svg[^>]*?\swidth="(\d+(?:\.\d+)?)"/.exec(fs.readFileSync(file, 'utf8').slice(0, 600))?.[1] ?? 0);
  else own = Number(/^(\d+)/.exec(run(['ffprobe'], ['-v', 'error', '-show_entries', 'stream=width', '-of', 'csv=p=0', file]).stdout?.trim?.() ?? '')?.[1] ?? 0);
  const scale = own > 0 ? Math.min(4, width / own) : 0.2;
  const r = run(aveCmd(), ['frame', file, '--time', '0', '--scale', String(Math.round(scale * 10000) / 10000), '-o', tmpPng]);
  if (!r.ok) throw new Error(`${aveCmd().join(' ')} frame ${file}: ${(r.stderr || String(r.stdout)).slice(-300)}`);
  const img = decodePng(tmpPng);
  fs.rmSync(tmpPng, { force: true });
  return quietMap(img);
}

/** The cell of a picture map at picture fractions (x, y). */
export function cellAt(q, x, y) {
  const c = Math.min(q.cols - 1, Math.max(0, Math.floor(x * q.cols)));
  const r = Math.min(q.rows - 1, Math.max(0, Math.floor(y * q.rows)));
  return q.map[r * q.cols + c];
}

/** The lyric engine's design aspects (a box of another aspect is drawn centred inside it). */
export const ASPECTS = [
  ['16:9', 16 / 9],
  ['21:9', 21 / 9],
  ['4:3', 4 / 3],
  ['1:1', 1],
  ['3:4', 3 / 4],
];

/**
 * The biggest box of an engine aspect on the screen (fractions; ok(cx, cy) says whether cell (cx, cy) of a
 * gx × gy grid over the screen may carry words), at least `minW` of the screen wide. Returns the box, the share
 * of good cells under it and its aspect — the best box found even when it is below `need`.
 */
export function bestBox(ok, gx, gy, { minW = 0.42, need = 0.9, screenAspect = 16 / 9 } = {}) {
  // summed-area table of good cells: any box's count in O(1)
  const S = new Int32Array((gx + 1) * (gy + 1));
  for (let r = 0; r < gy; r++)
    for (let c = 0; c < gx; c++) S[(r + 1) * (gx + 1) + c + 1] = (ok(c, r) ? 1 : 0) + S[r * (gx + 1) + c + 1] + S[(r + 1) * (gx + 1) + c] - S[r * (gx + 1) + c];
  const count = (c0, r0, c1, r1) => S[r1 * (gx + 1) + c1] - S[r0 * (gx + 1) + c1] - S[r1 * (gx + 1) + c0] + S[r0 * (gx + 1) + c0];
  let best = null;
  for (const [name, a] of ASPECTS) {
    for (let cw = gx; cw >= Math.ceil(minW * gx); cw--) {
      const wf = cw / gx;
      const hf = (wf * screenAspect) / a;
      const ch = Math.round(hf * gy);
      if (ch > gy || ch < Math.round(0.2 * gy)) continue;
      for (let r0 = 0; r0 + ch <= gy; r0++)
        for (let c0 = 0; c0 + cw <= gx; c0++) {
          const share = count(c0, r0, c0 + cw, r0 + ch) / (cw * ch);
          const area = wf * (ch / gy);
          const score = share >= need ? 10 + area + share * 0.01 : share;
          if (!best || score > best.score) best = { box: [c0 / gx, r0 / gy, wf, ch / gy], share, aspect: name, ratio: a, score };
        }
    }
  }
  return best;
}
