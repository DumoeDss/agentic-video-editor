// Lyric motion clips: the lyric syntax checks (line numbers), rewriting a line's time, the clip schema,
// the engine's project fields, and — when a local copy of the engine is found — the loader's checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { base, check } from './helpers.ts';
import { checkLyrics, cleanLyrics, fmtStamp, setLineTime, skippedNote } from '../src/core/lyrics.ts';
import { aspectFor, engineProject } from '../src/server/lyric-clips.ts';
import { locateEngine, readToolConfig, ENGINE_ENV } from '../src/server/lyric-engine.ts';
import { familiesOf } from '../src/server/system-fonts.ts';
import { loadProject } from '../src/server/project-loader.ts';
import { TOOL_ROOT, cacheSubdir } from '../src/server/paths.ts';

const LYR = ['# comment', '[ti:Night]', '[00:00.60]first/line', '[00:03.40]*one* word', '', 'no stamp here', '[00:08.00]a hit!', '[00:10.00]note|small'].join('\n');

test('checkLyrics: lines, times, markup removed, rows are line numbers', () => {
  const r = checkLyrics(LYR);
  assert.deepEqual(r.issues, []);
  assert.equal(r.meta.ti, 'Night');
  assert.deepEqual(
    r.lines.map((l) => [l.row, l.text, l.times]),
    [
      [3, 'first line', [0.6]],
      [4, 'one word', [3.4]],
      [6, 'no stamp here', []],
      [7, 'a hit', [8]],
      [8, 'note', [10]],
    ],
  );
});

test('checkLyrics: errors and warnings carry the line number', () => {
  const r = checkLyrics(['[00:01.00]ok', '[01:2x.00]bad stamp', '[00:05.00]an *open emphasis', '[00:03.00]earlier', '[00:06.00]', '[Chorus]', 'two <00:07.10>times', '[offset:+200]'].join('\n'));
  const by = (row: number) => r.issues.filter((i) => i.row === row).map((i) => `${i.severity}:${i.message.slice(0, 30)}`);
  assert.match(by(2)[0], /^error:malformed time stamp/);
  assert.match(by(3)[0], /^error:unclosed emphasis/);
  assert.match(by(4)[0], /^warning:time \[00:03.00\] is earlier/);
  // a bare time stamp is not a problem: left out (one note), like the engine does
  assert.deepEqual(by(5), []);
  assert.deepEqual(r.skipped.map((x) => [x.row, x.kind]), [[5, 'empty']]);
  assert.match(by(6)[0], /^warning:"\[Chorus\]" is not a time/);
  assert.match(by(7)[0], /^warning:"<00:07.10>" in the middle/);
  assert.match(by(8)[0], /^warning:"\[offset:…\]" is not applied/);
  assert.match(checkLyrics('# only a comment\n\n').issues[0].message, /no lyric lines/);
  // interludes are lines without text
  const i = checkLyrics('[00:01.00]a\n[00:04.00][interlude 8]\n[00:12.00]b');
  assert.deepEqual(i.issues, []);
  assert.equal(i.lines[1].interlude, true);
});

// the shape of music players' LRC files (NetEase Cloud Music): JSON credit lines first, three-digit
// fractions, bare time stamps marking the end of a line (some earlier than the line before), credits
// with a time stamp, header tags the engine does not read. Sample text written for this test.
const PLAYER_LRC = [
  '{"t":0,"c":[{"tx":"作词: "},{"tx":"A","li":"http://example.invalid/a.jpg","or":"orpheus://nm/artist/home?id=1"}]}',
  '{"t":322,"c":[{"tx":"作曲: "},{"tx":"B"}]}',
  '[length:03:21]',
  '[00:00.000] 作曲 : B',
  '[00:00.966]朝の光が窓に落ちる',
  '[00:03.516]まだ眠い街を歩いて',
  '[00:07.049]青い空へ手を伸ばした',
  '[00:06.565]',
  '[00:11.066]Morning comes again',
  '[00:10.900]',
  '',
].join('\r\n');

