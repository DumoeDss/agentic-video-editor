// Can a lyric line be read? The judge of a probe frame (src/server/lyric-readability.ts), `ave lyric check` on a
// film (the engine's own glyph log and picture, in a page), `ave lyric try` following the clip's deny / sets /
// moods, "allow" entries scoped to a category ("enter:@readable"), and "random picks:" said once for several clips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TMP_DIR } from '../src/server/paths.ts';
import { loadProject } from '../src/server/project-loader.ts';
import { locateEngine } from '../src/server/lyric-engine.ts';
import { judgeFrame, orderFit, type ProbeFrame, type ProbeGlyph } from '../src/server/lyric-readability.ts';
import { ALLOW_LISTS } from '../src/core/lyric-deny-lists.ts';

const skip = !locateEngine().engine && 'no local JIZURA engine found';
const g = (ch: string, x: number, y: number, o: Partial<ProbeGlyph> = {}): ProbeGlyph => ({ ch, x, y, size: 40, angle: 0, a: 1, vis: 0.3, ...o });
const frame = (text: string, glyphs: ProbeGlyph[]): ProbeFrame => ({ t: 1, cut: { line: 0, text, lineText: text, start: 0, end: 3, inDur: 0.3, outDur: 0.3, layout: 'center', enter: 'cut', exit: 'cut', hold: 'still' }, glyphs, logged: glyphs.length });
const dir = () => (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'readability-')));
const ave = (...a: string[]) => spawnSync(process.execPath, [path.resolve('ave.mjs'), ...a], { encoding: 'utf8', windowsHide: true });

test('reading order: a row, rows, columns right to left, a hook, a slant read; a shuffle does not', () => {
  const row = [...'あいうえお'].map((c, i) => g(c, 100 + i * 45, 100));
  assert.equal(orderFit(row).fit, 1);
  const rows = [...'あいうえおかきく'].map((c, i) => g(c, 100 + (i % 4) * 45, 100 + Math.floor(i / 4) * 50));
  assert.equal(orderFit(rows).fit, 1);
  const cols = [...'あいうえおか'].map((c, i) => g(c, 300 - Math.floor(i / 3) * 50, 100 + (i % 3) * 45));
  assert.equal(orderFit(cols).fit, 1);
  const hook = [...'あいうえお'].map((c, i) => (i < 3 ? g(c, 100 + i * 45, 100) : g(c, 190, 100 + (i - 2) * 45)));
  assert.equal(orderFit(hook).fit, 1);
  const slant = [...'あいうえお'].map((c, i) => g(c, 100 + i * 40, 100 + i * 25, { angle: 32 }));
  assert.equal(orderFit(slant).fit, 1);
  const shuffled = [2, 0, 4, 1, 3].map((k, i) => g('あいうえお'[i], 100 + k * 45, 100));
  assert.ok(orderFit(shuffled).fit < 0.75);
});

test('the judge: characters not drawn, faint, covered, outside the frame, other characters instead, small; copies of the words are a note', () => {
  const text = 'あいうえお';
  const ok = [...text].map((c, i) => g(c, 100 + i * 45, 100));
  assert.deepEqual(judgeFrame(frame(text, ok), 640, 360), []);
  const kinds = (gs: ProbeGlyph[]) => judgeFrame(frame(text, gs), 640, 360).map((p) => p.kind);
  assert.deepEqual(kinds(ok.slice(0, 3)), ['missing']);
  assert.deepEqual(kinds(ok.map((x, i) => (i === 1 ? { ...x, a: 0.2 } : x))), ['faint']);
  assert.deepEqual(kinds(ok.map((x, i) => (i === 1 ? { ...x, vis: 0 } : x))), ['covered']);
  assert.deepEqual(kinds(ok.map((x, i) => (i === 4 ? { ...x, x: 700 } : x))), ['outside']);
  assert.deepEqual(kinds([...'0397'].map((c, i) => g(c, 100 + i * 45, 100))), ['other']);
  assert.deepEqual(kinds(ok.map((x) => ({ ...x, size: 4 }))), ['small']);
  // the line again below, fainter (a layout that repeats it): a note, the words themselves read
  const echo = [...ok, ...[...text].map((c, i) => g(c, 100 + i * 45, 160, { a: 0.25 }))];
  const r = judgeFrame(frame(text, echo), 640, 360);
  assert.deepEqual(r.map((p) => p.kind), ['repeat']);
  assert.match(r[0].message, /drawn 2 times, 1 copy of about their size fainter \(rows that do not read\)/);
});

