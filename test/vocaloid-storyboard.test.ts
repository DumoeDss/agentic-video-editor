// The still MV skill's storyboard script (skills/vocaloid-style-mv/scripts/storyboard.mjs): fill keeps the fields
// changed by hand; apply takes the lyric engine's allow / deny / denyMore and the pinned lines from the
// storyboard, keeps pins written into the film since (ave lyric pin), and survives being run again.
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

function setup() {
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'storyboard-')));
  const framings = { full: [0.03, 0.03, 0.94, 0.94], wide: [0.1, 0.1, 0.8, 0.8], sky: [0.04, 0.02, 0.56, 0.56], light: [0.4, 0.2, 0.5, 0.5], subject: [0.3, 0.3, 0.48, 0.48], close: [0.38, 0.4, 0.32, 0.32], town: [0.02, 0.5, 0.42, 0.42] };
  fs.writeFileSync(path.join(dir, 'scene.json'), JSON.stringify({ size: [2400, 1350], layers: [{ name: 'sky', file: 'sky.svg', depth: 0 }], palettes: [{ name: 'night', folder: '.', text: 'light' }], framings, subject: { x: 0.55, y: 0.7, top: 0.6, bottom: 0.9, width: 0.04 } }));
  fs.writeFileSync(path.join(dir, 'mv.lrc'), ['[00:03.00]first line', '[00:06.00]second line', '[00:15.00]third line', '[00:20.00]fourth line'].join('\n'));
  fs.writeFileSync(path.join(dir, 'film.json'), JSON.stringify({ schemaVersion: 1, canvas: { width: 1920, height: 1080, fps: 30 }, duration: 34, tracks: [{ id: 'music', type: 'audio', clips: [] }] }));
  const shots = [
    { from: 0, to: 2, part: 'intro' },
    { from: 2, to: 14, part: 'verse' },
    { from: 14, to: 28, part: 'chorus' },
    { from: 28, to: 30, part: 'outro' },
  ];
  fs.writeFileSync(path.join(dir, 'storyboard.json'), JSON.stringify({ film: 'film.json', scene: 'scene.json', lyrics: 'mv.lrc', title: 'T', artist: 'A', palettes: ['night'], text: 'motion', end: 30, lyricEngine: { denyMore: ['layout:quote'], lines: [{ text: 'second line', layout: 'center' }] }, shots }));
  return dir;
}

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

test('storyboard apply: allow / deny / denyMore and pinned lines from the storyboard; pins written into the film since are kept (in the storyboard too); apply twice = the same film', () => {
  const dir = setup();
  assert.equal(sb(dir, 'fill', 'storyboard.json').status, 0);
  let r = sb(dir, 'apply', 'storyboard.json', 'film.json');
  assert.equal(r.status, 0, r.stderr);
  const lyr = (f: any) => f.tracks.find((t: any) => t.id === 'lyrics').clips;
  let film = readJ(path.join(dir, 'film.json'));
  const clips = lyr(film);
  assert.ok(clips.length >= 2);
  for (const c of clips) {
    assert.deepEqual(c.allow, ['@readable'], 'the default allow list');
    assert.ok(c.deny.includes('@still-mv') && c.deny.includes('@flashes'));
    assert.equal(c.deny[c.deny.length - 1], 'layout:quote', 'denyMore goes after the defaults');
    assert.deepEqual(c.fx.glitch, 0);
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
});
