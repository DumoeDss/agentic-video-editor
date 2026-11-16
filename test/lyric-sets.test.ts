// The engine's part sets ("sets"; the old name "parts" is read too): every set on by default in ave; what "allow"
// names that random picks can never use is named ("random picks: …"), a category left with nothing is an error, a
// shot that falls back to the plain part is named; `ave lyric show` and `ave list lyric-parts --project` say it too.
// And the last line's end ("lastLineEnd", or an end mark after the last line of the lyrics).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TMP_DIR } from '../src/server/paths.ts';
import { loadProject } from '../src/server/project-loader.ts';
import { locateEngine } from '../src/server/lyric-engine.ts';
import { engineProject } from '../src/server/lyric-clips.ts';
import type { LineParts } from '../src/core/lyric-parts.ts';

const skip = !locateEngine().engine && 'no local JIZURA engine found';
const LYRICS = ['[00:00.40]夜の街に灯りがともる', '[00:04.40]風が少しだけ冷たい夜に', '[00:08.40]明日の色を'].join('\n');
const clip = (extra: Record<string, unknown> = {}) => ({ id: 'l', type: 'lyricMotion', start: 0, duration: 13, lyrics: LYRICS, look: 'noir', seed: 5, ...extra });
const film = (...clips: unknown[]) => ({ schemaVersion: 1, canvas: { width: 320, height: 180, fps: 12 }, tracks: [{ id: 'v', type: 'visual', clips }] });
const dir = () => (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'lyric-sets-')));
function write(p: unknown): string {
  const f = path.join(dir(), 'film.json');
  fs.writeFileSync(f, JSON.stringify(p));
  return f;
}
const load = (c: unknown) => loadProject(write(film(c)));
const ave = (...a: string[]) => spawnSync(process.execPath, [path.resolve('ave.mjs'), ...a], { encoding: 'utf8', windowsHide: true });
const picks = (issues: Array<{ severity: string; path: string; message: string }>) => issues.filter((i) => i.message.startsWith('random picks:'));
const partsOf = (r: Awaited<ReturnType<typeof loadProject>>): LineParts[] => r.project!.tracks[0].clips[0].props.lyricInfo.parts;

test('part sets: every set on by default; "sets" switches some off; the old name "parts" is still read', () => {
  const p = engineProject({}, 30, '16:9');
  for (const s of ['extra', 'extra2', 'wa', 'typo', 'kinetic', 'horror']) assert.equal(p[s], true, s);
  assert.equal(engineProject({ sets: { horror: false } }, 30, '16:9').horror, false);
  assert.equal(engineProject({ parts: { extra2: false } }, 30, '16:9').extra2, false);
  assert.equal(engineProject({ parts: { extra2: false }, sets: { extra2: true } }, 30, '16:9').extra2, true, '"sets" wins over the old name');
});

test('part sets: a part of 追加分2 named in "allow" is drawn by default (no set switch needed)', { skip }, async () => {
  const r = await load(clip({ split: 'line', allow: ['layout:xdSlowSpread'] }));
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  assert.deepEqual(picks(r.issues), []);
  for (const l of partsOf(r).filter((x) => !x.interlude)) assert.deepEqual(l.shots.map((s) => s.layout), ['xdSlowSpread'], `line #${l.n}`);
});

