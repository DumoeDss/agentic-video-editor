// Keys of grade layers (docs/color.md, "Qualifiers and windows"): the qualifier's ranges and soft
// edges, windows (shapes, feather, invert, union / subtract), the CPU reference of a keyed stack and
// the order of layers, validation, the parts a LUT cannot hold, and the eyedropper's suggestion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/core/registries.ts';
import { reg } from '../src/core/hub.ts';
import { clean, keyCpu, keySpatial, keyWithoutSpatial, polygonOf, qualifierRaw, smoother, suggestQualifier, windowValue, windowsKey } from '../src/core/grade/key.ts';
import { chroma } from '../src/core/grade/hue.ts';
import { gradeCpu } from '../src/core/grade/reference.ts';
import { resolveInputSpace } from '../src/core/grade/spaces.ts';
import type { V3 } from '../src/core/grade/matrix.ts';

const close = (a: number, b: number, eps: number, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} vs ${b} (±${eps})`);
const parse = (l: unknown) => reg().gradeLayers.require((l as any).type).schema().parse(l) as Record<string, any>;
const parseErr = (l: unknown) => {
  const r = reg().gradeLayers.require((l as any).type).schema().safeParse(l);
  assert.ok(!r.success, 'expected a validation error');
  return r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(' | ');
};
/** a display color with this hue (vectorscope angle), saturation and luma, found by search */
function colorAt(hue: number, sat: number, y: number): V3 {
  const a = (hue * Math.PI) / 180;
  const cb = Math.cos(a) * sat * 0.535;
  const cr = Math.sin(a) * sat * 0.535;
  const r = y + 2 * (1 - 0.2126) * cr;
  const b = y + 2 * (1 - 0.0722) * cb;
  const g = (y - 0.2126 * r - 0.0722 * b) / 0.7152;
  assert.ok([r, g, b].every((v) => v >= 0 && v <= 1), `colorAt(${hue}, ${sat}, ${y}) is out of gamut: ${[r, g, b]}`);
  return [r, g, b];
}

test('qualifier: hue band with soft edges (vectorscope angles, wraps at 360), gray guard, saturation and luma ranges, invert, clean', () => {
  const q = { hue: { center: 350, width: 40, soft: 20 } };
  const at = (h: number) => qualifierRaw(q, colorAt(h, 0.25, 0.45));
  // inside the band (350 ± 20), across 0°
  for (const h of [350, 335, 5, 9]) close(at(h), 1, 1e-6, `hue ${h}`);
  // the soft edge: half way through it = 0.5 (C2 smooth); beyond it 0
  close(at(20), 0.5, 1e-6, 'hue 20 (half of the soft edge)');
  close(at(320), 0.5, 1e-6, 'hue 320');
  for (const h of [31, 60, 180, 309]) close(at(h), 0, 1e-9, `hue ${h}`);
  // monotone across the edge, no jump
  let prev = 1;
  for (let h = 10; h <= 30; h += 0.25) {
    const k = at(h);
    assert.ok(k <= prev + 1e-12 && prev - k < 0.06, `soft edge at ${h}: ${prev} → ${k}`);
    prev = k;
  }
  // colors without color have no hue: a hue range leaves them out
  close(qualifierRaw(q, [0.4, 0.4, 0.4]), 0, 1e-9, 'gray');
  close(qualifierRaw(q, colorAt(350, 0.008, 0.4)), 0, 1e-9, 'almost gray (below 1 % saturation)');
  // saturation 0.3..0.6 (soft 0.1) and luma 0.2..0.7 (soft 0.05)
  const s = { sat: { low: 0.3, high: 0.6, soft: 0.1 } };
  const l = { lum: { low: 0.2, high: 0.7, soft: 0.05 } };
  close(qualifierRaw(s, colorAt(103, 0.45, 0.35)), 1, 1e-6, 'sat inside');
  close(qualifierRaw(s, colorAt(103, 0.25, 0.35)), 0.5, 1e-3, 'sat half way below');
  close(qualifierRaw(s, colorAt(103, 0.75, 0.35)), 0, 1e-6, 'sat above');
  close(qualifierRaw(l, colorAt(103, 0.2, 0.45)), 1, 1e-6, 'luma inside');
  close(qualifierRaw(l, colorAt(103, 0.2, 0.725)), 0.5, 1e-3, 'luma half way above');
  close(qualifierRaw(l, colorAt(103, 0.05, 0.1)), 0, 1e-6, 'luma below');
  // no "high": no upper bound
  close(qualifierRaw({ sat: { low: 0.1 } }, [0, 0, 1]), 1, 1e-6, 'open range (blue: saturation above 1)');
  // invert, clean black / white
  close(qualifierRaw({ ...q, invert: true }, colorAt(350, 0.5, 0.4)), 0, 1e-9, 'inverted');
  close(clean({ cleanBlack: 0.2, cleanWhite: 0.2 }, 0.15), 0, 1e-9, 'below black');
  close(clean({ cleanBlack: 0.2, cleanWhite: 0.2 }, 0.5), 0.5, 1e-9, 'middle');
  close(clean({ cleanBlack: 0.2, cleanWhite: 0.2 }, 0.85), 1, 1e-9, 'above white');
});

test('the qualifier measures what ave scope prints: hue = vectorscope angle, sat 1 = the 100 % circle, luma Y′', () => {
  // 100 % red is at about 103°, with a saturation near 1
  const red = chroma(1, 0, 0);
  close(red.hue, 103.4, 0.5, 'red hue');
  close(qualifierRaw({ hue: { center: 103, width: 10, soft: 5 } }, [1, 0, 0]), 1, 1e-6, 'red selected by its scope angle');
  close(qualifierRaw({ lum: { low: 0.2, high: 0.23, soft: 0.01 } }, [1, 0, 0]), 1, 1e-6, 'red by its luma 0.2126');
});

test('windows: ellipse, rotated rounded rect, polygon (straight / smooth), gradient; feather centred on the outline', () => {
  const e = { type: 'ellipse', center: [100, 100], radius: [80, 40], feather: 20 };
  close(windowValue(e, [100, 100], 1), 1, 1e-9, 'center');
  close(windowValue(e, [180, 100], 1), 0.5, 1e-6, 'on the outline (x)');
  close(windowValue(e, [100, 140], 1), 0.5, 1e-6, 'on the outline (y)');
  close(windowValue(e, [100, 151], 1), 0, 1e-9, 'beyond half the feather');
  close(windowValue(e, [100, 129], 1), 1, 1e-9, 'inside half the feather');
  // the soft edge has the same width around an elongated ellipse (distance, not radius ratio)
  close(windowValue(e, [180 + 5, 100], 1), windowValue(e, [100, 140 + 5], 1), 0.02, 'same feather on both axes');
  // a hard edge is still 1 raster px wide (antialiased)
  close(windowValue({ type: 'ellipse', center: [0, 0], radius: 10 }, [10, 0], 2), 0.5, 1e-9, 'aa');
  // rect 100 × 50 at (0, 0), turned 90° about its center (50, 25): now 50 wide, 100 high
  const r = { type: 'rect', rect: [0, 0, 100, 50], rotation: 90, feather: 2 };
  close(windowValue(r, [50, 70], 1), 1, 1e-6, 'rotated: inside along y');
  close(windowValue(r, [95, 25], 1), 0, 1e-6, 'rotated: outside along x');
  close(windowValue({ type: 'rect', rect: [0, 0, 100, 100], radius: 30, feather: 2 }, [3, 3], 1), 0, 1e-6, 'rounded corner cut off');
  // polygon: a triangle; the smooth curve goes through its points
  const tri = { type: 'path', points: [[0, 0], [200, 0], [0, 200]], feather: 4 };
  close(windowValue(tri, [40, 40], 1), 1, 1e-9, 'triangle inside');
  close(windowValue(tri, [150, 150], 1), 0, 1e-9, 'triangle outside');
  close(windowValue(tri, [100, 100], 1), 0.5, 1e-6, 'on the hypotenuse');
  const sm = polygonOf([[0, 0], [200, 0], [100, 150]], true);
  for (const p of [[0, 0], [200, 0], [100, 150]]) assert.ok(sm.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-9), `smooth through ${p}`);
  // gradient: 1 at "from", 0 from "to" on, 0.5 half way
  const g = { type: 'gradient', from: [0, 100], to: [0, 300] };
  close(windowValue(g, [50, 90], 1), 1, 1e-9, 'before from');
  close(windowValue(g, [50, 200], 1), 0.5, 1e-9, 'half way');
  close(windowValue(g, [50, 320], 1), 0, 1e-9, 'after to');
});

test('windows combine: union, subtract cuts out, invert per window; no window = everything', () => {
  const a = { type: 'rect', rect: [0, 0, 100, 100] };
  const b = { type: 'rect', rect: [200, 0, 100, 100] };
  const hole = { type: 'rect', rect: [25, 25, 50, 50], subtract: true };
  close(windowsKey([a, b], [50, 50], 1e-3), 1, 1e-9, 'in a');
  close(windowsKey([a, b], [250, 50], 1e-3), 1, 1e-9, 'in b');
  close(windowsKey([a, b], [150, 50], 1e-3), 0, 1e-9, 'between');
  close(windowsKey([a, hole], [50, 50], 1e-3), 0, 1e-9, 'in the hole');
  close(windowsKey([a, hole], [10, 10], 1e-3), 1, 1e-9, 'around the hole');
  close(windowsKey([{ ...a, invert: true }], [150, 50], 1e-3), 1, 1e-9, 'inverted: outside');
  close(windowsKey([hole], [10, 10], 1e-3), 1, 1e-9, 'only a subtracting window: everything else');
  close(windowsKey([], [10, 10], 1e-3), 1, 1e-9, 'none');
});

test('a keyed layer acts only where its key is; the key reads the layer\'s input, so the order of layers matters', () => {
  const sp = resolveInputSpace(undefined);
  const greens = { hue: { center: 241, width: 40, soft: 10 } };
  // layer A turns red into green (hue rotation); layer B desaturates greens
  const A = parse({ type: 'curves', hueHue: [[0, 0], [103, 138], [200, 0]] });
  const B = parse({ type: 'primary', saturation: 0, qualifier: greens });
  const red: V3 = [0.8, 0.1, 0.1];
  const green: V3 = [0.15, 0.7, 0.2];
  const out = (layers: any[], c: V3) => gradeCpu(layers, sp, c)!.out;
  const satOf = (c: V3) => chroma(c[0], c[1], c[2]).sat;
  // B alone: the green is gray, the red untouched
  assert.ok(satOf(out([B], green)) < 0.01, 'green desaturated');
  assert.deepEqual(out([B], red).map((v) => Math.round(v * 1e6)), red.map((v) => Math.round(v * 1e6)), 'red untouched');
  // A then B: the red became green first, so B takes it too; B then A: B sees red, leaves it
  const ab = out([A, B], red);
  const ba = out([B, A], red);
  assert.ok(satOf(ab) < 0.01, `A → B: gray (${ab})`);
  assert.ok(satOf(ba) > 0.3, `B → A: still colorful (${ba})`);
  // the CPU stages carry the key of every layer
  const st = gradeCpu([A, B], sp, red)!.stages;
  close(st[0].key, 1, 0, 'A has no key');
  assert.ok(st[1].key > 0.99, `B's key on the turned red ${st[1].key}`);
  // windows need a position; with one they act inside only
  const W = parse({ type: 'primary', offset: [0, 0, 0, 0.5], windows: [{ type: 'ellipse', center: [100, 100], radius: 50 }] });
  assert.equal(gradeCpu([W], sp, [0.3, 0.3, 0.3]), null, 'no position: no CPU reference');
  assert.ok(gradeCpu([W], sp, [0.3, 0.3, 0.3], undefined, [100, 100])!.out[0] > 0.33, 'inside the window');
  close(gradeCpu([W], sp, [0.3, 0.3, 0.3], undefined, [300, 300])!.out[0], 0.3, 1e-6, 'outside the window');
});

