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

test('storyboard apply: a shot with "media" of its own (a picture, a video) shows it above the painted picture, below the rest; a missing file is named', () => {
  const dir = setup();
  fs.copyFileSync(path.resolve('examples/assets/photo-gradient.png'), path.join(dir, 'photo.png'));
  fs.copyFileSync(path.resolve('examples/assets/clip-480p24.mp4'), path.join(dir, 'street.mp4'));
  let r = sb(dir, 'fill', 'storyboard.json');
  assert.equal(r.status, 0, r.stderr);
  const s = readJ(path.join(dir, 'storyboard.json'));
  s.shots[1].media = 'photo.png';
  Object.assign(s.shots[2], { media: 'street.mp4', in: 1.5, speed: 0.5 });
  // hand-made shot groups in a project as long as the song (05-multi-scene.md)
  fs.writeFileSync(path.join(dir, 'scenes.json'), JSON.stringify({ schemaVersion: 1, canvas: { width: 1920, height: 1080, fps: 30 }, duration: 34, tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'c', type: 'color', color: '#335', start: 0, end: 34 }] }] }));
  s.shots[3].media = 'scenes.json';
  fs.writeFileSync(path.join(dir, 'storyboard.json'), JSON.stringify(s));
  r = sb(dir, 'apply', 'storyboard.json', 'film.json');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const f = readJ(path.join(dir, 'film.json'));
  assert.deepEqual(f.tracks.slice(0, 3).map((t: any) => t.id), ['scene', 'media', 'particles']);
  const [pic, vid] = f.tracks[1].clips;
  assert.deepEqual([pic.start, pic.end, pic.clips[0].type, pic.clips[0].src], [2, 14, 'image', 'photo.png']);
  assert.ok(Array.isArray(pic.scale), 'a picture pushes in slowly');
  assert.deepEqual([vid.start, vid.end, vid.clips[0].type, vid.clips[0].src, vid.clips[0].muted, vid.clips[0].in, vid.clips[0].speed], [14, 28, 'video', 'street.mp4', true, 1.5, 0.5]);
  assert.equal(vid.scale, undefined, 'a video is not pushed');
  const comp = f.tracks[1].clips[2];
  assert.deepEqual([comp.start, comp.clips[0].type, comp.clips[0].src, comp.clips[0].in, comp.clips[0].muted], [28, 'comp', 'scenes.json', 28, true], 'a project plays at the song\'s time');
  // a file that is not there
  s.shots[1].media = 'nope.png';
  fs.writeFileSync(path.join(dir, 'storyboard.json'), JSON.stringify(s));
  r = sb(dir, 'apply', 'storyboard.json', 'film.json');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /shot 2: "media" "nope\.png" — no such file/);
});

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
  assert.equal(s.shots[2].look, undefined, 'fill sets no look: the lyric look is the film\'s');
  assert.equal(s.shots[2].auto.look, undefined);
  assert.match(r.stdout, /wide\*/);
  assert.match(r.stdout, /changed by hand: fill keeps it; fill --force sets it again/);
  r = sb(dir, 'fill', 'storyboard.json', '--force');
  s = readJ(path.join(dir, 'storyboard.json'));
  assert.equal(s.shots[1].framing, 'subject', '--force: every field from the parts again');
});

