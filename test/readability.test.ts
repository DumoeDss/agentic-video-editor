// The readability check of ave layout (src/cli/readability.ts), on synthetic frames: white "glyphs" on a
// bright picture are flagged; the same with a dark outline (a shadow) or on a dark picture are not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readability, textClipAreas } from '../src/cli/readability.ts';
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
const check = (bg: number[], outline: number[] | null) => readability(textClipAreas([item], () => '#ffffff'), frame(bg, [255, 255, 255], outline), frame(bg, null, null), H, 1, 30, 30);

test('readability: white text on a bright picture is flagged; with a dark outline or on a dark picture it is not', () => {
  const bright = check([219, 234, 254], null);
  assert.equal(bright.length, 1);
  assert.ok(bright[0].ratio < 1.5 && bright[0].need === 3, JSON.stringify(bright[0]));
  assert.match(bright[0].message, /hard to read: "title" .*add a shadow or a stroke, a plate or a dark scrim/);
  assert.deepEqual(check([219, 234, 254], [10, 10, 10]), [], 'a dark outline (a shadow, a stroke) makes it readable');
  assert.deepEqual(check([15, 23, 42], null), [], 'white on a dark picture');
});

test('readability: the texts inside an HTML clip are mapped onto the canvas with the clip box; lyric layers are found by their changed pixels', async () => {
  const { htmlTextAreas, lyricAreas } = await import('../src/cli/readability.ts');
  // an HTML clip box of 400×200 drawn at x 100, y 50, scaled 0.5 (corners on the canvas)
  const html: LayoutItem = {
    ...item, id: 'card', type: 'html', path: 'tracks[0].clips[1]', size: { w: 400, h: 200 },
    corners: [[100, 50], [300, 50], [300, 150], [100, 150]], bounds: { x: 100, y: 50, w: 200, h: 100 }, ink: undefined, text: undefined,
  };
  const runs = [{ text: 'Hello 你好', x: 40, y: 20, w: 120, h: 40, line: 40, size: 32, color: 'rgb(255, 255, 255)', opacity: 1 }, { text: 'faint', x: 0, y: 0, w: 10, h: 10, line: 10, size: 8, color: 'rgb(0, 0, 0)', opacity: 0.3 }];
  const areas = htmlTextAreas([html], [{ path: 'tracks[0].clips[1]', runs }]);
  assert.equal(areas.length, 1, 'a text at 30 % opacity is not checked');
  assert.deepEqual(areas[0].rect, { x: 120, y: 60, w: 60, h: 20 });
  assert.equal(areas[0].size, 16);
  assert.equal(areas[0].label, 'text "Hello 你好" in HTML clip "card"');
  // white glyphs inside that rect on a bright picture: flagged, named by the text
  const W2 = 200, H2 = 100;
  const px = (glyph: boolean) => {
    const a = new Uint8Array(W2 * H2 * 4);
    for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
      const on = glyph && x >= 120 && x < 180 && y >= 60 && y < 80 && (x - 120) % 6 < 2;
      a.set(on ? [255, 255, 255, 255] : [225, 235, 250, 255], (y * W2 + x) * 4);
    }
    return { w: W2, h: H2, px: a };
  };
  const notes = readability(areas, px(true), px(false), H2, 1, 0, 30);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].source, 'html');
  assert.equal(notes[0].text, 'Hello 你好');
  assert.match(notes[0].message, /hard to read: text "Hello 你好" in HTML clip "card"/);
  // a lyric layer: the box is only where to look; "mode": "full" and decorative clips are left out
  const lyric: LayoutItem = { ...item, id: 'ly', type: 'lyricMotion', ink: undefined, bounds: { x: 0, y: 0, w: 200, h: 100 } };
  assert.equal(lyricAreas([lyric], 200, 100, () => false).length, 1);
  assert.equal(lyricAreas([lyric], 200, 100, () => true).length, 0);
  assert.equal(lyricAreas([{ ...lyric, decorative: true }], 200, 100, () => false).length, 0);
  const ln = readability(lyricAreas([lyric], 200, 100, () => false), px(true), px(false), H2, 1, 0, 30);
  assert.equal(ln.length, 1);
  assert.equal(ln[0].source, 'lyricMotion');
  assert.deepEqual(ln[0].rect, { x: 120, y: 60, w: 56, h: 20 });
});

test('readability: texts entering, leaving, fading or in a transition are not judged — they are named with when they are fully shown', async () => {
  const { readabilitySkips } = await import('../src/cli/readability.ts');
  const t = (id: string, extra: Partial<LayoutItem>): LayoutItem => ({ ...item, id, ...extra });
  const items = [
    t('steady', {}),
    t('enter', { animating: { phase: 'in', until: 16.8 } }),
    t('leave', { animating: { phase: 'out', until: 20 } }),
    t('fade', { fading: true }),
    t('cross', { transition: { type: 'crossfade', role: 'to', progress: 0.4 } }),
    t('deco', { fading: true, decorative: true }),
  ];
  assert.deepEqual(
    textClipAreas(items, () => '#ffffff').map((a) => a.id),
    ['steady'],
  );
  const html: LayoutItem = { ...item, id: 'card', type: 'html', path: 'h', ink: undefined };
  const skips = readabilitySkips([...items, html], [{ path: 'h', runs: [{ text: 'Title', opacity: 1, changing: true }, { text: 'Still', opacity: 1 }] }], true);
  assert.deepEqual(
    skips.map((s) => `${s.id}${s.text ? `/${s.text}` : ''}:${s.why}${s.until ? `@${s.until}` : ''}`),
    ['enter:entering@16.8', 'leave:leaving', 'fade:fading', 'cross:in a transition', 'card/Title:animating'],
  );
});
