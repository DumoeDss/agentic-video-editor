// "frameBlend" on a slowed-down video: the frames before and after the source time are both needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base, check } from './helpers.ts';
import { reg } from '../src/core/hub.ts';

test('frameBlend: two source frames around the source time (and one without it, or on a frame)', () => {
  const r = check(base([{ id: 'slow', type: 'video', src: 'a-video.mp4', start: 0, duration: 4, speed: 0.4, frameBlend: true }, { id: 'plain', type: 'video', src: 'b-video.mp4', start: 4, duration: 4, speed: 0.4 }]));
  assert.deepEqual(r.errors, []);
  const p = r.project!;
  const def = reg().clipTypes.get('video')!;
  const [slow, plain] = p.tracks[0].clips;
  // local 1.05 s × 0.4 = 0.42 s of a 30 fps source: between frame 12 (0.4 s) and 13 (0.433 s), 60 % of the way
  const n = def.needs!(slow, 1.05, p) as Array<{ time: number }>;
  assert.equal(n.length, 2);
  assert.ok(Math.abs(n[0].time - 12.5 / 30) < 1e-9 && Math.abs(n[1].time - 13.5 / 30) < 1e-9, JSON.stringify(n));
  assert.equal((def.needs!(plain, 1.05, p) as unknown[]).length, 1, 'without frameBlend: one frame, as before');
  assert.equal((def.needs!(slow, 1, p) as unknown[]).length, 1, 'exactly on a source frame (1 s × 0.4 = frame 12): one frame');
  assert.ok(check(base([{ id: 'x', type: 'video', src: 'a-video.mp4', start: 0, duration: 1, frameBlend: 'yes' }])).errors.length, 'a boolean');
});
