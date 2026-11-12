import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/core/registries.ts';
import { reg } from '../src/core/hub.ts';
import { evalAnim, evalDeep, getEasing, lerpValue } from '../src/core/anim.ts';
import { parseColor } from '../src/core/color.ts';

const kf = (...keys: Array<[number, unknown, string?]>) => ({ kf: keys.map(([t, v, ease]) => ({ t, v, ease: ease ?? 'linear' })) });
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('static values pass through', () => {
  assert.equal(evalAnim(5, 123), 5);
  assert.deepEqual(evalAnim([1, 2], 0), [1, 2]);
  assert.equal(evalAnim('#fff', 3), '#fff');
});

test('linear interpolation and clamping outside the key range', () => {
  const a = kf([1, 0], [3, 10]);
  assert.equal(evalAnim(a, 0), 0);
  assert.equal(evalAnim(a, 1), 0);
  assert.equal(evalAnim(a, 2), 5);
  assert.equal(evalAnim(a, 3), 10);
  assert.equal(evalAnim(a, 99), 10);
});

test('ease on a key shapes the segment that arrives at it', () => {
  const a = kf([0, 0], [1, 1, 'easeIn'], [2, 0]);
  near(evalAnim(a, 0.5) as number, 0.125); // cubic ease-in
  near(evalAnim(a, 1.5) as number, 0.5); // second segment is linear
});

test('hold steps, multi-key binary search', () => {
  const a = kf([0, 0], [1, 1, 'hold'], [2, 2], [3, 3], [4, 4]);
  assert.equal(evalAnim(a, 0.99), 0);
  assert.equal(evalAnim(a, 1), 1);
  near(evalAnim(a, 3.25) as number, 3.25);
});

test('vectors and colors interpolate component-wise', () => {
  assert.deepEqual(evalAnim(kf([0, [0, 100]], [1, [10, 200]]), 0.5), [5, 150]);
  assert.equal(evalAnim(kf([0, '#000000'], [1, '#ffffff']), 0.5), 'rgba(128,128,128,1)');
  assert.equal(lerpValue('rgba(255,0,0,0)', 'rgba(255,0,0,1)', 0.25), 'rgba(255,0,0,0.25)');
});

test('every registered easing maps 0->0 and 1->1', () => {
  for (const e of reg().easings.list()) {
    near(e.fn(0), 0, 1e-9);
    near(e.fn(1), 1, 1e-9);
  }
});

test('overshooting easings overshoot', () => {
  assert.ok(getEasing('easeOutBack')(0.6) > 1);
  assert.ok(getEasing('spring')(0.35) > 1);
});

test('cubic-bezier strings', () => {
  const f = getEasing('cubic-bezier(0.42, 0, 0.58, 1)');
  near(f(0.5), 0.5, 1e-4);
  assert.ok(f(0.25) < 0.25);
  const lin = getEasing('cubic-bezier(0,0,1,1)');
  near(lin(0.3), 0.3, 1e-4);
});

test('evalDeep evaluates nested animatable values', () => {
  const v = evalDeep({ type: 'blur', radius: kf([0, 0], [2, 20]), nested: [kf([0, 1], [1, 3])] }, 1);
  assert.deepEqual(v, { type: 'blur', radius: 10, nested: [3] });
});

test('color parsing', () => {
  assert.deepEqual(parseColor('#f00'), [255, 0, 0, 1]);
  assert.deepEqual(parseColor('#00ff0080')!.slice(0, 3), [0, 255, 0]);
  near(parseColor('#00ff0080')![3], 128 / 255);
  assert.deepEqual(parseColor('rgba(10, 20, 30, 0.5)'), [10, 20, 30, 0.5]);
  assert.deepEqual(parseColor('rgb(10 20 30 / 50%)'), [10, 20, 30, 0.5]);
  assert.deepEqual(parseColor('white'), [255, 255, 255, 1]);
  const h = parseColor('hsl(120, 100%, 50%)')!;
  assert.deepEqual(h.map(Math.round), [0, 255, 0, 1]);
  assert.equal(parseColor('blurple'), null);
});
