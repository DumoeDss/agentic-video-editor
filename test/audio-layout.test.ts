import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RATE, dB, integratedFromPrefix, kPowerPrefix, limit, samplePeak, truePeak } from '../src/core/loudness.ts';
import { checkLayout, problems, quietSummary, type LayoutItem } from '../src/core/layout-check.ts';
import { autoPicks } from '../src/core/sheet-picks.ts';
import { parseSize } from '../src/server/cache.ts';
import { base, check } from './helpers.ts';

function sine(freq: number, amp: number, seconds: number, phase = 0): Float32Array {
  const n = Math.round(seconds * RATE);
  const x = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const v = amp * Math.sin((2 * Math.PI * freq * i) / RATE + phase);
    x[2 * i] = v;
    x[2 * i + 1] = v;
  }
  return x;
}

test('loudness: a stereo 997 Hz sine at -20 dBFS measures -20 LUFS (BS.1770 calibration)', () => {
  const l = integratedFromPrefix(kPowerPrefix(sine(997, 0.1, 5)));
  assert.ok(Math.abs(l - -20) < 0.1, `got ${l}`);
  const full = integratedFromPrefix(kPowerPrefix(sine(997, 1, 3)));
  assert.ok(Math.abs(full - 0) < 0.1, `got ${full}`);
  assert.equal(integratedFromPrefix(kPowerPrefix(new Float32Array(RATE * 2))), -Infinity);
});

test('loudness: gating ignores silence (a sine with long silent parts keeps its loudness)', () => {
  const s = sine(997, 0.1, 2);
  const x = new Float32Array(s.length * 3);
  x.set(s, s.length); // 2 s silence, 2 s tone, 2 s silence
  const l = integratedFromPrefix(kPowerPrefix(x));
  // ungated it would be -24.8 (1/3 of the time is tone); the gates drop the silent blocks, and only
  // the 400 ms blocks straddling the two edges pull it slightly below -20
  assert.ok(l > -21 && l < -19.9, `got ${l}`);
});

test('true peak finds inter-sample peaks that the sample peak misses', () => {
  const x = sine(12000, 1, 0.5, Math.PI / 4); // samples land at ±0.707 of the real peak
  const sp = samplePeak(x);
  const tp = truePeak(x);
  assert.ok(Math.abs(sp.db - -3.01) < 0.05, `sample peak ${sp.db}`);
  assert.ok(tp.db > -0.6 && tp.db < 0.3, `true peak ${tp.db}`);
});

test('limiter: audio below the ceiling is returned bit-for-bit; peaks above it are held under it', () => {
  const quiet = sine(440, 0.9, 1);
  const copy = Float32Array.from(quiet);
  const r = limit(quiet, 1, false);
  assert.equal(r.maxReductionDb, 0);
  assert.deepEqual(quiet, copy);
  const loud = sine(440, 0.5, 1);
  for (let i = 20000; i < 20400; i++) loud[i] *= 4; // a 2.0 burst
  const r2 = limit(loud, 1, false);
  assert.ok(samplePeak(loud).peak <= 1 + 1e-6);
  assert.ok(r2.maxReductionDb > 5 && r2.maxReductionDb < 7, `reduction ${r2.maxReductionDb}`);
  // far from the burst nothing changed
  assert.equal(loud[2000], Math.fround(0.5 * Math.sin((2 * Math.PI * 440 * 1000) / RATE)));
  // true-peak mode keeps inter-sample peaks under the ceiling too
  const tpx = sine(12000, 1, 0.3, Math.PI / 4);
  limit(tpx, Math.pow(10, -1 / 20), true);
  assert.ok(truePeak(tpx).db <= -0.95, `true peak after limiting ${truePeak(tpx).db}`);
  assert.equal(dB(1), 0);
});

const item = (id: string, x: number, y: number, w: number, h: number, extra: Partial<LayoutItem> = {}): LayoutItem => ({
  id,
  type: 'text',
  track: 't',
  trackIndex: 0,
  groups: [],
  path: '',
  local: 0,
  opacity: 1,
  size: { w, h },
  corners: [],
  bounds: { x, y, w, h },
  ...extra,
});

test('layout check: partial overlaps, off-canvas, but not text on its card or backgrounds', () => {
  const items = [
    item('bg', 0, 0, 1920, 1080, { type: 'gradient' }),
    item('card', 100, 100, 600, 400, { type: 'shape' }),
    item('inside', 150, 150, 200, 50, { ink: { x: 150, y: 160, w: 200, h: 30 } }),
    item('num', 160, 600, 80, 60, { ink: { x: 160, y: 610, w: 80, h: 40 } }),
    item('head', 220, 600, 400, 60, { ink: { x: 220, y: 612, w: 400, h: 40 } }),
    item('wide', 1700, 900, 400, 60, { ink: { x: 1700, y: 910, w: 260, h: 40 } }),
  ];
  const w = checkLayout(items, 1920, 1080);
  const msgs = w.map((x) => x.message);
  assert.equal(w.filter((x) => x.kind === 'overlap').length, 1, msgs.join('\n'));
  assert.match(msgs.find((m) => /overlap/.test(m))!, /"num" and "head" overlap by 20×38 px/);
  assert.match(msgs.find((m) => /wide/.test(m))!, /extends 40 px past the right edge/);
});

