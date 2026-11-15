// What the lyric engine may pick and which lines a clip shows (docs/lyric-motion.md, "Choosing what the
// engine picks", "Several lyric clips in a row"): "deny" (ids, patterns, named lists), "moods", "schemes",
// "range"; and two clips back to back render like one, without a line cut off or shown twice.
// Skipped without a local copy of the engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { base, check } from './helpers.ts';
import { locateEngine, engineMeta } from '../src/server/lyric-engine.ts';
import { allowTargets, denyTargets, moodsOf, partSelection, schemeSubset } from '../src/server/lyric-select.ts';
import { resolvePins } from '../src/server/lyric-pins.ts';
import { enginePlanProject, engineProject } from '../src/server/lyric-clips.ts';
import { applyPlanPatch, CAT_KEYS, catOf, type LineParts } from '../src/core/lyric-parts.ts';
import { DENY_LISTS } from '../src/core/lyric-deny-lists.ts';
import { loadProject } from '../src/server/project-loader.ts';
import { cacheSubdir } from '../src/server/paths.ts';
import { openSession } from '../src/cli/session.ts';

const { engine } = locateEngine();
const skip = !engine && 'no local JIZURA engine found';
const J = engine ? engineMeta(engine).J : null;
const tmpDir = () => {
  const d = path.join(cacheSubdir('tmp'), `lyric-select-test-${process.pid}`);
  fs.mkdirSync(d, { recursive: true });
  return d;
};
// sample lyrics written for these tests
const LYRICS = ['[00:00.40]夜の街に灯りがともる', '[00:02.60]ひとりで歩く帰り道', '[00:05.00]風が少しだけ冷たい', '[00:07.00]それでも前を向いて!', '[00:09.20]明日の色を探して'].join('\n');
const JA = fs.readFileSync('examples/lyric-motion/lyrics/ja-marked.lrc', 'utf8');

test('schema: deny, moods, schemes, range', () => {
  const ok = check(base([{ type: 'lyricMotion', start: 0, duration: 5, lyrics: '[00:01.00]a', deny: ['@opaque', 'layout:kn*', 'slideL'], moods: ['calm'], schemes: 'dark-text', range: 'clip' }, { type: 'lyricMotion', start: 5, duration: 5, lyrics: '[00:01.00]a', schemes: [0, 1], range: { fromLine: 3, toLine: 9 } }, { type: 'lyricMotion', start: 5, duration: 5, lyrics: '[00:01.00]a', range: { from: 30.5, to: 70 } }]));
  assert.deepEqual(ok.errors, []);
  const bad = check(base([{ type: 'lyricMotion', start: 0, duration: 5, lyrics: 'x', schemes: 'dark', range: 'all', moods: [] }]));
  const msgs = bad.errors.map((e) => `${e.path}: ${e.message}`).join('\n');
  assert.match(msgs, /schemes/);
  assert.match(msgs, /range/);
  assert.match(msgs, /moods/);
});

test('old clips: no "enabled", no patch — the engine gets what it got before', () => {
  const p = engineProject({ look: 'noir', seed: 3 }, 30, '16:9');
  assert.equal('enabled' in p, false);
  assert.equal('overrides' in p, false);
});

const planOf = (proj: any) => resolvePins(J, proj, undefined, 0).plan;
const projectWith = (extra: Record<string, unknown>, lyrics = JA) => {
  const p0 = engineProject({ look: 'noir', seed: 3, ...extra }, 30, '16:9');
  return { p0, full: (en: any) => enginePlanProject(J, en ? { ...p0, enabled: en } : p0, lyrics) };
};

