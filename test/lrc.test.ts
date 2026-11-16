// ave lrc: reading LRC files with markup, cleaning players' files, markers and text clips in a project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { cleanLrc, lineMarkup, readLrc, readingTime } from '../src/core/lrc.ts';
import { parseJsonc } from '../src/core/jsonc.ts';
import { TMP_DIR } from '../src/server/paths.ts';
import { check } from './helpers.ts';

const PLAYER = [
  '{"t":0,"c":[{"tx":"作词: "},{"tx":"someone"}]}',
  '[00:00.966]いつもの窓を開けて',
  '[00:03.516]流れる雲に/手を振った',
  '[00:05.100]',
  '[00:07.049]*救って*、*救って*!',
  '[00:11.066][00:20.000]繰り返す行|note',
  'no time here',
].join('\r\n');

test('lrc: lines in time order with their markup; players\' credits and bare stamps left out', () => {
  const f = readLrc(PLAYER);
  assert.deepEqual(f.lines.map((l) => [l.time, l.text]), [
    [0.966, 'いつもの窓を開けて'],
    [3.516, '流れる雲に手を振った'],
    [7.049, '救って、救って'],
    [11.066, '繰り返す行'],
    [20, '繰り返す行'],
  ]);
  assert.deepEqual(f.untimed, [7]);
  assert.deepEqual(f.skipped.map((s) => s.kind).sort(), ['empty', 'json']);
  const l = f.lines[2];
  assert.equal(l.kime, true);
  assert.deepEqual(l.rows, [[{ text: '救って', emph: true }, { text: '、', emph: false }, { text: '救って', emph: true }]]);
  assert.deepEqual(f.lines[1].rows.length, 2, '"/" breaks the line');
  assert.equal(f.lines[3].note, 'note');
  assert.deepEqual(lineMarkup('hello/*world*').text, 'hello world', 'Latin halves are joined with a space');
  assert.equal(readingTime('あいう'), 0.7);
  assert.ok(Math.abs(readingTime('あいうえおかきくけこ') - 0.9) < 1e-9);
});

test('lrc clean: only lyric lines, sorted, [mm:ss.xx], credits as a comment, shifted on request', () => {
  const c = cleanLrc(PLAYER, 1);
  const rows = c.text.trim().split('\n');
  assert.equal(rows[0], '[00:01.97]いつもの窓を開けて');
  assert.equal(rows[2], '[00:08.05]*救って*、*救って*!', 'markup kept');
  assert.equal(rows.at(-1), 'no time here');
  assert.equal(c.lines, 5);
  assert.ok(!c.text.includes('{"t"'));
  assert.ok(!c.text.includes('\r'));
  // an end mark after the last line is kept (it says when the last line stops being sung), shifted too
  const ended = cleanLrc('[00:01.00]one\n[00:00.50]-\n[00:04.00]two\n[00:07.25]\n[00:09.00]-\n', 1).text.trim().split('\n');
  assert.deepEqual(ended, ['[00:02.00]one', '[00:05.00]two', '[00:08.25]-']);
});

