import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { analyzePictureQc } from '../src/core/qc-picture.ts';
import { analyzeSoundQc } from '../src/core/qc-sound.ts';
import { drawQcSheetPng } from '../src/render/qc-sheet.ts';
import { qcCmd, QC_USAGE } from '../src/cli/commands/qc.ts';
import { SAMPLE_RATE } from '../src/server/audio.ts';
import { TMP_DIR } from '../src/server/paths.ts';

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** Generate a crisp moving textured RGB24 frame (checker + moving square + gradient). */
function makeMovingFrame(w: number, h: number, t: number, brightnessOffset = 0, theme = 0): Uint8Array {
  const buf = new Uint8Array(w * h * 3);
  const shift = t * 3;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const checker = (((x + shift) >> 3) ^ ((y + shift) >> 3)) & 1;
      let r: number;
      let g: number;
      let b: number;
      if (theme === 0) {
        r = 70 + checker * 65 + Math.floor((x / w) * 40);
        g = 80 + checker * 55 + Math.floor((y / h) * 30);
        b = 100 + checker * 50;
      } else {
        // Visually distinct second shot
        r = 160 - checker * 50;
        g = 60 + Math.floor((y / h) * 80);
        b = 40 + checker * 40;
      }
      buf[i] = Math.max(0, Math.min(255, r + brightnessOffset));
      buf[i + 1] = Math.max(0, Math.min(255, g + brightnessOffset));
      buf[i + 2] = Math.max(0, Math.min(255, b + brightnessOffset));
    }
  }
  return buf;
}

function boxBlurRgb(src: Uint8Array, w: number, h: number, radius = 3): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let cnt = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        const yy = Math.max(0, Math.min(h - 1, y + dy));
        for (let dx = -radius; dx <= radius; dx++) {
          const xx = Math.max(0, Math.min(w - 1, x + dx));
          const o = (yy * w + xx) * 3;
          sr += src[o];
          sg += src[o + 1];
          sb += src[o + 2];
          cnt++;
        }
      }
      const di = (y * w + x) * 3;
      out[di] = Math.round(sr / cnt);
      out[di + 1] = Math.round(sg / cnt);
      out[di + 2] = Math.round(sb / cnt);
    }
  }
  return out;
}

function makeTone(seconds: number, amp: number, freq = 440, rate = SAMPLE_RATE, phase = 0): Float32Array {
  const n = Math.round(seconds * rate);
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const v = amp * Math.sin((2 * Math.PI * freq * i) / rate + phase);
    out[i * 2] = v;
    out[i * 2 + 1] = v;
  }
  return out;
}

test('qc-picture: clean moving two-shot sequence passes with 0 defects and 2 detected shots', () => {
  const w = 128;
  const h = 80;
  const frames: Uint8Array[] = [];
  for (let t = 0; t < 15; t++) frames.push(makeMovingFrame(w, h, t, 0, 0));
  for (let t = 0; t < 15; t++) frames.push(makeMovingFrame(w, h, t, 0, 1));
  const rep = analyzePictureQc({ width: w, height: h, fps: 30, frames, channels: 3 });
  assert.equal(rep.ok, true, JSON.stringify(rep.defects));
  assert.equal(rep.shots.length, 2, JSON.stringify(rep.shots));
  assert.equal(rep.shots[1].startFrame, 15);
});

