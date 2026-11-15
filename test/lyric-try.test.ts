// `ave lyric try`: a batch of lyric parts tried on one line of a film, over the picture under it — one labelled
// contact sheet; the measured share of the frame feeds `ave list lyric-parts --covers`. And the engine's own
// marks and packs in `ave list lyric-parts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TMP_DIR } from '../src/server/paths.ts';
import { locateEngine } from '../src/server/lyric-engine.ts';

const skip = !locateEngine().engine && 'no local JIZURA engine found';
const ave = (...a: string[]) => spawnSync(process.execPath, [path.resolve('ave.mjs'), ...a], { encoding: 'utf8', windowsHide: true });

function film() {
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'lyric-try-')));
  const p = {
    schemaVersion: 1,
    canvas: { width: 320, height: 180, fps: 12 },
    tracks: [
      { id: 'bg', type: 'visual', clips: [{ id: 'sky', type: 'gradient', start: 0, duration: 8, gradient: { type: 'linear', angle: 90, stops: [{ offset: 0, color: '#203050' }, { offset: 1, color: '#506080' }] } }] },
      { id: 'lyrics', type: 'visual', clips: [{ id: 'lyric', type: 'lyricMotion', start: 0, duration: 8, look: 'noir', seed: 3, lyrics: '[00:00.40]夜の街に灯りがともる\n[00:03.00]ひとりで歩く帰り道\n[00:06.00]風が少しだけ冷たい' }] },
    ],
  };
  fs.writeFileSync(path.join(dir, 'film.json'), JSON.stringify(p));
  return dir;
}

test('lyric try: parts on a line over its picture — one sheet, labelled, entrance / hold / exit, measured; the temporary files go', { skip, timeout: 300000 }, () => {
  const dir = film();
  const sheet = path.join(dir, 'try.png');
  const r = ave('lyric', 'try', path.join(dir, 'film.json'), '--line', '2', '--parts', 'layout:center', '--parts', 'layout:huge', '--frames', 'all', '--measure', '--json', '-o', sheet);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.deepEqual(j.parts.map((x: any) => x.part), ['layout:center', 'layout:huge']);
  assert.deepEqual(j.frames, ['enter', 'hold', 'exit']);
  assert.equal(j.line.n, 2);
  assert.ok(fs.statSync(sheet).size > 1000, 'a sheet');
  for (const x of j.parts) assert.ok(x.covers > 0 && x.covers < 1, `${x.part} covers ${x.covers}`);
  assert.ok(j.parts[1].covers > j.parts[0].covers, 'the oversized layout covers more of the frame than the centred one');
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('.ave-try')), [], 'nothing left next to the film');
  // what was measured is listed and filtered by
  const l = ave('list', 'lyric-parts', 'layout', '--covers', `>=${Math.floor(j.parts[1].covers * 100)}`, '--json');
  assert.ok(JSON.parse(l.stdout)['lyric-parts'].some((p: any) => p.id === 'huge' && p.covers > 0));
  // a random draw from a category with a filter; a wrong pack is named with the packs
  const rnd = ave('lyric', 'try', path.join(dir, 'film.json'), '--line', '夜の街に灯りがともる', '--parts', 'layout', '--pack', 'typo', '--random', '3', '--seed', '2', '--json', '-o', path.join(dir, 'r.png'));
  assert.equal(rnd.status, 0, rnd.stderr);
  assert.equal(JSON.parse(rnd.stdout).parts.length, 3);
  const bad = ave('list', 'lyric-parts', 'layout', '--pack', 'nope');
  assert.match(bad.stderr, /--pack "nope": the engine's packs are .*typo/);
  const none = ave('lyric', 'try', path.join(dir, 'film.json'), '--line', '9', '--parts', 'layout', '-o', path.join(dir, 'x.png'));
  assert.match(none.stderr, /--line "9": no lyric clip shows that line/);
});

test('list lyric-parts: the engine\'s own marks and packs, nothing made up', { skip }, () => {
  const busy = JSON.parse(ave('list', 'lyric-parts', 'layout', '--flag', 'busy', '--json').stdout)['lyric-parts'];
  assert.ok(busy.length > 10 && busy.every((p: any) => p.flags.includes('busy')));
  const typo = JSON.parse(ave('list', 'lyric-parts', 'layout', '--pack', 'typo', '--json').stdout)['lyric-parts'];
  assert.ok(typo.length > 5 && typo.every((p: any) => p.pack === 'typo'));
  const shatter = JSON.parse(ave('list', 'lyric-parts', 'exit', '--flag', 'shatter', '--json').stdout)['lyric-parts'];
  assert.ok(shatter.length >= 1);
});
