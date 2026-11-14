// The beat map ("beats": every beat where it really is), snapping ("~b"), and the music map of ave beats --map.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beatIndexOf, beatTimeOf, evalTime, snapTime, TimeExprError, type BeatGrid } from '../src/core/timeexpr.ts';
import { analyzeMusic } from '../src/server/music-map.ts';
import { projectFields } from '../src/cli/commands/beats.ts';
import { check } from './helpers.ts';

const refs = { markers: new Map<string, number>([['drop', 10]]), clips: new Map() };
// a beat map that slows down: 0.5 s beats, then 0.6 s beats from beat 4
const map = [1, 1.5, 2, 2.5, 3, 3.6, 4.2, 4.8, 5.4, 6.0];
const grid: BeatGrid = { offset: 0, beatsPerBar: 4, fps: 30, map };

test('beat map: beats and bars are the real beat times; lengths count beats from where they start', () => {
  assert.equal(evalTime('0b', 'position', grid, refs), 1);
  assert.equal(evalTime('4b', 'position', grid, refs), 3);
  assert.equal(evalTime('1bar', 'position', grid, refs), 3);
  assert.ok(Math.abs(evalTime('2bar', 'position', grid, refs) - 5.4) < 1e-9);
  assert.ok(Math.abs(evalTime('4.5b', 'position', grid, refs) - 3.3) < 1e-9, 'between beats: interpolated');
  assert.ok(Math.abs(evalTime('3b+2b', 'position', grid, refs) - 3.6) < 1e-9, 'beat 3 + 2 beats = beat 5');
  assert.ok(Math.abs(evalTime('1bar-1b', 'position', grid, refs) - 2.5) < 1e-9);
  assert.ok(Math.abs(evalTime('2b', 'length', grid, refs, 3) - 1.2) < 1e-9, 'two beats from 3 s: to 4.2 s');
  assert.ok(Math.abs(evalTime('2b', 'length', grid, refs, 1) - 1) < 1e-9);
  // past the map: the tempo of its last beats continues; before it: the first beats'
  assert.ok(Math.abs(beatTimeOf(map, 11) - 7.2) < 1e-9);
  assert.ok(Math.abs(beatTimeOf(map, -2) - 0) < 1e-9);
  assert.ok(Math.abs(beatIndexOf(map, 4.5) - 6.5) < 1e-9);
  // markers and seconds still work, and "+1b" after a marker counts along the map (here: past its end)
  assert.ok(Math.abs(evalTime('@drop+1b', 'position', grid, refs) - 10.6) < 1e-9);
});

test('snapping: "~b" / "~bar" / "~8" move a time to the nearest beat, bar line or half beat', () => {
  assert.equal(evalTime('3.25~b', 'position', grid, refs), 3);
  assert.equal(evalTime('3.35~b', 'position', grid, refs), 3.6);
  assert.equal(evalTime('3.7~bar', 'position', grid, refs), 3);
  assert.ok(Math.abs(evalTime('3.25~8', 'position', grid, refs) - 3.3) < 1e-9);
  // the fixed grid snaps too
  const fixed: BeatGrid = { bpm: 120, offset: 0.25, beatsPerBar: 4, fps: 30 };
  assert.equal(evalTime('1.1~b', 'position', fixed, refs), 1.25);
  assert.equal(snapTime(fixed, 2.0, 'bar'), 2.25);
  assert.throws(() => evalTime('1.1~b', 'position', { offset: 0, beatsPerBar: 4, fps: 30 }, refs), (e: Error) => e instanceof TimeExprError && /snaps to the beat grid: set "beats"/.test(e.message));
  assert.throws(() => evalTime('2b~b', 'length', grid, refs), /a length cannot be snapped/);
  assert.throws(() => evalTime('1~x', 'position', grid, refs), /"~" goes at the end/);
});

test('beat map in a project: clips on real beats, info timing, validation of the map', () => {
  const p = (extra: object) => ({
    schemaVersion: 1,
    canvas: { width: 320, height: 180, fps: 30 },
    ...extra,
    tracks: [
      {
        id: 'v',
        type: 'visual',
        sequence: true,
        clips: [
          { id: 'a', type: 'color', color: '#000', start: '0b', duration: '4b' },
          { id: 'b', type: 'color', color: '#fff', duration: '2b' },
          { id: 'c', type: 'color', color: '#f00', start: '3.4~b', duration: 0.5 },
        ],
      },
    ],
  });
  const r = check(p({ beats: map, markers: { chorus: '1bar' } }));
  assert.deepEqual(r.errors, []);
  const clips = r.project!.tracks[0].type === 'visual' ? r.project!.tracks[0].clips : [];
  assert.equal(clips[0].start, 1);
  assert.equal(clips[0].end, 3);
  assert.ok(Math.abs(clips[1].end - 4.2) < 0.02, `beat 4 + 2 beats (slower ones) = 4.2 s, got ${clips[1].end}`);
  assert.ok(Math.abs(clips[2].start - 3.6) < 0.02);
  assert.equal(r.project!.timing!.markers.chorus, 3);
  assert.equal(r.project!.timing!.beats!.length, map.length);
  const bad = check(p({ beats: [1, 2, 1.5, 3] }));
  assert.ok(bad.errors.some((e) => /beat map must rise: beat 2/.test(e.message)), JSON.stringify(bad.errors));
  const off = check(p({ beats: map, bpm: 120, beatOffset: 0 }));
  assert.ok(off.warnings.some((w) => /"beatOffset" \(0\) is not the first beat of "beats"/.test(w.message)));
  // without a beat map nothing changes
  const plain = check({ ...p({ bpm: 120 }), tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'a', type: 'color', color: '#000', start: '2b', duration: '2b' }] }] });
  const pc = plain.project!.tracks[0].type === 'visual' ? plain.project!.tracks[0].clips[0] : undefined;
  assert.equal(pc!.start, 1);
  assert.equal(pc!.end, 2);
});

