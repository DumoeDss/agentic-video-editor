// Parts of lyric motion clips line by line (docs/lyric-motion.md, "Parts of a line"): the catalog read from
// the engine, pinning parts on lines ("lines"), the checks with candidates, `ave lyric`, and — rendered
// frame by frame in Chrome — that a pin changes only the frames of its own line, and pinning what is
// shown changes no frame at all. Skipped without a local copy of the engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { base, check } from './helpers.ts';
import { locateEngine, engineMeta } from '../src/server/lyric-engine.ts';
import { partsCatalog } from '../src/server/lyric-catalog.ts';
import { resolvePins } from '../src/server/lyric-pins.ts';
import { CAT_KEYS, fieldOf, linesOps, pinCurrent, prune, setPins, unpin, type LineEntry, type LineParts } from '../src/core/lyric-parts.ts';
import { loadProject } from '../src/server/project-loader.ts';
import { cacheSubdir } from '../src/server/paths.ts';
import { openSession } from '../src/cli/session.ts';

const { engine } = locateEngine();
const skip = !engine && 'no local JIZURA engine found';
const J = engine ? engineMeta(engine).J : null;

const tmpDir = () => {
  const d = path.join(cacheSubdir('tmp'), `lyric-parts-test-${process.pid}`);
  fs.mkdirSync(d, { recursive: true });
  return d;
};
// sample lyrics written for these tests
const LYRICS = ['[00:00.40]夜の街に灯りがともる', '[00:02.60]ひとりで歩く帰り道', '[00:04.80]風が少しだけ冷たい', '[00:07.00]それでも前を向いて!'].join('\n');
const clipOf = (extra: Record<string, unknown> = {}) => ({ id: 'lyric', type: 'lyricMotion', start: 0, duration: 9.5, lyrics: LYRICS, look: 'noir', seed: 3, mode: 'full', ...extra });
const project = (clip: Record<string, unknown>, canvas = { width: 320, height: 180, fps: 12 }) => ({ schemaVersion: 1, canvas, tracks: [{ id: 'v', type: 'visual', clips: [clip] }] });
const write = (name: string, p: unknown) => {
  const f = path.join(tmpDir(), name);
  fs.writeFileSync(f, JSON.stringify(p, null, 1));
  return f;
};
async function load(p: unknown, name = 'p.json') {
  const r = await loadProject(write(name, p));
  return r;
}
const partsOfLoad = (r: Awaited<ReturnType<typeof loadProject>>): LineParts[] => r.project!.tracks[0].clips[0].props.lyricInfo.parts;

test('schema: "lines" entries (text, nth, seed, the ten categories, shots), strict', () => {
  const ok = check(base([{ type: 'lyricMotion', start: 0, duration: 5, lyrics: '[00:01.00]a', lines: [{ text: 'a', nth: 'all', seed: 3, layout: 'vcols', decor: ['rings', 'grid'], effect: 'none', transitionOut: 'none', shots: [null, { enter: 'pop', decor: 'rings' }] }] }]));
  assert.deepEqual(ok.errors, []);
  const bad = check(base([{ type: 'lyricMotion', start: 0, duration: 5, lyrics: 'x', lines: [{ txt: 'a' }, { text: 'a', transition: 'x', decor: ['a', 'b', 'c', 'd'], nth: 0 }] }]));
  const msgs = bad.errors.map((e) => `${e.path}: ${e.message}`).join('\n');
  assert.match(msgs, /lines\[0\]\.txt: unknown field "txt" \(did you mean "text"\?\)/);
  assert.match(msgs, /lines\[1\]\.transition: unknown field "transition" \(did you mean "transitionOut"\?\)/);
  assert.match(msgs, /lines\[1\]\.decor/);
  assert.match(msgs, /lines\[1\]\.nth/);
});