test('the judge: a caption is a note; a condensed glyph (tall, narrow) reads; squashed characters and a double image do not', () => {
  const text = 'あいうえおか';
  const ok = [...text].map((c, i) => g(c, 100 + i * 45, 100));
  const kinds = (gs: ProbeGlyph[]) => judgeFrame(frame(text, gs), 640, 360).map((p) => p.kind);
  // a small caption of the line in a corner (v6 #58: a legend under a card): a note, not a problem
  const caption = [...text].map((c, i) => g(c, 590 + (i % 2) * 6, 300 + Math.floor(i / 2) * 9, { size: 5.4, a: 0.9, vis: 0.3 }));
  assert.deepEqual(kinds([...ok, ...caption]), ['repeat']);
  // condensed: drawn 2.3 times as tall as wide — reads
  assert.deepEqual(kinds(ok.map((x) => ({ ...x, sy: x.size * 2.3 }))), []);
  // pressed to under half their height (an entrance flattening them): 2 of 6 squashed
  const flat = kinds(ok.map((x, i) => (i < 2 ? { ...x, sy: x.size * 0.4 } : { ...x, sy: x.size })));
  assert.deepEqual(flat, ['squashed']);
  // as big and as opaque, 14 % of a character off, over half the line (v6 #50): a double image
  const twice = [...ok, ...ok.slice(3).map((x) => ({ ...x, x: x.x + 0.14 * x.size }))];
  assert.deepEqual(kinds(twice).filter((k) => k !== 'repeat'), ['doubled']);
  // 9 % off (a layout drawing the halves of each glyph apart): reads
  assert.deepEqual(kinds([...ok, ...ok.map((x) => ({ ...x, x: x.x + 0.09 * x.size }))]).filter((k) => k !== 'repeat'), []);
});

test('"allow" entries scoped to a category: "enter:@readable" keeps the readable entrances only, other categories as they are', { skip }, async () => {
  const f = path.join(dir(), 'film.json');
  const lyrics = ['[00:00.40]夜の街に灯りがともる', '[00:04.40]風が少しだけ冷たい夜に', '[00:08.40]明日の色を'].join('\n');
  fs.writeFileSync(f, JSON.stringify({ schemaVersion: 1, canvas: { width: 320, height: 180, fps: 12 }, tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'l', type: 'lyricMotion', start: 0, duration: 13, lyrics, look: 'noir', seed: 5, allow: ['enter:@readable'] }] }] }));
  const r = await loadProject(f);
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  const shots = (r.project!.tracks[0].clips[0].props.lyricInfo.parts as any[]).flatMap((l) => l.shots);
  for (const s of shots) assert.ok([...ALLOW_LISTS.readable.ids.enter!, 'cut'].includes(s.enter), `entrance ${s.enter}`);
  assert.ok(shots.some((s) => !['center', 'quote'].includes(s.layout)), 'layouts are not narrowed by the entrances\' list');
});

test('"random picks:" — the same id kept out for the same reason in several clips is said once, with the clips', { skip }, async () => {
  const f = path.join(dir(), 'film.json');
  const clip = (id: string, start: number) => ({ id, type: 'lyricMotion', start, duration: 6, lyrics: '[00:00.40]夜の街に灯りがともる', offset: -start, look: 'noir', seed: 5, sets: { extra2: false }, allow: ['layout:xdSlowSpread', 'layout:center'] });
  fs.writeFileSync(f, JSON.stringify({ schemaVersion: 1, canvas: { width: 320, height: 180, fps: 12 }, tracks: [{ id: 'v', type: 'visual', clips: [clip('a', 0), clip('b', 6), clip('c', 12)] }] }));
  const r = await loadProject(f);
  const picks = r.issues.filter((i) => i.message.startsWith('random picks:'));
  assert.equal(picks.length, 1, JSON.stringify(picks));
  assert.match(picks[0].message, /"layout:xdSlowSpread" is never drawn at random here — .* \[in 3 lyric clips: a, b, c\]$/);
});