test('player LRC files: JSON / credit / tag lines and bare time stamps are left out, 3-digit fractions read, no problems reported', () => {
  const r = checkLyrics(PLAYER_LRC);
  assert.deepEqual(r.issues, []);
  assert.deepEqual(r.lines.map((l) => [l.row, l.text, l.times]), [
    [5, '朝の光が窓に落ちる', [0.966]],
    [6, 'まだ眠い街を歩いて', [3.516]],
    [7, '青い空へ手を伸ばした', [7.049]],
    [9, 'Morning comes again', [11.066]],
  ]);
  assert.deepEqual(r.skipped.map((x) => [x.row, x.kind]), [[1, 'json'], [2, 'json'], [3, 'tag'], [4, 'credit'], [8, 'empty'], [10, 'empty']]);
  assert.equal(
    skippedNote(r.skipped),
    'left out, not lyrics: 2 JSON lines (lines 1–2); 1 credit line (line 4); 1 header tag the engine does not read (line 3); 2 bare time stamps (lines 8, 10) — ' +
      'JSON lines are the credits of music players’ LRC files; the engine ignores time stamps without text (an instrumental part is written [interlude 8])',
  );
  // the engine's text: those lines become comments, every line keeps its number and its line ending
  const c = cleanLyrics(PLAYER_LRC);
  const rows = c.text.split('\r\n');
  assert.equal(rows.length, PLAYER_LRC.split('\r\n').length);
  assert.deepEqual(rows.slice(0, 5), ['#', '#', '#', '#', '[00:00.966]朝の光が窓に落ちる']);
  assert.equal(rows[7], '[00:06.565]');
  // text without such lines: the very same string (old projects give the engine exactly what they did)
  for (const t of [LYR, '[00:01.00]a\n[00:02.00]b', '{not json} is a lyric']) assert.equal(cleanLyrics(t).text, t);
  assert.deepEqual(checkLyrics('{not json} is a lyric').skipped, []);
});

test('end marks: a time stamp with only "-", "…" or "♪" is not a lyric (the engine would show the sign); words with a dash are', () => {
  const t = ['[00:01.00]one line', '[00:04.00]-', '[00:05.00]♪', '[00:06.00]…', '[00:07.00]A-ha', '[00:08.00]2', '[00:09.00]*-*'].join('\n');
  const r = checkLyrics(t);
  assert.deepEqual(r.lines.map((l) => l.text), ['one line', 'A-ha', '2']);
  assert.deepEqual(r.skipped.map((x) => [x.row, x.kind]), [[2, 'mark'], [3, 'mark'], [4, 'mark'], [7, 'mark']]);
  assert.match(skippedNote(r.skipped), /4 end marks \("-", "♪" …\) \(lines 2–4, 7\)/);
  assert.deepEqual(cleanLyrics(t).text.split('\n'), ['[00:01.00]one line', '#', '#', '#', '[00:07.00]A-ha', '[00:08.00]2', '#']);
});

test('setLineTime: rewrites only that stamp (the k-th of a row), keeps the rest and the line endings', () => {
  assert.equal(fmtStamp(64.999), '[01:05.00]');
  assert.equal(fmtStamp(3.4), '[00:03.40]');
  const t = '[00:01.00]a\r\n  [00:02.00][00:20.00]b|n\r\nc';
  assert.equal(setLineTime(t, 2, 2.5), '[00:01.00]a\r\n  [00:02.50][00:20.00]b|n\r\nc');
  assert.equal(setLineTime(t, 2, 21, 1), '[00:01.00]a\r\n  [00:02.00][00:21.00]b|n\r\nc');
  assert.equal(setLineTime(t, 3, 30), '[00:01.00]a\r\n  [00:02.00][00:20.00]b|n\r\n[00:30.00]c');
  assert.equal(setLineTime('x', 5, 1), 'x');
});