test('qc-picture: detects black_frame, repeated_frame (freeze vs hold), flash/pop, flicker, and soft_frame', () => {
  const w = 128;
  const h = 80;

  // 1. black_frame
  {
    const frames = Array.from({ length: 16 }, (_, t) => makeMovingFrame(w, h, t));
    frames[8] = new Uint8Array(w * h * 3); // solid black
    const rep = analyzePictureQc({ width: w, height: h, fps: 30, frames, channels: 3 });
    assert.ok(rep.defects.some((d) => d.kind === 'black_frame' && d.frame === 8), JSON.stringify(rep.defects));
  }

  // 2. repeated_frame: freeze in moving shot vs static intentional hold
  {
    const moving = Array.from({ length: 16 }, (_, t) => makeMovingFrame(w, h, t));
    moving[7] = moving[6].slice();
    moving[8] = moving[6].slice();
    const repFreeze = analyzePictureQc({ width: w, height: h, fps: 30, frames: moving, channels: 3 });
    assert.ok(repFreeze.defects.some((d) => d.kind === 'repeated_frame' && d.frame === 7 && d.endFrame === 8), JSON.stringify(repFreeze.defects));

    // Intentional hold range suppresses freeze alarm
    const repHoldRange = analyzePictureQc({
      width: w,
      height: h,
      fps: 30,
      frames: moving,
      channels: 3,
      holdRanges: [{ startFrame: 6, endFrame: 10 }],
    });
    assert.equal(repHoldRange.defects.filter((d) => d.kind === 'repeated_frame').length, 0);

    // Entirely static shot is treated as intentional hold, not freeze
    const base = makeMovingFrame(w, h, 0);
    const staticFrames = Array.from({ length: 12 }, () => base.slice());
    const repStatic = analyzePictureQc({ width: w, height: h, fps: 30, frames: staticFrames, channels: 3 });
    assert.equal(repStatic.defects.length, 0, JSON.stringify(repStatic.defects));
  }

  // 3. flash / localized pop
  {
    const frames = Array.from({ length: 16 }, (_, t) => makeMovingFrame(w, h, t));
    // Localized bright pop in bottom-right corner on frame 9
    const pop = frames[9].slice();
    for (let y = 48; y < 80; y++) {
      for (let x = 80; x < 128; x++) {
        const o = (y * w + x) * 3;
        pop[o] = 250;
        pop[o + 1] = 250;
        pop[o + 2] = 250;
      }
    }
    frames[9] = pop;
    const rep = analyzePictureQc({ width: w, height: h, fps: 30, frames, channels: 3 });
    const fl = rep.defects.find((d) => d.kind === 'flash' && d.frame === 9);
    assert.ok(fl, JSON.stringify(rep.defects));
    assert.ok(fl.bbox.x >= 64 && fl.bbox.y >= 32, `expected localized bbox, got ${JSON.stringify(fl.bbox)}`);
  }

  // 4. flicker (sustained alternating luma oscillation)
  {
    const frames = Array.from({ length: 20 }, (_, t) => {
      const flick = t >= 6 && t <= 13 ? (t % 2 === 0 ? 28 : -28) : 0;
      return makeMovingFrame(w, h, t, flick);
    });
    const rep = analyzePictureQc({ width: w, height: h, fps: 30, frames, channels: 3 });
    assert.ok(rep.defects.some((d) => d.kind === 'flicker'), JSON.stringify(rep.defects));
  }

  // 5. soft_frame (Laplacian sharpness drop)
  {
    const frames = Array.from({ length: 16 }, (_, t) => makeMovingFrame(w, h, t));
    frames[10] = boxBlurRgb(frames[10], w, h, 3);
    const rep = analyzePictureQc({ width: w, height: h, fps: 30, frames, channels: 3 });
    assert.ok(rep.defects.some((d) => d.kind === 'soft_frame' && d.frame === 10), JSON.stringify(rep.defects));
  }
});

test('qc-sound: detects all 7 sound defect types and passes clean audio', () => {
  // Clean audio passes
  const clean = makeTone(3.0, 0.2, 440);
  const okRep = analyzeSoundQc({ samples: clean, sampleRate: SAMPLE_RATE, videoDurationSec: 3.0 });
  assert.equal(okRep.ok, true, JSON.stringify(okRep.defects));

  // 1. sound_empty
  const emptyRep = analyzeSoundQc({ samples: null, sampleRate: SAMPLE_RATE, videoDurationSec: 2.0 });
  assert.equal(emptyRep.counts.sound_empty, 1);

  // 2. sound_length
  const lenRep = analyzeSoundQc({ samples: makeTone(2.0, 0.2), sampleRate: SAMPLE_RATE, videoDurationSec: 3.0 });
  assert.equal(lenRep.counts.sound_length, 1);

  // 3. sound_silent
  const silRep = analyzeSoundQc({ samples: new Float32Array(SAMPLE_RATE * 2), sampleRate: SAMPLE_RATE });
  assert.equal(silRep.counts.sound_silent, 1);

  // 4. sound_clipping (>= 3 consecutive full-scale samples)
  const clipBuf = makeTone(1.5, 0.2);
  // Insert 2 full-scale samples (should NOT trigger)
  clipBuf[1000 * 2] = 1.0;
  clipBuf[1001 * 2] = 1.0;
  const noClip = analyzeSoundQc({ samples: clipBuf, sampleRate: SAMPLE_RATE, options: { truePeakLimitDb: 2 } });
  assert.equal(noClip.counts.sound_clipping, 0);
  // Insert 5 consecutive full-scale samples (SHOULD trigger)
  for (let i = 0; i < 5; i++) clipBuf[(24000 + i) * 2] = 1.0;
  const yesClip = analyzeSoundQc({ samples: clipBuf, sampleRate: SAMPLE_RATE });
  assert.equal(yesClip.counts.sound_clipping, 1);
  assert.ok(yesClip.defects.some((d) => d.kind === 'sound_clipping' && d.metrics.maxConsecutive === 5));

  // 5. sound_true_peak (inter-sample true peak above -1 dBTP)
  const tpBuf = makeTone(0.5, 1.0, 12000, SAMPLE_RATE, Math.PI / 4);
  const tpRep = analyzeSoundQc({ samples: tpBuf, sampleRate: SAMPLE_RATE, options: { truePeakLimitDb: -1.0 } });
  assert.equal(tpRep.counts.sound_true_peak, 1, JSON.stringify(tpRep.defects));

  // 6. sound_gap (30-1000 ms drop >= 20 dB vs 2s rolling median)
  const gapBuf = makeTone(4.0, 0.25);
  // Drop 150 ms to silence at t = 2.0s..2.15s
  const g0 = Math.round(2.0 * SAMPLE_RATE);
  const g1 = Math.round(2.15 * SAMPLE_RATE);
  for (let i = g0; i < g1; i++) gapBuf[i * 2] = gapBuf[i * 2 + 1] = 0;
  const gapRep = analyzeSoundQc({ samples: gapBuf, sampleRate: SAMPLE_RATE });
  assert.equal(gapRep.counts.sound_gap, 1, JSON.stringify(gapRep.defects));
  const gap = gapRep.defects.find((d) => d.kind === 'sound_gap')!;
  assert.ok(Math.abs(gap.time - 2.0) < 0.05 && gap.metrics.durationMs >= 100 && gap.metrics.durationMs <= 200);

  // 7. sound_jump (100 ms level jump correlated with project cut)
  const jumpBuf = makeTone(4.0, 0.05);
  const cutSample = Math.round(2.0 * SAMPLE_RATE);
  for (let i = cutSample; i < 4.0 * SAMPLE_RATE; i++) {
    jumpBuf[i * 2] *= 6; // +15.6 dB jump right at 2.0s
    jumpBuf[i * 2 + 1] *= 6;
  }
  const jumpRep = analyzeSoundQc({ samples: jumpBuf, sampleRate: SAMPLE_RATE, cuts: [2.0] });
  assert.equal(jumpRep.counts.sound_jump, 1, JSON.stringify(jumpRep.defects));
  const jmp = jumpRep.defects.find((d) => d.kind === 'sound_jump')!;
  assert.equal(jmp.correlatedCut, 2);
});