test('deny: ids, category:pattern, *:pattern, named lists — random picks never use them (40 plans); a pinned one is used (note)', { skip }, () => {
  assert.deepEqual(denyTargets(J, 'slideL').parts, ['enter:slideL']);
  assert.ok(denyTargets(J, 'layout:kn*').parts.every((p) => /^layout:kn/.test(p)) && denyTargets(J, 'layout:kn*').parts.length > 5);
  assert.ok(denyTargets(J, '*:hr*').parts.some((p) => p.startsWith('transition:hr')));
  assert.ok(denyTargets(J, 'cut').parts.includes('enter:cut') && denyTargets(J, 'cut').parts.includes('exit:cut'), 'an id of several categories: all of them');
  for (const name of Object.keys(DENY_LISTS)) assert.ok(denyTargets(J, `@${name}`).parts.length > 3, name);
  assert.match(denyTargets(J, '@opaqe').error!, /unknown list "@opaqe" \(did you mean "opaque"\?\)/);
  const deny = ['@opaque', '@slates', '@3d', '@ui', 'layout:kn*', 'decor:*Bubble*'];
  const sel = partSelection(J, { ...J.defaultProject(), extra: true, extra2: true }, deny, undefined);
  assert.equal(sel.issues.filter((i) => i.severity === 'error').length, 0);
  let cuts = 0;
  for (const look of ['noir', 'magenta', 'paper', 'acid']) for (const seed of [1, 2, 3, 4, 5]) for (const unify of [false, true]) {
    const p0 = engineProject({ look, seed, unify, parts: { extra: true, extra2: true } }, 30, '16:9');
    const plan = planOf(enginePlanProject(J, { ...p0, enabled: sel.enabled }, JA));
    for (const c of plan.cuts) {
      if (c.line < 0 || c.utext == null) continue;
      cuts++;
      for (const [k, v] of [['layout', c.layout], ['enter', c.enter], ['exit', c.exit], ['hold', c.hold], ['treatment', c.treat], ['background', c.bg], ['camera', c.cam], ['transition', c.trans]] as Array<[string, string]>)
        if (v) assert.ok(!sel.off.has(`${k}:${v}`), `${look}/${seed}: ${k} ${v} is denied`);
      for (const d of c.decor) assert.ok(!sel.off.has(`decor:${d.id}`), `decor ${d.id} is denied`);
    }
  }
  assert.ok(cuts > 300, `${cuts} cuts`);
  // a denied part pinned on a line: used, with a note
  const { full } = projectWith({});
  const r = resolvePins(J, full(sel.enabled), [{ text: '言えなかったことは', layout: 'cube' }], 0, sel.off);
  assert.equal(r.parts.find((x) => x.text === '言えなかったことは')!.shots[0].layout, 'cube');
  assert.match(r.issues.find((i) => i.severity === 'note' && /deny/.test(i.message))!.message, /"cube" .* is in "deny" .* pinned, it is used anyway/);
});

test('allow: random picks only from the listed parts, in the categories the list names (40 plans); @readable and @still-mv resolve; a list of one kind is not taken for the other', { skip }, () => {
  const allowed = new Set(allowTargets(J, '@readable').parts);
  assert.ok(allowed.has('layout:center') && allowed.has('enter:fadeStagger') && !allowed.has('layout:vcols'));
  assert.ok(denyTargets(J, '@still-mv').parts.includes('layout:pill') && denyTargets(J, '@still-mv').parts.includes('exit:spinOut'));
  assert.match(denyTargets(J, '@readable').error!, /unknown list "@readable" \("@readable" is a list for "allow"\)/);
  assert.match(allowTargets(J, '@still-mv').error!, /"@still-mv" is a list for "deny"/);
  const sel = partSelection(J, J.defaultProject(), ['@still-mv'], undefined, ['@readable']);
  assert.deepEqual(sel.issues.filter((i) => i.severity !== 'note'), [], 'decor / effect / transition reduced to their plain part on purpose: no warning');
  const cats = new Set([...allowed].map((p) => p.split(':')[0]));
  let cuts = 0;
  for (const look of ['ocean', 'sunset', 'sumi', 'paper']) for (const seed of [1, 2, 3, 4, 5]) for (const unify of [false, true]) {
    const p0 = engineProject({ look, seed, unify }, 30, '16:9');
    const plan = planOf(enginePlanProject(J, { ...p0, enabled: sel.enabled }, JA));
    for (const c of plan.cuts) {
      if (c.line < 0 || c.utext == null) continue;
      cuts++;
      for (const [k, v] of [['layout', c.layout], ['enter', c.enter], ['exit', c.exit], ['hold', c.hold], ['camera', c.cam]] as Array<[string, string]>)
        if (v && v !== 'cut' && cats.has(k)) assert.ok(allowed.has(`${k}:${v}`), `${look}/${seed}: ${k} ${v} is not in @readable`);
      for (const d of c.decor) assert.ok(allowed.has(`decor:${d.id}`), `decor ${d.id} is not in @readable`);
    }
  }
  assert.ok(cuts > 300, `${cuts} cuts`);
  // the field validates and reaches the engine; a part not in the engine is named
  const ok = check(base([{ type: 'lyricMotion', start: 0, duration: 5, lyrics: '[00:01.00]a', allow: ['@readable', 'layout:nosuch*'] }]));
  assert.deepEqual(ok.errors, []);
});

