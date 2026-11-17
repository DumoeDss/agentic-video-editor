// One style for a film: the fonts the lyric engine really draws (`ave lyric fonts`: the page's font probe, read as
// families — a Latin-only face draws Japanese with the next one, HUD text apart), a clip's "fontRoles" kept by the
// parts that are not in @own-fonts, and "repeats": "same" (a line sung again shown as the first time, across clips,
// without "unify").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TMP_DIR } from '../src/server/paths.ts';
import { locateEngine } from '../src/server/lyric-engine.ts';
import { countedFamilies, familiesOf, parseCanvasFont } from '../src/server/lyric-fonts.ts';
import { DENY_LISTS } from '../src/core/lyric-deny-lists.ts';

const skip = !locateEngine().engine && 'no local JIZURA engine found';
const dir = () => (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'style-')));
const ave = (...a: string[]) => spawnSync(process.execPath, [path.resolve('ave.mjs'), ...a], { encoding: 'utf8', windowsHide: true });

test('canvas fonts read as families: weight, the first family; a Latin-only face draws Japanese with the next; HUD text apart', () => {
  assert.deepEqual(parseCanvasFont('800 97.45px "Kaisei Tokumin", "Noto Serif JP", serif'), { weight: 800, families: ['Kaisei Tokumin', 'Noto Serif JP', 'serif'] });
  assert.deepEqual(parseCanvasFont('bold 12px Meiryo'), { weight: 700, families: ['Meiryo'] });
  const mono = '500 16px "IBM Plex Mono", "IBM Plex Sans JP", "Noto Sans JP", sans-serif';
  const fr = (fonts: any[]) => ({ t: 1, cut: { line: 0, text: 'あいう', layout: 'type' }, fonts });
  // HUD: the mono face, none of the lyric's characters (digits, "No.", 字 of a count label) — not counted
  let u = familiesOf(fr([{ font: mono, n: 6, lyric: 0, latin: 5, size: 6, a: 1, chars: 'No.10字' }]));
  assert.deepEqual(u.map((x) => [x.family, x.hud]), [['IBM Plex Mono', true], ['IBM Plex Sans JP', true]]);
  assert.equal(countedFamilies(u).length, 0);
  // the lyric itself in the mono face: Japanese drawn with IBM Plex Sans JP — counted
  u = familiesOf(fr([{ font: mono, n: 3, lyric: 3, latin: 0, size: 40, a: 1, chars: 'あいう' }]));
  assert.deepEqual(countedFamilies(u).map((x) => [x.family, x.lyric]), [['IBM Plex Sans JP', 3]]);
  // two weights of one family are one family
  u = familiesOf(fr([{ font: '300 20px "Noto Serif JP", serif', n: 3, lyric: 3, latin: 0, size: 20, a: 1, chars: 'あいう' }, { font: '500 9px "Noto Serif JP", serif', n: 4, lyric: 0, latin: 4, size: 9, a: 1, chars: 'No.1' }]));
  assert.deepEqual(u.map((x) => [x.family, x.weights, x.lyric, x.other]), [['Noto Serif JP', [300, 500], 3, 4]]);
});

/** a picture (a dark colour) and one or more lyric clips over it */
function project(d: string, lyrics: string, clips: Array<Record<string, unknown>>, dur: number) {
  fs.writeFileSync(path.join(d, 'l.lrc'), lyrics);
  const file = path.join(d, 'p.json');
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, canvas: { width: 640, height: 360, fps: 30 }, duration: dur, tracks: [{ id: 'bg', type: 'visual', clips: [{ id: 'bg', type: 'color', color: '#202638', start: 0, end: dur }] }, { id: 'v', type: 'visual', clips }] }));
  return file;
}