test('schema: lyricMotion fields, "look" (not "style"), strict sub-objects, did-you-mean', () => {
  const ok = check(base([{ type: 'lyricMotion', start: 0, duration: 5, lyrics: '[00:01.00]a', look: 'noir', seed: 3, mode: 'full', aspect: 'auto', lang: 'ja', fx: { motion: 0.5, koma: 8 }, parts: { horror: true }, colors: { fg: '#fff' } }]));
  assert.deepEqual(ok.errors, []);
  assert.ok(ok.project);
  const bad = check(base([{ type: 'lyricMotion', start: 0, duration: 5, lyrics: 'x', mode: 'transparent', fx: { motoin: 0.5, chroma: 2 }, lookk: 'noir' }]));
  const msgs = bad.errors.map((e) => `${e.path}: ${e.message}`).join('\n');
  assert.match(msgs, /mode: expected one of "layer", "full"/);
  assert.match(msgs, /fx\.motoin: unknown field "motoin" \(did you mean "motion"\?\)/);
  assert.match(msgs, /fx\.chroma: must be <= 1/);
  assert.match(msgs, /lookk: unknown field "lookk" \(did you mean "look"\?\)/);
  // a resolved clip without the loader (no engine): no media needs, nothing drawn
  const clip = ok.project!.tracks[0].clips[0];
  assert.equal(clip.asset, undefined);
});

test('aspectFor and engineProject', () => {
  assert.deepEqual(aspectFor(1920, 1080), { aspect: '16:9', exact: true });
  assert.deepEqual(aspectFor(1080, 1920), { aspect: '9:16', exact: true });
  assert.deepEqual(aspectFor(1440, 1800), { aspect: '4:5', exact: true });
  assert.equal(aspectFor(1000, 900).exact, false);
  const p = engineProject({ look: 'paper', seed: 9, typeset: true, parts: { extra2: true }, fx: { koma: 0 }, timing: { start: 1 }, colors: { accent: '#f00' }, fontRoles: { display: 'round' } }, 30, '16:9');
  assert.equal(p.style, 'paper');
  assert.equal(p.seed, 9);
  assert.equal(p.extra2, true);
  assert.deepEqual(p.fx, { koma: 0, onTwos: false });
  assert.deepEqual(p.timing, { snap: false, offset: 1 });
  assert.deepEqual(p.colors, { enabled: false, bg: undefined, fg: undefined, sub: undefined, accentOn: true, accent: '#f00', ghostA: undefined, ghostB: undefined });
  assert.deepEqual(p.fonts, { display: 'round' });
  assert.equal(p.fps, 30);
});

test('font family names from a font file (name table)', () => {
  const win = process.env.WINDIR ?? 'C:\\Windows';
  const f = path.join(win, 'Fonts', 'arial.ttf');
  if (!fs.existsSync(f)) return;
  assert.ok(familiesOf(f).includes('Arial'));
});

// ---------------------------------------------------------------- with the engine (skipped without it)
const { engine } = locateEngine();
const tmpDir = () => {
  const d = path.join(cacheSubdir('tmp'), `lyric-test-${process.pid}`);
  fs.mkdirSync(d, { recursive: true });
  return d;
};
const write = (dir: string, name: string, project: unknown) => {
  const f = path.join(dir, name);
  fs.writeFileSync(f, JSON.stringify(project));
  return f;
};

test('loader: engine missing → an error that says how to point to it', async () => {
  const dir = tmpDir();
  const f = write(dir, 'missing.json', base([{ type: 'lyricMotion', id: 'l', start: 0, duration: 3, lyrics: '[00:00.50]a' }]));
  const before = process.env[ENGINE_ENV];
  process.env[ENGINE_ENV] = path.join(dir, 'no-such-engine');
  try {
    const r = await loadProject(f);
    assert.equal(r.ok, false);
    const e = r.issues.find((i) => i.severity === 'error')!;
    assert.equal(e.path, 'tracks[0].clips[0].type');
    assert.match(e.message, /need a local copy of the JIZURA text-motion engine, which is not part of this tool/);
    assert.match(e.message, /AVE_LYRIC_ENGINE=<folder>/);
    assert.match(e.message, /ave\.config\.json/);
  } finally {
    if (before === undefined) delete process.env[ENGINE_ENV];
    else process.env[ENGINE_ENV] = before;
  }
});