test('qc-sheet & ave qc CLI: renders anomaly contact sheet PNG and runs on raw media', async () => {
  assert.match(QC_USAGE, /^ave qc /);
  const w = 128;
  const h = 80;
  const frames = Array.from({ length: 14 }, (_, t) => makeMovingFrame(w, h, t));
  frames[7] = new Uint8Array(w * h * 3); // black frame
  const pic = analyzePictureQc({ width: w, height: h, fps: 30, frames, channels: 3 });
  const sndBuf = makeTone(2.0, 0.25);
  for (let i = Math.round(1.0 * SAMPLE_RATE); i < Math.round(1.12 * SAMPLE_RATE); i++) sndBuf[i * 2] = sndBuf[i * 2 + 1] = 0;
  const snd = analyzeSoundQc({ samples: sndBuf, sampleRate: SAMPLE_RATE });

  const sheetPng = drawQcSheetPng({
    title: 'QC Test Sheet',
    picture: pic,
    sound: snd,
    frames,
    frameWidth: w,
    frameHeight: h,
    channels: 3,
  });
  assert.deepEqual(sheetPng.subarray(0, 8), PNG_SIG);

  // Also test PASS sheet (zero defects)
  const passPng = drawQcSheetPng({
    title: 'QC Pass Sheet',
    picture: { ...pic, ok: true, defects: [] },
    sound: { ...snd, ok: true, defects: [] },
  });
  assert.deepEqual(passPng.subarray(0, 8), PNG_SIG);

  // End-to-end CLI on a synthetic mp4 with audio generated by ffmpeg
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'qc-cli-')));
  try {
    const mp4 = path.join(dir, 'clip.mp4');
    const sheetOut = path.join(dir, 'sheet.png');
    const ff = spawnSync(
      'ffmpeg',
      [
        '-v', 'error', '-y',
        '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=25:d=1.2',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1.2',
        '-af', 'volume=0.25',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
        mp4,
      ],
      { windowsHide: true },
    );
    assert.equal(ff.status, 0, String(ff.stderr));

    assert.equal(typeof qcCmd, 'function');
    const cli = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { qcCmd } from './src/cli/commands/qc.ts'; process.exit(await qcCmd(process.argv.slice(1)));`,
        mp4,
        '--sheet',
        sheetOut,
        '--json',
      ],
      {
        cwd: path.resolve(import.meta.dirname, '..'),
        encoding: 'utf8',
        windowsHide: true,
      },
    );

    const res = JSON.parse(cli.stdout);
    assert.equal(cli.status, 0, JSON.stringify(res));
    assert.equal(res.ok, true);
    assert.equal(res.sheet, sheetOut);
    assert.ok(fs.existsSync(sheetOut));
    assert.deepEqual(fs.readFileSync(sheetOut).subarray(0, 8), PNG_SIG);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
