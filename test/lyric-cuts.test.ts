// How many shots a lyric line gets: the engine's own count (its length, "fx.density", "/" in the lyrics, a recap
// shot of the whole line), "split": "line" (one shot a line, one per "/" part), a line's "single" / "cuts" /
// "starts", "lineLook": "line" (the shots of a line keep one layout), and `ave lyric pin` / `show` for them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TMP_DIR } from '../src/server/paths.ts';
import { loadProject } from '../src/server/project-loader.ts';
import { locateEngine } from '../src/server/lyric-engine.ts';
import type { LineParts } from '../src/core/lyric-parts.ts';

const skip = !locateEngine().engine && 'no local JIZURA engine found';
// a long line, a line cut by hand with "/", a short one
const LYRICS = ['[00:00.40]夜の街に灯りがともるころひとりで歩く帰り道を照らして', '[00:06.40]風が少しだけ/冷たい夜に', '[00:10.40]明日の色を'].join('\n');
const clip = (extra: Record<string, unknown> = {}) => ({ id: 'l', type: 'lyricMotion', start: 0, duration: 13, lyrics: LYRICS, look: 'noir', seed: 5, fx: { density: 1 }, ...extra });
const film = (c: unknown) => ({ schemaVersion: 1, canvas: { width: 320, height: 180, fps: 12 }, tracks: [{ id: 'v', type: 'visual', clips: [c] }] });
const dir = () => (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'lyric-cuts-')));
async function partsOf(c: unknown): Promise<LineParts[]> {
  const f = path.join(dir(), 'film.json');
  fs.writeFileSync(f, JSON.stringify(film(c)));
  const r = await loadProject(f);
  assert.equal(r.ok, true, JSON.stringify(r.issues.filter((i) => i.severity === 'error')));
  return r.project!.tracks[0].clips[0].props.lyricInfo.parts;
}
const counts = (ps: LineParts[]) => ps.filter((p) => !p.interlude).map((p) => p.shots.length);

test('lyric shots: the engine splits a long line (with a recap shot); "split": "line" = one shot a line, "/" parts kept; single / cuts / starts per line', { skip }, async () => {
  const eng = await partsOf(clip());
  assert.ok(eng[0].shots.length >= 3, `the long line in several shots at density 1 (${eng[0].shots.length})`);
  assert.ok(eng.some((p) => p.shots.some((s) => s.recap)), 'a recap shot (the whole line again) somewhere, marked');
  const one = await partsOf(clip({ split: 'line' }));
  assert.deepEqual(counts(one), [1, 2, 1], 'one shot a line; the "/" line in its two parts');
  assert.ok(!one.some((p) => p.shots.some((s) => s.recap)), 'no recap shot');
  assert.deepEqual(one[1].shots.map((s) => s.text), ['風が少しだけ', '冷たい夜に']);
  // a line's own count wins over the clip's
  const own = await partsOf(clip({ split: 'line', lines: [{ text: '夜の街に灯りがともるころひとりで歩く帰り道を照らして', cuts: 2, starts: [2.5] }, { text: '風が少しだけ冷たい夜に', single: true }] }));
  assert.deepEqual(counts(own), [2, 1, 1]);
  assert.ok(Math.abs(own[0].shots[1].start - own[0].start - 2.5) < 0.05, `shot 2 starts 2.5 s into the line (${own[0].shots[1].start - own[0].start})`);
  assert.ok(!own[0].shots.some((s) => s.recap));
  // a final "!" (決め): one big shot under "unify" — the "/" in that line notwithstanding
  const kime = await partsOf(clip({ unify: true, lyrics: LYRICS.replace('冷たい夜に', '冷たい夜に!') }));
  assert.equal(kime[1].shots.length, 1);
});

test('lyric shots: "lineLook": "line" — every shot of a line in its first shot\'s layout and background', { skip }, async () => {
  const free = await partsOf(clip());
  const same = await partsOf(clip({ lineLook: 'line' }));
  const multi = (ps: LineParts[]) => ps.filter((p) => p.shots.length > 1);
  assert.ok(multi(free).some((p) => new Set(p.shots.map((s) => s.layout)).size > 1), 'without it, a line changes layout between its shots');
  for (const p of multi(same)) {
    assert.equal(new Set(p.shots.map((s) => s.layout)).size, 1, `line #${p.n}: one layout (${p.shots.map((s) => s.layout).join(', ')})`);
    assert.equal(new Set(p.shots.map((s) => s.background)).size, 1);
  }
});

test('ave lyric pin cuts= / single= / starts=; ave lyric show marks the recap shot', { skip }, () => {
  const d = dir();
  const f = path.join(d, 'film.json');
  fs.writeFileSync(f, JSON.stringify(film(clip())));
  const ave = (...a: string[]) => spawnSync(process.execPath, [path.resolve('ave.mjs'), ...a], { encoding: 'utf8', windowsHide: true });
  const shown = ave('lyric', 'show', f);
  assert.match(shown.stdout, /\(recap: the whole line again\)/);
  const r = ave('lyric', 'pin', f, '--line', '1', 'cuts=2', 'starts=2.5');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /pinned cuts=2 starts=2\.5 — line #1/);
  const after = JSON.parse(fs.readFileSync(f, 'utf8')).tracks[0].clips[0].lines;
  assert.deepEqual(after, [{ text: '夜の街に灯りがともるころひとりで歩く帰り道を照らして', cuts: 2, starts: [2.5] }]);
  assert.equal(ave('lyric', 'pin', f, '--line', '1', 'single=true').status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')).tracks[0].clips[0].lines, [{ text: '夜の街に灯りがともるころひとりで歩く帰り道を照らして', starts: [2.5], single: true }]);
  assert.match(ave('lyric', 'show', f, '--line', '1').stdout, /#1 .*\n {4}shot 1\/1 /);
  assert.match(ave('lyric', 'pin', f, '--line', '1', 'cuts=0').stderr, /cuts=<1…12>/);
});
