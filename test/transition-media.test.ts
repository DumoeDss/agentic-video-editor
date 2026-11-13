// A transition plays its clips beyond their range; validate says when a video has no frames there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base, check } from './helpers.ts';

const v = (id: string, extra: Record<string, unknown>) => ({ id, type: 'video', src: `${id}-video.mp4`, ...extra });
const warnings = (clips: unknown[]) => check(base(clips)).warnings.map((w) => w.message).filter((m) => /the transition/.test(m));

test('validate: a transition that needs source frames a video does not have (speed included) is a warning with the fix', () => {
  // the stand-in videos are 10 s long
  const tr = { type: 'crossfade', duration: 0.6 };
  const w = warnings([v('a', { start: 0, duration: 10 }), v('b', { start: 10, duration: 3, transitionIn: tr })]);
  assert.equal(w.length, 2, w.join('\n'));
  assert.match(w[0], /plays "a" 0\.3s past its end, but its media has 0s left .*held for 0\.3s — shorten "a", lower its "in", or use "align": "end"/);
  assert.match(w[1], /plays "b" 0\.3s before its start, but its "in" is 0s: its first frame is held for 0\.3s — set "in" to at least 0\.3s, or use "align": "start"/);
  // enough material on both sides: nothing to say
  assert.deepEqual(warnings([v('a', { start: 0, duration: 9 }), v('b', { start: 9, duration: 3, in: 0.5, transitionIn: tr })]), []);
  // speed 2: 4.8 s of clip use 9.6 s of source; 0.3 s more need 0.6 s
  const fast = warnings([v('a', { start: 0, duration: 4.8, speed: 2 }), v('b', { start: 4.8, duration: 3, in: 1, transitionIn: tr })]);
  assert.equal(fast.length, 1, fast.join('\n'));
  assert.match(fast[0], /media has 0\.2s left .*held for 0\.1s/);
  // align "start": B does not start early
  assert.equal(warnings([v('a', { start: 0, duration: 8 }), v('b', { start: 8, duration: 3, transitionIn: { ...tr, align: 'start' } })]).length, 0);
});
