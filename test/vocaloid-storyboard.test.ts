// The still MV skill's storyboard script (skills/vocaloid-style-mv/scripts/storyboard.mjs): fill keeps the fields
// changed by hand; apply gives the lyric engine whole unless the storyboard steers it — for the film, per part,
// per shot (a full-screen card, words in the quiet area) — keeps pins written into the film since (ave lyric
// pin), and survives being run again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TMP_DIR } from '../src/server/paths.ts';
import { parseJsonc } from '../src/core/jsonc.ts';

const SCRIPT = path.resolve('skills/vocaloid-style-mv/scripts/storyboard.mjs');
const sb = (dir: string, ...a: string[]) =>
  spawnSync(process.execPath, [SCRIPT, ...a], { cwd: dir, encoding: 'utf8', windowsHide: true, env: { ...process.env, AVE_CMD: `${process.execPath} ${path.resolve('ave.mjs')}` } });
const readJ = (f: string) => parseJsonc(fs.readFileSync(f, 'utf8')) as any;

function setup(lyricEngine: Record<string, unknown> = { denyMore: ['layout:quote'], lines: [{ text: 'second line', layout: 'center' }] }) {
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'storyboard-')));
  const framings = { full: [0.03, 0.03, 0.94, 0.94], wide: [0.1, 0.1, 0.8, 0.8], sky: [0.04, 0.02, 0.56, 0.56], light: [0.4, 0.2, 0.5, 0.5], subject: [0.3, 0.3, 0.48, 0.48], close: [0.38, 0.4, 0.32, 0.32], town: [0.02, 0.5, 0.42, 0.42] };
  // a quiet map: dark and flat above, busy below
  const map = 'd'.repeat(96 * 30) + 'b'.repeat(96 * 24);
  fs.writeFileSync(
    path.join(dir, 'scene.json'),
    JSON.stringify({ size: [2400, 1350], layers: [{ name: 'sky', file: 'sky.svg', depth: 0 }], palettes: [{ name: 'night', folder: '.', text: 'light' }], framings, subject: { x: 0.55, y: 0.7, top: 0.6, bottom: 0.9, width: 0.04 }, quiet: { night: { cols: 96, rows: 54, map } } }),
  );
  fs.writeFileSync(path.join(dir, 'mv.lrc'), ['[00:03.00]first line', '[00:06.00]second line', '[00:15.00]third line', '[00:20.00]fourth line'].join('\n'));
  fs.writeFileSync(path.join(dir, 'film.json'), JSON.stringify({ schemaVersion: 1, canvas: { width: 1920, height: 1080, fps: 30 }, duration: 34, tracks: [{ id: 'music', type: 'audio', clips: [] }] }));
  const shots = [
    { from: 0, to: 2, part: 'intro' },
    { from: 2, to: 14, part: 'verse' },
    { from: 14, to: 28, part: 'chorus' },
    { from: 28, to: 30, part: 'outro' },
  ];
  fs.writeFileSync(path.join(dir, 'storyboard.json'), JSON.stringify({ film: 'film.json', scene: 'scene.json', lyrics: 'mv.lrc', title: 'T', artist: 'A', palettes: ['night'], text: 'motion', end: 30, lyricEngine, shots }));
  return dir;
}
const lyr = (f: any) => f.tracks.find((t: any) => t.id === 'lyrics').clips;

test('storyboard fill: sets what it set before, keeps what was changed by hand (marked *), --force sets everything again', () => {
  const dir = setup();
  let r = sb(dir, 'fill', 'storyboard.json');
  assert.equal(r.status, 0, r.stderr);
  let s = readJ(path.join(dir, 'storyboard.json'));
  assert.equal(s.shots[1].framing, 'subject');
  assert.deepEqual(s.shots[1].auto.framing, 'subject');
  // by hand: the verse's framing; the chorus becomes a bridge
  s.shots[1].framing = 'wide';
  s.shots[2].part = 'bridge';
  fs.writeFileSync(path.join(dir, 'storyboard.json'), JSON.stringify(s));
  r = sb(dir, 'fill', 'storyboard.json');
  assert.equal(r.status, 0, r.stderr);
  s = readJ(path.join(dir, 'storyboard.json'));
  assert.equal(s.shots[1].framing, 'wide', 'a field changed by hand stays');
  assert.equal(s.shots[2].framing, 'close', 'a field fill set follows the new part (a bridge is close)');
  assert.equal(s.shots[2].look, 'ocean', 'the look of a calm part');
  assert.match(r.stdout, /wide\*/);
  assert.match(r.stdout, /changed by hand: fill keeps it; fill --force sets it again/);
  r = sb(dir, 'fill', 'storyboard.json', '--force');
  s = readJ(path.join(dir, 'storyboard.json'));
  assert.equal(s.shots[1].framing, 'subject', '--force: every field from the parts again');
});