test('validation: qualifier and windows on every layer type, clear errors, at most 8 windows', () => {
  for (const type of ['primary', 'curves']) {
    const p = parse({ type, qualifier: { hue: { center: 123 }, lum: { low: 0.2 } }, windows: [{ type: 'gradient', from: [0, 0], to: [0, 100] }] });
    assert.equal(p.windows.length, 1, type);
  }
  const fx = parse({ type: 'effect', effect: 'look', look: 'warmFilm', qualifier: { sat: { low: 0.2 } } });
  assert.ok(fx.qualifier, 'effect layers take a qualifier');
  assert.match(parseErr({ type: 'primary', windows: [{ type: 'star', center: [0, 0] }] }), /window "type" must be "ellipse", "rect", "path" or "gradient", got "star"/);
  assert.match(parseErr({ type: 'primary', windows: [{ type: 'path', points: [[0, 0], [1, 1]] }] }), /3\.\.64 points|at least|>=3|too_small|Too small/i);
  assert.match(parseErr({ type: 'primary', qualifier: { hue: { centre: 10 } } }), /unknown field "centre".*did you mean "center"/);
  assert.match(parseErr({ type: 'primary', windows: Array.from({ length: 9 }, () => ({ type: 'rect', rect: [0, 0, 1, 1] })) }), /at most 8 windows/);
  // keyframed windows
  const k = parse({ type: 'primary', windows: [{ type: 'ellipse', center: [{ t: 0, v: [0, 0] }, { t: 1, v: [100, 0] }], radius: 10 }] });
  assert.ok(k.windows[0].center.kf, 'keyframes kept');
});

