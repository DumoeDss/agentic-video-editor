import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base, check } from './helpers.ts';

const color = (extra: object = {}) => ({ type: 'color', color: '#123456', start: 0, duration: 2, ...extra });

test('sections preserve source order and use distinct, nonoverlapping half-open frame ranges', () => {
  const raw = base([color()]);
  const range = (id: string, startFrame: number, endFrame: number) => ({ id, label: id, startFrame, endFrame });
  const sections = [range('chorus', 30, 60), range('verse', 0, 30)];
  assert.equal(check(raw).project!.sections, undefined);
  assert.deepEqual(check({ ...raw, sections }).project!.sections, sections);
  for (const invalid of [
    [range('a', 1, 1)], [range('a', 0, 61)], [range('a', 0, 30), range('a', 30, 60)],
    [range('a', 30, 60), range('b', 0, 31)],
  ]) assert.ok(check({ ...raw, sections: invalid }).errors.some(issue => issue.path.startsWith('sections')));
});

test('a minimal valid project resolves', () => {
  const r = check(base([color({ id: 'bg' })]));
  assert.deepEqual(r.errors, []);
  assert.equal(r.project!.frameCount, 60);
  assert.equal(r.project!.duration, 2);
  const c = r.project!.tracks[0].clips[0];
  assert.equal(c.id, 'bg');
  assert.deepEqual(c.size, [1920, 1080]);
});

test('missing schemaVersion / wrong version is reported', () => {
  const raw = base([color()]);
  delete raw.schemaVersion;
  const r = check(raw);
  assert.equal(r.errors[0].path, 'schemaVersion');
  const r2 = check({ ...base([color()]), schemaVersion: 2 });
  assert.match(r2.errors[0].message, /must be 1, got 2/);
});

test('unknown field gets a did-you-mean with the exact path', () => {
  const r = check(base([color({ durration: 3 })]));
  const e = r.errors.find((i) => i.path === 'tracks[0].clips[0].durration');
  assert.ok(e, JSON.stringify(r.errors));
  assert.match(e!.message, /unknown field "durration" \(did you mean "duration"\?\)/);
  assert.match(e!.context!, /color/);
});

test('wrong types say what was expected and what was found', () => {
  const r = check(base([color({ opacity: '50%', position: [1] })]));
  const op = r.errors.find((i) => i.path === 'tracks[0].clips[0].opacity')!;
  assert.match(op.message, /expected a number 0\.\.1 or a keyframe array/);
  assert.match(op.message, /got string "50%"/);
  const pos = r.errors.find((i) => i.path === 'tracks[0].clips[0].position')!;
  assert.match(pos.message, /expected \[x, y\]/);
});

test('negative start and end-before-start', () => {
  assert.match(check(base([color({ start: -1 })])).errors[0].message, /must be >= 0, got -1/);
  const r = check(base([{ type: 'color', color: '#000', start: 2, end: 1 }]));
  assert.equal(r.errors[0].path, 'tracks[0].clips[0].end');
  assert.match(r.errors[0].message, /must be greater than start/);
});

test('duration or end required for non-media clips; not both', () => {
  assert.match(check(base([{ type: 'color', color: '#000', start: 0 }])).errors[0].message, /"duration" \(or "end"\) is required/);
  assert.match(check(base([color({ end: 3 })])).errors[0].message, /either "duration" or "end"/);
});

test('video duration defaults to the rest of the source (with speed)', () => {
  const r = check(base([{ type: 'video', src: 'a-video.mp4', start: 1, in: 2, speed: 2 }]));
  assert.deepEqual(r.errors, []);
  const c = r.project!.tracks[0].clips[0];
  assert.equal(c.duration, 4); // (10 - 2) / 2
  assert.equal(c.startFrame, 30);
});

test('unregistered transition / effect / text animation / easing are named with the registry list', () => {
  const r = check(
    base([
      color({ id: 'a' }),
      color({ id: 'b', start: 2, transitionIn: { type: 'swirl', duration: 0.5 } }),
      color({ id: 'c', start: 4, filters: [{ type: 'sparkle' }] }),
      { type: 'text', text: 'x', start: 6, duration: 1, animIn: { type: 'explode' }, opacity: [{ t: 0, v: 0 }, { t: 1, v: 1, ease: 'easeOutBouncy' }] },
    ]),
  );
  const msgs = r.errors.map((e) => `${e.path}: ${e.message}`).join('\n');
  assert.match(msgs, /clips\[1\]\.transitionIn\.type: unknown transition type "swirl"; registered: .*crossfade/);
  assert.match(msgs, /clips\[2\]\.filters\[0\]\.type: unknown filter\/effect type "sparkle"/);
  assert.match(msgs, /clips\[3\]\.animIn\.type: unknown text animation type "explode"/);
  assert.match(msgs, /clips\[3\]\.opacity\[1\]\.ease: unknown easing "easeOutBouncy" \(did you mean "easeOutBounce"\?\)/);
});