test('editing "lines": set, pin what is shown, unpin, minimal ops', () => {
  const mk = (text: string, line: number, shots: number, count = 1, nth = 1): LineParts => ({
    n: line + 1, line, text, interlude: false, nth, count, start: line, end: line + 1, entry: null, seed: null,
    shots: Array.from({ length: shots }, (_, k) => ({ k, start: line + k / shots, end: line + (k + 1) / shots, text, layout: k ? 'huge' : 'center', enter: 'pop', hold: 'still', exit: 'cut', decor: [], treatment: 'none', background: 'none', camera: 'push', effect: 'none', transitionOut: k === shots - 1 ? 'none' : 'wipe', transitionDur: k === shots - 1 ? null : 0.3, pinned: [] })),
  });
  const parts = [mk('a', 0, 1), mk('b', 1, 2), mk('c', 2, 1, 2, 1), mk('c', 3, 1, 2, 2)];
  let e = prune(setPins([], parts, [1], { enter: 'slideL', decor: ['rings'] }));
  assert.deepEqual(e, [{ text: 'b', enter: 'slideL', decor: ['rings'] }]);
  e = prune(setPins(e, parts, [1], { layout: 'vcols' }, 1));
  assert.deepEqual(e, [{ text: 'b', enter: 'slideL', decor: ['rings'], shots: [{}, { layout: 'vcols' }] }]);
  // a repeated line gets its "nth"
  const parts2 = parts.map((p) => ({ ...p }));
  e = prune(setPins(e, parts2, [3], { hold: 'jitter' }));
  assert.deepEqual(e[1], { text: 'c', nth: 2, hold: 'jitter' });
  // what is shown: line level where every shot shows the same, per shot otherwise; joins inside the line on their shot
  const cur = pinCurrent([], parts.map((p) => ({ ...p })), [1], ['layout', 'enter', 'transition']);
  assert.deepEqual(cur, [{ text: 'b', enter: 'pop', transitionOut: 'none', shots: [{ layout: 'center', transitionOut: 'wipe' }, { layout: 'huge' }] }]);
  const p3 = parts.map((p, i) => ({ ...p, entry: i === 1 ? 0 : null }));
  assert.deepEqual(unpin(cur, p3, [1], ['layout']), [{ text: 'b', enter: 'pop', transitionOut: 'none', shots: [{ transitionOut: 'wipe' }] }]);
  assert.deepEqual(unpin(cur, p3, [1]), []);
  // ops: entry by entry
  assert.deepEqual(linesOps(undefined, cur, ['c']), [{ op: 'set', path: ['c', 'lines'], value: cur }]);
  assert.deepEqual(linesOps(cur, [], ['c']), [{ op: 'delete', path: ['c', 'lines'] }]);
  assert.deepEqual(linesOps([{ text: 'a' }, { text: 'b' }], [{ text: 'a', hold: 'x' }], ['c']), [{ op: 'set', path: ['c', 'lines', 0], value: { text: 'a', hold: 'x' } }, { op: 'remove', path: ['c', 'lines'], index: 1 }]);
});

test('catalog: read from the engine — every category, sets and switches, names of its editions', { skip }, () => {
  const c = partsCatalog(engine!);
  assert.deepEqual(c.categories.map((x) => x.key), CAT_KEYS);
  for (const x of c.categories) assert.equal(c.parts.filter((p) => p.category === x.key).length, x.count);
  // the same parts as the engine's registries (special layouts left out)
  const n = c.categories.reduce((s, x) => s + J.order(x.group).filter((k: string) => !J.registry(x.group)[k].special).length, 0);
  assert.equal(c.parts.length, n);
  if (c.engine.version === '0.13.0') {
    assert.equal(c.parts.length, 1715);
    assert.deepEqual(Object.fromEntries(c.categories.map((x) => [x.key, x.count])), { layout: 364, enter: 251, hold: 102, exit: 221, decor: 260, treatment: 122, background: 130, camera: 71, effect: 138, transition: 56 });
  }
  const slideL = c.parts.find((p) => p.id === 'slideL')!;
  assert.equal(slideL.category, 'enter');
  assert.equal(slideL.set, 'base');
  assert.ok(slideL.name);
  // a typographic part of extra2 needs both switches; a Japanese motif is marked wa
  const x2typo = c.parts.find((p) => p.set === 'typo' && p.switches.includes('extra2'));
  assert.ok(x2typo && x2typo.byDefault && !x2typo.engineDefault, "drawn with ave's defaults (every set on), not with the engine's own");
  assert.ok(c.parts.some((p) => p.switches.includes('wa')));
  if (c.labels.en) assert.ok(c.parts.filter((p) => p.en).length > c.parts.length * 0.9);
});

