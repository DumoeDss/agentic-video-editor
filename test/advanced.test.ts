// Round 3 features: time expressions, repeat, path/mask/module/text-counter schemas, the 3D tilt warp.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base, check } from './helpers.ts';
import { evalTime, TimeExprError } from '../src/core/timeexpr.ts';
import { counterText } from '../src/plugins/clip-types/text.ts';
import { tiltLayer } from '../src/render/warp3d.ts';

const grid = { bpm: 120, offset: 0.25, beatsPerBar: 4, fps: 30 };
const refs = { markers: new Map([['drop', 4.25]]), clips: new Map([['intro', { start: 0, end: 2 }]]) };

test('time expressions: beats/bars as positions use the beat offset, as lengths they do not', () => {
  assert.equal(evalTime('8b', 'position', grid, refs), 4.25);
  assert.equal(evalTime('8b', 'length', grid, refs), 4);
  assert.equal(evalTime('1bar+1b', 'position', grid, refs), 0.25 + 2 + 0.5);
  assert.equal(evalTime('@drop+1b+3f', 'position', grid, refs), 4.25 + 0.5 + 0.1);
  assert.equal(evalTime('@intro.end-0.5', 'position', grid, refs), 1.5);
  assert.equal(evalTime('45f', 'length', grid, refs), 1.5);
  assert.throws(() => evalTime('@nope', 'position', grid, refs), (e: Error) => e instanceof TimeExprError && /unknown marker "@nope".*@drop/.test(e.message));
  assert.throws(() => evalTime('2b', 'position', { ...grid, bpm: undefined }, refs), /needs a beat grid: set "bpm"/);
  assert.throws(() => evalTime('1b+@drop', 'position', grid, refs), /must be the first term/);
  assert.throws(() => evalTime('@drop', 'length', grid, refs), /a length cannot refer to it/);
});

test('time expressions in a project: markers, beats, references to earlier clips', () => {
  const p = { ...base([
    { id: 'a', type: 'color', color: '#000', start: '0b', duration: '2b' },
    { id: 'b', type: 'color', color: '#000', start: '@a.end', duration: '1b' },
    { id: 'c', type: 'color', color: '#000', start: '@drop', end: '@drop+1bar' },
  ]), bpm: 120, beatOffset: 0.25, markers: { drop: '8b' } };
  const r = check(p);
  assert.deepEqual(r.errors, []);
  const [a, b, c] = r.project!.tracks[0].clips;
  assert.equal(a.startFrame, Math.round(0.25 * 30));
  assert.equal(b.startFrame, Math.round(1.25 * 30));
  assert.equal(c.startFrame, Math.round(4.25 * 30));
  assert.equal(c.endFrame, Math.round(6.25 * 30));
  const bad = check({ ...base([{ id: 'x', type: 'color', color: '#000', start: '@later.end', duration: 1 }, { id: 'later', type: 'color', color: '#000', start: 0, duration: 1 }]) });
  assert.match(bad.errors.map((e) => e.message).join('\n'), /unknown clip "later".*earlier in the file/);
});

test('repeat: copies with stagger, grid positions, {n}/{i} templates and vars', () => {
  const r = check(base([
    { id: 'card-{n:2}', type: 'shape', size: [100, 50], start: 1, duration: 2, position: [100, 100],
      repeat: { count: 5, stagger: 0.2, grid: { columns: 2, spacing: [300, 200] }, vars: { fill: ['#f00', '#0f0'] } } },
  ]));
  assert.deepEqual(r.errors, []);
  const cl = r.project!.tracks[0].clips;
  assert.deepEqual(cl.map((c) => c.id), ['card-01', 'card-02', 'card-03', 'card-04', 'card-05']);
  assert.deepEqual(cl.map((c) => c.startFrame), [30, 36, 42, 48, 54]);
  assert.deepEqual(cl.map((c) => c.props.position), [[100, 100], [400, 100], [100, 300], [400, 300], [100, 500]]);
  assert.deepEqual(cl.map((c) => c.props.fill), ['#f00', '#0f0', '#f00', '#0f0', '#f00']);
  const bad = check(base([{ id: 'x', type: 'shape', size: [1, 1], start: 0, duration: 1, repeat: { count: 0 } }]));
  assert.match(bad.errors[0].message, /"count" must be a whole number 1..1000/);
  assert.match(bad.errors[0].path, /repeat\.count$|repeat.*count/);
});

test('path: exactly one of points / d; masks validate their clip', () => {
  const both = check(base([{ type: 'path', start: 0, duration: 1, d: 'M 0 0 L 10 10', points: [[0, 0], [1, 1]] }]));
  assert.match(both.errors[0].message, /exactly one of "points"/);
  const none = check(base([{ type: 'path', start: 0, duration: 1 }]));
  assert.match(none.errors[0].message, /exactly one of "points"/);
  const ok = check(base([{ type: 'path', start: 0, duration: 1, points: [[0, 0], [100, 50]], stroke: { width: 4 }, trimEnd: [{ t: 0, v: 0 }, { t: 1, v: 1 }] }]));
  assert.deepEqual(ok.errors, []);
  const m = check(base([{ type: 'color', color: '#000', start: 0, duration: 1, mask: { type: 'clip', clip: { type: 'text', txt: 'A' } } }]));
  assert.match(m.errors.map((e) => `${e.path}: ${e.message}`).join('\n'), /mask\.clip.*(txt|text)/);
  const e = check(base([{ type: 'color', color: '#000', start: 0, duration: 1, mask: { type: 'ellipse', center: [10, 10], radius: 5, invert: true, feather: 4 } }]));
  assert.deepEqual(e.errors, []);
});

