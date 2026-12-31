import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  DEFAULT_VISUAL_TOLERANCE_V1,
  buildDiffHeatmap,
  compareFrameRgb,
  compareSequenceRgb,
  evaluateVisualTolerance,
} from '../src/core/visual-diff.ts';
import { encodePngRgba } from '../src/render/spectrogram-draw.ts';
import { shotDiff } from '../scripts/shot-diff.ts';
import { compareProjectTolerance } from '../scripts/frame-hashes.ts';
import { TMP_DIR } from '../src/server/paths.ts';

function solidRgba(w: number, h: number, r: number, g: number, b: number): Uint8Array {
  const buf = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = r;
    buf[i * 4 + 1] = g;
    buf[i * 4 + 2] = b;
    buf[i * 4 + 3] = 255;
  }
  return buf;
}

function paintBlock(buf: Uint8Array, w: number, x0: number, y0: number, bw: number, bh: number, r: number, g: number, b: number): void {
  for (let y = y0; y < y0 + bh; y++) {
    for (let x = x0; x < x0 + bw; x++) {
      const o = (y * w + x) * 4;
      buf[o] = r;
      buf[o + 1] = g;
      buf[o + 2] = b;
      buf[o + 3] = 255;
    }
  }
}

const sha256 = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');

test('visual-diff: identical frames and subtle cross-GPU rounding pass v1 tolerance', () => {
  const w = 64;
  const h = 64;
  const a = solidRgba(w, h, 100, 120, 140);
  const same = compareFrameRgb(a, a, w, h, { channels: 4 });
  assert.deepEqual(same.metrics, { largest_block: 0, mean_block: 0, mean_pixel: 0, far_pixels: 0, flicker: 0 });
  assert.equal(evaluateVisualTolerance(same.metrics).passed, true);

  // Subtle +/- 1 RGB rounding across GPU backends
  const b = solidRgba(w, h, 101, 119, 141);
  const subtle = compareFrameRgb(a, b, w, h, { channels: 4 });
  assert.equal(subtle.metrics.largest_block, 1);
  assert.equal(subtle.metrics.mean_block, 1);
  assert.equal(subtle.metrics.mean_pixel, 1);
  assert.equal(subtle.metrics.far_pixels, 0);
  assert.equal(evaluateVisualTolerance(subtle.metrics).passed, true);
});

test('visual-diff: localized 16x16 block error and far_pixels channel >= 8 boundary', () => {
  const w = 64;
  const h = 64; // 4x4 = 16 blocks of 16x16
  const a = solidRgba(w, h, 50, 50, 50);

  // Channel delta = 7 (below far_pixels threshold 8) in one 16x16 block
  const b7 = a.slice();
  paintBlock(b7, w, 32, 16, 16, 16, 57, 50, 50);
  const r7 = compareFrameRgb(a, b7, w, h, { channels: 4 });
  assert.equal(r7.farPixelCount, 0);
  assert.equal(r7.metrics.far_pixels, 0);

  // Channel delta = 8 (exact far_pixels threshold) in one 16x16 block (256 of 4096 pixels = 0.0625)
  const b8 = a.slice();
  paintBlock(b8, w, 32, 16, 16, 16, 58, 58, 58);
  const r8 = compareFrameRgb(a, b8, w, h, { channels: 4, includeHeatmap: true });
  assert.equal(r8.farPixelCount, 256);
  assert.equal(r8.metrics.far_pixels, 0.0625);
  assert.equal(r8.metrics.largest_block, 8);
  assert.equal(r8.metrics.mean_block, 0.5);
  assert.equal(r8.metrics.mean_pixel, 0.5);
  assert.equal(r8.worstBlock.bx, 2);
  assert.equal(r8.worstBlock.by, 1);
  assert.ok(r8.heatmap && r8.heatmap.length === w * h * 4);

  const tol = evaluateVisualTolerance(r8.metrics, DEFAULT_VISUAL_TOLERANCE_V1);
  assert.equal(tol.passed, false);
  const violated = tol.violations.map((v) => v.metric);
  assert.ok(violated.includes('largest_block'));
  assert.ok(violated.includes('far_pixels'));

  // Standalone heatmap highlights far pixels in bright red
  const hm = buildDiffHeatmap(a, b8, w, h, { channels: 4 });
  const farOff = (20 * w + 36) * 4;
  assert.equal(hm[farOff], 255);
});