test('lrc markers / clips write into the project: markers l1…, a text track with styles; it validates', () => {
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'lrc-')));
  fs.writeFileSync(path.join(dir, 'song.lrc'), PLAYER);
  const proj = path.join(dir, 'film.json');
  fs.writeFileSync(
    proj,
    '{\n  // a film\n  "schemaVersion": 1,\n  "canvas": { "width": 1920, "height": 1080, "fps": 30 },\n  "duration": 24,\n  "tracks": [\n    { "id": "bg", "type": "visual", "clips": [{ "type": "color", "color": "#123", "start": 0, "duration": 24 }] },\n    { "id": "music", "type": "audio", "clips": [] }\n  ]\n}\n',
  );
  const ave = (...a: string[]) => spawnSync(process.execPath, [path.resolve('ave.mjs'), ...a], { encoding: 'utf8', windowsHide: true });
  let r = ave('lrc', 'markers', path.join(dir, 'song.lrc'), '--project', proj);
  assert.equal(r.status, 0, r.stderr);
  r = ave('lrc', 'clips', path.join(dir, 'song.lrc'), '--project', proj, '--lead', '0.2');
  assert.equal(r.status, 0, r.stderr);
  const src = fs.readFileSync(proj, 'utf8');
  assert.ok(src.includes('// a film'), 'comments stay');
  const p = parseJsonc(src) as any;
  assert.equal(p.markers.l1, 0.966);
  assert.equal(p.markers.l3, 7.049);
  assert.deepEqual(p.tracks.map((t: any) => t.id), ['bg', 'lyrics', 'music'], 'the lyric track goes above the pictures, before the audio');
  const clips = p.tracks[1].clips;
  assert.equal(clips.length, 5);
  assert.equal(clips[0].start, 0.766);
  assert.equal(clips[1].text, '流れる雲に\n手を振った');
  assert.ok(Math.abs(clips[1].end - (5.1 + 0.3 - 0.1)) < 1e-6, `a bare stamp ends the line before it: ${clips[1].end}`);
  assert.deepEqual(clips[2].style, ['lyric', 'lyricKime']);
  assert.deepEqual(clips[2].text, [{ text: '救って', style: 'lyricEmph' }, '、', { text: '救って', style: 'lyricEmph' }]);
  assert.ok(p.styles.lyric && p.styles.lyricEmph && p.styles.lyricKime);
  const v = check(p);
  assert.deepEqual(v.errors, []);
  // again: the track is replaced in place, the styles (now yours) stay
  p.styles.lyric.fontSize = 77;
  fs.writeFileSync(proj, JSON.stringify(p, null, 2));
  r = ave('lrc', 'clips', path.join(dir, 'song.lrc'), '--project', proj, '--from', '5', '--to', '15');
  assert.equal(r.status, 0, r.stderr);
  const p2 = parseJsonc(fs.readFileSync(proj, 'utf8')) as any;
  assert.equal(p2.tracks.length, 3);
  assert.equal(p2.tracks[1].clips.length, 2);
  assert.equal(p2.styles.lyric.fontSize, 77);
  const bad = ave('lrc', 'clips', path.join(dir, 'song.lrc'), '--project', proj, '--layout', 'diagonal');
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--layout diagonal: one of bottom, top, center/);
});

test('lrc check: a project shorter than the song never gives a negative time on screen; lines out of order are named', () => {
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'lrc-')));
  // a project of 24 s (still the template's length) and a song whose lines go on after it, one written out of order
  fs.writeFileSync(path.join(dir, 'song.lrc'), ['[00:10.00]one', '[00:40.00]three', '[00:30.00]two', '[04:00.00]last'].join('\n'));
  const proj = path.join(dir, 'film.json');
  fs.writeFileSync(proj, JSON.stringify({ schemaVersion: 1, canvas: { width: 640, height: 360, fps: 30 }, duration: 24, tracks: [{ id: 'bg', type: 'visual', clips: [{ type: 'color', color: '#000', start: 0, duration: 24 }] }] }));
  const ave = (...a: string[]) => spawnSync(process.execPath, [path.resolve('ave.mjs'), ...a], { encoding: 'utf8', windowsHide: true });
  const r = ave('lrc', 'check', path.join(dir, 'song.lrc'), '--project', proj, '--json');
  const j = JSON.parse(r.stdout);
  assert.deepEqual(j.lines.map((l: any) => [l.time, l.shown]), [[10, 6], [30, 6], [40, 6], [240, 6]], 'sorted by time; the last line its own length, not 24 − 240');
  assert.ok(j.lines.every((l: any) => l.shown >= 0));
  assert.equal(j.linesAfterProjectEnd, 3);
  assert.match(j.issues.find((i: any) => i.severity === 'warning').message, /time \[00:30\.00\] is earlier than line 2/);
  const t = ave('lrc', 'check', path.join(dir, 'song.lrc'), '--project', proj);
  assert.match(t.stdout, /\(the project is 24 s long so far — a placeholder length, nothing wrong with the lyrics: the 3 line\(s\) from #2 after it/);
  assert.doesNotMatch(t.stdout, /^note:/m, 'a placeholder length is not a problem of the lyrics');
  // with the song's length ("musicEnd", written by ave beats --project): nothing to say
  const withEnd = JSON.parse(fs.readFileSync(proj, 'utf8'));
  withEnd.markers = { musicEnd: 244 };
  fs.writeFileSync(proj, JSON.stringify(withEnd));
  const u = ave('lrc', 'check', path.join(dir, 'song.lrc'), '--project', proj, '--json');
  assert.equal(JSON.parse(u.stdout).linesAfterProjectEnd, undefined);
  assert.deepEqual(JSON.parse(u.stdout).lines.map((l: any) => l.shown), [6, 6, 6, 4], 'the last line until the song ends');
});
