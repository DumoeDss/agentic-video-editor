import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base, check } from './helpers.ts';
import { frameNeeds, groupContentFrame, itemsAt, trackItemsAt } from '../src/core/timeline.ts';
import { allClips } from '../src/core/resolve.ts';
import type { RClip, RVisualTrack } from '../src/core/types.ts';

const color = (extra: object = {}) => ({ type: 'color', color: '#123456', ...extra });
const text = (extra: object = {}) => ({ type: 'text', text: 'hi', ...extra });

function clipById(p: any, id: string): RClip {
  for (const { clip } of allClips(p)) if (clip.id === id) return clip;
  throw new Error(`no clip ${id}`);
}

test('group: children times are relative to the group start; start defaults to 0', () => {
  const r = check(
    base([
      {
        id: 'scene',
        type: 'group',
        start: 4,
        duration: 3,
        clips: [color({ id: 'bg', duration: 3 }), text({ id: 't', start: 0.5, duration: 2 })],
      },
    ]),
  );
  assert.deepEqual(r.errors, []);
  const p = r.project!;
  assert.equal(clipById(p, 'bg').startFrame, 120);
  assert.equal(clipById(p, 'bg').endFrame, 210);
  assert.equal(clipById(p, 't').startFrame, 135);
  assert.equal(clipById(p, 't').endFrame, 195);
  assert.equal(clipById(p, 't').parent, 'scene');
  assert.equal(clipById(p, 't').path, 'tracks[0].clips[0].clips[1]');
  assert.equal(p.frameCount, 210);
});

test('group: "end": "end-x" and missing duration follow the group end; group duration derives from children', () => {
  const r = check(
    base([
      {
        id: 'scene',
        type: 'group',
        start: 1,
        clips: [color({ id: 'bg', duration: 4 }), text({ id: 'a', start: 1, end: 'end-0.5' }), text({ id: 'b', start: 2 })],
      },
    ]),
  );
  assert.deepEqual(r.errors, []);
  const p = r.project!;
  const g = clipById(p, 'scene');
  assert.equal(g.startFrame, 30);
  assert.equal(g.endFrame, 150); // 1 + 4 s
  assert.equal(clipById(p, 'a').endFrame, 135); // group end - 0.5 s
  assert.equal(clipById(p, 'b').endFrame, 150); // until the group ends
  // lengthening the group moves every "end"-relative child with it: one number
  const r2 = check(
    base([
      {
        id: 'scene',
        type: 'group',
        start: 1,
        duration: 5,
        clips: [color({ id: 'bg', end: 'end' }), text({ id: 'a', start: 1, end: 'end-0.5' }), text({ id: 'b', start: 2 })],
      },
    ]),
  );
  assert.deepEqual(r2.errors, []);
  assert.equal(clipById(r2.project!, 'bg').endFrame, 180);
  assert.equal(clipById(r2.project!, 'a').endFrame, 165);
  assert.equal(clipById(r2.project!, 'b').endFrame, 180);
});

test('group: a group without duration needs a child with an explicit end', () => {
  const r = check(base([{ id: 'g', type: 'group', start: 0, clips: [text({ id: 'x' })] }]));
  assert.equal(r.errors[0].path, 'tracks[0].clips[0]');
  assert.match(r.errors[0].message, /a group needs "duration"/);
});

test('top level: start is required unless the track is a sequence; "end-x" only inside groups', () => {
  const r = check(base([color({ duration: 1 })]));
  assert.equal(r.errors[0].path, 'tracks[0].clips[0].start');
  assert.match(r.errors[0].message, /required field is missing/);
  const r2 = check(base([color({ start: 0, end: 'end' })]));
  assert.equal(r2.errors[0].path, 'tracks[0].clips[0].end');
  assert.match(r2.errors[0].message, /relative to the end of the enclosing group/);
});