test('plugin params are validated and defaulted', () => {
  const bad = check(base([color({ id: 'a' }), color({ id: 'b', start: 2, transitionIn: { type: 'slide', duration: 0.5, direction: 'sideways' } })]));
  assert.match(bad.errors[0].message, /expected one of "left", "right", "up", "down", got "sideways"/);
  const ok = check(base([color({ id: 'a' }), color({ id: 'b', start: 2, transitionIn: { type: 'slide', duration: 0.5 } })]));
  assert.deepEqual(ok.errors, []);
  const tr = ok.project!.tracks[0].clips[1].transitionIn!;
  assert.equal(tr.params.direction, 'left');
  assert.equal(tr.ease, 'easeInOut');
});

test('transition needs an adjacent clip on the same track', () => {
  const r = check(base([color({ id: 'a' }), color({ id: 'b', start: 2.5, transitionIn: { type: 'crossfade', duration: 0.5 } })]));
  assert.equal(r.errors[0].path, 'tracks[0].clips[1].transitionIn');
  assert.match(r.errors[0].message, /closest earlier clip "a" ends at 2s \(frame 60\)/);
});

test('transition window is centered on the cut by default and must fit', () => {
  const r = check(base([color({ id: 'a' }), color({ id: 'b', start: 2, transitionIn: { type: 'crossfade', duration: 0.5 } })]));
  const t = r.project!.tracks[0].clips[1].transitionIn!;
  assert.equal(t.startFrame, 60 - 7);
  assert.equal(t.endFrame, 60 + 8);
  const tooLong = check(base([color({ id: 'a' }), color({ id: 'b', start: 2, transitionIn: { type: 'crossfade', duration: 5 } })]));
  assert.match(tooLong.errors[0].message, /must fit inside/);
});

test('keyframes: ascending order enforced, "end-x" resolved against the clip duration', () => {
  const bad = check(base([color({ opacity: [{ t: 1, v: 1 }, { t: 0.5, v: 0 }] })]));
  assert.equal(bad.errors[0].path, 'tracks[0].clips[0].opacity[1].t');
  const ok = check(base([color({ opacity: [{ t: 0, v: 0 }, { t: 'end-0.5', v: 1 }, { t: 'end', v: 0 }] })]));
  assert.deepEqual(ok.errors, []);
  const kf = ok.project!.tracks[0].clips[0].props.opacity.kf;
  assert.deepEqual(kf.map((k: any) => k.t), [0, 1.5, 2]);
});

test('clip types are restricted to their track type', () => {
  const r = check(base([{ type: 'audio', src: 'x.wav', start: 0 }]));
  assert.match(r.errors[0].message, /belongs on audio tracks/);
});

test('missing media is reported at the src field', () => {
  const r = check(base([{ type: 'image', src: 'missing.png', start: 0, duration: 1 }]));
  assert.equal(r.errors[0].path, 'tracks[0].clips[0].src');
  assert.match(r.errors[0].message, /file not found/);
});

test('size "auto" keeps the media aspect ratio', () => {
  const r = check(base([{ type: 'image', src: 'logo.png', start: 0, duration: 1, size: [400, 'auto'] }]));
  assert.deepEqual(r.project!.tracks[0].clips[0].size, [400, 200]);
});

test('duplicate ids are errors', () => {
  const r = check(base([color({ id: 'x' }), color({ id: 'x', start: 2 })]));
  assert.match(r.errors[0].message, /duplicate clip id "x"/);
});

test('text shadow becomes a dropShadow filter', () => {
  const r = check(base([{ type: 'text', text: 'hi', start: 0, duration: 1, shadow: { blur: 4 } }]));
  assert.deepEqual(r.errors, []);
  assert.equal(r.project!.tracks[0].clips[0].props.filters[0].type, 'dropShadow');
});