/** kicks on beats (tempo ramping from `b0` to `b1` bpm), an off-beat bass, a snare on 2 and 4, an optional stop */
function drum(b0: number, b1: number, dur: number, stopAt?: number) {
  const R = 22050;
  const x = new Float32Array(Math.round(dur * R));
  let seed = 5;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  const truth: number[] = [];
  for (let t = 0.5; t < dur - 1; t += 60 / (b0 + (b1 - b0) * (t / dur))) truth.push(t);
  truth.forEach((tb, i) => {
    if (stopAt !== undefined && tb > stopAt && tb < stopAt + 1.2) return;
    const s0 = Math.round(tb * R);
    for (let j = 0; j < 0.25 * R && s0 + j < x.length; j++) x[s0 + j] += 0.6 * Math.exp(-j / R / 0.06) * Math.sin(2 * Math.PI * (50 + 60 * Math.exp(-j / R / 0.02)) * (j / R));
    if (i % 2 === 1) for (let j = 0; j < 0.15 * R && s0 + j < x.length; j++) x[s0 + j] += 0.35 * Math.exp(-j / R / 0.05) * rnd();
    const off = Math.round(((tb + (truth[i + 1] ?? tb + 0.46)) / 2) * R);
    for (let j = 0; j < 0.18 * R && off + j < x.length; j++) x[off + j] += 0.3 * Math.exp(-j / R / 0.08) * Math.sin(2 * Math.PI * 82 * (j / R));
    for (let j = 0; j < 0.18 * R && s0 + j < x.length; j++) x[s0 + j] += 0.08 * Math.sin(2 * Math.PI * 220 * (j / R));
  });
  return { x, truth };
}

test('music map: a tempo that drifts (128 → 132 bpm) is followed beat by beat; a steady one stays on its grid', () => {
  const d = drum(128, 132, 60);
  const { map: m, envelope } = analyzeMusic(d.x);
  assert.equal(m.tempo.steady, false);
  const err = m.beats.map((b) => Math.min(...d.truth.map((q) => Math.abs(q - b)))).sort((a, b) => a - b);
  assert.ok(err[Math.floor(err.length * 0.9)] < 0.03, `90 % of the beats within 30 ms (p90 ${err[Math.floor(err.length * 0.9)]})`);
  assert.ok(m.fixedGrid.error.max > 60, `the fixed grid is off somewhere (max ${m.fixedGrid.error.max} ms): that is why the map exists`);
  assert.ok(m.tempo.start < m.tempo.end, `${m.tempo.start} → ${m.tempo.end}`);
  assert.equal(envelope.fps, 30);
  assert.ok(Math.abs(envelope.frames - 60 * 30) <= 1);
  assert.ok(envelope.low.some((v) => v > 0.8) && envelope.low.every((v) => v >= 0 && v <= 1));
  assert.deepEqual(analyzeMusic(d.x).map, m, 'the same sound gives the same map');

  const s = drum(120, 120, 40, 20);
  const ms = analyzeMusic(s.x).map;
  assert.equal(ms.tempo.steady, true);
  const e2 = ms.beats.map((b) => Math.min(...s.truth.map((q) => Math.abs(q - b)))).sort((a, b) => a - b);
  assert.ok(e2[Math.floor(e2.length * 0.95)] < 0.03, `p95 ${e2[Math.floor(e2.length * 0.95)]}`);
  // the kicks stop for 1.2 s after 20 s: a stop, and a "return" impact where they come back
  assert.ok(ms.stops.some((x) => x.kind === 'stop' && x.start > 19.9 && x.start < 20.8), JSON.stringify(ms.stops));
  assert.ok(ms.impacts.some((i) => i.kind === 'return' && i.time > 20.9 && i.time < 21.8), JSON.stringify(ms.impacts.filter((i) => i.kind === 'return')));
  const pf = projectFields(ms, 2);
  assert.equal(pf.beats[0], Math.round((ms.beats[0] + 2) * 1000) / 1000);
  assert.ok(Object.keys(pf.markers).some((k) => /^stop\d$/.test(k)));
});