test('ave lyric check: each line at its middle and before it leaves; a layout that sets the words out of order (xdAxisAlt) is named with its parts; --sheet', { skip }, () => {
  const d = dir();
  const f = path.join(d, 'film.json');
  const lyrics = ['[00:00.50]夜の街を歩いてゆく', '[00:04.50]風が少しだけ冷たい'].join('\n');
  const plain = { layout: 'center', enter: 'cut', hold: 'still', exit: 'cut', decor: [], treatment: 'none', background: 'none', camera: 'push', effect: 'none' };
  const lines = [{ text: '夜の街を歩いてゆく', ...plain }, { text: '風が少しだけ冷たい', ...plain, layout: 'xdAxisAlt' }];
  fs.writeFileSync(f, JSON.stringify({ schemaVersion: 1, canvas: { width: 640, height: 360, fps: 12 }, tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'l', type: 'lyricMotion', start: 0, duration: 9, lyrics, look: 'noir', seed: 3, split: 'line', fx: { flash: false }, lines }] }] }));
  const r = ave('lyric', 'check', f, '--sheet', path.join(d, 'lines.png'));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /^#1 /m);
  assert.match(r.stdout, /^#2 {2}"風が少しだけ冷たい" {2}\(clip l\) {2}\[layout xdAxisAlt · enter cut · hold still · exit cut\]\n {4}\S+ middle: characters out of reading order/m);
  assert.match(r.stdout, /2 lines \(2 shots\) checked in 1 lyric clip: 1 shots read at both moments, 1 do not/);
  assert.ok(fs.existsSync(path.join(d, 'lines.png')), 'the sheet: one frame per shot');
  const all = JSON.parse(ave('lyric', 'check', f, '--all', '--json').stdout);
  assert.equal(all.checks.length, 2);
  assert.deepEqual(all.checks[0].mid, []);
});

test('ave lyric try leaves out what the clip never draws at random (its deny / sets / moods); --all-parts shows it, marked', { skip }, () => {
  const d = dir();
  const f = path.join(d, 'film.json');
  fs.writeFileSync(f, JSON.stringify({ schemaVersion: 1, canvas: { width: 320, height: 180, fps: 12 }, tracks: [{ id: 'bg', type: 'visual', clips: [{ id: 'sky', type: 'color', color: '#203050', start: 0, duration: 6 }] }, { id: 'v', type: 'visual', clips: [{ id: 'l', type: 'lyricMotion', start: 0, duration: 6, lyrics: '[00:00.50]夜の街を歩いてゆく', look: 'noir', seed: 3, deny: ['layout:poster'] }] }] }));
  const r = ave('lyric', 'try', f, '--line', '1', '--parts', 'layout:poster', '--parts', 'layout:center', '--json', '-o', path.join(d, 'try.png'));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /left out 1 part clip "l" never draws at random \(1 in "deny"\) — --all-parts shows them, marked/);
  assert.deepEqual(JSON.parse(r.stdout).parts.map((x: any) => x.part), ['layout:center']);
  const all = ave('lyric', 'try', f, '--line', '1', '--parts', 'layout:poster', '--parts', 'layout:center', '--all-parts', '--json', '-o', path.join(d, 'try2.png'));
  assert.equal(all.status, 0, all.stderr);
  const parts = JSON.parse(all.stdout).parts;
  assert.deepEqual(parts.map((x: any) => [x.part, x.random]), [['layout:poster', 'in "deny"'], ['layout:center', true]]);
});
