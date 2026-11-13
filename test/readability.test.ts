// The readability check of ave layout (src/cli/readability.ts), on synthetic frames: white "glyphs" on a
// bright picture are flagged; the same with a dark outline (a shadow) or on a dark picture are not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readability } from '../src/cli/readability.ts';
import type { LayoutItem } from '../src/core/layout-check.ts';

const W = 200;
const H = 100;
function frame(bg: number[], glyph: number[] | null, outline: number[] | null) {
  const px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      let c = bg;
      // "glyphs": vertical strokes 4 px wide every 12 px inside the box x 40–160, y 30–70
      const inBox = x >= 40 && x < 160 && y >= 30 && y < 70;
      const stroke = inBox && (x - 40) % 12 < 4;
      const near = inBox && !stroke && ((x - 40) % 12 < 7 || (x - 40) % 12 >= 9);
      if (glyph && stroke) c = glyph;
      else if (glyph && outline && near) c = outline;
      px.set([c[0], c[1], c[2], 255], i);
    }
  return { w: W, h: H, px };
}
const item: LayoutItem = {
  id: 'title', type: 'text', track: 't', trackIndex: 0, groups: [], path: 'tracks[0].clips[0]', local: 1, opacity: 1,
  size: { w: 120, h: 40 }, corners: [[40, 30], [160, 30], [160, 70], [40, 70]], bounds: { x: 40, y: 30, w: 120, h: 40 }, ink: { x: 40, y: 30, w: 120, h: 40 }, text: 'x',
};
const check = (bg: number[], outline: number[] | null) => readability([item], frame(bg, [255, 255, 255], outline), frame(bg, null, null), H, 1, () => '#ffffff', 30, 30);

test('readability: white text on a bright picture is flagged; with a dark outline or on a dark picture it is not', () => {
  const bright = check([219, 234, 254], null);
  assert.equal(bright.length, 1);
  assert.ok(bright[0].ratio < 1.5 && bright[0].need === 3, JSON.stringify(bright[0]));
  assert.match(bright[0].message, /hard to read: "title" .*add a shadow or a stroke, a plate or a dark scrim/);
  assert.deepEqual(check([219, 234, 254], [10, 10, 10]), [], 'a dark outline (a shadow, a stroke) makes it readable');
  assert.deepEqual(check([15, 23, 42], null), [], 'white on a dark picture');
});