test('loader: unknown look lists the engine styles with a suggestion; lyrics file and line errors', { skip: !engine && 'no local JIZURA engine found' }, async () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'song.lrc'), '[00:00.50]first\n[00:02.00]an *open\n');
  const f = write(
    dir,
    'bad.json',
    base([
      { type: 'lyricMotion', id: 'a', start: 0, duration: 3, lyrics: '[00:00.50]a', look: 'noire' },
      { type: 'lyricMotion', id: 'b', start: 0, duration: 3, lyricsFile: 'song.lrc' },
      { type: 'lyricMotion', id: 'c', start: 0, duration: 3, lyricsFile: 'sogn.lrc' },
      { type: 'lyricMotion', id: 'd', start: 0, duration: 3, lyrics: 'x', lyricsFile: 'song.lrc' },
      { type: 'lyricMotion', id: 'e', start: 0, duration: 3 },
    ]),
  );
  const r = await loadProject(f);
  const at = (p: string) => r.issues.filter((i) => i.path === p && i.severity === 'error').map((i) => i.message);
  assert.match(at('tracks[0].clips[0].look')[0], /unknown look \(engine style\) "noire" \(did you mean "noir"\?\); the engine \(JIZURA [\d.]+\) has: noir \(/);
  assert.match(at('tracks[0].clips[1].lyricsFile')[0], /^song\.lrc line 2: unclosed emphasis/);
  assert.match(at('tracks[0].clips[2].lyricsFile')[0], /lyrics file not found: .*sogn\.lrc; did you mean "song\.lrc"\?/);
  assert.match(at('tracks[0].clips[3].lyricsFile')[0], /either "lyrics" .* or "lyricsFile" .* not both/);
  assert.match(at('tracks[0].clips[4]')[0], /"lyrics" .* or "lyricsFile" .* is required/);
});

test('loader: a valid clip gets the engine module (CPU only), its parameters and line times; fonts are checked', { skip: !engine && 'no local JIZURA engine found' }, async () => {
  const dir = tmpDir();
  const f = write(dir, 'ok.json', base([{ type: 'lyricMotion', id: 'l', start: 1, duration: 4, offset: 0.5, lyrics: '[00:00.60]first\n[00:02.00]second\n[00:09.00]too late', look: 'noir', typeset: true }]));
  const r = await loadProject(f);
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  const c = r.project!.tracks[0].clips[0];
  const a = r.project!.assets[c.asset!];
  assert.equal(a.kind, 'module');
  assert.equal(a.cpu, true);
  assert.ok(a.exports!.includes('render') && a.exports!.includes('canvas2d'));
  assert.equal(c.props.params.lyrics.split('\n').length, 3);
  assert.equal(c.props.params.project.style, 'noir');
  assert.equal(c.props.params.transparent, true);
  assert.equal(c.props.params.offset, 0.5);
  // line times in clip time: stamp - offset (typeset shows lines 0.2 s early)
  const lines = c.props.lyricInfo.lines;
  assert.deepEqual(lines.map((l: any) => [l.row, l.stamp]), [[1, 0.6], [2, 2], [3, 9]]);
  assert.ok(Math.abs(lines[0].start - (0.6 - 0.2 - 0.5)) < 1e-9);
  assert.match(r.issues.find((i) => i.path === 'tracks[0].clips[0].lyrics')!.message, /line 3 \("too late"\) starts after the clip ends/);
  assert.equal(r.project!.lyricEngine!.styles[0].key, 'noir');
  // projects without lyric clips: no engine work at all
  const plain = await loadProject(write(dir, 'plain.json', base([{ type: 'color', start: 0, duration: 1, color: '#000' }])));
  assert.equal(plain.project!.lyricEngine, undefined);
});

