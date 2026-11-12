// 5A: minimal-diff file edits, where values are written (styles, constants, repeat), time expressions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJsonc } from '../src/core/jsonc.ts';
import { deleteValue, insertItem, removeItem, replaceValue, setValue, valueAt } from '../src/core/jsonc-edit.ts';
import { applyEdits, applySource, EditError, locate, shiftTime } from '../src/core/edit-ops.ts';

const FILE = [
  '{',
  '  // the mix',
  '  "schemaVersion": 1,',
  '  "canvas": { "width": 1280, "height": 720, "fps": 30 },',
  '  "constants": { "musicLevel": 0.5 },',
  '  "styles": { "sfx": { "volume": 0.8, "fadeIn": 0.01 } },',
  '  "tracks": [',
  '    { "id": "v", "type": "visual", "clips": [ { "type": "color", "color": "#000", "start": 0, "duration": 4 } ] },',
  '    {',
  '      "id": "music", "type": "audio",',
  '      "clips": [',
  '        { "id": "bgm", "type": "audio", "src": "m.wav", "start": 0, "duration": 4, "volume": "$musicLevel" }, // keep me',
  '        { "id": "hit", "style": "sfx", "type": "audio", "src": "b.wav", "start": "@drop+1b" },',
  '        { "id": "tick-{n}", "type": "audio", "src": "b.wav", "start": 1, "volume": [{ "t": 0, "v": 1 }, { "t": 0.2, "v": 0.5 }], "repeat": { "count": 3, "stagger": 0.5 } },',
  '      ],',
  '    },',
  '  ],',
  '}',
].join('\r\n');

/** every line except the ones listed is byte-identical */
function onlyLinesChanged(a: string, b: string, lines: number[]) {
  const A = a.split('\r\n');
  const B = b.split('\r\n');
  assert.equal(A.length, B.length, 'line count changed');
  A.forEach((l, i) => {
    if (!lines.includes(i)) assert.equal(B[i], l, `line ${i} changed`);
  });
}

test('replace a value deep inside: only its characters change (comments, CRLF, trailing commas kept)', () => {
  const out = replaceValue(FILE, ['tracks', 1, 'clips', 0, 'duration'], 3.5);
  onlyLinesChanged(FILE, out, [11]);
  assert.ok(out.split('\r\n')[11].includes('"duration": 3.5, "volume"') && out.includes('// keep me'));
  assert.equal((parseJsonc(out) as any).tracks[1].clips[0].duration, 3.5);
});

test('insert and delete members: single-line objects stay single-line, multi-line get own lines', () => {
  const a = setValue(FILE, ['tracks', 1, 'clips', 0, 'pan'], -0.25);
  onlyLinesChanged(FILE, a, [11]);
  assert.match(a.split('\r\n')[11], /"volume": "\$musicLevel", "pan": -0\.25 \}, \/\/ keep me$/);
  const b = setValue(FILE, ['tracks', 1, 'volume'], [{ t: 0, v: 1 }, { t: 2, v: 0.5, ease: 'easeInOut' }]);
  const lb = b.split('\r\n');
  assert.equal(lb.length, FILE.split('\r\n').length + 1);
  assert.equal(lb[10], '      "volume": [{ "t": 0, "v": 1 }, { "t": 2, "v": 0.5, "ease": "easeInOut" }],');
  assert.deepEqual((parseJsonc(b) as any).tracks[1].volume[1], { t: 2, v: 0.5, ease: 'easeInOut' });
  // deleting it again restores the file exactly
  assert.equal(deleteValue(b, ['tracks', 1, 'volume']), FILE);
  assert.equal(deleteValue(a, ['tracks', 1, 'clips', 0, 'pan']), FILE);
  // nested objects are created as needed
  const c = setValue(FILE, ['audio', 'loudness'], -14);
  assert.deepEqual((parseJsonc(c) as any).audio, { loudness: -14 });
});

test('keyframe lists: insert / remove points in place', () => {
  const p = ['tracks', 1, 'clips', 2, 'volume'];
  const a = insertItem(FILE, p, 1, { t: 0.1, v: 0.8, ease: 'easeOut' });
  assert.deepEqual(valueAt(a, p), [{ t: 0, v: 1 }, { t: 0.1, v: 0.8, ease: 'easeOut' }, { t: 0.2, v: 0.5 }]);
  onlyLinesChanged(FILE, a, [13]);
  assert.equal(removeItem(a, p, 1), FILE);
  const b = insertItem(FILE, p, 2, { t: 1, v: 0 });
  assert.equal(removeItem(b, p, 2), FILE);
});

