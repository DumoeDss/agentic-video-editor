// Portrait lyric clips (docs/lyric-motion.md, "Portrait and keeping the centre free"): in a 1080×1920 project
// with "aspect": "9:16", "centerFree" keeps the lyrics out of the centre — top / bottom bands ("centerDir":
// "tb") or left / right ("lr") — measured on the lyric layer alone; and a 9:16 box inside the feed safe area
// keeps every lyric pixel inside it. Skipped without a local copy of the engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { locateEngine } from '../src/server/lyric-engine.ts';
import { cacheSubdir } from '../src/server/paths.ts';
import { verticalCheck } from '../scripts/lyric-vertical-check.ts';

const { engine } = locateEngine();
const skip = !engine && 'no local JIZURA engine found';
const LRC = path.resolve('examples/lyric-motion/lyrics/zh-marked.lrc');
const times = [1, 2.5, 4, 5.5, 7, 8.5, 10];

test('9:16: centerFree "tb" / "lr" leave the centre band free; without it half the lyrics are there', { skip, timeout: 600000 }, () => {
  const s = verticalCheck({ lyrics: LRC, look: 'crimson', seed: 13, out: path.join(cacheSubdir('tmp'), `lyric-vertical-${process.pid}`), width: 180, times });
  const by = Object.fromEntries(s.map((x) => [x.variant, x]));
  assert.ok(by.off.ink > 0.02 && by.tb.ink > 0.01 && by.lr.ink > 0.005, JSON.stringify(s));
  assert.ok(by.off.centre > 0.25, `off: ${by.off.centre}`);
  assert.ok(by.tb.centre < 0.03, `tb: ${by.tb.centre} of the lyric pixels in the middle third`);
  assert.ok(by.lr.centre < 0.03, `lr: ${by.lr.centre} of the lyric pixels in the middle columns`);
});

test('9:16 for feeds: the clip in a 9:16 box inside the safe area (x 60–930, y 250–1520) — no lyric pixel outside it', { skip, timeout: 600000 }, () => {
  const s = verticalCheck({ lyrics: LRC, look: 'crimson', seed: 13, out: path.join(cacheSubdir('tmp'), `lyric-vertical-safe-${process.pid}`), width: 180, times, box: { size: [714, 1270], position: [495, 885] } });
  for (const x of s) assert.equal(x.unsafe, 0, `${x.variant}: ${x.unsafe}`);
});