test('storyboard apply: the whole engine by default, full frame; pins from the storyboard and from the film kept; apply twice = the same film', () => {
  const dir = setup();
  assert.equal(sb(dir, 'fill', 'storyboard.json').status, 0);
  let r = sb(dir, 'apply', 'storyboard.json', 'film.json');
  assert.equal(r.status, 0, r.stderr);
  let film = readJ(path.join(dir, 'film.json'));
  const clips = lyr(film);
  assert.ok(clips.length >= 2);
  for (const c of clips) {
    assert.equal(c.allow, undefined, 'no allow list unless the storyboard gives one');
    assert.deepEqual(c.deny, ['layout:quote'], 'only what the storyboard denies (the old "denyMore" counts)');
    assert.equal(c.moods, undefined);
    assert.equal(c.unify, undefined, 'the engine\'s own default');
    assert.equal(c.size, undefined, 'the engine has the whole frame');
    assert.deepEqual(c.fx, { flash: false });
  }
  const withPin = clips.filter((c: any) => c.lines);
  assert.equal(withPin.length, 1, 'a pin goes only to the clip that shows its line');
  assert.deepEqual(withPin[0].lines, [{ text: 'second line', layout: 'center' }]);
  // a pin made in the film (ave lyric pin writes "lines" there), then apply again
  clips[0].lines = [...(clips[0].lines ?? []), { text: 'first line', enter: 'blur' }];
  fs.writeFileSync(path.join(dir, 'film.json'), JSON.stringify(film));
  r = sb(dir, 'apply', 'storyboard.json', 'film.json');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /1 pinned line found in film\.json kept in storyboard\.json/);
  const s = readJ(path.join(dir, 'storyboard.json'));
  assert.deepEqual(s.lyricEngine.lines.map((e: any) => e.text), ['second line', 'first line']);
  film = readJ(path.join(dir, 'film.json'));
  const pinned = lyr(film).flatMap((c: any) => c.lines ?? []).map((e: any) => e.text);
  assert.deepEqual(pinned.sort(), ['first line', 'second line']);
  const once = fs.readFileSync(path.join(dir, 'film.json'), 'utf8');
  assert.equal(sb(dir, 'apply', 'storyboard.json', 'film.json').status, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'film.json'), 'utf8'), once, 'apply again: the same file');
  // a pin changed in the film since (ave lyric pin again): the film's wins; one unpinned there: gone from the storyboard too
  const pinsOf = (f: any) => Object.fromEntries(lyr(f).flatMap((c: any) => c.lines ?? []).map((e: any) => [e.text, e]));
  film = readJ(path.join(dir, 'film.json'));
  for (const c of lyr(film)) if (c.lines) c.lines = c.lines.flatMap((e: any) => (e.text === 'second line' ? [{ text: 'second line', layout: 'huge' }] : []));
  fs.writeFileSync(path.join(dir, 'film.json'), JSON.stringify(film));
  r = sb(dir, 'apply', 'storyboard.json', 'film.json');
  assert.match(r.stdout, /1 pinned line unpinned in film\.json \(ave lyric unpin\) taken out of storyboard\.json too/);
  assert.deepEqual(readJ(path.join(dir, 'storyboard.json')).lyricEngine.lines, [{ text: 'second line', layout: 'huge' }]);
  assert.deepEqual(Object.keys(pinsOf(readJ(path.join(dir, 'film.json')))), ['second line']);
  // taken out of the storyboard by hand: gone from the film at the next apply
  const s2 = readJ(path.join(dir, 'storyboard.json'));
  s2.lyricEngine.lines = [];
  fs.writeFileSync(path.join(dir, 'storyboard.json'), JSON.stringify(s2));
  assert.equal(sb(dir, 'apply', 'storyboard.json', 'film.json').status, 0);
  assert.deepEqual(pinsOf(readJ(path.join(dir, 'film.json'))), {});
});

