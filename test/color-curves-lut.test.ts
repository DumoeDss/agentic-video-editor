// Curves and LUTs of the grade stack (docs/color.md): curve shapes (through the points, monotone,
// handles, periodic hue curves), the curves layer's math, .cube read / write / evaluate, LUT layers on
// the CPU reference, validation with line numbers, and stack order with the new layers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../src/core/registries.ts';
import { CURVE_SIZE, bakeHue, bakeRange, bakeTone, evalHue, evalRange, evalTone } from '../src/core/grade/curve.ts';
import { CubeError, evalCube, identity3d, parseCube, writeCube, type CubeLut } from '../src/core/grade/cube.ts';
import { lutStore } from '../src/core/grade/lut-store.ts';
import { chroma } from '../src/core/grade/hue.ts';
import { gradeCpu } from '../src/core/grade/reference.ts';
import { resolveInputSpace } from '../src/core/grade/spaces.ts';
import { curvesCpu } from '../src/plugins/grade-layers/curves.ts';
import { decodeFrom, encodeTo } from '../src/plugins/grade-layers/lut.ts';
import { loadProject } from '../src/server/project-loader.ts';
import type { V3 } from '../src/core/grade/matrix.ts';

const close = (a: number, b: number, eps: number, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} vs ${b} (±${eps})`);
const close3 = (a: readonly number[], b: readonly number[], eps: number, msg = '') => a.forEach((x, i) => close(x, b[i], eps, `${msg}[${i}]`));
let seed = 7;
const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
const tmp = path.resolve('out', 'test-color-b');
fs.mkdirSync(tmp, { recursive: true });

test('tone curves go through their points, stay monotone between them (no overshoot) and are the identity when neutral', () => {
  const pts = [[0, 0.02], [0.25, 0.15], [0.5, 0.55], [0.75, 0.9], [1, 0.97]];
  const c = bakeTone(pts);
  for (const [x, y] of pts) close(evalTone(c, x), y, 2e-5, `through (${x}, ${y})`);
  for (let i = 1; i < CURVE_SIZE; i++) assert.ok(c.table[i] >= c.table[i - 1] - 1e-7, `monotone at ${i}`);
  // a flat part stays flat (equal neighbours): no wiggle
  const flat = bakeTone([[0, 0], [0.3, 0.4], [0.6, 0.4], [1, 1]]);
  for (let x = 0.3; x <= 0.6; x += 0.01) close(evalTone(flat, x), 0.4, 1e-6, `flat at ${x.toFixed(2)}`);
  const id = bakeTone([[0, 0], [1, 1]]);
  for (const x of [-0.2, 0, 0.123, 0.5, 0.999, 1, 1.3]) close(evalTone(id, x), x, 1e-6, `identity at ${x}`);
  // outside 0..1 the curve continues with the end slope
  const lift = bakeTone([[0, 0.1], [1, 1]]);
  close(evalTone(lift, 1.2), 1 + 0.9 * 0.2, 1e-6, 'beyond white');
});

test('Bezier handles set the slope at a point; handles longer than the segment are shortened (x stays monotone)', () => {
  const c = bakeTone([[0, 0], [0.5, 0.5, -0.1, -0.02, 0.1, 0.02], [1, 1]]);
  close(evalTone(c, 0.5), 0.5, 1e-5, 'through the handled point');
  const d = (evalTone(c, 0.5 + 1e-3) - evalTone(c, 0.5 - 1e-3)) / 2e-3;
  close(d, 0.2, 0.02, 'slope = handle dy/dx');
  const long = bakeTone([[0, 0, 0, 0, 0.9, 0.9], [0.5, 0.3, -0.9, -0.1, 0, 0], [1, 1]]);
  for (let i = 1; i < CURVE_SIZE; i++) assert.ok(Number.isFinite(long.table[i]));
});

test('hue curves are periodic over 360°, exact at their points and neutral away from a bump', () => {
  const t = bakeHue([[190, 1], [215, 1.3], [240, 1]], 1);
  close(evalHue(t, 215), 1.3, 1e-4, 'peak');
  for (const h of [0, 90, 180, 250, 359.9]) close(evalHue(t, h), 1, 1e-6, `neutral at ${h}`);
  // a bump across 0°
  const w = bakeHue([[340, 0], [10, 20], [40, 0]], 0);
  close(evalHue(w, 10), 20, 1e-3, 'peak across 0°');
  close(evalHue(w, 359.999), evalHue(w, 0), 1e-2, 'continuous at 360° = 0°');
  close(evalHue(w, 180), 0, 1e-6, 'opposite side');
  const r = bakeRange([[0, 1.2], [0.5, 1], [1, 0.6]], 1);
  close(evalRange(r, -1), 1.2, 1e-6, 'flat below');
  close(evalRange(r, 2), 0.6, 1e-6, 'flat above');
});

test('curves layer: luma keeps Cb/Cr, channel curves act per channel, hue curves rotate / scale chroma and leave grays alone', () => {
  const v: V3 = [0.6, 0.35, 0.2];
  const c0 = chroma(...v);
  const out = curvesCpu({ luma: [[0, 0], [0.5, 0.6], [1, 1]] }, v);
  const c1 = chroma(...out);
  close(c1.cb, c0.cb, 1e-9, 'Cb kept');
  close(c1.cr, c0.cr, 1e-9, 'Cr kept');
  close(c1.y, evalTone(bakeTone([[0, 0], [0.5, 0.6], [1, 1]]), c0.y), 1e-9, 'Y through the curve');
  const red = curvesCpu({ red: [[0, 0], [0.6, 0.7], [1, 1]] }, v);
  close(red[0], 0.7, 2e-5, 'red curve');
  assert.deepEqual([red[1], red[2]], [v[1], v[2]]);
  // hue vs hue: +20° at this color's hue rotates it by 20°
  const h = c0.hue;
  const rot = chroma(...curvesCpu({ hueHue: [[h - 40, 0], [h, 20], [h + 40, 0]] }, v));
  close(rot.hue, h + 20, 0.05, 'hue + 20°');
  close(rot.sat, c0.sat, 1e-6, 'saturation kept');
  close(rot.y, c0.y, 1e-9, 'luma kept');
  const sat = chroma(...curvesCpu({ hueSat: [[h - 40, 1], [h, 2], [h + 40, 1]] }, v));
  close(sat.sat, c0.sat * 2, 1e-3, 'saturation × 2');
  const gray: V3 = [0.4, 0.4, 0.4];
  assert.deepEqual(curvesCpu({ hueHue: [[0, 30]], hueSat: [[0, 3]], hueLum: [[0, 2]], lumSat: [[0, 2]], satSat: [[0, 2]] }, gray), gray);
  // luma vs saturation: desaturate the shadows only
  const dark = chroma(...curvesCpu({ lumSat: [[0, 0], [0.3, 0], [0.6, 1], [1, 1]] }, [0.2, 0.1, 0.05]));
  close(dark.sat, 0, 1e-9, 'dark color desaturated');
});

test('.cube: write → read round trip, identity and affine LUTs are exact (tetrahedral and trilinear), smooth functions close', () => {
  const id = identity3d(17);
  const back = parseCube(writeCube({ ...id, title: 'identity' }));
  assert.equal(back.title, 'identity');
  assert.equal(back.size3, 17);
  for (let i = 0; i < id.data3!.length; i++) close(back.data3![i], id.data3![i], 1e-6);
  const M = [
    [0.8, 0.15, 0.05],
    [0.1, 0.85, 0.05],
    [0.02, 0.1, 0.88],
  ];
  const affine = (v: readonly number[]): V3 => M.map((r, i) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2] + 0.01 * i) as V3;
  const lut: CubeLut = { ...identity3d(9) };
  for (let i = 0; i < lut.data3!.length; i += 3) lut.data3!.set(affine([lut.data3![i], lut.data3![i + 1], lut.data3![i + 2]]), i);
  const gamma: CubeLut = { ...identity3d(33) };
  for (let i = 0; i < gamma.data3!.length; i++) gamma.data3![i] = Math.pow(gamma.data3![i], 0.6);
  let worst = 0;
  for (let k = 0; k < 400; k++) {
    const v: V3 = [rnd(), rnd(), rnd()];
    for (const m of ['tetrahedral', 'trilinear'] as const) {
      close3(evalCube(id, v, m), v, 1e-6, `identity ${m}`);
      close3(evalCube(lut, v, m), affine(v), 1e-6, `affine ${m}`);
    }
    if (Math.min(...v) > 0.05) worst = Math.max(worst, ...evalCube(gamma, v).map((x, i) => Math.abs(x - Math.pow(v[i], 0.6))));
  }
  assert.ok(worst < 2.5e-3, `v^0.6 through a 33³ LUT (inputs above 0.05): max error ${worst}`);
  // out of range input is clamped to the domain
  close3(evalCube(id, [-0.5, 1.5, 0.5]), [0, 1, 0.5], 1e-9, 'clamped');
});

test('.cube: 1D, 1D shaper + 3D, DOMAIN and input ranges; errors name the line', () => {
  const one = parseCube('TITLE "half"\nLUT_1D_SIZE 3\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2\n0 0 0\n0.5 0.5 0.5\n1 1 1\n');
  close3(evalCube(one, [1, 0.5, 2]), [0.5, 0.25, 1], 1e-9, '1D over 0..2');
  const shaper = parseCube(['LUT_1D_SIZE 2', 'LUT_1D_INPUT_RANGE 0 4', 'LUT_3D_SIZE 2', '0 0 0', '1 1 1', ...writeCube(identity3d(2)).trim().split('\n').slice(1)].join('\n'));
  close3(evalCube(shaper, [2, 1, 4]), [0.5, 0.25, 1], 1e-9, 'shaper + identity 3D');
  const err = (text: string, line: number, what: RegExp) => {
    try {
      parseCube(text);
    } catch (e) {
      assert.ok(e instanceof CubeError, String(e));
      assert.equal(e.line, line, e.message);
      assert.match(e.message, what);
      return;
    }
    assert.fail(`no error for ${JSON.stringify(text.slice(0, 40))}`);
  };
  err('LUT_3D_SIZE 2\n0 0 0\n0 0 x\n', 3, /"x" is not a number/);
  err('LUT_3D_SIZE 2\n0 0 0\n1 0 0\n', 3, /expected 8 data lines/);
  err('LUT_3D_SIZE 2\nSIZE 3\n', 2, /unknown keyword/);
  err('LUT_1D_SIZE 2\n0 0 0\nTITLE "late"\n1 1 1\n', 3, /after the data lines/);
  err('LUT_3D_SIZE 300\n', 1, /2\.\.128/);
  err('LUT_3D_SIZE 2\n0 0\n', 2, /three numbers/);
});

test('LUT layer on the CPU reference: an identity LUT changes nothing; encodings round trip; camera log in → Rec.709 out', () => {
  lutStore.set('test-id', 'v1', identity3d(33));
  const layer = (o: object) => ({ type: 'lut', src: 'id.cube', asset: 'test-id', space: 'rec709', interpolation: 'tetrahedral', ...o });
  for (let k = 0; k < 50; k++) {
    const v: V3 = [rnd(), rnd(), rnd()];
    const g = gradeCpu([layer({})], resolveInputSpace(undefined), v)!;
    close3(g.out, v, 2e-6, 'identity LUT, rec709');
    const s = gradeCpu([layer({ space: 'slog3-sgamut3cine', interpolation: 'trilinear' })], resolveInputSpace(undefined), v)!;
    close3(s.out, v, 2e-5, 'identity LUT, S-Log3 encoding');
  }
  for (const sp of ['rec709', 'srgb', 'acescct', 'slog3-sgamut3cine', 'logc3-awg3', 'vlog-vgamut'] as const) {
    const x: V3 = [0.31, 0.42, 0.55];
    close3(decodeFrom(sp, encodeTo(sp, x)), x, 1e-6, sp);
  }
  // a technical LUT: S-Log3 / S-Gamut3.Cine in, Rec.709 display out (made from our own transforms)
  const n = 33;
  const tech = identity3d(n);
  for (let i = 0; i < tech.data3!.length; i += 3) {
    const x = decodeFrom('slog3-sgamut3cine', [tech.data3![i], tech.data3![i + 1], tech.data3![i + 2]]);
    tech.data3!.set(encodeTo('rec709', x).map((c) => Math.min(1, Math.max(0, c))), i);
  }
  lutStore.set('tech', 'v1', tech);
  const grey = gradeCpu([{ type: 'lut', src: 't.cube', asset: 'tech', space: 'slog3-sgamut3cine', output: 'rec709', interpolation: 'tetrahedral' }], resolveInputSpace({ space: 'slog3-sgamut3cine', range: 'full', toneMap: 'none' }), [420 / 1023, 420 / 1023, 420 / 1023])!;
  // S-Log3 code 420 = 18 % grey → Rec.709 display 0.18^(1/2.4) = 0.4898 (through the 33³ grid)
  close3(grey.out, [0.4898, 0.4898, 0.4898], 4e-3, 'S-Log3 18 % grey → Rec.709');
});

test('stack order: curves then primary differs from primary then curves (layers are serial nodes)', () => {
  const sp = resolveInputSpace(undefined);
  const cur = { type: 'curves', luma: [[0, 0], [0.4, 0.55], [1, 1]] };
  const pri = { type: 'primary', lift: [0, 0, 0, 0], gamma: [0, 0, 0, 0], gain: [1.2, 1, 0.9, 1], offset: [0, 0, 0, 0], temperature: 0, tint: 0, contrast: 1.3, pivot: 0.4136, saturation: 1, shadows: 0, highlights: 0, whites: 0, blacks: 0, midtoneDetail: 0 };
  const a = gradeCpu([cur, pri], sp, [0.3, 0.4, 0.5])!.out;
  const b = gradeCpu([pri, cur], sp, [0.3, 0.4, 0.5])!.out;
  assert.ok(Math.max(...a.map((x, i) => Math.abs(x - b[i]))) > 0.01, `orders: ${a} vs ${b}`);
});

test('validation: curve points and LUT layers are checked; a missing or broken .cube is an error at its "src" with the line', async () => {
  fs.writeFileSync(path.join(tmp, 'ok.cube'), writeCube(identity3d(2)));
  fs.writeFileSync(path.join(tmp, 'bad.cube'), 'LUT_3D_SIZE 2\n0 0 0\n0 0\n');
  const proj = (grade: unknown[]) => {
    const f = path.join(tmp, 'p.json');
    fs.writeFileSync(f, JSON.stringify({ schemaVersion: 1, canvas: { width: 64, height: 36, fps: 30 }, tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'c', type: 'color', color: '#808080', start: 0, duration: 1, grade }] }] }));
    return loadProject(f);
  };
  const good = await proj([{ type: 'curves', luma: [[0, 0], [0.5, 0.6, -0.1, -0.1, 0.1, 0.1], [1, 1]], hueSat: [[100, 1.2]] }, { type: 'lut', src: 'ok.cube' }]);
  assert.ok(good.ok, JSON.stringify(good.issues));
  const l = good.project!.tracks[0].clips[0].props.grade[1];
  assert.equal(l.space, 'rec709');
  assert.equal(l.interpolation, 'tetrahedral');
  assert.ok(typeof l.asset === 'string' && good.project!.assets[l.asset].kind === 'lut', 'asset id of the .cube');
  const msgs: string[] = [];
  for (const g of [[{ type: 'curves', luma: [[0, 0], [1.5, 1]], hueHue: [[10, 300]], red: [[0, 0, 1]] }], [{ type: 'lut', src: 'missing.cube' }, { type: 'lut', src: 'bad.cube' }], [{ type: 'lut' }]])
    msgs.push(...(await proj(g)).issues.filter((i) => i.severity === 'error').map((i) => `${i.path}: ${i.message}`));
  const has = (re: RegExp) => assert.ok(msgs.some((m) => re.test(m)), `${re} in\n${msgs.join('\n')}`);
  has(/grade\[0\]\.luma\[1\]\[0\].*x must be 0\.\.1/);
  has(/grade\[0\]\.hueHue\[0\]\[1\].*y must be -180\.\.180/);
  has(/grade\[0\]\.red\[0\].*a point is \[x, y\] or/);
  has(/grade\[0\]\.src.*not found/);
  has(/grade\[1\]\.src.*line 3/);
  has(/grade\[0\]\.src.*required field is missing/);
});