test('ave lyric fonts: the families each shot really draws — the pinned roles; a part of @own-fonts draws its own; looks and colours of the clips', { skip, timeout: 300000 }, () => {
  const d = dir();
  const lrc = ['[00:01.00]夜の街を歩いてゆく', '[00:05.00]光の先へ行こう', '[00:09.00]青い風が吹いて', '[00:13.00]'].join('\n');
  const roles = { display: 'tokumin', serif: 'shippori', body: 'mincho_light' };
  const file = project(d, lrc, [
    { id: 'a', type: 'lyricMotion', start: 0, end: 8.9, offset: 0, range: 'clip', lyricsFile: 'l.lrc', look: 'gold', seed: 3, split: 'line', fontRoles: roles, colors: { accent: '#FFA552', ghostA: '#39C6E0', ghostB: '#C8373A' }, fx: { hud: 'off' },
      lines: [{ text: '夜の街を歩いてゆく', layout: 'center', decor: [], effect: 'none', background: 'none' }, { text: '光の先へ行こう', layout: 'wzByobu', decor: [], effect: 'none', background: 'none' }] },
    { id: 'b', type: 'lyricMotion', start: 8.9, end: 13, offset: 8.9, range: 'clip', lyricsFile: 'l.lrc', look: 'noir', seed: 4, split: 'line', fontRoles: roles, fx: { hud: 'off' }, lines: [{ text: '青い風が吹いて', layout: 'center', decor: [], effect: 'none', background: 'none' }] },
  ], 13);
  const r = ave('lyric', 'fonts', file, '--json');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const j = JSON.parse(r.stdout);
  assert.equal(j.shots.length, 3);
  const fams = (n: number) => j.shots.find((s: any) => s.n === n).families.filter((u: any) => !u.hud).map((u: any) => u.family).sort();
  const allowed = new Set(['Kaisei Tokumin', 'Shippori Mincho B1', 'Noto Serif JP']);
  assert.ok(fams(1).length && fams(1).every((f: string) => allowed.has(f)), `line 1 (center) keeps to the roles: ${fams(1)}`);
  assert.ok(fams(2).includes('Yuji Syuku'), `line 2 (wzByobu, in @own-fonts) draws its brush face: ${fams(2)}`);
  assert.ok(DENY_LISTS['own-fonts'].ids.layout!.includes('wzByobu'));
  assert.equal(j.shots.find((s: any) => s.n === 2).layout, 'wzByobu');
  assert.ok(j.families.some((f: any) => f.family === 'Yuji Syuku' && f.shots === 1 && f.lyricShots === 1));
  assert.deepEqual(j.looks.map((x: any) => [x.look, x.shots]), [['gold', 2], ['noir', 1]]);
  const ca = j.clips.find((c: any) => c.id === 'a');
  assert.deepEqual(ca.roles, { display: ['Kaisei Tokumin'], serif: ['Shippori Mincho B1'], body: ['Noto Serif JP'] }, 'the families of the pinned roles');
  assert.equal(ca.pinned, true);
  assert.deepEqual(j.colors.map((c: any) => [c.accent, c.clips]), [['#FFA552', ['a']], [null, ['b']]]);
  const t = ave('lyric', 'fonts', file);
  assert.equal(t.status, 0);
  assert.match(t.stdout, /Yuji Syuku 400\s+1 shots/);
  assert.match(t.stdout, /looks: gold 2 shots \(1 clip\) · noir 1 shot \(1 clip\)/);
  assert.match(t.stdout, /colours: 2 different sets/);
});

test('"repeats": "same": a line sung again shows its first time — in a later clip too, the page as Node; a pin on the first time holds for the later ones; "engine" draws it anew', { skip, timeout: 300000 }, () => {
  const d = dir();
  const lrc = ['[00:01.00]夜の街を歩いてゆく', '[00:05.00]光の先へ', '[00:09.00]青い風が吹いて', '[00:13.00]夢の中で', '[00:17.00]夜の街を歩いてゆく', '[00:21.00]光の先へ', '[00:25.00]新しい朝が来る', '[00:29.00]夜の街を歩いてゆく', '[00:33.00]'].join('\n');
  const mk = (repeats: string, lines?: unknown[]) =>
    project(d, lrc, [
      { id: 'a', type: 'lyricMotion', start: 0, end: 16.5, offset: 0, range: 'clip', lyricsFile: 'l.lrc', look: 'gold', seed: 7, split: 'line', repeats, ...(lines ? { lines } : {}) },
      { id: 'b', type: 'lyricMotion', start: 16.5, end: 33, offset: 16.5, range: 'clip', lyricsFile: 'l.lrc', look: 'gold', seed: 12, split: 'line', repeats },
    ], 33);
  const shown = (file: string) => {
    const r = ave('lyric', 'show', file, '--json');
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const out: Record<number, string> = {};
    for (const c of JSON.parse(r.stdout).clips) for (const l of c.lines) if (!l.interlude && l.shots.length) out[l.n] = l.shots.map((s: any) => [s.layout, s.enter, s.exit, s.hold, s.decor.join('+'), s.background, s.camera].join(' ')).join(' | ');
    return out;
  };
  let file = mk('same');
  let s = shown(file);
  assert.equal(s[5], s[1], 'line 5 (clip b) shows line 1 (clip a)');
  assert.equal(s[8], s[1]);
  assert.equal(s[6], s[2]);
  assert.notEqual(s[7], s[3], 'other lines stay random');
  // the page plans the same: the layouts the page draws at the repeated lines
  const r = ave('lyric', 'fonts', file, '--json');
  assert.equal(r.status, 0, r.stderr);
  const lay = (n: number) => JSON.parse(r.stdout).shots.find((x: any) => x.n === n).layout;
  assert.equal(lay(5), lay(1));
  assert.equal(lay(8), lay(1));
  assert.equal(lay(5), s[1].split(' ')[0], 'the page draws what Node planned');
  // a pin on the first time (clip a) is what the later times show
  file = mk('same', [{ text: '夜の街を歩いてゆく', nth: 1, layout: 'huge' }]);
  s = shown(file);
  assert.equal(s[1].split(' ')[0], 'huge');
  assert.equal(s[5], s[1]);
  assert.equal(s[8], s[1]);
  // "engine": drawn anew
  s = shown(mk('engine'));
  assert.notEqual(s[5], s[1]);
});