test('a LUT cannot hold windows or the blur of a key; the qualifier itself is a point operation', () => {
  assert.equal(keySpatial({ qualifier: { hue: { center: 10 } } }), null);
  assert.equal(keySpatial({ qualifier: { hue: { center: 10 }, blur: 2 }, windows: [{ type: 'rect', rect: [0, 0, 1, 1] }] }), 'windows, qualifier blur');
  const w = keyWithoutSpatial({ type: 'primary', qualifier: { hue: { center: 10 }, denoise: 1, blur: 2 }, windows: [{}] });
  assert.deepEqual(w, { type: 'primary', qualifier: { hue: { center: 10 } } });
  assert.equal(keyCpu({ windows: [{ type: 'rect', rect: [0, 0, 1, 1] }] }, [0, 0, 0]), null, 'windows need a position');
});

test('the eyedropper: a qualifier around the picked colors (hue band, saturation floor, luma range); gray picks get luma only', () => {
  // skin-ish picks around 123° with some spread
  const picks: V3[] = [];
  for (let i = 0; i < 50; i++) picks.push(colorAt(118 + (i % 11), 0.3 + (i % 5) * 0.02, 0.5 + (i % 7) * 0.01));
  const q = suggestQualifier(picks);
  assert.ok(q.hue && Math.abs((q.hue.center as number) - 123) < 2, `center ${JSON.stringify(q.hue)}`);
  for (const c of picks) assert.ok(qualifierRaw(q, c) > 0.99, `a picked color is selected: ${qualifierRaw(q, c)}`);
  // far away colors are not
  assert.ok(qualifierRaw(q, colorAt(250, 0.4, 0.5)) < 1e-6, 'blue left out');
  assert.ok(qualifierRaw(q, [0.5, 0.5, 0.5]) < 1e-6, 'gray left out');
  // across 0° the mean is circular
  const wrap = suggestQualifier([colorAt(355, 0.5, 0.4), colorAt(5, 0.5, 0.4)]);
  assert.ok(wrap.hue && Math.min(wrap.hue.center as number, 360 - (wrap.hue.center as number)) < 1, `wrap ${JSON.stringify(wrap.hue)}`);
  const gray = suggestQualifier([[0.1, 0.1, 0.1], [0.15, 0.15, 0.15]]);
  assert.ok(!gray.hue && gray.lum, `gray: ${JSON.stringify(gray)}`);
  // a pick in the shadows comes with the matte finesse that keeps keys on dark footage clean
  assert.deepEqual([gray.denoise, gray.blur, gray.cleanBlack, gray.cleanWhite], [3, 1.5, 0.1, 0.05], 'dark pick: finesse');
  assert.equal(q.denoise, undefined, 'a mid-tone pick: no finesse');
  assert.equal(smoother(0, 1, 0.5), 0.5);
});