test('storyboard: one style for the film — look, font roles, colours set once and inherited (by key); a second look for a part with "styleWhy"; repeats shown the same; old fill looks dropped, a hand look kept', () => {
  const dir = setup({
    look: 'gold',
    fontRoles: { display: 'shippori', serif: 'mincho', body: 'mincho_light' },
    colors: { accent: '#FFA552', ghostA: '#39C6E0', ghostB: '#C8373A' },
    parts: { chorus: { look: 'noir', styleWhy: 'the climb', fontRoles: { display: 'mincho_black' }, colors: { accent: '#FF5A3C' } } },
  });
  // an older storyboard: fill had set the calm / open looks (auto); one shot's look changed by hand
  const f = path.join(dir, 'storyboard.json');
  const s0 = readJ(f);
  s0.shots[1].look = 'ocean';
  s0.shots[1].auto = { look: 'ocean' };
  s0.shots[2].look = 'sumi';
  s0.shots[2].auto = { look: 'sunset' };
  fs.writeFileSync(f, JSON.stringify(s0));
  let r = sb(dir, 'fill', 'storyboard.json');
  assert.equal(r.status, 0, r.stderr);
  const s = readJ(f);
  assert.equal(s.shots[1].look, undefined, 'a look the old fill set goes');
  assert.equal(s.shots[2].look, 'sumi', 'a look changed by hand stays');
  assert.equal(s.shots[2].auto.look, undefined);
  // the table shows the look each shot gets
  assert.match(r.stdout, /verse\s+\S+\s+\S+\s+\S+\s+\S+\s+gold/);
  delete s.shots[2].look;
  fs.writeFileSync(f, JSON.stringify(s));
  r = sb(dir, 'apply', 'storyboard.json', 'film.json');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const clips = lyr(readJ(path.join(dir, 'film.json')));
  const verse = clips.find((c: any) => /· verse$/.test(c.label));
  const chorus = clips.find((c: any) => /· chorus$/.test(c.label));
  assert.ok(verse && chorus, 'each lyric clip is labelled with its storyboard shot and part');
  assert.match(verse.label, /^shot 2 · verse$/);
  assert.equal(verse.look, 'gold');
  assert.deepEqual(verse.fontRoles, { display: 'shippori', serif: 'mincho', body: 'mincho_light' });
  assert.deepEqual(verse.colors, { accent: '#FFA552', ghostA: '#39C6E0', ghostB: '#C8373A' });
  assert.equal(verse.repeats, 'same', 'a line sung again is shown as the first time (default)');
  assert.equal(chorus.look, 'noir', 'the part\'s second look');
  assert.deepEqual(chorus.fontRoles, { display: 'mincho_black', serif: 'mincho', body: 'mincho_light' }, 'font roles merge by key');
  assert.deepEqual(chorus.colors, { accent: '#FF5A3C', ghostA: '#39C6E0', ghostB: '#C8373A' }, 'colours merge by key');
  assert.equal(chorus.styleWhy, undefined, 'styleWhy stays in the storyboard');
  // "repeats": "engine" draws a line sung again anew
  const s2 = readJ(f);
  s2.lyricEngine.repeats = 'engine';
  fs.writeFileSync(f, JSON.stringify(s2));
  assert.equal(sb(dir, 'apply', 'storyboard.json', 'film.json').status, 0);
  assert.ok(lyr(readJ(path.join(dir, 'film.json'))).every((c: any) => c.repeats === 'engine'));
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

test('storyboard apply: part sets ("sets") for the film, a part, a shot — merged by key; the old name "parts" for them is read too', () => {
  const dir = setup({ sets: { horror: false }, parts: { extra: false, verse: { sets: { kinetic: false } }, chorus: { parts: { extra2: false } } }, lines: [] });
  const s0 = readJ(path.join(dir, 'storyboard.json'));
  s0.shots[2].engine = { sets: { horror: true } };
  fs.writeFileSync(path.join(dir, 'storyboard.json'), JSON.stringify(s0));
  assert.equal(sb(dir, 'fill', 'storyboard.json').status, 0);
  const r = sb(dir, 'apply', 'storyboard.json', 'film.json');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /"lyricEngine\.parts\.extra": false: read as the set switch "lyricEngine\.sets\.extra"/);
  const clips = lyr(readJ(path.join(dir, 'film.json')));
  const verse = clips.find((c: any) => c.start < 5);
  const chorus = clips.find((c: any) => c.start > 12);
  assert.deepEqual(verse.sets, { extra: false, horror: false, kinetic: false });
  assert.deepEqual(chorus.sets, { extra: false, horror: true, extra2: false }, 'the part\'s old-named switch and the shot\'s own');
  assert.equal(verse.parts, undefined, 'the clip gets "sets", never the old name');
  // no direction: no "sets" in the clip (every set is on: ave's default)
  const plain = setup({ lines: [] });
  assert.equal(sb(plain, 'fill', 'storyboard.json').status, 0);
  assert.equal(sb(plain, 'apply', 'storyboard.json', 'film.json').status, 0);
  for (const c of lyr(readJ(path.join(plain, 'film.json')))) assert.equal(c.sets, undefined);
  // a set that does not exist: named, nothing written
  const bad = setup({ sets: { extra3: true }, lines: [] });
  assert.equal(sb(bad, 'fill', 'storyboard.json').status, 0);
  const rb = sb(bad, 'apply', 'storyboard.json', 'film.json');
  assert.notEqual(rb.status, 0);
  assert.match(rb.stderr, /lyricEngine\.sets\.extra3: not a set \(the sets: extra, extra2, wa, typo, kinetic, horror\)/);
});

test('storyboard apply --no-import-pins: the pins of a film.json copied from another project stay out (the flag before or after the files)', () => {
  const dir = setup({ lines: [] });
  assert.equal(sb(dir, 'fill', 'storyboard.json').status, 0);
  assert.equal(sb(dir, 'apply', 'storyboard.json', 'film.json').status, 0);
  const film = readJ(path.join(dir, 'film.json'));
  lyr(film)[0].lines = [{ text: 'first line', enter: 'blur' }];
  fs.writeFileSync(path.join(dir, 'film.json'), JSON.stringify(film));
  const r = sb(dir, 'apply', '--no-import-pins', 'storyboard.json', 'film.json');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  // the film's pin is dropped: said, with the entry to paste into the storyboard
  assert.match(r.stdout, /WARNING: 1 pinned line of film\.json is not in storyboard\.json and is dropped now \(--no-import-pins\)/);
  assert.deepEqual(readJ(path.join(dir, 'storyboard.json')).lyricEngine.lines, []);
  assert.deepEqual(lyr(readJ(path.join(dir, 'film.json'))).flatMap((c: any) => c.lines ?? []), []);
});

test('storyboard apply: the last line stays until it is sung — the end mark of the lyrics, else the music\'s end (at most 8 s)', () => {
  const dir = setup({ lines: [] });
  assert.equal(sb(dir, 'fill', 'storyboard.json').status, 0);
  assert.equal(sb(dir, 'apply', 'storyboard.json', 'film.json').status, 0);
  const lastClip = (d: string) => lyr(readJ(path.join(d, 'film.json'))).at(-1);
  // "fourth line" at 0:20, the music ends at 0:30: held until 0:28 (8 s)
  assert.equal(lastClip(dir).lastLineEnd, 28);
  // the engine shows a line at most max(3.6 s, 0.5 s a character + 1.2 s): "fourth line" until 0:26.0 (its own guess: 0:22.3)
  assert.ok(lastClip(dir).end > 25.5, `the clip runs until the line goes (${lastClip(dir).end})`);
  for (const c of lyr(readJ(path.join(dir, 'film.json'))).slice(0, -1)) assert.equal(c.lastLineEnd, undefined, 'only the clip with the last line');
  // an end mark after the last line
  fs.appendFileSync(path.join(dir, 'mv.lrc'), '\n[00:24.50]-\n');
  assert.equal(sb(dir, 'apply', 'storyboard.json', 'film.json').status, 0);
  assert.equal(lastClip(dir).lastLineEnd, 24.5);
});

test('storyboard apply: last, what the storyboard names that the engine never draws ("random picks"); a part left with no layout fails the apply', () => {
  const dir = setup({ sets: { extra2: false }, parts: { verse: { allow: ['layout:xdSlowSpread'] }, chorus: { allow: ['layout:xdSlowSpread', 'layout:huge'] } }, lines: [] });
  assert.equal(sb(dir, 'fill', 'storyboard.json').status, 0);
  const r = sb(dir, 'apply', 'storyboard.json', 'film.json');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const tail = r.stdout.slice(r.stdout.indexOf('random picks —'));
  assert.match(tail, /^random picks — what the storyboard names that the lyric engine never draws \(1 error, 2 warnings\):/);
  assert.match(tail, /\n {2}ERROR lyric-1 \(verse, 0:02\.8\) allow: no layout is left for random picks: the engine would draw "center" for every shot — "allow" names xdSlowSpread \(its part set 追加分2 \(extra2\) is off/);
  // the same id kept out for the same reason in two clips: said once, by part of the song
  assert.match(tail, /\n {2}2 clips \(verse ×1, chorus ×1: lyric-1, lyric-2\): "layout:xdSlowSpread" is never drawn at random here/);
  // the chorus keeps "huge", which takes lines of up to 8 characters: the longer lines are drawn with "center"
  assert.match(tail, /\n {2}lyric-2 \(chorus, 0:14\.8\) allow: 2 shots are drawn with "center" — line #3 \(shot 1, 9 characters\), line #4 \(shot 1, 10 characters\): none of the layouts random picks may use here takes lines that long \(huge: up to 8\)/);
  assert.match(tail, /fix the storyboard \("sets", "allow", "deny", "moods"\) and apply again/);
  // switched on again: nothing to say
  const s = readJ(path.join(dir, 'storyboard.json'));
  delete s.lyricEngine.sets;
  fs.writeFileSync(path.join(dir, 'storyboard.json'), JSON.stringify(s));
  const ok = sb(dir, 'apply', 'storyboard.json', 'film.json');
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /random picks: every part the storyboard names can be drawn/);
});

test('storyboard apply: "allow" merges category by category — a part that names layouts keeps the film\'s entrances; "allowReplace" replaces all', { skip: !fs.existsSync(path.resolve('ave.mjs')) && 'no ave' }, () => {
  const dir = setup({ allow: ['enter:blur', 'exit:blur', 'layout:center', '@readable'], parts: { chorus: { allow: ['layout:huge'] }, verse: { allow: ['layout:poster'], allowReplace: true } }, lines: [] });
  assert.equal(sb(dir, 'fill', 'storyboard.json').status, 0);
  const r = sb(dir, 'apply', 'storyboard.json', 'film.json');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const clips = lyr(readJ(path.join(dir, 'film.json')));
  const verse = clips.find((c: any) => c.start < 5);
  const chorus = clips.find((c: any) => c.start > 12);
  // the chorus: its layouts; the film's entrances, exits and the rest of @readable stay
  assert.deepEqual(chorus.allow.filter((x: string) => x.startsWith('layout')), ['layout:huge']);
  assert.ok(chorus.allow.includes('enter:blur') && chorus.allow.includes('exit:blur'), chorus.allow.join(' '));
  assert.ok(chorus.allow.includes('enter:@readable') && chorus.allow.includes('hold:@readable'), 'a list of several categories keeps its other categories');
  assert.ok(!chorus.allow.includes('layout:center') && !chorus.allow.includes('@readable'), 'the film\'s layouts are replaced');
  // "allowReplace": only the part's own
  assert.deepEqual(verse.allow, ['layout:poster']);
});

test('storyboard: --no-import-pins names the film\'s pins it drops, ready to paste; pins prints them and --merge writes them into the storyboard', () => {
  const dir = setup({ lines: [] });
  assert.equal(sb(dir, 'fill', 'storyboard.json').status, 0);
  assert.equal(sb(dir, 'apply', 'storyboard.json', 'film.json').status, 0);
  const film = readJ(path.join(dir, 'film.json'));
  lyr(film)[0].lines = [{ text: 'first line', enter: 'blur' }];
  fs.writeFileSync(path.join(dir, 'film.json'), JSON.stringify(film));
  // pins: printed, then merged
  const printed = sb(dir, 'pins', 'film.json');
  assert.deepEqual(JSON.parse(printed.stdout), [{ text: 'first line', enter: 'blur' }]);
  const r = sb(dir, 'apply', 'storyboard.json', 'film.json', '--no-import-pins');
  assert.match(r.stdout, /WARNING: 1 pinned line of film\.json is not in storyboard\.json and is dropped now \(--no-import-pins\)\. To keep it, add to "lyricEngine\.lines" of storyboard\.json:\n {2}\{"text":"first line","enter":"blur"\},/);
  lyr(film)[0].lines = [{ text: 'first line', enter: 'blur' }];
  fs.writeFileSync(path.join(dir, 'film.json'), JSON.stringify(film));
  const m = sb(dir, 'pins', 'film.json', '--merge', 'storyboard.json');
  assert.match(m.stdout, /1 pinned line added, 0 replaced/);
  assert.deepEqual(readJ(path.join(dir, 'storyboard.json')).lyricEngine.lines, [{ text: 'first line', enter: 'blur' }]);
  assert.equal(sb(dir, 'apply', 'storyboard.json', 'film.json', '--no-import-pins').stdout.includes('WARNING'), false);
});

test('storyboard apply: a daylight palette has no stars — its own particles (a few motes, none in calm parts) and the engine\'s star parts off', () => {
  const dir = setup({ lines: [] });
  const scene = readJ(path.join(dir, 'scene.json'));
  scene.palettes = [{ name: 'dawn', folder: '.', text: 'light', day: true, particles: { open: { kind: 'dust', count: 28, color: '#fff3e2', particleSize: 2 }, calm: null } }];
  scene.quiet = { dawn: scene.quiet.night };
  fs.writeFileSync(path.join(dir, 'scene.json'), JSON.stringify(scene));
  const s = readJ(path.join(dir, 'storyboard.json'));
  s.palettes = ['dawn'];
  fs.writeFileSync(path.join(dir, 'storyboard.json'), JSON.stringify(s));
  assert.equal(sb(dir, 'fill', 'storyboard.json').status, 0);
  assert.equal(sb(dir, 'apply', 'storyboard.json', 'film.json').status, 0);
  const f = readJ(path.join(dir, 'film.json'));
  const parts = f.tracks.find((t: any) => t.id === 'particles').clips;
  assert.ok(parts.length >= 1);
  for (const c of parts) assert.equal(c.kind, 'dust', 'no sparkles in daylight');
  const sbf = readJ(path.join(dir, 'storyboard.json'));
  const calm = sbf.shots.filter((x: any) => x.particles === 'calm').length;
  assert.equal(parts.length, sbf.shots.filter((x: any) => x.particles === 'open').length, `none in the calm parts (${calm})`);
  for (const c of lyr(f)) assert.ok(c.deny?.includes('@stars'), 'the engine\'s stars off');
});

test('storyboard check: "one film" is a FAIL with what ave said when ave lyric fonts gives no answer (never a pass by silence, never a hint to set AVE_CMD)', { skip: !fs.existsSync(path.resolve('ave.mjs')) && 'no ave', timeout: 600000 }, () => {
  const dir = setup({ lines: [] });
  // a picture and a song for the film
  fs.writeFileSync(path.join(dir, 'sky.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1350"><rect width="2400" height="1350" fill="#203050"/><rect x="0" y="900" width="2400" height="450" fill="#101820"/></svg>');
  fs.mkdirSync(path.join(dir, 'media'));
  const ff = spawnSync(process.env.AVE_FFMPEG || 'ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '34', path.join(dir, 'media', 'song.mp3')], { windowsHide: true });
  assert.equal(ff.status, 0, String(ff.stderr));
  // a beat grid (the choruses pulse on the downbeats)
  const fj = path.join(dir, 'film.json');
  fs.writeFileSync(fj, JSON.stringify({ ...readJ(fj), bpm: 120 }));
  assert.equal(sb(dir, 'fill', 'storyboard.json').status, 0);
  const a = sb(dir, 'apply', 'storyboard.json', 'film.json');
  assert.equal(a.status, 0, a.stderr + a.stdout);
  // ave, except "lyric fonts", which fails the way it did when another ave version rewrote the engine's entry
  const wrapper = path.join(dir, 'ave-wrapper.mjs');
  fs.writeFileSync(
    wrapper,
    `import { spawnSync } from 'node:child_process';\n` +
      `const a = process.argv.slice(2);\n` +
      `if (a[0] === 'lyric' && a[1] === 'fonts') { process.stderr.write('error: TypeError: (intermediate value).fonts is not a function' + String.fromCharCode(10)); process.exit(3); }\n` +
      `const r = spawnSync(process.execPath, [${JSON.stringify(path.resolve('ave.mjs'))}, ...a], { stdio: 'inherit' });\n` +
      `process.exit(r.status ?? 1);\n`,
  );
  const r = spawnSync(process.execPath, [SCRIPT, 'check', 'film.json', '--storyboard', 'storyboard.json', '--no-words'], { cwd: dir, encoding: 'utf8', windowsHide: true, env: { ...process.env, AVE_CMD: `${process.execPath} ${wrapper}` } });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FAIL {2}one film: one type voice, one look, one set of colours: could not be measured: ave lyric fonts film\.json exited with 3: error: TypeError: \(intermediate value\)\.fonts is not a function/, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /gave no answer|set AVE_CMD/);
});