test('the lyric engine entry is named by its content and written once: another version\'s entry (an older ave on the same cache) never replaces it', { skip }, async () => {
  const { engineEntry, isLyricEntry } = await import('../src/server/lyric-engine.ts');
  const e = locateEngine().engine!;
  const a = engineEntry(e);
  assert.match(path.basename(a), /^entry-[0-9a-f]{12}\.js$/);
  assert.ok(isLyricEntry(a));
  const t = fs.statSync(a).mtimeMs;
  // an older ave writes its own entry (the shared name of before, without the newer exports) in the same folder
  const old = path.join(path.dirname(a), 'entry.js');
  const keep = fs.existsSync(old) ? fs.readFileSync(old) : null;
  fs.writeFileSync(old, fs.readFileSync(a, 'utf8').split('\n').filter((l) => !l.startsWith('export const fonts')).join('\n'));
  try {
    assert.equal(engineEntry(e), a, 'the same entry again');
    assert.equal(fs.statSync(a).mtimeMs, t, 'not rewritten');
    assert.match(fs.readFileSync(a, 'utf8'), /export const fonts = /);
  } finally {
    if (keep) fs.writeFileSync(old, keep);
    else fs.rmSync(old, { force: true });
  }
});

test('lines: "decor": "" means no decoration, like [] (as ave lyric pin … decor= writes it)', { skip, timeout: 120000 }, () => {
  const d = dir();
  const lrc = ['[00:01.00]夜の街を歩いてゆく', '[00:05.00]光の先へ行こう', '[00:09.00]'].join('\n');
  const mk = (decor: unknown) => project(d, lrc, [{ id: 'a', type: 'lyricMotion', start: 0, end: 9, offset: 0, lyricsFile: 'l.lrc', look: 'gold', seed: 3, split: 'line', lines: [{ text: '夜の街を歩いてゆく', decor }] }], 9);
  for (const decor of ['', []]) {
    const r = ave('lyric', 'show', mk(decor), '--json');
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const l = JSON.parse(r.stdout).clips[0].lines.find((x: any) => x.n === 1);
    assert.deepEqual(l.shots[0].decor, [], `decor ${JSON.stringify(decor)}`);
    assert.ok(l.shots[0].pinned.includes('decor'));
  }
});

test('ave lyric try: comparing another look while the clip pins its fonts says that --font-roles look shows the look\'s own', { skip, timeout: 180000 }, () => {
  const d = dir();
  const lrc = ['[00:01.00]夜の街を歩いてゆく', '[00:05.00]'].join('\n');
  const file = project(d, lrc, [{ id: 'a', type: 'lyricMotion', start: 0, end: 5, offset: 0, lyricsFile: 'l.lrc', look: 'gold', seed: 3, split: 'line', fontRoles: { display: 'shippori', serif: 'mincho', body: 'mincho_light' } }], 5);
  const r = ave('lyric', 'try', file, '--line', '1', '--parts', 'layout:center', '--look', 'noir', '-o', path.join(d, 't.png'));
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stderr, /the clip pins its fonts \("fontRoles"\): --look noir is drawn with those, in its colours — --font-roles look shows noir's own fonts/);
  const r2 = ave('lyric', 'try', file, '--line', '1', '--parts', 'layout:center', '--look', 'noir', '--font-roles', 'look', '-o', path.join(d, 't2.png'));
  assert.equal(r2.status, 0, r2.stderr);
  assert.doesNotMatch(r2.stderr, /pins its fonts/);
});
