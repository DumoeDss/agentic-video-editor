import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatTime, parseTimeSpec, specToFrame } from '../src/core/time.ts';
import { parseJsonc, JsonParseError } from '../src/core/jsonc.ts';
import { rgbaToI420 } from '../src/render/yuv.ts';
import { hash32, rand01, rng } from '../src/core/random.ts';
import { stagger } from '../src/core/text-anim-util.ts';
import { suggest } from '../src/core/strings.ts';

test('time specs', () => {
  assert.deepEqual(parseTimeSpec('2.5'), { seconds: 2.5 });
  assert.deepEqual(parseTimeSpec('2.5s'), { seconds: 2.5 });
  assert.deepEqual(parseTimeSpec('75f'), { frame: 75 });
  assert.deepEqual(parseTimeSpec('1:02.5'), { seconds: 62.5 });
  assert.deepEqual(parseTimeSpec('0:01:02.5'), { seconds: 62.5 });
  assert.equal(parseTimeSpec('abc'), null);
  assert.equal(specToFrame({ seconds: 2.5 }, 30), 75);
  assert.equal(specToFrame({ seconds: 0.1 }, 30), 3); // 2.9999.. must not round down to 2
  assert.equal(formatTime(62.5), '01:02.500');
  assert.equal(formatTime(3725.25), '1:02:05.250');
});

test('JSONC: comments and trailing commas, errors with line/column', () => {
  const v = parseJsonc('{\n  // comment\n  "a": [1, 2,], /* block */\n  "b": "x // not a comment",\n}');
  assert.deepEqual(v, { a: [1, 2], b: 'x // not a comment' });
  try {
    parseJsonc('{\n  "a": 1\n  "b": 2\n}');
    assert.fail('should throw');
  } catch (e) {
    assert.ok(e instanceof JsonParseError);
    assert.equal(e.line, 3);
    assert.match(e.message, /line 3/);
    assert.match(e.snippet, /"a": 1/);
  }
});

test('RGBA -> I420 uses BT.709 limited range', () => {
  const px = (r: number, g: number, b: number) => new Uint8ClampedArray([r, g, b, 255, r, g, b, 255, r, g, b, 255, r, g, b, 255]);
  const yuv = (r: number, g: number, b: number) => [...rgbaToI420(px(r, g, b), 2, 2)];
  assert.deepEqual(yuv(255, 255, 255), [235, 235, 235, 235, 128, 128]);
  assert.deepEqual(yuv(0, 0, 0), [16, 16, 16, 16, 128, 128]);
  assert.deepEqual(yuv(255, 0, 0), [63, 63, 63, 63, 102, 240]);
  assert.deepEqual(yuv(0, 0, 255), [32, 32, 32, 32, 240, 118]);
});

test('deterministic randomness', () => {
  assert.equal(hash32('seed', 1, 2), hash32('seed', 1, 2));
  assert.notEqual(hash32('seed', 1, 2), hash32('seed', 1, 3));
  const a = rand01(7, 120);
  assert.ok(a >= 0 && a < 1);
  assert.equal(a, rand01(7, 120));
  const r1 = rng(42);
  const r2 = rng(42);
  for (let i = 0; i < 5; i++) assert.equal(r1(), r2());
});

test('stagger spreads units across the window and ends together at 1', () => {
  assert.equal(stagger(0, 0, 5, 0.7), 0);
  assert.equal(stagger(1, 4, 5, 0.7), 1);
  assert.ok(stagger(0.3, 0, 5, 0.7) > stagger(0.3, 4, 5, 0.7));
  assert.equal(stagger(0.5, 0, 1, 0.7), 0.5);
});

test('did-you-mean suggestions', () => {
  assert.equal(suggest('durration', ['duration', 'start', 'end']), 'duration');
  assert.equal(suggest('fontsize', ['fontSize', 'fontFamily']), 'fontSize');
  assert.equal(suggest('zzzz', ['duration', 'start']), undefined);
});