test('module clips: the file must export render()', () => {
  assert.deepEqual(check(base([{ type: 'module', src: 'scene.mjs', start: 0, duration: 1, params: { speed: [{ t: 0, v: 1 }, { t: 1, v: 2 }] } }])).errors, []);
  const bad = check(base([{ type: 'module', src: 'noexport.mjs', start: 0, duration: 1 }]));
  assert.match(bad.errors[0].message, /render/);
});

test('text counter: formatted from -> to with separator, decimals, prefix/suffix; "text" optional with a counter', () => {
  const c = { from: 0, to: 1280000, separator: ',', prefix: '¥', duration: 1, ease: 'linear' };
  assert.equal(counterText(c, 0), '¥0');
  assert.equal(counterText(c, 1), '¥1,280,000');
  assert.equal(counterText(c, 0.5), '¥640,000');
  assert.equal(counterText({ from: 0, to: 99.9, decimals: 1, suffix: '%', duration: 2, ease: 'linear' }, 1), '50.0%');
  assert.deepEqual(check(base([{ type: 'text', start: 0, duration: 1, counter: { from: 0, to: 10 } }])).errors, []);
  assert.match(check(base([{ type: 'text', start: 0, duration: 1 }])).errors[0].message, /required field is missing/);
});

function fakeCtx(W: number, H: number, fill: (x: number, y: number) => boolean) {
  const buf = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (fill(x, y)) buf.set([255, 255, 255, 255], (y * W + x) * 4);
  let put: { data: Uint8ClampedArray; width: number; height: number; x: number; y: number } | null = null;
  const ctx: any = {
    canvas: { width: W, height: H },
    save() {},
    restore() {},
    setTransform() {},
    clearRect() {},
    getImageData(x: number, y: number, w: number, h: number) {
      const d = new Uint8ClampedArray(w * h * 4);
      for (let j = 0; j < h; j++) d.set(buf.subarray(((y + j) * W + x) * 4, ((y + j) * W + x + w) * 4), j * w * 4);
      return { data: d, width: w, height: h };
    },
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    putImageData(img: any, x: number, y: number) {
      put = { data: img.data, width: img.width, height: img.height, x, y };
    },
  };
  const bbox = () => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -1, -1];
    const p = put!;
    for (let y = 0; y < p.height; y++)
      for (let x = 0; x < p.width; x++)
        if (p.data[(y * p.width + x) * 4 + 3] > 128) {
          x0 = Math.min(x0, x + p.x);
          y0 = Math.min(y0, y + p.y);
          x1 = Math.max(x1, x + p.x);
          y1 = Math.max(y1, y + p.y);
        }
    return [x0, y0, x1 + 1, y1 + 1];
  };
  return { ctx, bbox };
}

test('3D tilt: a 600x80 block above its pivot, laid back 62° (horizon inside the frame) and turned 30°', () => {
  const block = (x: number, y: number) => x >= 340 && x < 940 && y >= 610 && y < 690;
  const rect = { x: 330, y: 600, w: 620, h: 100 };
  const near = (a: number, b: number) => Math.abs(a - b) <= 2;
  {
    const { ctx, bbox } = fakeCtx(1280, 720, block);
    tiltLayer(ctx, rect, { rx: 62, ry: 0, d: 500, cx: 640, cy: 690 });
    const [x0, y0, x1, y1] = bbox();
    // top edge: 80 px back by sin 62°, foreshortened: height 80·cos62 / (1 + 80·sin62/500) ≈ 33
    assert.ok(near(y0, 690 - 33) && near(y1, 690), `rx62: ${[x0, y0, x1, y1]}`);
    assert.ok(near(x0, 340) && near(x1, 940), `rx62 bottom edge stays: ${[x0, x1]}`);
  }
  {
    const { ctx, bbox } = fakeCtx(1280, 720, block);
    tiltLayer(ctx, rect, { rx: 0, ry: 30, d: 800, cx: 640, cy: 690 });
    const [x0, , x1] = bbox();
    // left edge comes forward (bigger), right edge goes back
    const left = 640 - (300 * Math.cos(Math.PI / 6)) / ((800 - 300 * 0.5) / 800);
    const right = 640 + (300 * Math.cos(Math.PI / 6)) / ((800 + 300 * 0.5) / 800);
    assert.ok(near(x0, left) && near(x1, right), `ry30: ${[x0, x1]} vs ${[left, right]}`);
  }
  {
    const { ctx, bbox } = fakeCtx(1280, 720, block);
    tiltLayer(ctx, rect, { rx: 0, ry: 180, d: 800, cx: 640, cy: 650 });
    const [x0, , x1] = bbox();
    assert.ok(near(x0, 340) && near(x1, 940), `ry180 = mirrored in place: ${[x0, x1]}`);
  }
});