test('loader: beatSync follows the beat map (every beat where it is) in lyric time; without one, the fixed grid; with neither, an error', { skip: !engine && 'no local JIZURA engine found' }, async () => {
  const dir = tmpDir();
  const clip = { type: 'lyricMotion', id: 'l', start: 2, duration: 3, offset: 2, lyrics: '[00:02.50]first\n[00:04.00]second', beatSync: true };
  // a tempo that moves: the gaps grow from 0.5 to 0.62 s
  const map = [0.3, 0.8, 1.31, 1.83, 2.36, 2.9, 3.45, 4.01, 4.58, 5.16, 5.75, 6.35, 6.97];
  const r = await loadProject(write(dir, 'map.json', { ...base([clip]), beats: map, bpm: 120, beatOffset: 0.3 }));
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  const beats = r.project!.tracks[0].clips[0].props.params.beats;
  // from the beat before the clip (1.83) to the beat after it ends (5.16); lyric time = film time here (offset = start)
  assert.deepEqual(beats, [1.83, 2.36, 2.9, 3.45, 4.01, 4.58, 5.16]);
  const g = await loadProject(write(dir, 'grid.json', { ...base([clip]), bpm: 120, beatOffset: 0.3 }));
  assert.deepEqual(g.project!.tracks[0].clips[0].props.params.beats.slice(0, 3), [1.8, 2.3, 2.8], 'the fixed grid as before');
  const none = await loadProject(write(dir, 'none.json', base([clip])));
  assert.match(none.issues.find((i) => i.path === 'tracks[0].clips[0].beatSync')!.message, /beat map "beats" \(ave beats <song> --project/);
});

test('loader: an LRC file of a music player — the engine gets no credit / JSON lines, lines in time order, one note for what was left out', { skip: !engine && 'no local JIZURA engine found' }, async () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'player.lrc'), PLAYER_LRC);
  const f = write(dir, 'player.json', base([{ type: 'lyricMotion', id: 'l', start: 0, duration: 14, lyricsFile: 'player.lrc' }]));
  const r = await loadProject(f);
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  assert.deepEqual(r.issues.filter((i) => i.path.startsWith('tracks[0].clips[0].lyrics')), []);
  const c = r.project!.tracks[0].clips[0];
  assert.deepEqual(c.props.lyricInfo.lines.map((l: any) => [l.row, l.text, l.stamp]), [
    [5, '朝の光が窓に落ちる', 0.966],
    [6, 'まだ眠い街を歩いて', 3.516],
    [7, '青い空へ手を伸ばした', 7.049],
    [9, 'Morning comes again', 11.066],
  ]);
  assert.ok(!/"t":|作词|作曲|length/.test(c.props.params.lyrics), c.props.params.lyrics);
  assert.deepEqual(r.project!.notes!.map((n) => n.path), ['tracks[0].clips[0].lyricsFile']);
  assert.match(r.project!.notes![0].message, /^player\.lrc left out, not lyrics: 2 JSON lines \(lines 1–2\); 1 credit line \(line 4\)/);
  // validate prints it as a note (exit 0, nothing on stdout but "ok")
  const v = spawnSync(process.execPath, ['ave.mjs', 'validate', f, '--no-audio-check'], { encoding: 'utf8', windowsHide: true });
  assert.equal(v.status, 0, v.stderr);
  assert.match(v.stderr, /^note: tracks\[0\]\.clips\[0\]\.lyricsFile: player\.lrc left out, not lyrics:/m);
  // no warning or error about the lyrics (a font warning of the style may come: not about the text)
  assert.doesNotMatch(v.stderr, /player\.lrc line|(warning|error): tracks\[0\]\.clips\[0\]\.lyrics/);
});

test('tool config: lyricEngine path relative to the file; problems reported', () => {
  const dir = tmpDir();
  const cf = path.join(dir, 'cfg.json');
  fs.writeFileSync(cf, '{ // comment\n "lyricEngine": "../JIZURA-copy" }');
  const before = process.env.AVE_CONFIG;
  process.env.AVE_CONFIG = cf;
  try {
    const c = readToolConfig();
    assert.equal(c.lyricEngine, path.resolve(dir, '../JIZURA-copy'));
    fs.writeFileSync(cf, '{ "lyricEngine": 5 }');
    assert.match(readToolConfig().problems[0], /"lyricEngine" must be a folder path/);
  } finally {
    if (before === undefined) delete process.env.AVE_CONFIG;
    else process.env.AVE_CONFIG = before;
  }
  assert.ok(TOOL_ROOT);
});