test('ave list lyric-parts: overview with counts and hints; a category; search; one part; JSON', { skip }, () => {
  const run = (...a: string[]) => spawnSync(process.execPath, ['ave.mjs', 'list', 'lyric-parts', ...a], { encoding: 'utf8', windowsHide: true });
  const o = run();
  assert.equal(o.status, 0, o.stderr);
  assert.match(o.stdout, /^lyric-parts: [\d,]+ parts of the local JIZURA/);
  assert.match(o.stdout, /^ {2}enter +\d+/m);
  assert.match(o.stdout, /ave list lyric-parts enter/);
  assert.ok(o.stdout.split('\n').length < 40, 'the overview is short');
  const e = run('enter');
  assert.match(e.stdout, /^ {2}slideL +\S/m);
  assert.doesNotMatch(e.stdout, /^layout/m);
  const s = run('--search', 'petal', '--names');
  assert.match(s.stdout, /^decor \(\d+\): .*\bpetals\b/m);
  const one = run('slidel');
  assert.match(one.stdout, /1 of \d+; field "enter"/);
  const bad = run('entrance');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /the category is called "enter" here/);
  const j = JSON.parse(run('transition', '--json').stdout);
  assert.ok(j['lyric-parts'].length > 10 && j['lyric-parts'].every((p: any) => p.category === 'transition'));
  // without the engine: the same message as everywhere
  const none = spawnSync(process.execPath, ['ave.mjs', 'list', 'lyric-parts'], { encoding: 'utf8', windowsHide: true, env: { ...process.env, AVE_LYRIC_ENGINE: path.join(tmpDir(), 'no-engine') } });
  assert.equal(none.status, 1);
  assert.match(none.stderr, /need (?:a local copy of )?the JIZURA text-motion engine.*AVE_LYRIC_ENGINE=<folder>/s);
});