test('layout check: scrims, pictures enlarged past both edges and decorative clips are folded, not problems', () => {
  // a vertical film: a darkening band under the captions, a PiP tile and a card crossing it,
  // a logo video enlarged past the left and right edges, a decorative ornament, a real collision
  const items = [
    item('band', 0, 820, 1080, 1100, { type: 'gradient' }),
    item('top-fade', 0, 0, 1080, 160, { type: 'gradient' }),
    item('tile', 40, 390, 1000, 620, { type: 'video' }),
    item('logo', -398, 14, 1800, 1013, { type: 'video' }),
    item('half-off', 700, 1200, 600, 300, { type: 'image' }),
    item('ornament', -50, 1500, 300, 300, { type: 'shape', decorative: true }),
    item('cap', 70, 1250, 900, 140, { ink: { x: 90, y: 1260, w: 860, h: 120 } }),
  ];
  const all = checkLayout(items, 1080, 1920);
  const real = problems(all).map((w) => w.message);
  // real: the image half off the right edge (only one edge: not "enlarged"), the caption on that image
  assert.equal(real.length, 2, real.join('\n'));
  assert.match(real.join('\n'), /"half-off" box extends 220 px past the right edge/);
  assert.match(real.join('\n'), /"half-off" and "cap" overlap/);
  const quiet = all.filter((w) => w.quiet);
  assert.ok(quiet.some((w) => w.quiet === 'scrim' && w.ids.includes('band') && w.ids.includes('tile')));
  assert.ok(quiet.some((w) => w.quiet === 'cover' && w.kind === 'outside' && w.ids[0] === 'logo'));
  assert.ok(quiet.some((w) => w.quiet === 'decorative' && w.kind === 'outside' && w.ids[0] === 'ornament'));
  assert.ok(!all.some((w) => w.ids.includes('ornament') && !w.quiet), 'a decorative clip never makes a problem');
  assert.match(quietSummary(all), /involve a scrim or full-width fill, 1 a picture enlarged past both edges, \d+ a clip marked decorative/);
  // a picture enlarged past both side edges that also runs past the bottom: the bottom is still reported
  const low = checkLayout([item('big', -100, 1700, 1300, 400, { type: 'video' })], 1080, 1920);
  assert.equal(problems(low).length, 1);
  assert.match(problems(low)[0].message, /extends 180 px past the bottom edge \(/);
  assert.doesNotMatch(problems(low)[0].message, /left edge/);
});

test('auto contact sheet: clip starts (merged when close) and transition midpoints', () => {
  const r = check(
    base([
      { id: 'a', type: 'color', color: '#000', start: 0, duration: 3 },
      { id: 'b', type: 'color', color: '#111', start: 3, duration: 3, transitionIn: { type: 'wipe', duration: 1 } },
      { id: 't1', type: 'text', text: 'x', start: 3.1, duration: 2 },
      { id: 't2', type: 'text', text: 'y', start: 3.2, duration: 2 },
      { id: 't3', type: 'text', text: 'z', start: 5, duration: 1 },
    ]),
  );
  const picks = autoPicks(r.project!);
  const s = picks.map((p) => `${p.frame}:${p.kind}:${p.label}`);
  // wipe of 1 s centered on 3 s = frames 75..104, middle 89; plus the first frame (the cover) and the last
  assert.deepEqual(s, ['0:first:first frame (cover)', '15:clip:a', '89:transition:wipe a→b', '111:clip:b, t1, t2', '165:clip:t3', '179:last:last frame']);
  // a range: its own first and last frame
  const r2 = autoPicks(r.project!, 60, 120).map((p) => `${p.frame}:${p.kind}`);
  assert.deepEqual(r2, ['60:first', '89:transition', '111:clip', '119:last']);
});

test('cache sizes', () => {
  assert.equal(parseSize('5GB'), 5 * 1024 ** 3);
  assert.equal(parseSize('800mb'), 800 * 1024 ** 2);
  assert.equal(parseSize('1.5g'), Math.round(1.5 * 1024 ** 3));
  assert.equal(parseSize('12'), 12);
  assert.equal(parseSize('lots'), null);
});

test('layout check: a scrim runs edge to edge — a card 1000 px wide on a 1080 px canvas still collides', () => {
  const w = checkLayout([item('card', 40, 600, 1000, 400, { type: 'shape' }), item('cap', 300, 950, 600, 100, { ink: { x: 310, y: 960, w: 580, h: 80 } })], 1080, 1920);
  assert.equal(problems(w).length, 1, JSON.stringify(w));
  const band = checkLayout([item('band', 0, 600, 1080, 400, { type: 'shape' }), item('cap', 300, 950, 600, 100, { ink: { x: 310, y: 960, w: 580, h: 80 } })], 1080, 1920);
  assert.equal(problems(band).length, 0, JSON.stringify(band));
});