test('visual-diff: flicker cancels steady cross-GPU bias and catches alternating frame deltas', () => {
  const w = 32;
  const h = 32;
  const ref0 = solidRgba(w, h, 100, 100, 100);
  const ref1 = solidRgba(w, h, 100, 100, 100);

  // Constant +1 bias on both frames -> flicker = 0, passes tolerance
  const steady0 = solidRgba(w, h, 101, 101, 101);
  const steady1 = solidRgba(w, h, 101, 101, 101);
  const steadySeq = compareSequenceRgb([ref0, ref1], [steady0, steady1], w, h, { channels: 4 });
  assert.equal(steadySeq.worst.flicker, 0);
  assert.equal(steadySeq.tolerance.passed, true);

  // Alternating +3 / -3 in one 16x16 block across adjacent frames -> flicker = 6 > 4.0
  const flick0 = ref0.slice();
  const flick1 = ref1.slice();
  paintBlock(flick0, w, 0, 0, 16, 16, 103, 103, 103);
  paintBlock(flick1, w, 0, 0, 16, 16, 97, 97, 97);
  const flickSeq = compareSequenceRgb([ref0, ref1], [flick0, flick1], w, h, { channels: 4 });
  assert.equal(flickSeq.worst.largest_block, 3);
  assert.equal(flickSeq.worst.flicker, 6);
  assert.equal(flickSeq.worstFrameIndex.flicker, 1);
  assert.equal(flickSeq.tolerance.passed, false);
  assert.deepEqual(
    flickSeq.tolerance.violations.map((v) => v.metric),
    ['flicker'],
  );
});

test('shot-diff & frame-hashes tolerance integration: --tolerance mode and heatmap export', () => {
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'vdiff-int-')));
  try {
    // 1. shotDiff with tolerance + heatmap PNG
    const ff = (args: string[]) => assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { windowsHide: true }).status, 0);
    const ui = 'color=c=0x202530:s=320x180,drawbox=x=20:y=20:w=100:h=60:color=0x334155:t=fill';
    const imgA = path.join(dir, 'a.png');
    const imgB = path.join(dir, 'b.png');
    const heatmap = path.join(dir, 'heatmap.png');
    ff(['-f', 'lavfi', '-i', ui, '-frames:v', '1', imgA]);
    ff(['-f', 'lavfi', '-i', `${ui},drawbox=x=200:y=80:w=40:h=30:color=0xf43f5e:t=fill`, '-frames:v', '1', imgB]);

    const same = shotDiff(imgA, imgA, { tolerance: true });
    assert.equal(same.changed, false);
    assert.equal(same.tolerance.passed, true);
    assert.equal(same.metrics.largest_block, 0);

    const diff = shotDiff(imgA, imgB, { tolerance: true, heatmapOut: heatmap });
    assert.equal(diff.changed, true);
    assert.equal(diff.tolerance.passed, false);
    assert.ok(diff.metrics.largest_block > 20);
    assert.ok(fs.existsSync(heatmap));

    // 2. frame-hashes compareProjectTolerance: exact + within-tolerance + failing frame
    const w = 64;
    const h = 64;
    const refDir = path.join(dir, 'refs');
    fs.mkdirSync(refDir, { recursive: true });
    const f0Ref = solidRgba(w, h, 80, 80, 80);
    const f1Ref = solidRgba(w, h, 90, 90, 90);
    const f2Ref = solidRgba(w, h, 100, 100, 100);
    fs.writeFileSync(path.join(refDir, 'f0.png'), encodePngRgba(f0Ref, w, h));
    fs.writeFileSync(path.join(refDir, 'f1.png'), encodePngRgba(f1Ref, w, h));
    fs.writeFileSync(path.join(refDir, 'f2.png'), encodePngRgba(f2Ref, w, h));

    const baseRecord = {
      frames: 3,
      width: w,
      height: h,
      audio: 'abc',
      hashes: { '0': sha256(f0Ref), '1': sha256(f1Ref), '2': sha256(f2Ref) },
      framesDir: 'refs',
    };

    // Frame 0 exact, Frame 1 subtle +1 GPU rounding (passes tolerance), Frame 2 big +30 block (fails)
    const f1Curr = solidRgba(w, h, 91, 90, 89);
    const f2Curr = f2Ref.slice();
    paintBlock(f2Curr, w, 0, 0, 16, 16, 130, 130, 130);
    const hmDir = path.join(dir, 'heatmaps');

    const cmp = compareProjectTolerance(
      baseRecord,
      {
        width: w,
        height: h,
        audio: 'abc',
        hashes: { '0': sha256(f0Ref), '1': sha256(f1Curr), '2': sha256(f2Curr) },
        rgbaFrames: new Map([
          ['0', f0Ref],
          ['1', f1Curr],
          ['2', f2Curr],
        ]),
      },
      { baseDir: dir, heatmapDir: hmDir, projectKey: 'demo.json' },
    );

    assert.equal(cmp.exact, 1);
    assert.equal(cmp.withinTolerance, 1);
    assert.equal(cmp.failed, 1);
    assert.equal(cmp.audioSame, true);
    assert.equal(cmp.failedFrames[0].frame, '2');
    assert.ok(fs.existsSync(path.join(hmDir, 'demo.json', 'f2-diff.png')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
