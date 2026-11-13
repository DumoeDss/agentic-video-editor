// How two screenshots of the interface differ — sensitive to a small new button or label, not to JPEG
// noise: both are scaled to the same 800 px wide gray picture, cut into 16×16 tiles, and a tile counts
// as changed when its mean absolute difference is over 4 % (a 1600 px wide screenshot: a 32×32 px area
// whose look changed). A different size or aspect is a change by itself. Used by the acceptance for the
// Chinese manual's screenshots (scripts/acceptance.ts) and runnable on its own:
//   node scripts/shot-diff.ts a.jpg b.jpg
import { spawnSync } from 'node:child_process';

const W = 800;
const TILE = 16;
const TILE_LIMIT = 0.04;

function size(file: string): [number, number] {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8', windowsHide: true });
  const [w, h] = r.stdout.trim().split(',').map(Number);
  return [w, h];
}

function gray(file: string, w: number, h: number): Buffer {
  return spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `scale=${w}:${h}:flags=area,format=gray`, '-f', 'rawvideo', '-'], { windowsHide: true, maxBuffer: 1 << 26 }).stdout as Buffer;
}

export interface ShotDiff {
  /** the pictures have different sizes (another layout) */
  resized: boolean;
  /** tiles whose look changed */
  tiles: number;
  /** their share of the picture (%) */
  area: number;
  /** the largest tile difference (%) and where it is (fractions of the picture) */
  worst: number;
  at: [number, number];
  /** mean difference over the whole picture (%), as the old check measured it */
  mean: number;
  changed: boolean;
}

export function shotDiff(a: string, b: string): ShotDiff {
  const [aw, ah] = size(a);
  const [bw, bh] = size(b);
  const resized = Math.abs(aw / ah - bw / bh) > 0.01 || Math.abs(aw - bw) > 2;
  const h = Math.max(TILE, Math.round((W * ah) / aw / TILE) * TILE);
  const pa = gray(a, W, h);
  const pb = gray(b, W, h);
  const cols = W / TILE;
  const rows = h / TILE;
  let tiles = 0;
  let worst = 0;
  let at: [number, number] = [0, 0];
  let total = 0;
  for (let ty = 0; ty < rows; ty++)
    for (let tx = 0; tx < cols; tx++) {
      let d = 0;
      for (let y = ty * TILE; y < (ty + 1) * TILE; y++)
        for (let x = tx * TILE; x < (tx + 1) * TILE; x++) {
          const i = y * W + x;
          d += Math.abs((pa[i] ?? 0) - (pb[i] ?? 0));
        }
      total += d;
      const m = d / (TILE * TILE) / 255;
      if (m > TILE_LIMIT) tiles++;
      if (m > worst) (worst = m), (at = [(tx + 0.5) / cols, (ty + 0.5) / rows]);
    }
  const area = (tiles / (cols * rows)) * 100;
  return { resized, tiles, area: +area.toFixed(1), worst: +(worst * 100).toFixed(1), at: [+at[0].toFixed(2), +at[1].toFixed(2)], mean: +((total / (W * h) / 255) * 100).toFixed(2), changed: resized || tiles > 0 };
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('shot-diff.ts')) {
  const [a, b] = process.argv.slice(2);
  if (a && b) console.log(JSON.stringify(shotDiff(a, b)));
}
