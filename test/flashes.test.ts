// Flash safety: more than 3 flashes a second over a quarter of the screen, or a saturated red flash.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { analyzeFlashes } from '../src/core/flashes.ts';
import { TMP_DIR } from '../src/server/paths.ts';

/** frames of a 4×4 grid: `area` of the cells (from the top-left) flash between `lo` and `hi`, `perSecond` times */
function grid(perSecond: number, area: number, lo = 0.02, hi = 0.9, seconds = 3, fps = 30, red = 0) {
  const luma: Float32Array[] = [];
  const reds: Float32Array[] = [];
  for (let f = 0; f < seconds * fps; f++) {
    const on = perSecond > 0 && Math.floor((f / fps) * perSecond * 2) % 2 === 1;
    const L = new Float32Array(16).fill(lo);
    const R = new Float32Array(16);
    for (let c = 0; c < Math.round(area * 16); c++) {
      L[c] = on ? hi : lo;
      R[c] = on ? red : 0;
    }
    luma.push(L);
    reds.push(R);
  }
  return { fps, cols: 4, rows: 4, luma, red: reds };
}

test('flashes: 4 a second over half the screen fail, 3 pass; small or gentle flashes do not count; red counts once', () => {
  const four = analyzeFlashes(grid(4, 0.5));
  assert.equal(four.ok, false);
  assert.equal(four.maxPerSecond, 4);
  assert.ok(four.windows.length && four.windows[0].from < 0.2 && four.windows[0].flashes === 4, JSON.stringify(four.windows));
  const three = analyzeFlashes(grid(3, 0.5));
  assert.equal(three.ok, true, JSON.stringify(three.windows));
  assert.equal(three.maxPerSecond, 3);
  assert.equal(analyzeFlashes(grid(6, 0.125)).ok, true, 'an eighth of the screen: not a general flash');
  assert.equal(analyzeFlashes(grid(6, 1, 0.3, 0.38)).ok, true, 'a change of 8 %: not a flash');
  assert.equal(analyzeFlashes(grid(6, 1, 0.85, 0.99)).ok, true, 'both states brighter than 0.8: not a flash');
  const red = analyzeFlashes(grid(1, 0.5, 0.02, 0.3, 3, 30, 0.95));
  assert.equal(red.ok, false);
  assert.ok(red.windows.some((w) => w.red));
  assert.equal(analyzeFlashes(grid(0, 1)).maxPerSecond, 0);
  // a slow fade up and down is one flash per cycle, not one per frame
  const fade = { ...grid(0, 1), luma: Array.from({ length: 90 }, (_, f) => new Float32Array(16).fill(0.5 + 0.45 * Math.sin((f / 30) * Math.PI * 2))) };
  assert.equal(analyzeFlashes(fade).maxPerSecond, 1);
});

test('ave check <video>: the rendered film is checked for flashes only', () => {
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'flash-')));
  const mp4 = path.join(dir, 'strobe.mp4');
  // white/black every 4 frames at 30 fps: 3.75 flashes a second
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=64x36:r=30:d=2', '-vf', "geq=lum='if(mod(floor(N/4),2),235,16)':cb=128:cr=128", '-pix_fmt', 'yuv420p', mp4], { windowsHide: true, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const c = spawnSync(process.execPath, [path.resolve('ave.mjs'), 'check', mp4, '--json'], { encoding: 'utf8', windowsHide: true });
  assert.equal(c.status, 1, c.stderr);
  const j = JSON.parse(c.stdout);
  assert.equal(j.flashes.ok, false);
  assert.ok(j.flashes.maxPerSecond >= 3, JSON.stringify(j.flashes));
});
