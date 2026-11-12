import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base, check } from './helpers.ts';
import { frameIndexAt, frameNeeds, trackItemsAt, transitionProgress } from '../src/core/timeline.ts';
import type { RVisualTrack } from '../src/core/types.ts';

const color = (extra: object = {}) => ({ type: 'color', color: '#123456', start: 0, duration: 2, ...extra });

function project() {
  const r = check(
    base([
      color({ id: 'a' }),
      color({ id: 'b', start: 2, transitionIn: { type: 'crossfade', duration: 0.5 } }),
      { id: 'v', type: 'video', src: 'cam-video.mp4', start: 4, duration: 2, in: 1, speed: 2 },
    ]),
  );
  assert.deepEqual(r.errors, []);
  return r.project!;
}

test('items: single clip, transition window, back to single clip', () => {
  const p = project();
  const t = p.tracks[0] as RVisualTrack;
  const at = (f: number) => trackItemsAt(t, f, p.fps).map((i) => (i.kind === 'clip' ? i.clip.id : `${i.a.id}>${i.b.id}`));
  assert.deepEqual(at(0), ['a']);
  assert.deepEqual(at(52), ['a']); // window is [53, 68)
  assert.deepEqual(at(53), ['a>b']);
  assert.deepEqual(at(60), ['a>b']);
  assert.deepEqual(at(67), ['a>b']);
  assert.deepEqual(at(68), ['b']);
  assert.deepEqual(at(119), ['b']);
  assert.deepEqual(at(120), ['v']);
  assert.deepEqual(at(180), []);
});

test('transition items carry local times beyond the clip edges (handles)', () => {
  const p = project();
  const t = p.tracks[0] as RVisualTrack;
  const it = trackItemsAt(t, 65, p.fps)[0];
  assert.equal(it.kind, 'transition');
  if (it.kind !== 'transition') return;
  assert.ok(it.localA > it.a.duration); // A continues past its end
  assert.ok(it.localB > 0);
  const it2 = trackItemsAt(t, 55, p.fps)[0];
  if (it2.kind === 'transition') assert.ok(it2.localB < 0); // B starts early
});

test('transition progress is symmetric and strictly inside (0,1)', () => {
  const tr = { startFrame: 10, endFrame: 14, durationFrames: 4 } as any;
  const ps = [10, 11, 12, 13].map((f) => transitionProgress(tr, f));
  assert.deepEqual(ps, [0.2, 0.4, 0.6, 0.8]);
});

test('video needs map timeline frames to source times with in-point and speed', () => {
  const p = project();
  const n = frameNeeds(p, 120 + 15); // local 0.5 s -> source 1 + 0.5*2 = 2 s
  assert.equal(n.length, 1);
  assert.equal(n[0].kind, 'video');
  if (n[0].kind === 'video') assert.equal(n[0].time, 2);
});

test('frameIndexAt picks the frame displayed at a time (last pts <= t)', () => {
  const pts = [0, 1 / 30, 2 / 30, 3 / 30, 4 / 30].map((v) => Math.round(v * 1e6) / 1e6);
  assert.equal(frameIndexAt(pts, 0), 0);
  assert.equal(frameIndexAt(pts, 1 / 30), 1); // exact boundary, despite rounding in the index
  assert.equal(frameIndexAt(pts, 1.5 / 30), 1);
  assert.equal(frameIndexAt(pts, 2 / 30), 2);
  assert.equal(frameIndexAt(pts, 100), 4);
  assert.equal(frameIndexAt(pts, -1), 0);
  // 25 fps source sampled by a 30 fps timeline: frames repeat, never skip backwards
  const p25 = Array.from({ length: 50 }, (_, i) => i / 25);
  let prev = -1;
  for (let f = 0; f < 60; f++) {
    const k = frameIndexAt(p25, f / 30);
    assert.ok(k >= prev);
    prev = k;
  }
});

test('project duration defaults to the end of the last visual clip; audio past it is ignored', () => {
  const r = check(base([color({ duration: 3 })], [{ id: 'm', type: 'audio', clips: [{ type: 'audio', src: 'm.wav', start: 0, duration: 10 }] }]));
  assert.equal(r.project!.frameCount, 90);
});

test('clips on one track may overlap; array order is draw order', () => {
  const r = check(base([color({ id: 'under', duration: 4 }), color({ id: 'over', start: 1, duration: 1 })]));
  assert.deepEqual(r.errors, []);
  const t = r.project!.tracks[0] as RVisualTrack;
  assert.deepEqual(
    trackItemsAt(t, 40, 30).map((i) => (i.kind === 'clip' ? i.clip.id : '')),
    ['under', 'over'],
  );
});