test('sequence: clips follow each other; stretching one moves all later ones', () => {
  const scenes = (d2: number) =>
    check({
      schemaVersion: 1,
      canvas: { width: 1920, height: 1080, fps: 30 },
      tracks: [
        {
          id: 'scenes',
          type: 'visual',
          sequence: true,
          clips: [
            { id: 's1', type: 'group', duration: 2, clips: [color({ end: 'end' })] },
            { id: 's2', type: 'group', duration: d2, clips: [color({ end: 'end' })], transitionIn: { type: 'crossfade', duration: 0.5 } },
            { id: 's3', type: 'group', duration: 2, clips: [color({ end: 'end' })], transitionIn: { type: 'wipe', duration: 0.5 } },
          ],
        },
      ],
    });
  const a = scenes(3);
  assert.deepEqual(a.errors, []);
  assert.equal(clipById(a.project!, 's3').startFrame, 150);
  const b = scenes(3.5);
  assert.deepEqual(b.errors, []);
  assert.equal(clipById(b.project!, 's3').startFrame, 165);
  assert.equal(b.project!.frameCount, 225);
  // whole-scene transitions are linked between the groups
  assert.equal(clipById(b.project!, 's3').transitionIn!.type, 'wipe');
  assert.equal(clipById(b.project!, 's2').transitionOut!.type, 'wipe');
});

test('items inside a group: transitions between children, content frame is clamped during group transitions', () => {
  const r = check(
    base([
      color({ id: 'before', start: 0, duration: 2 }),
      {
        id: 'g',
        type: 'group',
        start: 2,
        duration: 4,
        transitionIn: { type: 'crossfade', duration: 0.5 },
        clips: [color({ id: 'a', duration: 2 }), color({ id: 'b', start: 2, duration: 2, transitionIn: { type: 'slide', duration: 0.4 } })],
      },
    ]),
  );
  assert.deepEqual(r.errors, []);
  const p = r.project!;
  const t = p.tracks[0] as RVisualTrack;
  const g = clipById(p, 'g');
  // at frame 55 the group is in its incoming transition (before its start): content holds its first frame
  const it = trackItemsAt(t, 55, 30)[0];
  assert.equal(it.kind, 'transition');
  assert.equal(groupContentFrame(g, (55 - 60) / 30, 30), 60);
  // the slide between the children is centered on group-local 2 s = frame 120
  const items = itemsAt(g.children!, 120, 30).map((i) => (i.kind === 'clip' ? i.clip.id : `${i.a.id}>${i.b.id}`));
  assert.deepEqual(items, ['a>b']);
  assert.equal(frameNeeds(p, 120).length, 0);
});

test('groups may contain audio clips; groups cannot go on audio tracks', () => {
  const ok = check(base([{ id: 'g', type: 'group', start: 1, duration: 2, clips: [{ type: 'audio', src: 'whoosh.wav', start: 0.5 }] }]));
  assert.deepEqual(ok.errors, []);
  const bad = check(base([color({ start: 0, duration: 1 })], [{ id: 'a', type: 'audio', clips: [{ type: 'group', start: 0, duration: 1, clips: [] }] }]));
  assert.match(bad.errors[0].message, /groups belong on visual tracks/);
});

test('a child that runs past its group end is cut (warning)', () => {
  const r = check(base([{ id: 'g', type: 'group', start: 0, duration: 2, clips: [color({ id: 'c', duration: 3 })] }]));
  assert.deepEqual(r.errors, []);
  assert.match(r.warnings[0].message, /cut at the group end/);
  assert.equal(r.warnings[0].path, 'tracks[0].clips[0].clips[0].duration');
});

test('issues inside groups name the clip and its groups', () => {
  const r = check(base([{ id: 'scene2', type: 'group', start: 0, duration: 2, clips: [text({ id: 'title', duration: 1, fontsize: 3 })] }]));
  const e = r.errors.find((i) => i.path === 'tracks[0].clips[0].clips[0].fontsize')!;
  assert.ok(e, JSON.stringify(r.errors));
  assert.match(e.message, /did you mean "fontSize"/);
  assert.equal(e.context, 'clip "title" (text) in group "scene2" on track "main"');
});