test('validate: which line, which category, closest candidates; a part of another category; text and nth; parts of switched-off sets are used (note)', { skip }, async () => {
  const r = await load(
    project(
      clipOf({
        lyrics: LYRICS + '\n[00:08.50]ひとりで歩く帰り道',
        lines: [
          { text: 'ひとりで歩く帰り道', nth: 1, enter: 'slidel', camera: 'vcols' },
          { text: '風が少しだけ冷たい!', decor: ['rings', 'nope'], layout: 'title' },
          { text: '夜の街に灯りがとも', hold: 'still' },
          { text: 'ひとりで歩く帰り道', hold: 'still' },
          { text: 'それでも前を向いて', nth: 2 },
        ],
      }),
    ),
  );
  assert.equal(r.ok, false);
  const at = (p: string) => r.issues.filter((i) => i.path === `tracks[0].clips[0].${p}` && i.severity === 'error').map((i) => i.message)[0] ?? '';
  assert.match(at('lines[0].enter'), /^unknown entrance "slidel"; closest: "slideL" \([^)]+\), /);
  assert.match(at('lines[0].camera'), /^"vcols" \([^)]+\) is a layout, not a camera: put it in "layout"/);
  assert.match(at('lines[1].decor[1]'), /^unknown decoration "nope"; closest: /);
  assert.match(at('lines[1].layout'), /"title" .* is the engine's own title card layout; it cannot be pinned/);
  assert.match(at('lines[2].text'), /^no lyric line reads "夜の街に灯りがとも"; closest: #1 at 00:00\.40 "夜の街に灯りがともる"/);
  assert.match(at('lines[3].text'), /"ひとりで歩く帰り道" is sung 2 times \(#2 at 00:02\.60, #5 at 00:08\.50\): add "nth": 1–2 for one of them, or "nth": "all"/);
  assert.match(at('lines[4].nth'), /is sung 1 time .*"nth" is 1/);
  // a part of a set switched off for random picks: used anyway (the engine's per-line override) — a note
  const ok = await load(project(clipOf({ parts: { horror: false }, lines: [{ text: 'ひとりで歩く帰り道', layout: 'hrCctv' }] })));
  assert.equal(ok.ok, true, JSON.stringify(ok.issues));
  assert.match(ok.project!.notes!.find((n) => n.path.endsWith('lines[0].layout'))!.message, /belongs to ホラー \(horror\), switched off for random picks .* a pinned part is used anyway/);
  assert.equal(partsOfLoad(ok)[1].shots[0].layout, 'hrCctv');
});

test('pins: only the pinned categories of the pinned line change (plans of 72 configurations, every line, every category)', { skip }, () => {
  const lyr = [LYRICS, fs.readFileSync('examples/lyric-motion/lyrics/ja-marked.lrc', 'utf8'), fs.readFileSync('examples/lyric-motion/lyrics/zh-marked.lrc', 'utf8')];
  let runs = 0;
  const problems: string[] = [];
  for (const style of ['noir', 'magenta', 'acid']) for (const seed of [1, 99]) for (const lyrics of lyr) for (const flags of [{}, { unify: true }, { typeset: true }, { extra2: true, extra: true }]) {
    const d = J.defaultProject();
    const proj = { ...d, style, seed, lyrics, aspect: '16:9', fps: 30, keyBg: 'off', timing: { ...d.timing, snap: false }, ...flags };
    const P = resolvePins(J, proj, undefined, 0);
    for (const lp of P.parts) {
      if (lp.interlude || !lp.shots.length) continue;
      for (const k of CAT_KEYS) {
        const last = lp.shots[lp.shots.length - 1];
        let v: any;
        if (k === 'decor') v = J.DECOR_ORDER.filter((x: string) => !last.decor.includes(x)).slice(0, (lp.line % 3) + 1);
        else if (k === 'transition') {
          if (last.transitionOut === null) continue;
          v = last.transitionOut === 'none' ? J.TRANS_ORDER[lp.line % J.TRANS_ORDER.length] : 'none';
        } else if (k === 'effect') v = J.FXE_ORDER.find((x: string) => !J.FXE[x].builtin && x !== last.effect);
        else {
          const g = ({ treatment: 'treat', background: 'bg', camera: 'cam' } as Record<string, string>)[k] ?? k;
          v = J.order(g).find((x: string) => !J.registry(g)[x].special && lp.shots.every((s) => (s as any)[k] !== x) && (g !== 'layout' || J.LAYOUTS[x].fits([...lp.text.replace(/\s+/g, '')].length)));
        }
        const R = resolvePins(J, proj, [{ text: lp.text, ...(lp.count > 1 ? { nth: lp.nth } : {}), [fieldOf(k)]: v } as LineEntry], 0);
        runs++;
        const tag = `${style}/${seed}/${JSON.stringify(flags)} #${lp.n} ${k}=${JSON.stringify(v)}`;
        if (R.issues.some((i) => i.severity === 'error' || /also change/.test(i.message))) problems.push(`${tag}: ${R.issues.map((i) => i.message).join(' | ')}`);
        // every other line: the same parts (a transition into the next line: that shot's entrance / transition only)
        for (const x of R.parts) {
          if (x.line === lp.line) continue;
          const a = P.parts[x.line].shots.map((s) => ({ ...s, pinned: [] }));
          const b = x.shots.map((s) => ({ ...s, pinned: [] }));
          // (the entrance and how long it takes: the transition replaces it)
          if (k === 'transition' && x.line === lp.line + 1 && a[0] && b[0]) a[0] = { ...a[0], enter: b[0].enter, inDur: b[0].inDur };
          if (JSON.stringify(a) !== JSON.stringify(b)) problems.push(`${tag}: line #${x.n} changed`);
        }
        // the pinned line: the other categories as they were
        P.parts[lp.line].shots.forEach((s0, i) => {
          const s1 = R.parts[lp.line].shots[i];
          for (const o of CAT_KEYS) {
            if (o === k || (k === 'transition' && (o === 'exit' || o === 'enter')) || (k === 'decor' && o === 'treatment' && proj.typeset)) continue;
            const f = o === 'transition' ? 'transitionOut' : o;
            if (o === 'transition' && i === lp.shots.length - 1 && k === 'transition') continue;
            if (JSON.stringify((s0 as any)[f]) !== JSON.stringify((s1 as any)[f])) problems.push(`${tag}: its ${o} changed (shot ${i + 1})`);
          }
        });
      }
    }
  }
  assert.ok(runs > 2000, `${runs} pinned plans`);
  assert.deepEqual(problems.slice(0, 10), []);
});

test('pins: a pinned part that is not shown is named with the reason; a line\'s own seed changes no other line', { skip }, async () => {
  const P = partsOfLoad(await load(project(clipOf())));
  // a shot that takes over with a transition: its entrance is not shown
  const withTrans = P.find((p) => p.shots.length && P[p.line - 1]?.shots.at(-1)?.transitionOut && !['none', 'morph', null].includes(P[p.line - 1].shots.at(-1)!.transitionOut));
  const seeded = await load(project(clipOf({ lines: [{ text: P[0].text, seed: 5 }] })));
  assert.equal(seeded.ok, true);
  // the lines after it are locked to what they show without it (src/server/lyric-pins.ts): nothing else moves
  assert.deepEqual(seeded.issues.filter((i) => /also change/.test(i.message)).map((i) => i.message), []);
  const P1 = partsOfLoad(seeded);
  const sig = (p: LineParts) => JSON.stringify(p.shots.map(({ pinned: _, ...s }) => s));
  const moved = P.filter((p, li) => li !== 0 && !p.interlude && sig(p) !== sig(P1[li]));
  assert.deepEqual(moved.map((p) => p.n), [], 'a seed of its own changes line 1 alone');
  if (withTrans) {
    const r = await load(project(clipOf({ lines: [{ text: withTrans.text, enter: 'slideL' }] })));
    assert.match(r.issues.find((i) => i.path === 'tracks[0].clips[0].lines[0].enter')!.message, /the entrance "slideL" is not shown: the shot takes over from the one before with the transition .* pin "transitionOut": "none" on line #\d/);
  }
});

// ---------------------------------------------------------------- frame by frame (Chrome)
async function frameHashes(file: string): Promise<{ hashes: Record<string, string>; fps: number; frames: number; parts: LineParts[] }> {
  const ld = await loadProject(file);
  assert.equal(ld.ok, true, JSON.stringify(ld.issues.filter((i) => i.severity === 'error')));
  const p = ld.project!;
  const frames = Array.from({ length: p.frameCount }, (_, i) => i);
  const session = await openSession(ld, 2);
  const hashes: Record<string, string> = {};
  try {
    session.server.addSink('drop', () => {});
    const parts = await Promise.all(session.pages.map((page, r) => page.evaluate((o) => (window as any).__ave.renderFrames(o), { frames: frames.filter((_, i) => i % session.pages.length === r), scale: 1, sink: '/api/sink/drop', format: 'jpeg', quality: 0.3, hash: true })));
    for (const x of parts) Object.assign(hashes, x);
  } finally {
    await session.close();
  }
  return { hashes, fps: p.fps, frames: p.frameCount, parts: p.tracks[0].clips[0].props.lyricInfo.parts };
}
const differing = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).filter((f) => a[f] !== b[f]).map(Number).sort((x, y) => x - y);
const span = (fs2: number[]) => (fs2.length ? `${fs2[0]}–${fs2[fs2.length - 1]} (${fs2.length})` : 'none');

test('frames: a pin changes only the frames of its line; pinning what is shown changes no frame; a transition only the two lines it joins', { skip, timeout: 600000 }, async () => {
  const base0 = await frameHashes(write('f-base.json', project(clipOf())));
  const P = base0.parts;
  const lyricLines = P.filter((p) => !p.interlude);
  assert.ok(lyricLines.length === 4 && Object.keys(base0.hashes).length === base0.frames);
  // frames of a line: from its start to the next line's start (clip time; the clip starts at 0)
  const framesOf = (from: number, to: number) => Object.keys(base0.hashes).map(Number).filter((f) => f / base0.fps >= from - 1e-6 && f / base0.fps < to - 1e-6);
  // the frames a pin on line i may change: the line's own, and the first moments of the next line — the
  // engine's chromatic ghost copies show what was on screen 1.6/24 s before, and the picture moves in steps
  // (1/12 s by default), so up to 1.6/24 + 1/12 s; a transition or a morph into the next line shows both
  // shots for its whole length
  const GHOST = 1.6 / 24 + 1 / 12;
  const lineFrames = (parts: LineParts[], i: number) => {
    const join = parts[i].shots.at(-1)?.transitionDur ?? 0;
    return framesOf(parts[i].start, parts[i + 1] ? parts[i + 1].start + Math.max(join, GHOST) : Infinity);
  };
  const inside = (diff: number[], allowed: number[]) => diff.filter((f) => !allowed.includes(f));

  // 1. what every line shows now, pinned (every category): not one frame differs
  const cur = pinCurrent([], P.map((p) => ({ ...p })), lyricLines.map((p) => p.line));
  assert.ok(cur.length === 4 && cur.every((e) => e.layout || e.shots));
  const pinned = await frameHashes(write('f-current.json', project(clipOf({ lines: cur }))));
  assert.deepEqual(differing(base0.hashes, pinned.hashes), [], 'pinning what is shown changed frames');

  // 2. line 2: layout and entrance
  const L2 = P[1];
  const lay = L2.shots[0].layout === 'huge' ? 'center' : 'huge';
  const ent = L2.shots[0].enter === 'slideL' ? 'pop' : 'slideL';
  const v2 = await frameHashes(write('f-l2.json', project(clipOf({ lines: [{ text: L2.text, layout: lay, enter: ent }] }))));
  assert.equal(v2.parts[1].shots[0].layout, lay);
  const d2 = differing(base0.hashes, v2.hashes);
  const f2 = [...new Set([...lineFrames(P, 1), ...lineFrames(v2.parts, 1)])];
  assert.ok(d2.length > 0, 'the pin changed nothing');
  assert.deepEqual(inside(d2, f2), [], `frames outside line 2 (${span(f2)}) changed: ${span(d2)}`);

  // 3. line 3: hold, exit, two decorations (ave's part), treatment, background, camera, screen effect (ave's part)
  const L3 = P[2];
  const pick = (g: string, not: string) => J.order(g).find((x: string) => !J.registry(g)[x].special && x !== not && x !== 'none');
  const e3: LineEntry = { text: L3.text, hold: pick('hold', L3.shots[0].hold), decor: [...J.DECOR_ORDER.filter((x: string) => !L3.shots[0].decor.includes(x)).slice(0, 2)] as string[], treatment: pick('treat', L3.shots[0].treatment), background: pick('bg', L3.shots[0].background), camera: pick('cam', L3.shots[0].camera), effect: J.FXE_ORDER.find((x: string) => !J.FXE[x].builtin && x !== L3.shots[0].effect) };
  const v3 = await frameHashes(write('f-l3.json', project(clipOf({ lines: [e3] }))));
  for (const s of v3.parts[2].shots) {
    assert.deepEqual(s.decor, e3.decor);
    assert.equal(s.effect, e3.effect);
    assert.equal(s.background, e3.background);
  }
  const d3 = differing(base0.hashes, v3.hashes);
  const f3 = [...new Set([...lineFrames(P, 2), ...lineFrames(v3.parts, 2)])];
  assert.ok(d3.length > 0);
  assert.deepEqual(inside(d3, f3), [], `frames outside line 3 (${span(f3)}) changed: ${span(d3)}`);

  // 4. the transition from line 1 into line 2 (where they touch): the frames of those two lines only
  const L1 = P[0];
  const now = L1.shots.at(-1)!.transitionOut;
  if (now !== null && now !== 'morph') {
    const tr = now === 'none' ? J.TRANS_ORDER.find((x: string) => J.TRANS[x]) : 'none';
    const v4 = await frameHashes(write('f-l1t.json', project(clipOf({ lines: [{ text: L1.text, transitionOut: tr }] }))));
    assert.equal(v4.parts[0].shots.at(-1)!.transitionOut, tr);
    const d4 = differing(base0.hashes, v4.hashes);
    assert.ok(d4.length > 0);
    assert.deepEqual(inside(d4, [...new Set([...lineFrames(P, 0), ...lineFrames(P, 1), ...lineFrames(v4.parts, 1)])]), [], `frames outside lines 1–2 changed: ${span(d4)}`);
  }
});

test('ave lyric: show (lines, shots, pins), --time (the shot on screen), pin given parts and what is shown, unpin — minimal file edits', { skip }, async () => {
  const dir = tmpDir();
  const f = path.join(dir, 'cli.json');
  const src = ['{', '  // ave lyric test', '  "schemaVersion": 1,', '  "canvas": { "width": 320, "height": 180, "fps": 12 },', '  "tracks": [ { "id": "v", "type": "visual", "clips": [', `    ${JSON.stringify(clipOf())}`, '  ] } ]', '}', ''].join('\n');
  fs.writeFileSync(f, src);
  const ave = (...a: string[]) => spawnSync(process.execPath, ['ave.mjs', 'lyric', ...a], { encoding: 'utf8', windowsHide: true });
  const s = ave('show', f);
  assert.equal(s.status, 0, s.stderr);
  assert.match(s.stdout, /^#2 +00:02\.\d+–00:0\d\.\d+ +ひとりで歩く帰り道$/m);
  assert.match(s.stdout, /^ {4}shot 1\/\d+ .* layout \S+ · enter \S+ · hold \S+ · exit \S+ · decor \S+ · treatment \S+ · background \S+ · camera \S+ · effect \S+/m);
  const t = JSON.parse(ave('show', f, '--time', '3.5', '--json').stdout);
  assert.equal(t.times[0].clips[0].line.n, 2);
  assert.ok(t.times[0].clips[0].shot.layout);
  // pin given parts on line 2
  const p1 = ave('pin', f, '--line', '2', 'enter=slideL', 'layout=huge');
  assert.equal(p1.status, 0, p1.stderr);
  const after1 = fs.readFileSync(f, 'utf8');
  assert.equal(after1.split('\n').filter((l, i) => l !== src.split('\n')[i]).length, 1, 'one line of the file changed');
  assert.match(after1, /"lines": \[\{ "text": "ひとりで歩く帰り道", "enter": "slideL", "layout": "huge" \}\]/);
  assert.match(ave('show', f, '--line', '2').stdout, /layout huge\* · enter slideL\*/);
  // a wrong id: refused, nothing written
  const bad = ave('pin', f, '--line', '2', 'enter=slidel');
  assert.equal(bad.status, 3);
  assert.match(bad.stderr, /unknown entrance "slidel"; closest: "slideL"/);
  assert.equal(fs.readFileSync(f, 'utf8'), after1);
  // what lines 1 and 3 show now; then unpin everything: back to the original text
  assert.equal(ave('pin', f, '--line', '1,3').status, 0);
  const j = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\s*\/\/.*$/m, ''));
  assert.equal(j.tracks[0].clips[0].lines.length, 3);
  assert.equal(ave('unpin', f, '--all').status, 0);
  assert.equal(fs.readFileSync(f, 'utf8'), src);
});