test('storyboard apply: a direction per part and per shot — pools, moods, fx; a full-screen card; words in the quiet area on request', () => {
  const dir = setup({
    deny: ['@flashes'],
    parts: {
      verse: { moods: ['calm', 'editorial'], allow: ['@readable'], place: 'quiet', backgrounds: false },
      chorus: { allow: ['layout:huge', 'layout:ty*'], deny: ['effect:strobe'], fx: { glitch: 0.2 }, seed: 42 },
    },
    lines: [],
  });
  let s0 = readJ(path.join(dir, 'storyboard.json'));
  // the chorus: a full-screen text card (the engine takes the frame), with its own cameras off
  s0.shots[2].engine = { mode: 'full', cameras: false };
  fs.writeFileSync(path.join(dir, 'storyboard.json'), JSON.stringify(s0));
  assert.equal(sb(dir, 'fill', 'storyboard.json').status, 0);
  const r = sb(dir, 'apply', 'storyboard.json', 'film.json');
  assert.equal(r.status, 0, r.stderr);
  const clips = lyr(readJ(path.join(dir, 'film.json')));
  const verse = clips.find((c: any) => c.start < 5);
  const chorus = clips.find((c: any) => c.start > 12);
  assert.deepEqual(verse.moods, ['calm', 'editorial']);
  assert.deepEqual(verse.allow, ['@readable', 'background:none']);
  assert.deepEqual(verse.deny, ['@flashes']);
  assert.ok(verse.size && verse.position, '"place": "quiet" puts the words in a box');
  assert.ok(verse.position[1] < 540, 'in the quiet (upper) half of this picture');
  assert.equal(chorus.mode, 'full', 'a full-screen card');
  assert.equal(chorus.size, undefined);
  assert.equal(chorus.schemes, undefined, 'a card takes the engine\'s own colours');
  assert.equal(chorus.filters, undefined);
  assert.deepEqual(chorus.allow, ['layout:huge', 'layout:ty*', 'camera:push']);
  assert.deepEqual(chorus.deny, ['@flashes', 'effect:strobe'], 'deny adds up: the film\'s, the part\'s');
  assert.deepEqual(chorus.fx, { flash: false, glitch: 0.2 });
  assert.equal(chorus.seed, 42);
  // the directions are in the storyboard: apply again gives the same film
  const once = fs.readFileSync(path.join(dir, 'film.json'), 'utf8');
  assert.equal(sb(dir, 'fill', 'storyboard.json').status, 0);
  assert.equal(sb(dir, 'apply', 'storyboard.json', 'film.json').status, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'film.json'), 'utf8'), once);
  const s1 = readJ(path.join(dir, 'storyboard.json'));
  assert.deepEqual(s1.shots[2].engine, { mode: 'full', cameras: false }, 'fill leaves a shot\'s direction alone');
});

test('storyboard apply: one shot a line and one look a line by default; a shot of no length is named, not left to the keyframes', () => {
  const dir = setup({ parts: { chorus: { split: 'engine', fx: { density: 0.8 } } }, lines: [] });
  assert.equal(sb(dir, 'fill', 'storyboard.json').status, 0);
  assert.equal(sb(dir, 'apply', 'storyboard.json', 'film.json').status, 0);
  const clips = lyr(readJ(path.join(dir, 'film.json')));
  const verse = clips.find((c: any) => c.start < 5);
  const chorus = clips.find((c: any) => c.start > 12);
  assert.equal(verse.split, 'line');
  assert.equal(verse.lineLook, 'line');
  assert.equal(chorus.split, 'engine', 'a part can ask for the engine\'s cuts');
  assert.equal(chorus.fx.density, 0.8);
  const s = readJ(path.join(dir, 'storyboard.json'));
  s.shots.splice(2, 0, { ...s.shots[1], from: s.shots[1].to, to: s.shots[1].to });
  fs.writeFileSync(path.join(dir, 'storyboard.json'), JSON.stringify(s));
  const r = sb(dir, 'apply', 'storyboard.json', 'film.json');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /shot 3 has no length: from 0:14\.0 to 0:14\.0 \(0 s\)/);
});
