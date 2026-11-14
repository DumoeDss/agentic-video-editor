// Beat pulses: { "pulse": { … } } on any animatable field becomes keyframes on the beats.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evalAnim } from '../src/core/anim.ts';
import { check } from './helpers.ts';

const project = (clip: object, extra: object = {}) => ({
  schemaVersion: 1,
  canvas: { width: 320, height: 180, fps: 30 },
  bpm: 120,
  beatOffset: 0.5,
  ...extra,
  tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'a', type: 'color', color: '#000', start: 1, duration: 4, ...clip }] }],
});
const clipOf = (r: ReturnType<typeof check>) => (r.project!.tracks[0].type === 'visual' ? r.project!.tracks[0].clips[0] : undefined)!;

test('pulse: base, the peak on every beat in range, back to base after the decay (clip-local keys)', () => {
  const r = check(project({ scale: { pulse: { on: 'beats', from: 2, to: 4, base: 1, peak: 1.1, decay: 0.2 } } }));
  assert.deepEqual(r.errors, []);
  const sc = clipOf(r).props.scale;
  // beats at 0.5 + k·0.5 s: 2, 2.5, 3, 3.5 (absolute) = 1, 1.5, 2, 2.5 in the clip
  assert.equal(evalAnim(sc, 0.5), 1, 'before the first beat: base');
  assert.equal(evalAnim(sc, 0.999), 1, 'just before a beat: base (the rise is instant)');
  assert.equal(evalAnim(sc, 1), 1.1, 'on the beat: peak');
  assert.ok((evalAnim(sc, 1.1) as number) < 1.1 && (evalAnim(sc, 1.1) as number) > 1, 'decaying');
  assert.equal(evalAnim(sc, 1.25), 1, 'after the decay: base');
  assert.equal(evalAnim(sc, 2.5), 1.1, 'the last beat before "to"');
  assert.equal(evalAnim(sc, 3), 1, '"to" (4 s) excludes the beat at 4 s');
});

test('pulse: downbeats, every, shift, listed times, attack, vectors, effect params; errors', () => {
  const down = check(project({ opacity: { pulse: { on: 'downbeats', base: 0, peak: 1, decay: 0.1 } } }));
  const op = clipOf(down).props.opacity;
  // downbeats at 0.5, 2.5, 4.5 s → 1.5 and 3.5 in the clip (0.5 is before it)
  assert.equal(evalAnim(op, 1.5), 1);
  assert.equal(evalAnim(op, 2.5), 0);
  assert.equal(evalAnim(op, 3.5), 1);
  const back = check(project({ opacity: { pulse: { on: 'downbeats', shift: 2, base: 0, peak: 1, decay: 0.1 } } }));
  assert.equal(evalAnim(clipOf(back).props.opacity, 0.5), 1, 'shift 2: beat 3 of each bar (1.5 s absolute)');
  const every = check(project({ opacity: { pulse: { on: 'beats', every: 4, base: 0, peak: 1, decay: 0.1 } } }));
  const ev = clipOf(every).props.opacity;
  assert.equal(evalAnim(ev, 0), 1, 'the first beat in the clip (1 s)');
  assert.equal(evalAnim(ev, 0.5), 0, 'the next three are left out');
  assert.equal(evalAnim(ev, 2), 1);
  const listed = check(project({ opacity: { pulse: { on: [2.2, '@hit'], base: 0, peak: 1, decay: 0.3, attack: 0.1 } } }, { markers: { hit: '6b' } }));
  const li = clipOf(listed).props.opacity;
  assert.equal(evalAnim(li, 1.09), 0, 'before the attack');
  assert.ok((evalAnim(li, 1.15) as number) > 0 && (evalAnim(li, 1.15) as number) < 1, 'rising during the attack');
  assert.equal(evalAnim(li, 1.2), 1);
  assert.equal(evalAnim(li, 2.5), 1, '@hit = beat 6 = 3.5 s');
  const vec = check(project({ position: { pulse: { on: 'beats', base: [160, 90], peak: [160, 80], decay: 0.2 } } }));
  assert.deepEqual(evalAnim(clipOf(vec).props.position, 0), [160, 80]);
  const fx = check(project({ filters: [{ type: 'chromaticAberration', amount: { pulse: { on: 'beats', base: 0, peak: 12, decay: 0.25 } } }] }));
  assert.deepEqual(fx.errors, []);
  assert.equal(evalAnim(clipOf(fx).props.filters[0].amount, 0.5), 12);
  // with a beat map the pulse follows it
  const bm = check(project({ scale: { pulse: { on: 'beats', base: 1, peak: 2, decay: 0.05 } } }, { bpm: undefined, beatOffset: undefined, beats: [1, 1.7, 2.3, 3.1, 4.4] }));
  assert.equal(evalAnim(clipOf(bm).props.scale, 0.7), 2);
  assert.equal(evalAnim(clipOf(bm).props.scale, 1.3), 2);
  assert.equal(evalAnim(clipOf(bm).props.scale, 1.0), 1);
  // errors: where they are, with what to do
  const noGrid = check(project({ scale: { pulse: { on: 'beats', base: 1, peak: 2 } } }, { bpm: undefined, beatOffset: undefined }));
  assert.ok(noGrid.errors.some((e) => e.path === 'tracks[0].clips[0].scale.pulse' && /needs the beat grid/.test(e.message)), JSON.stringify(noGrid.errors));
  const badOn = check(project({ scale: { pulse: { on: 'bear', base: 1, peak: 2 } } }));
  assert.ok(badOn.errors.some((e) => /"on" must be "beats"/.test(e.message)), JSON.stringify(badOn.errors));
  const badPeak = check(project({ opacity: { pulse: { on: 'beats', base: 0, peak: 'loud' } } }));
  assert.ok(badPeak.errors.some((e) => /pulse\.peak/.test(e.path)), JSON.stringify(badPeak.errors));
  const badFrom = check(project({ opacity: { pulse: { on: 'beats', from: '@nope', base: 0, peak: 1 } } }));
  assert.ok(badFrom.errors.some((e) => /unknown marker "@nope"/.test(e.message)));
});