test('where values are written: style, constant, repeat template, direct', () => {
  assert.equal(locate(FILE, ['tracks', 1, 'clips', 1, 'volume']).kind, 'style');
  assert.deepEqual(locate(FILE, ['tracks', 1, 'clips', 1, 'volume']).path, ['styles', 'sfx', 'volume']);
  assert.equal(locate(FILE, ['tracks', 1, 'clips', 0, 'volume']).kind, 'constant');
  assert.deepEqual(locate(FILE, ['tracks', 1, 'clips', 0, 'volume']).path, ['constants', 'musicLevel']);
  // expanded clip 4 = third copy of the repeated tick (expanded index 2..4 -> written index 2)
  const r = locate(FILE, ['tracks', 1, 'clips', 4, 'volume', 1, 'v']);
  assert.equal(r.kind, 'repeat');
  assert.deepEqual(r.path, ['tracks', 1, 'clips', 2, 'volume', 1, 'v']);
  assert.equal(locate(FILE, ['tracks', 1, 'clips', 0, 'duration']).kind, 'direct');
});

test('edits go where the value is written; override writes on the clip; undo restores the text', () => {
  const s = applyEdits(FILE, [{ op: 'set', path: ['tracks', 1, 'clips', 1, 'volume'], value: 0.6 }]);
  assert.equal((parseJsonc(s.text) as any).styles.sfx.volume, 0.6);
  assert.match(s.notes[0], /comes from style "sfx".*edited there/);
  const o = applyEdits(FILE, [{ op: 'set', path: ['tracks', 1, 'clips', 1, 'volume'], value: 0.6, mode: 'override' }]);
  assert.equal((parseJsonc(o.text) as any).styles.sfx.volume, 0.8);
  assert.equal((parseJsonc(o.text) as any).tracks[1].clips[1].volume, 0.6);
  const c = applyEdits(FILE, [{ op: 'set', path: ['tracks', 1, 'clips', 0, 'volume'], value: 0.4 }]);
  assert.equal((parseJsonc(c.text) as any).constants.musicLevel, 0.4);
  // undo through the inverse ops gives back the exact file
  for (const r of [s, o, c]) assert.equal(r.inverse.reduce((t, op) => applySource(t, op), r.text), FILE);
});

test('moving a clip keeps its time expression; numbers stay numbers', () => {
  assert.equal(shiftTime('@drop+1b', 0.25), '@drop+1b+0.25');
  assert.equal(shiftTime('@drop+1b+0.25', -0.25), '@drop+1b');
  assert.equal(shiftTime('@intro.end-0.5', 0.2), '@intro.end-0.3');
  assert.equal(shiftTime('8b', -0.1), '8b-0.1');
  assert.equal(shiftTime('end-0.5', 0.2), 'end-0.3');
  assert.equal(shiftTime(1.25, 0.5), 1.75);
  const e = applyEdits(FILE, [{ op: 'shiftTime', path: ['tracks', 1, 'clips', 1, 'start'], delta: 0.5 }]);
  assert.equal((parseJsonc(e.text) as any).tracks[1].clips[1].start, '@drop+1b+0.5');
  assert.match(e.notes.join(), /expression kept/);
});

test('deleting / adding clips after a "repeat": expanded indices map to the written ones; a single copy cannot be deleted', () => {
  const lines = FILE.split('\r\n');
  lines.splice(14, 0,'        { "id": "tail", "type": "audio", "src": "b.wav", "start": 3 },');
  const F = lines.join('\r\n');
  // expanded: bgm, hit, tick-1, tick-2, tick-3, tail -> tail is expanded index 5, written index 3
  const d = applyEdits(F, [{ op: 'remove', path: ['tracks', 1, 'clips'], index: 5 }]);
  assert.deepEqual((parseJsonc(d.text) as any).tracks[1].clips.map((c: any) => c.id), ['bgm', 'hit', 'tick-{n}']);
  assert.equal(d.inverse.reduce((t, op) => applySource(t, op), d.text), F);
  // a copy made by repeat: refused, nothing changes
  assert.throws(() => applyEdits(F, [{ op: 'remove', path: ['tracks', 1, 'clips'], index: 3 }]), (e: Error) => e instanceof EditError && /copies made by "repeat"/.test(e.message));
  // appending at the expanded end appends in the file
  const a = applyEdits(F, [{ op: 'insert', path: ['tracks', 1, 'clips'], index: 6, value: { id: 'new', type: 'audio', src: 'b.wav', start: 5 } }]);
  assert.deepEqual((parseJsonc(a.text) as any).tracks[1].clips.map((c: any) => c.id), ['bgm', 'hit', 'tick-{n}', 'tail', 'new']);
  assert.equal(a.inverse.reduce((t, op) => applySource(t, op), a.text), F);
});

test('a value changed on disk since the editor read it is not overwritten (409)', () => {
  const changed = replaceValue(FILE, ['tracks', 1, 'clips', 0, 'duration'], 5);
  assert.throws(
    () => applyEdits(changed, [{ op: 'set', path: ['tracks', 1, 'clips', 0, 'duration'], value: 3, expect: 4 }]),
    (e: Error) => e instanceof EditError && e.status === 409,
  );
  // an unrelated change on disk merges fine
  const other = replaceValue(FILE, ['canvas', 'fps'], 25);
  const m = applyEdits(other, [{ op: 'set', path: ['tracks', 1, 'clips', 0, 'duration'], value: 3, expect: 4 }]);
  assert.equal((parseJsonc(m.text) as any).canvas.fps, 25);
  assert.equal((parseJsonc(m.text) as any).tracks[1].clips[0].duration, 3);
});