test('moods: random picks only from parts with one of those mood tags (parts without tags stay)', { skip }, () => {
  assert.deepEqual(moodsOf(J), ['calm', 'editorial', 'emotional', 'glitch', 'graphic', 'horror', 'pop']);
  const moods = ['calm', 'emotional'];
  const sel = partSelection(J, J.defaultProject(), undefined, moods);
  let n = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const p0 = engineProject({ look: 'noir', seed }, 30, '16:9');
    const plan = planOf(enginePlanProject(J, { ...p0, enabled: sel.enabled }, JA));
    for (const c of plan.cuts) {
      if (c.line < 0 || c.utext == null) continue;
      for (const [k, v] of [['layout', c.layout], ['enter', c.enter], ['hold', c.hold], ['camera', c.cam]] as Array<[string, string]>) {
        const tags: string[] = J.registry(catOf(k as any)!.group)[v]?.tags ?? [];
        assert.ok(!tags.length || tags.some((t) => moods.includes(t)), `${k} ${v} has tags ${tags}`);
        n++;
      }
    }
  }
  assert.ok(n > 100);
});

test('schemes: dark text / light text / indices — every cut on one of them; a style without such schemes keeps its own (warned)', { skip }, () => {
  const { p0 } = projectWith({});
  const full = enginePlanProject(J, p0, JA);
  const st = J.resolveStyle(full);
  const dark = schemeSubset(J, full, 'dark-text');
  assert.ok(dark.indices!.length >= 1);
  for (const i of dark.indices!) assert.ok(J.lum(st.schemes[i].fg) < J.lum(st.schemes[i].bg));
  const plan = planOf(full);
  applyPlanPatch(J, plan, { schemes: dark.indices! }, full);
  assert.ok(plan.cuts.every((c: any) => dark.indices!.includes(c.scheme)));
  const light = schemeSubset(J, full, 'light-text');
  for (const i of light.indices!) assert.ok(J.lum(st.schemes[i].fg) > J.lum(st.schemes[i].bg));
  const hud = enginePlanProject(J, engineProject({ look: 'hud' }, 30, '16:9'), JA);
  const none = schemeSubset(J, hud, 'dark-text');
  assert.equal(none.indices, null);
  assert.match(none.issues[0].message, /the style "hud" has no colour scheme with dark text .* the engine's own choice is kept/);
  assert.match(schemeSubset(J, full, [0, 9]).issues[0].message, /has 2 colour schemes .*: no 9/);
});

// ---------------------------------------------------------------- several clips in a row
const clip = (id: string, start: number, duration: number, extra: Record<string, unknown> = {}) => ({ id, type: 'lyricMotion', start, duration, offset: start, lyrics: LYRICS, look: 'noir', seed: 3, range: 'clip', ...extra });
const film = (clips: unknown[]) => ({ schemaVersion: 1, canvas: { width: 320, height: 180, fps: 12 }, tracks: [{ id: 'bg', type: 'visual', clips: [{ id: 'bg', type: 'color', color: '#203040', start: 0, duration: 11.5 }] }, { id: 'v', type: 'visual', clips }] });
const write = (name: string, p: unknown) => {
  const f = path.join(tmpDir(), name);
  fs.writeFileSync(f, JSON.stringify(p, null, 1));
  return f;
};
const partsOf = (r: Awaited<ReturnType<typeof loadProject>>, i = 0): LineParts[] => r.project!.tracks[1].clips[i].props.lyricInfo.parts;

test('range: "clip" — each line in the clip where it starts; a line that runs past the clip is named with the fix; line spans and times', { skip }, async () => {
  // boundary at a line start (5.0 s; clip times are whole frames: 60 at 12 fps): lines 1–2 in a, 3–5 in b, nothing cut, nothing twice
  const ok = await loadProject(write('rows.json', film([clip('a', 0, 5), clip('b', 5, 6.5)])));
  assert.equal(ok.ok, true, JSON.stringify(ok.issues.filter((i) => i.severity === 'error')));
  assert.deepEqual(partsOf(ok, 0).map((p) => p.n), [1, 2]);
  assert.deepEqual(partsOf(ok, 1).map((p) => p.n), [3, 4, 5]);
  assert.deepEqual(ok.issues.filter((i) => /range/.test(i.path)), []);
  // boundary inside line 3 (5.0–7.0 s), at 5.5 s: line 3 stays in a (it starts there) and is cut — named, with the
  // fix; b does not repeat it
  const mid = await loadProject(write('mid.json', film([clip('a', 0, 5.5), clip('b', 5.5, 6)])));
  assert.deepEqual(partsOf(mid, 0).map((p) => p.n), [1, 2, 3]);
  assert.deepEqual(partsOf(mid, 1).map((p) => p.n), [4, 5]);
  assert.match(mid.issues.find((i) => i.path === 'tracks[1].clips[0].range')!.message, /line #3 "風が少しだけ冷たい" starts in this clip \(lyric time 00:05\.00\) but ends 1\.50 s after it: lengthen the clip by that, or let the next clip start where the line starts/);
  // the next clip starts 0.2 s before line 3 (typeset shows lines 0.2 s early: exactly on the boundary), the first
  // one at a time of 3 decimals between two frames: line 3 in b only, no warning (it was in both, and a warned)
  const at30 = (p: any) => ({ ...p, canvas: { ...p.canvas, fps: 30 } });
  const lead = await loadProject(write('lead.json', at30(film([clip('a', 0.034, 4.766, { typeset: true }), clip('b', 4.8, 6.7, { typeset: true })]))));
  assert.deepEqual(partsOf(lead, 0).map((p) => p.n), [1, 2]);
  assert.deepEqual(partsOf(lead, 1).map((p) => p.n), [3, 4, 5]);
  assert.deepEqual(lead.issues.filter((i) => /range/.test(i.path)), []);
  // a span of lines, a span of time
  const lines = await loadProject(write('lines.json', film([clip('a', 0, 11.5, { range: { fromLine: 2, toLine: 3 } })])));
  assert.deepEqual(partsOf(lines).map((p) => p.n), [2, 3]);
  const span = await loadProject(write('span.json', film([clip('a', 0, 11.5, { range: { from: 4.5, to: 9.2 } })])));
  assert.deepEqual(partsOf(span).map((p) => p.n), [3, 4]);
  assert.deepEqual(span.project!.tracks[1].clips[0].props.lyricInfo.lines.map((l: any) => l.text), ['風が少しだけ冷たい', 'それでも前を向いて']);
  // the command line: --line takes the numbers `ave lyric show` prints (the song's), also in a clip with a range
  const ave = (...a: string[]) => spawnSync(process.execPath, [path.resolve('ave.mjs'), ...a], { encoding: 'utf8', windowsHide: true });
  const shown = ave('lyric', 'show', path.join(tmpDir(), 'rows.json'), '--clip', 'b', '--line', '4');
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /#4 .*それでも前を向いて/);
  const outside = ave('lyric', 'show', path.join(tmpDir(), 'rows.json'), '--clip', 'b', '--line', '1');
  assert.match(outside.stderr, /--line 1: the clip shows lines 3–5 \(ave lyric show\)/);
  // pinning a line of the second clip (its parts are not indexed by line number)
  const pinFile = write('rows-pin.json', film([clip('a', 0, 5), clip('b', 5, 6.5)]));
  const pinned = ave('lyric', 'pin', pinFile, '--clip', 'b', '--line', '4', 'layout=center');
  assert.match(pinned.stdout, /pinned layout=center — line #4 of "b"/, pinned.stderr);
  assert.match(ave('lyric', 'show', pinFile, '--clip', 'b', '--line', '4').stdout, /layout center\*/);
  assert.match(ave('lyric', 'unpin', pinFile, '--clip', 'b', '--line', '4').stdout, /unpinned everything — line #4 of "b"/);
});

async function frameHashes(file: string): Promise<{ hashes: Record<string, string>; fps: number }> {
  const ld = await loadProject(file);
  assert.equal(ld.ok, true, JSON.stringify(ld.issues.filter((i) => i.severity === 'error')));
  const frames = Array.from({ length: ld.project!.frameCount }, (_, i) => i);
  const session = await openSession(ld, 2);
  const hashes: Record<string, string> = {};
  try {
    session.server.addSink('drop', () => {});
    const parts = await Promise.all(session.pages.map((page, r) => page.evaluate((o) => (window as any).__ave.renderFrames(o), { frames: frames.filter((_, i) => i % session.pages.length === r), scale: 1, sink: '/api/sink/drop', format: 'jpeg', quality: 0.3, hash: true })));
    for (const x of parts) Object.assign(hashes, x);
  } finally {
    await session.close();
  }
  return { hashes, fps: ld.project!.fps };
}

test('frames: two clips back to back with "range": "clip" — the first = one clip over the whole song until the boundary; the second = the same clip without a range, except its first moments (no ghosts / transition of the line before: it belongs to the first clip)', { skip, timeout: 600000 }, async () => {
  const one = await frameHashes(write('one.json', film([clip('a', 0, 11.5, { range: undefined })])));
  const two = await frameHashes(write('two.json', film([clip('a', 0, 5), clip('b', 5, 6.5)])));
  const free = await frameHashes(write('two-free.json', film([clip('a', 0, 5, { range: undefined }), clip('b', 5, 6.5, { range: undefined })])));
  const frames = Object.keys(one.hashes).map(Number).sort((a, b) => a - b);
  assert.ok(frames.length > 100);
  const T = 5 * one.fps;
  // the first clip (time = film time): frame for frame the single clip
  const d1 = frames.filter((f) => f < T && one.hashes[f] !== two.hashes[f]);
  assert.deepEqual(d1, [], `first clip: frames that differ from one clip: ${d1.join(', ')}`);
  // the second clip (lyric time = clip time + offset; compared with the same clip without "range"): the same
  // except its first moments — the engine's ghost copies (1.6/24 s + a step) or a transition of line 2 into line
  // 3 (≤ 0.6 s) are not drawn there, line 2 being the first clip's
  const d2 = frames.filter((f) => f >= T && free.hashes[f] !== two.hashes[f]);
  assert.deepEqual(d2.filter((f) => f >= T + 0.6 * one.fps), [], `second clip: frames that differ from the clip without a range: ${d2.join(', ')}`);
});
