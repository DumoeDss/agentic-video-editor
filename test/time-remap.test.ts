// Groups: timeRemap (freeze, rewind, slow motion of their content) and drawRate (content on twos);
// comp clips: hideTracks (the nested film without some of its tracks).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { groupContentFrame, frameNeeds } from '../src/core/timeline.ts';
import { compProject } from '../src/plugins/clip-types/comp.ts';
import { loadProject } from '../src/server/project-loader.ts';
import { TMP_DIR } from '../src/server/paths.ts';
import { check } from './helpers.ts';

const groupOf = (extra: object) => {
  const r = check({
    schemaVersion: 1,
    canvas: { width: 320, height: 180, fps: 30 },
    tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'g', type: 'group', start: 2, duration: 4, ...extra, clips: [{ type: 'color', color: '#000' }] }] }],
  });
  assert.deepEqual(r.errors, []);
  return r.project!.tracks[0].type === 'visual' ? r.project!.tracks[0].clips[0] : undefined!;
};

test('timeRemap: the content time at each moment — a freeze holds, a rewind runs back, the end clamps', () => {
  const plain = groupOf({});
  assert.equal(groupContentFrame(plain, 1, 30), 60 + 30);
  // play 0..1 s, freeze at 1 s for a second, then rewind to 0 by 3 s
  const g = groupOf({ timeRemap: [{ t: 0, v: 0 }, { t: 1, v: 1 }, { t: 2, v: 1 }, { t: 3, v: 0 }] });
  assert.equal(groupContentFrame(g, 0.5, 30), 60 + 15);
  assert.equal(groupContentFrame(g, 1.5, 30), 60 + 30, 'frozen');
  assert.equal(groupContentFrame(g, 1.9, 30), 60 + 30, 'still frozen');
  assert.equal(groupContentFrame(g, 2.5, 30), 60 + 15, 'running backwards');
  const far = groupOf({ timeRemap: 99 });
  assert.equal(groupContentFrame(far, 0, 30), 60 + 4 * 30 - 1, 'past the group: its last frame');
});

test('drawRate: the content changes drawRate times a second (on twos), whatever the frame', () => {
  const g = groupOf({ drawRate: 12 });
  const frames = Array.from({ length: 13 }, (_, i) => groupContentFrame(g, i / 30, 30) - 60);
  assert.deepEqual(frames, [0, 0, 0, 3, 3, 5, 5, 5, 8, 8, 10, 10, 10]);
  const both = groupOf({ drawRate: 6, timeRemap: [{ t: 0, v: 0 }, { t: 4, v: 2 }] });
  assert.equal(groupContentFrame(both, 1, 30) - 60, 15, 'slow motion (0.5 s of content) on sixes: 0.5 s');
  assert.equal(groupContentFrame(both, 1.3, 30) - 60, 15, 'still the same drawing');
});

test('comp hideTracks: the nested film without those tracks (picture and needs); unknown ids are errors', async () => {
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'hide-')));
  fs.writeFileSync(
    path.join(dir, 'film.json'),
    JSON.stringify({
      schemaVersion: 1,
      canvas: { width: 320, height: 180, fps: 30 },
      tracks: [
        { id: 'pic', type: 'visual', clips: [{ type: 'color', color: '#123', start: 0, duration: 2 }] },
        { id: 'lyrics', type: 'visual', clips: [{ type: 'text', text: 'lyric', start: 0, duration: 2 }] },
      ],
    }),
  );
  const vertical = (hide: string[]) => ({
    schemaVersion: 1,
    canvas: { width: 180, height: 320, fps: 30 },
    tracks: [{ id: 'band', type: 'visual', clips: [{ id: 'film', type: 'comp', src: 'film.json', start: 0, duration: 2, size: [180, 101], hideTracks: hide }] }],
  });
  fs.writeFileSync(path.join(dir, 'v.json'), JSON.stringify(vertical(['lyrics'])));
  const ok = await loadProject(path.join(dir, 'v.json'));
  assert.ok(ok.ok, JSON.stringify(ok.issues));
  const clip = ok.project!.tracks[0].type === 'visual' ? ok.project!.tracks[0].clips[0] : undefined!;
  const nested = ok.project!.comps![clip.asset!];
  const shown = compProject(nested, clip);
  assert.equal(shown.tracks.find((t) => t.id === 'lyrics')!.type === 'visual' && (shown.tracks.find((t) => t.id === 'lyrics') as any).hidden, true);
  assert.equal((nested.tracks[1] as any).hidden ?? false, false, 'the nested project itself is unchanged');
  assert.equal(compProject(nested, clip), shown, 'cached');
  assert.ok(Array.isArray(frameNeeds(ok.project!, 10)));
  fs.writeFileSync(path.join(dir, 'bad.json'), JSON.stringify(vertical(['lyric'])));
  const bad = await loadProject(path.join(dir, 'bad.json'));
  assert.ok(bad.issues.some((i) => i.severity === 'error' && /has no track "lyric" \(did you mean "lyrics"\?\); its tracks: pic, lyrics/.test(i.message)), JSON.stringify(bad.issues));
});