test('window handles (color page): dragging sizes, turns, feathers and moves in box px; a rect corner keeps the opposite one', async () => {
  const { dragWindow, hitWindow, insertPoint, newWindow } = await import('../src/web/color/window-geom.ts');
  const id = { toScreen: (p: [number, number]) => p, fromScreen: (p: [number, number]) => p, scale: 1 };
  const e = { type: 'ellipse', center: [100, 100], radius: [60, 30], feather: 10 };
  // the knob points from the center: straight right of it = turned 90°
  close(dragWindow([e], { win: 0, part: 'rot' }, [100, 40], [200, 100])[0].rotation, 90, 1e-9, 'knob → 90°');
  close(dragWindow([e], { win: 0, part: 'rot' }, [100, 40], [100 + 50, 100 - 50])[0].rotation, 45, 1e-9, 'knob → 45°');
  assert.deepEqual(dragWindow([e], { win: 0, part: 'rx' }, [160, 100], [180, 140])[0].radius, [80, 30], 'rx follows the x distance');
  close(dragWindow([e], { win: 0, part: 'feather' }, [35, 100], [20, 100])[0].feather, 40, 1e-9, 'feather = twice the distance beyond the outline');
  assert.deepEqual(dragWindow([e], { win: 0, part: 'move' }, [100, 100], [130, 90])[0].center, [130, 90], 'move');
  // rect: drag corner 0 (bottom right) of [0, 0, 100, 50] to (150, 80): top left stays at (0, 0)
  const r = { type: 'rect', rect: [0, 0, 100, 50] };
  assert.deepEqual(dragWindow([r], { win: 0, part: 'c0' }, [100, 50], [150, 80])[0].rect, [0, 0, 150, 80]);
  // the same on a rect turned 90°: its corner moves along the turned axes, the opposite corner stays
  const rr = { type: 'rect', rect: [0, 0, 100, 50], rotation: 90 };
  const out = dragWindow([rr], { win: 0, part: 'c0' }, [0, 0], [25 - 40, 25 + 70])[0];
  const cx = out.rect[0] + out.rect[2] / 2;
  const cy = out.rect[1] + out.rect[3] / 2;
  // the opposite corner (local −hx, −hy) turned 90° = (cx + hy, cy − hx)
  close(cx + out.rect[3] / 2, 75, 1e-6, 'opposite corner x');
  close(cy - out.rect[2] / 2, -25, 1e-6, 'opposite corner y');
  // hit tests: a handle beats the body; the body of a shape; nothing outside
  assert.deepEqual(hitWindow([e], 0, id, [160, 100]), { win: 0, part: 'rx', index: undefined });
  assert.deepEqual(hitWindow([e], 0, id, [110, 105]), { win: 0, part: 'move' });
  assert.equal(hitWindow([e], 0, id, [300, 300]), null);
  // polygon: a point on an edge adds one there
  const tri = { type: 'path', points: [[0, 0], [100, 0], [0, 100]] };
  const ins = insertPoint([tri], 0, id, [50, 0])!;
  assert.deepEqual(ins[0].points, [[0, 0], [50, 0], [100, 0], [0, 100]]);
  // new windows sit in the middle of the box
  assert.deepEqual(newWindow('ellipse', 1920, 1080).center, [960, 540]);
});