test('random picks: a part of "allow" kept out by a set, "deny" or "moods" is named with how to let it in; a category left with nothing is an error', { skip }, async () => {
  // switched off by its set: a warning on that allow entry, and the way to switch it on
  const r1 = await load(clip({ sets: { extra2: false }, allow: ['layout:xdSlowSpread', 'layout:center'] }));
  assert.equal(r1.ok, true);
  const w1 = picks(r1.issues);
  assert.equal(w1.length, 1, JSON.stringify(r1.issues));
  assert.equal(w1[0].severity, 'warning');
  assert.match(w1[0].path, /allow\[0\]$/);
  assert.match(w1[0].message, /^random picks: "layout:xdSlowSpread" is never drawn at random here — its part set 追加分2 \(extra2\) is off \("sets": \{ "extra2": true \} switches it on\)/);
  // nothing left: an error that says what the engine would do and why
  const r2 = await load(clip({ sets: { extra2: false }, allow: ['layout:xdSlowSpread'] }));
  assert.equal(r2.ok, false);
  const e2 = picks(r2.issues).find((i) => i.severity === 'error');
  assert.ok(e2, JSON.stringify(r2.issues));
  assert.match(e2!.message, /^random picks: no layout is left for random picks: the engine would draw "center" for every shot — "allow" names xdSlowSpread \(its part set 追加分2 \(extra2\) is off/);
  // in "deny" too: named with the deny entry
  const r3 = await load(clip({ allow: ['layout:poster', 'layout:center'], deny: ['@opaque', 'layout:poster'] }));
  assert.match(picks(r3.issues).map((i) => i.message).join('\n'), /"layout:poster" is never drawn at random here — it is in "deny" \(deny\[1\] "layout:poster"\)/);
  // outside the moods
  const r4 = await load(clip({ allow: ['layout:xdSlowSpread', 'layout:center'], moods: ['pop'] }));
  assert.match(picks(r4.issues).map((i) => i.message).join('\n'), /"layout:xdSlowSpread" is never drawn at random here — it has none of the clip's moods \(pop; its own: calm, emotional, editorial\)/);
  // a pattern: the parts it matches that are kept out, counted and named
  const r5 = await load(clip({ sets: { extra2: false }, allow: ['layout:xd*', 'layout:center'] }));
  assert.match(picks(r5.issues)[0].message, /^random picks: "layout:xd\*": 30 of its 30 parts are never drawn at random here — part set 追加分2 \(extra2\) off \("sets": \{ "extra2": true \}\): xd/);
  // `ave lyric show` prints them with the clip
  const f = write(film(clip({ sets: { extra2: false }, allow: ['layout:xdSlowSpread', 'layout:center'] })));
  const shown = ave('lyric', 'show', f);
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /random picks: "layout:xdSlowSpread" is never drawn at random here/);
});

test('random picks: shots that fall back to the plain layout because no allowed layout takes a line that long are named', { skip }, async () => {
  const long = '[00:00.40]夜の街に灯りがともるころひとりで歩く帰り道\n[00:05.40]明日の色を';
  const r = await load(clip({ lyrics: long, split: 'line', allow: ['layout:tile'] }));
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  const w = picks(r.issues);
  assert.equal(w.length, 1, JSON.stringify(r.issues));
  assert.match(w[0].message, /^random picks: line #1 \(shot 1\) is drawn with "center": none of the layouts random picks may use here takes a line of 21 characters \(tile: up to 12\)/);
  const ps = partsOf(r);
  assert.equal(ps[0].shots[0].layout, 'center');
  assert.equal(ps[1].shots[0].layout, 'tile');
});

test('ave list lyric-parts --project: each part says whether random picks can use it in a clip, and why not', { skip }, () => {
  const f = write(film(clip({ id: 'a', sets: { extra2: false } }), clip({ id: 'b', start: 13, deny: ['layout:poster'] })));
  const one = ave('list', 'lyric-parts', 'xdSlowSpread', 'poster', '--project', f, '--clip', 'a');
  assert.equal(one.status, 0, one.stderr);
  assert.match(one.stdout, /xdSlowSpread .*random: no — part set 追加分2 \(extra2\) off/);
  assert.match(one.stdout, /poster .*random: yes/);
  const all = ave('list', 'lyric-parts', 'poster', '--project', f);
  assert.match(all.stdout, /poster .*random in 1 of 2 lyric clips \(b: in "deny"\)/);
});

test('the last line: "lastLineEnd" (lyric time) or an end mark after it in the lyrics keeps it until then; nothing else moves', { skip }, async () => {
  const lastEnd = (r: Awaited<ReturnType<typeof loadProject>>) => {
    const l = partsOf(r).filter((x) => !x.interlude).at(-1)!;
    return Math.max(...l.shots.map((s) => s.end));
  };
  const base = await load(clip({ split: 'line' }));
  assert.ok(lastEnd(base) < 10.2, `the engine's own length for 明日の色を: ${lastEnd(base)}`);
  const own = await load(clip({ split: 'line', lastLineEnd: 12 }));
  assert.equal(own.ok, true, JSON.stringify(own.issues));
  assert.ok(Math.abs(lastEnd(own) - 12) < 0.05, `until 12 s (${lastEnd(own)})`);
  assert.equal(partsOf(own).length, partsOf(base).length, 'no extra line shows');
  for (let i = 0; i < 2; i++) assert.deepEqual(partsOf(own)[i].shots, partsOf(base)[i].shots, `line #${i + 1} unchanged`);
  // an end mark in the lyrics ("-" or a bare time stamp after the last line)
  const marked = await load(clip({ split: 'line', lyrics: `${LYRICS}\n[00:11.50]-` }));
  assert.equal(marked.ok, true, JSON.stringify(marked.issues));
  assert.ok(Math.abs(lastEnd(marked) - 11.5) < 0.05, `until the end mark (${lastEnd(marked)})`);
  assert.ok((marked.project!.notes ?? []).some((n) => /end mark at 0:11\.5.*the last line is shown until then/.test(n.message)), JSON.stringify(marked.project!.notes));
  // before the last line starts: a warning, no effect
  const bad = await load(clip({ split: 'line', lastLineEnd: 5 }));
  assert.match(bad.issues.map((i) => i.message).join('\n'), /"lastLineEnd" 5 is before the last line .* starts/);
});

test('ave lyric unpin --all without --clip: every pin of every lyric clip of the film', { skip }, () => {
  const pinned = (id: string, start: number) => clip({ id, start, lines: [{ text: '夜の街に灯りがともる', layout: 'center' }] });
  const f = write(film(pinned('a', 0), pinned('b', 13)));
  const r = ave('lyric', 'unpin', f, '--all');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /unpinned everything — every line of 2 lyric clips \(a, b;/);
  const after = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.deepEqual(after.tracks[0].clips.map((c: any) => c.lines), [undefined, undefined]);
  assert.match(ave('lyric', 'unpin', f, '--all').stdout, /nothing to change \(no lyric clip has pinned lines\)/);
});
