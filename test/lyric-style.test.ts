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

test('a pin changes its line and the times it is sung again ("repeats": "same"), never another line — parts, a line\'s own shot count or seed, in this clip and the later ones', { skip, timeout: 400000 }, () => {
  const d = dir();
  const lrc = ['[00:01.00]夜の街を歩いてゆく', '[00:05.00]光の先へ', '[00:09.00]青い風が吹いて', '[00:13.00]夢の中で', '[00:17.00]夜の街を歩いてゆく', '[00:21.00]光の先へ', '[00:25.00]新しい朝が来る', '[00:29.00]遠い声が聞こえる', '[00:33.00]'].join('\n');
  const mk = (lines?: unknown[]) =>
    project(d, lrc, [
      { id: 'a', type: 'lyricMotion', start: 0, end: 16.5, offset: 0, range: 'clip', lyricsFile: 'l.lrc', look: 'noir', seed: 5, split: 'line', repeats: 'same', ...(lines ? { lines } : {}) },
      { id: 'b', type: 'lyricMotion', start: 16.5, end: 33, offset: 16.5, range: 'clip', lyricsFile: 'l.lrc', look: 'noir', seed: 9, split: 'line', repeats: 'same' },
    ], 33);
  const shown = (file: string) => {
    const r = ave('lyric', 'show', file, '--json');
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const out: Record<number, string> = {};
    for (const c of JSON.parse(r.stdout).clips) for (const l of c.lines) if (!l.interlude && l.shots.length) out[l.n] = l.shots.map((s: any) => [s.layout, s.enter, s.exit, s.hold, s.decor.join('+'), s.treatment, s.background, s.camera, s.effect, s.transitionOut].join(' ')).join(' | ');
    return out;
  };
  const changed = (a: Record<number, string>, b: Record<number, string>) => Object.keys({ ...a, ...b }).map(Number).filter((n) => a[n] !== b[n]);
  const s0 = shown(mk());
  const other = (now: string, ...ids: string[]) => ids.find((x) => x !== now)!;
  // a part of line 2 (sung again at line 6, in clip b)
  const lay = other(s0[2].split(' ')[0], 'center', 'huge');
  let s = shown(mk([{ text: '光の先へ', nth: 1, layout: lay }]));
  assert.equal(s[2].split(' ')[0], lay);
  assert.equal(s[6], s[2], 'its later time shows it too');
  assert.deepEqual(changed(s0, s), [2, 6], 'and nothing else');
  // the entrance of line 1 (sung again at line 5)
  const ent = other(s0[1].split(' ')[1], 'blur', 'fade');
  s = shown(mk([{ text: '夜の街を歩いてゆく', nth: 1, enter: ent }]));
  assert.equal(s[5], s[1]);
  assert.deepEqual(changed(s0, s), [1, 5]);
  // the camera of line 4 (clip a): clip b locks line 4 (shown before) — it used to lock what the pin showed, and the
  // engine's memory of cameras moved lines 7 and 8 of clip b
  const cam = other(s0[4].split(' ')[7], 'push', 'driftDiag');
  s = shown(mk([{ text: '夢の中で', camera: cam }]));
  assert.equal(s[4].split(' ')[7], cam);
  assert.deepEqual(changed(s0, s), [4]);
  // a line's own shot count and seed: the engine remembers what it draws for the lines after it — they stay
  s = shown(mk([{ text: '青い風が吹いて', cuts: 2 }]));
  assert.equal(s[3].split(' | ').length, 2);
  assert.deepEqual(changed(s0, s), [3]);
  s = shown(mk([{ text: '光の先へ', nth: 1, seed: 4 }]));
  assert.deepEqual(changed(s0, s).filter((n) => n !== 2 && n !== 6), [], 'a seed of its own changes line 2 (and line 6, its later time) alone');
  // and validate warns of nothing moved
  const v = ave('validate', mk([{ text: '青い風が吹いて', cuts: 2 }, { text: '光の先へ', nth: 1, layout: lay }]), '--json');
  assert.ok(!JSON.parse(v.stdout).warnings.some((w: any) => /also change/.test(w.message)), v.stdout);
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

test('ave lyric pin says what it pinned is not shown, and why; "exit": "cut" holds with "transitionOut": "none"; a line\'s transitionOut is not the join between its own shots', { skip, timeout: 300000 }, () => {
  const d = dir();
  const lrc = ['[00:01.00]夜の街を歩いてゆく', '[00:04.00]光の先へ行こう', '[00:07.00]青い風が/吹いて', '[00:10.00]夢の中で/見た景色', '[00:13.00]'].join('\n');
  const file = project(d, lrc, [{ id: 'a', type: 'lyricMotion', start: 0, end: 13, offset: 0, lyricsFile: 'l.lrc', look: 'noir', seed: 3, split: 'line' }], 13);
  const show = () => {
    const r = ave('lyric', 'show', file, '--json');
    assert.equal(r.status, 0, r.stderr + r.stdout);
    return JSON.parse(r.stdout).clips[0].lines as any[];
  };
  // a transition from line 1 into line 2 replaces line 2's entrance: pinning the entrance says so at once
  let r = ave('lyric', 'pin', file, '--line', '1', 'transition=xqHalftone');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  r = ave('lyric', 'pin', file, '--line', '2', 'enter=blur');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /not as pinned \(1\):\n\s+warning: .*lines\[1\]\.enter: line #2 .*the entrance "blur" is not shown: the shot takes over from the one before with the transition "xqHalftone", which replaces it — pin "transitionOut": "none" on line #1/);
  // a join the engine draws between the two shots of a line (cut at "/"; morphs under "unify"): a line-level
  // "transitionOut" is not that join, and says so
  const lines = (f: string) => JSON.parse(ave('lyric', 'show', f, '--json').stdout).clips[0].lines as any[];
  let found: { f: string; n: number; join: string } | null = null;
  for (let seed = 1; seed <= 16 && !found; seed++) {
    const f = project(dir(), lrc, [{ id: 'a', type: 'lyricMotion', start: 0, end: 13, offset: 0, lyricsFile: 'l.lrc', look: 'noir', seed, split: 'line', unify: true }], 13);
    const l = lines(f).find((x) => x.shots.length > 1 && x.shots[0].transitionOut && x.shots[0].transitionOut !== 'none');
    if (l) found = { f, n: l.n, join: l.shots[0].transitionOut };
  }
  assert.ok(found, 'a line whose two shots the engine joins (seeds 1–16)');
  r = ave('lyric', 'pin', found.f, '--line', String(found.n), 'transition=none');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(r.stdout.includes(`"transitionOut" of a line is its join into the next line; between its own shots the engine still joins shot 1 → 2 "${found.join}"`), r.stdout);
  // per shot: the join goes, and an exit "cut" pinned with it holds (it was compared with the join's "cut" and left out)
  r = ave('lyric', 'pin', found.f, '--line', String(found.n), '--shot', '1', 'transition=none', 'exit=cut');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.doesNotMatch(r.stdout, /instead of the exit "cut"/);
  const s1 = lines(found.f).find((l) => l.n === found!.n).shots[0];
  assert.equal(s1.transitionOut, 'none');
  assert.equal(s1.exit, 'cut');
});

test('ave lyric pin --all without --clip: what every lyric clip shows now, pinned — nothing changes', { skip, timeout: 300000 }, () => {
  const d = dir();
  const lrc = ['[00:01.00]夜の街を歩いてゆく', '[00:05.00]光の先へ', '[00:09.00]青い風が吹いて', '[00:13.00]夢の中で', '[00:17.00]夜の街を歩いてゆく', '[00:21.00]'].join('\n');
  const file = project(d, lrc, [
    { id: 'a', type: 'lyricMotion', start: 0, end: 12.5, offset: 0, range: 'clip', lyricsFile: 'l.lrc', look: 'noir', seed: 5, split: 'line', repeats: 'same' },
    { id: 'b', type: 'lyricMotion', start: 12.5, end: 21, offset: 12.5, range: 'clip', lyricsFile: 'l.lrc', look: 'noir', seed: 9, split: 'line', repeats: 'same' },
  ], 21);
  const shown = () => JSON.stringify(JSON.parse(ave('lyric', 'show', file, '--json').stdout).clips.map((c: any) => c.lines.map((l: any) => l.shots.map(({ pinned: _, ...s }: any) => s))));
  const before = shown();
  const r = ave('lyric', 'pin', file, '--all');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /pinned what they show now: every category — every line of 2 lyric clips \(a, b;/);
  assert.doesNotMatch(r.stdout, /not as pinned/);
  assert.equal(shown(), before);
  const p = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(p.tracks[1].clips.map((c: any) => c.lines.length), [3, 2]);
  assert.match(ave('lyric', 'pin', file, '--all', 'layout=center').stderr, /values \(layout=…, cuts=…\) and --shot need --clip/);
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
