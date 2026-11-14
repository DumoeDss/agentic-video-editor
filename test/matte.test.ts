// ave matte: a subject on a green screen → a transparent PNG without a green fringe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyPixels } from '../src/server/matte.ts';

/** a red disc (r 40) on green, with a 4 px edge that mixes them linearly */
function disc(w = 120, h = 100, key: [number, number, number] = [0, 255, 0], subject: [number, number, number] = [230, 60, 40]) {
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x - w / 2, y - h / 2);
      const a = Math.max(0, Math.min(1, (44 - d) / 4));
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) px[i + c] = Math.round(subject[c] * a + key[c] * (1 - a));
      px[i + 3] = 255;
    }
  return { w, h, px };
}

test('matte: background out, the mixed edge gets partial alpha and the subject color, no green spill', () => {
  const { w, h, px } = disc();
  const rep = keyPixels(w, h, px, { trim: 4 });
  assert.equal(rep.key, '#00ff00');
  assert.ok(rep.transparent > 0.4 && rep.opaque > 0.3, JSON.stringify(rep));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a = px[i + 3];
      const d = Math.hypot(x - w / 2, y - h / 2);
      if (d > 46) assert.equal(a, 0, `outside (${x},${y})`);
      if (d < 38) assert.equal(a, 255, `inside (${x},${y})`);
      if (a > 20) assert.ok(px[i + 1] <= px[i] + 2, `no green tint at (${x},${y}): ${px[i]},${px[i + 1]},${px[i + 2]} a ${a}`);
    }
  // an edge pixel half-way: about half transparent, colored like the subject
  const i = (50 * w + 60 + 42) * 4;
  assert.ok(px[i + 3] > 70 && px[i + 3] < 190, `alpha ${px[i + 3]}`);
  assert.ok(Math.abs(px[i] - 230) < 20 && Math.abs(px[i + 1] - 60) < 25, `${px[i]},${px[i + 1]},${px[i + 2]}`);
  assert.deepEqual(rep.touches, []);
  assert.ok(rep.out.width <= 98 && rep.out.width >= 88, JSON.stringify(rep.out));
});

test('matte: magenta key for a green subject; a subject cut by the frame is noted', () => {
  const { w, h, px } = disc(120, 100, [255, 0, 255], [40, 200, 120]);
  const rep = keyPixels(w, h, px, {});
  assert.equal(rep.key, '#ff00ff');
  const c = (50 * w + 60) * 4;
  assert.deepEqual([px[c], px[c + 1], px[c + 2], px[c + 3]], [40, 200, 120, 255], 'the green subject survives');
  const cut = disc(60, 100);
  const r2 = keyPixels(cut.w, cut.h, cut.px, {});
  assert.deepEqual(r2.touches.sort(), ['left', 'right']);
});
