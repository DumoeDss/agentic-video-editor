#!/usr/bin/env node
// The storyboard of a still MV: which part of the song gets which composition of the picture, which light
// (palette), which lyric treatment — written as a small table you can read and edit, then turned into the
// film's tracks, then checked.
//
//   node storyboard.mjs draft film.json --analysis analysis/song.json --scene art/scene.json --lyrics lyrics/mv.lrc
//                       [--title "…"] [--artist "…"] [--text motion|plain] -o storyboard.json
//   node storyboard.mjs fill storyboard.json [--force]  (after correcting "part" / "from" / "to": the rest again)
//   node storyboard.mjs apply storyboard.json film.json [--no-import-pins]
//   node storyboard.mjs check film.json [--storyboard storyboard.json] [--window 20] [--no-words] [--no-fonts]
//   node storyboard.mjs pins film.json [--merge storyboard.json]   (a film's pinned lines as "lyricEngine.lines")
//
// The order: draft → correct the parts → fill → change any field by hand → apply → choose the lyric engine's
// direction per part (try parts with `ave lyric try`, write them into "lyricEngine") → apply → check → render →
// pin the lines that do not read (`ave lyric pin`) → apply again. Every step can be run again at any time:
// draft: cuts the song into shots of about 8 bars at the section lines of `ave beats --write`, names each part
//   (intro, verse, pre, chorus, interlude, bridge, last-chorus, outro — from where the lyrics are and which
//   lines repeat), and gives every part its default composition, camera move, palette and text colour (the one
//   with more quiet room in the picture: art/scene.json "quiet", measured by scenery.mjs); the film's one lyric
//   style (look, font roles, colours: the template's, decided for the song in the style step) goes in
//   "lyricEngine". Prints the table. Writes a new storyboard: run it once.
// fill: the same defaults again after you corrected the parts. A field fill set is remembered in the shot's
//   "auto"; a field you changed since is yours and stays (marked * in the table). --force sets them all again.
// apply: rewrites the film's tracks from the storyboard (camera, parallax layers, palettes, particles, beat
//   kicks, flashes, lyrics, title and end cards, grain). Keeps canvas, beats, markers, styles. The lyric engine is
//   whole unless "lyricEngine" steers it — for the film, per part ("parts"), per shot ("engine"): pools, moods,
//   schemes, fx, part sets, a full-screen card ("mode": "full"), the words in a quiet box ("place": "quiet").
//   Pinned lines: the storyboard's and what ave lyric pin / unpin did in film.json since the last apply
//   ("applied") — a film.json copied from another project brings its pins along: --no-import-pins leaves them
//   out. Ends with what the lyric engine can never draw of what the storyboard names ("random picks:" issues).
// check: renders the picture without lyrics at 1/8 size and measures what a viewer feels: the longest time the
//   picture stays the same (composition and colour), the first and last frames, how different the choruses
//   look from the verses (the picture: composition, light — not the lyric look); names lines cut where a lyric
//   clip ends, and pickups (lines that start before their part); "one film": the font families the lyric engine
//   really draws (ave lyric fonts), the looks and the colours of the lyric clips; renders the lyrics every 2 s
//   with and without the words and lists the frames whose words sit on busy or bright places (a hint to look
//   at, not a rule). Prints PASS / FAIL per rule with the times to look at.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { bestBox, cellAt, decodePng, detailOf, lumaOf } from './scenery/quiet.mjs';

// ------------------------------------------------------------------ small helpers

/** flags without a value (a file name after them is a positional) */
const BOOL_FLAGS = new Set(['force', 'no-words', 'no-fonts', 'no-import-pins']);

function args() {
  const a = process.argv.slice(2);
  const pos = [];
  const o = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '-o') o.o = a[++i];
    else if (a[i].startsWith('--')) {
      const k = a[i].slice(2);
      if (!BOOL_FLAGS.has(k) && i + 1 < a.length && !a[i + 1].startsWith('--')) o[k] = a[++i];
      else o[k] = true;
    } else pos.push(a[i]);
  }
  return { pos, o };
}
const die = (m, code = 2) => {
  console.error(m);
  process.exit(code);
};
/** JSON with comments and trailing commas (a project file) */
function jsonc(text) {
  let o = '';
  for (let i = 0, str = false; i < text.length; i++) {
    const c = text[i];
    if (str) {
      o += c;
      if (c === '\\') o += text[++i];
      else if (c === '"') str = false;
    } else if (c === '"') (str = true), (o += c);
    else if (c === '/' && text[i + 1] === '/') while (i < text.length && text[i] !== '\n') i++;
    else if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
    } else o += c;
  }
  return JSON.parse(o.replace(/,(\s*[}\]])/g, '$1'));
}
const read = (f) => jsonc(fs.readFileSync(f, 'utf8'));
const r3 = (v) => Math.round(v * 1000) / 1000;
const mmss = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

/**
 * The lyric lines of an LRC file: time, text (markup removed), the raw text, repeated or not. `lines.endMark`: the
 * time of an end mark after the last line (a bare time stamp, or "-", "…", "♪") — where the last line stops
 * being sung — or null.
 */
function readLrc(file) {
  const lines = [];
  const marks = [];
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (/^\s*\{.*\}\s*$/.test(raw)) continue; // a player's JSON credits line
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!stamps.length) continue;
    const body = raw.replace(/\[[^\]]*\]/g, '').trim();
    if (/^(作词|作曲|编曲|作詞|編曲|词|曲|Lyrics?|Composer|Arranger|Lyricist)\s*[:：]/i.test(body)) continue;
    if (!body || !/[\p{L}\p{N}]/u.test(body)) {
      // an end mark ("-", "…") or a bare time stamp, not a line
      for (const s of stamps) marks.push(Number(s[1]) * 60 + Number(s[2]));
      continue;
    }
    const text = body.replace(/\|.*$/, '').replace(/[*!]/g, '').replace(/\//g, ' ').trim();
    for (const s of stamps) lines.push({ time: Number(s[1]) * 60 + Number(s[2]), text, raw: body, kime: /!\s*(\|.*)?$/.test(body) });
  }
  lines.sort((a, b) => a.time - b.time);
  const count = new Map();
  for (const l of lines) {
    l.key = textKey(l.text);
    count.set(l.key, (count.get(l.key) ?? 0) + 1);
    l.occ = count.get(l.key); // the how-many-th time this text is sung (pins' "nth")
  }
  for (const l of lines) l.repeated = count.get(l.key) > 1;
  const last = lines[lines.length - 1]?.time ?? Infinity;
  lines.endMark = marks.filter((t) => t > last + 0.3).sort((a, b) => a - b)[0] ?? null;
  return lines;
}

/** A last line is held this long at most (when neither an end mark nor the music's end says sooner). */
const LAST_HOLD = 8;

/**
 * Until when the last line is sung (film time): the lyrics' end mark, else the music's end ("end" of the
 * storyboard: where the sound stops), at most LAST_HOLD s after the line starts.
 */
function lastLineEnd(sb, lines) {
  return lastLineEndOf(sb, lines)?.t ?? null;
}

/**
 * The same, with where it comes from: the lyrics' end mark when it is the soonest; the music's end ("end", where the
 * sound stops) — also when an end mark comes later than that (the film does not run past the music); or LAST_HOLD s
 * after the line starts.
 */
function lastLineEndOf(sb, lines) {
  const last = lines[lines.length - 1];
  if (!last) return null;
  const c = [
    { t: lines.endMark ?? Infinity, from: "the lyrics' end mark" },
    { t: sb.end, from: lines.endMark != null && lines.endMark > sb.end ? "the music's end (the lyrics' end mark is later)" : "the music's end" },
    { t: last.time + LAST_HOLD, from: `${LAST_HOLD} s after it starts (at most)` },
  ].sort((a, b) => a.t - b.t)[0];
  return { t: r3(c.t), from: c.from };
}

// ------------------------------------------------------------------ defaults (each with its reason)

// Which composition each part gets, shot after shot (names of scene.json "framings"; "detail" = the theme's own
// one). Reasons: the verse stays near the subject (the song's "I" speaks); the pre-chorus closes in (tension);
// the chorus opens out to the sky (release); the interlude looks at the light (no words: the picture speaks);
// the bridge is the closest and quietest; the last chorus is the widest; the outro pulls back (farewell).
const FRAMINGS = {
  intro: ['full'],
  verse: ['subject', 'detail'],
  pre: ['close'],
  chorus: ['wide', 'sky', 'light', 'full'],
  interlude: ['light', 'sky'],
  bridge: ['close', 'subject'],
  'last-chorus': ['full', 'sky', 'wide', 'light'],
  outro: ['wide'],
};
// How the camera moves inside a shot: push = slowly closer (verse, tension), drift = slowly sideways (open
// parts), pull = slowly back (endings).
const MOVES = { intro: 'push', verse: 'push', pre: 'push', chorus: 'drift', interlude: 'drift', bridge: 'push', 'last-chorus': 'drift', outro: 'pull' };
// Particles: few and slow when the song is quiet, more when it opens.
const PARTICLES = { intro: 'calm', verse: 'calm', pre: null, chorus: 'open', interlude: 'calm', bridge: null, 'last-chorus': 'open', outro: 'calm' };
// The lyric engine's style for the whole film (the style step, 11-style.md): one look; its font roles pinned, one
// font each (display / serif / body; at most 3 families in the film); one accent and two ghost colours for every
// clip. A chorus opens with the same type — bigger, heavier, another layout, a wider framing, more particles,
// another light — not with another look. These are the template's (gold: one mincho voice, readable as light text
// over dark pictures and as dark text over light ones); the agent decides the film's own for the song.
const STYLE = {
  look: 'gold',
  fontRoles: { display: 'shippori', serif: 'mincho', body: 'mincho_light' },
  colors: { accent: '#FFA552', ghostA: '#39C6E0', ghostB: '#C8373A' },
};
// "one film" (check): at most this many font families drawn in the film (the HUD's mono face not counted) — the
// type system of a hand-made 文字PV keeps 3 families per section at most (the reference example's style bible:
// vocaloid-style-mv-pipeline examples/zanko/STYLE_RESEARCH.md, §0 rule 4 and §6.2);
// one film is one section of type here, so the film keeps it. One look, a second one for one or two parts with a
// reason ("styleWhy"), the same colours everywhere.
const FONT_FAMILIES = 3;
const SECOND_LOOK_PARTS = 2;
const OPEN = new Set(['chorus', 'last-chorus']);

// ------------------------------------------------------------------ draft

function draft(o, pos) {
  const film = pos[0];
  if (!film || !o.analysis || !o.scene || !o.lyrics || !o.o)
    die('usage: node storyboard.mjs draft film.json --analysis analysis/song.json --scene art/scene.json --lyrics lyrics/mv.lrc [--title "…"] [--artist "…"] [--text motion|plain] -o storyboard.json');
  const an = read(o.analysis);
  const scene = read(o.scene);
  const lines = readLrc(o.lyrics);
  if (!lines.length) die(`${o.lyrics}: no timed lyric lines`);
  const bars = an.downbeats?.length ? an.downbeats : an.bars;
  // the music's end: where the sound stops ("silence" of ave beats), not its last loud sound ("end"): a last line
  // or a last chord fades out after that — the song's file end when it never goes silent
  const end = an.music ? Math.max(an.music.end, an.music.silence ?? an.duration ?? an.music.end) : an.duration;
  const firstLine = lines[0].time;
  const lastLine = lines[lines.length - 1].time;
  // blocks: each section cut into about 8 bars (a shot), the rest of fewer than 4 bars joins the block before
  const blocks = [];
  const secs = an.sections ?? [];
  const intro0 = 0;
  if (secs.length && secs[0].start > 0.5) blocks.push({ start: intro0, end: secs[0].start, energy: -20, group: '-' });
  for (const s of secs) {
    const b0 = s.bar;
    const n = s.bars;
    let k = 0;
    while (k < n) {
      let len = Math.min(8, n - k);
      if (n - k - len > 0 && n - k - len < 4) len = n - k;
      const t0 = k === 0 ? s.start : bars[b0 + k] ?? s.start;
      const t1 = k + len >= n ? s.end : bars[b0 + k + len] ?? s.end;
      blocks.push({ start: r3(t0), end: r3(t1), bars: len, energy: s.energy, group: s.group });
      k += len;
    }
  }
  if (blocks.length && blocks[blocks.length - 1].end < end - 0.5) blocks.push({ start: blocks[blocks.length - 1].end, end: r3(end), energy: -20, group: '-' });
  // parts. A chorus is loud and bright: the block's loudness and its high band (cymbals, the hook's
  // brightness), against the song's other sung blocks — a guess; correct it by the lyrics (see the help)
  const env = an.envelope;
  const db = (a, b, key) => {
    if (!env?.[key]) return 0;
    let s = 0;
    let n = 0;
    for (let i = Math.floor(a * env.fps); i < b * env.fps && i < env[key].length; i++) (s += env[key][i] ** 2), n++;
    return 10 * Math.log10(s / Math.max(1, n) + 1e-9);
  };
  for (const b of blocks) {
    b.lines = lines.filter((l) => l.time >= b.start - 0.4 && l.time < b.end - 0.4);
    b.score = (db(b.start, b.end, 'rms') + db(b.start, b.end, 'high')) / 2;
  }
  const sung = blocks.filter((b) => b.lines.length).map((b) => b.score).sort((a, b) => a - b);
  const pct = (q) => sung[Math.min(sung.length - 1, Math.floor(q * sung.length))] ?? 0;
  const loud = (pct(0.25) + pct(0.9)) / 2;
  for (const b of blocks) {
    if (b.end <= firstLine + 0.4) b.part = 'intro';
    else if (b.start > lastLine + 1) b.part = 'outro';
    else if (!b.lines.length) b.part = 'interlude';
    else if (b.score >= loud) b.part = 'chorus';
    else b.part = 'verse';
  }
  for (let i = 0; i < blocks.length - 1; i++) if (blocks[i].part === 'verse' && blocks[i + 1].part === 'chorus') blocks[i].part = 'pre';
  // chorus runs: the last one is the last chorus; verses after the second run and before the last are the bridge
  const runs = [];
  blocks.forEach((b, i) => {
    if (b.part !== 'chorus') return;
    if (runs.length && runs[runs.length - 1].end === i - 1) runs[runs.length - 1].end = i;
    else runs.push({ start: i, end: i });
  });
  if (runs.length >= 2) {
    const last = runs[runs.length - 1];
    for (let i = last.start; i <= last.end; i++) blocks[i].part = 'last-chorus';
    for (let i = runs[1].end + 1; i < last.start; i++) if (blocks[i].part === 'verse' || blocks[i].part === 'pre') blocks[i].part = 'bridge';
  }
  const sb = {
    help: HELP,
    film,
    scene: o.scene,
    lyrics: o.lyrics,
    title: o.title ?? '',
    artist: o.artist ?? '',
    palettes: (o.palettes ? o.palettes.split(',') : scene.palettes.map((p) => p.name)).filter(Boolean),
    text: o.text ?? 'motion',
    end: r3(end),
    // the lyric engine for every lyric clip (apply copies it; edit here, never in film.json): the film's one style
    // (look, font roles, colours — decide them for the song: 11-style.md), a line sung again shown as the first time
    // ("repeats"), and the whole engine — every part set on — unless you narrow it: for the film ("allow" / "deny" /
    // "moods" / "sets" / "fx" …), per part of the song ("parts": { "chorus": { … } }) or per shot (a shot's
    // "engine"); "lines" = parts pinned on lines (see the help)
    lyricEngine: { look: STYLE.look, fontRoles: { ...STYLE.fontRoles }, colors: { ...STYLE.colors }, repeats: 'same', allow: [], deny: [], sets: {}, parts: {}, lines: [] },
    shots: blocks.map((b) => ({ from: b.start, to: b.end, part: b.part })),
  };
  derive(sb, scene, lines, bars, true);
  fs.writeFileSync(o.o, JSON.stringify(sb, null, 2) + '\n');
  table(sb, o.o);
  return 0;
}

/** Bar lines of the film (its beat map "beats": the first beat is a downbeat), for cutting long shots. */
function barsOfFilm(file) {
  try {
    const p = read(file);
    const per = p.beatsPerBar ?? 4;
    return (p.beats ?? []).filter((_, i) => i % per === 0);
  } catch {
    return [];
  }
}

const HELP = {
  part:
    'intro | verse | pre | chorus | interlude | bridge | last-chorus | outro. GUESSED from loudness: correct it by the lyrics — ' +
    "a chorus holds the song's hook (often its title words; the choruses start alike), a pre-chorus is the short climb right before it, " +
    'the bridge is the different part after the second chorus, the last chorus is the final one, an interlude has no lyrics. Move "from" / "to" ' +
    'to where a part really starts (cut a shot in two by copying its row); then run `node storyboard.mjs fill storyboard.json`: it sets the ' +
    'other fields from the parts. ORDER: draft (once) → correct part / from / to → fill → change single fields by hand → apply. fill and ' +
    'apply can be run again at any time: fill keeps every field you changed by hand (it compares with "auto", the value it set) and ' +
    'only redoes the ones it set itself — `fill --force` redoes them all; apply rewrites film.json from this file',
  framing: 'a name of art/scene.json "framings" (full, wide, sky, light, subject, close, and the theme\'s own one)',
  move: 'push (slowly closer) | drift (slowly sideways) | pull (slowly back) | still',
  palette: 'a palette of art/scene.json; a change between two shots cross-fades over one bar',
  particles: 'calm | open | null (none)',
  lyrics: 'motion (the lyric engine) | plain (text clips) | none',
  look: 'not set by fill: the lyric look is the film\'s ("lyricEngine.look"). A shot of its own look is an exception: give its "engine" a "look" and a "styleWhy" (why this shot looks otherwise); check counts the looks',
  text: 'light | dark — the words\' colour; fill picks the one that has the bigger quiet area in the shot (light words on dark flat sky …)',
  media: 'not set by fill: a picture or a video of its own for this shot (the user\'s pictures, generated ones, footage), path relative to this file — it covers the painted picture for the shot (a picture pushes in slowly unless "move" is "still"; a video plays muted), graded like the rest; set "text" by its brightness. "in": the second of the video the shot starts at; "speed": 0.5 = slow motion. A project (.json, hand-made shot groups as long as the song) plays at the song\'s time ("in" defaults to the shot\'s "from")',
  auto: 'the values fill set (do not edit): a field that still has its auto value is fill\'s to change; one you changed is yours',
  lyricEngine:
    'the lyric engine, for the whole film. Its style first (11-style.md): "look" — one look for the film (ave list lyric-looks), "fontRoles" — ' +
    '{ "display", "serif", "body" }: one font of the engine each (at most 3 families in the film), "colors" — { "accent", "ghostA", "ghostB" }: ' +
    'the same in every clip; a part or a shot may have a second look for a reason ("look" + "styleWhy" in its direction; fontRoles and colors merge ' +
    'by key, so it keeps the film\'s fonts and colours). "repeats": "same" (default) — a line sung again is shown as the first time; "engine" — drawn anew. ' +
    'The parts: by default all of them (every part of every part set may be drawn). Narrow or steer them where you want, ' +
    'after trying parts on your own picture (ave lyric try): "allow" — random picks only from these parts (ids, "layout:ty*", lists ' +
    'like "@readable"), "deny" — never these, "moods" — only parts with these mood tags, "sets" — part sets switched off ' +
    '({ "horror": false }; the sets: extra, extra2, wa, typo, kinetic, horror — all on by default), "schemes" — "light-text" / "dark-text" / ' +
    '[indices] (default: the shot\'s "text"), "fx" — engine amounts (default: the engine\'s, flash off), "seed", "unify" (the engine\'s ' +
    '統一感 — part palettes, キメ, morphs between the shots of a line; default off as in the engine; "repeats" does not need it), "mode" — "layer" (words over the picture) or "full" (the engine takes the whole frame: its own ' +
    'background, a text card), "place" — "frame" (default: the engine uses the whole frame) or "quiet" (the words in the shot\'s quiet ' +
    'area, with a soft scrim when it is small), "backgrounds": false (no engine background graphics), "cameras": false (only the slow ' +
    'push), "split" — "line" (default: one shot a line; "/" in the lyrics cuts it there) or "engine" (the engine cuts by length and ' +
    '"fx.density", with a recap shot), "lineLook" — "line" (default: a line\'s shots keep one layout) or "shot". "parts": { "<part>": { the same fields } } gives a part its own direction (verse, chorus, bridge …), a shot\'s "engine" ' +
    'its own — the later wins ("deny" adds up; "allow" by category; "fx", "sets", "fontRoles", "colors" by key). "lines": parts pinned on lines ({ "text": "<the line>", "layout": "huge", … }); pins ' +
    'made with `ave lyric pin film.json …` are copied here by the next apply',
  applied: '"lyricEngine.applied": the pinned lines apply wrote last (do not edit): it tells a pin changed in film.json (ave lyric pin / unpin) from one changed here',
  engine: 'this shot\'s own lyric engine direction: the fields of "lyricEngine" (allow, deny, moods, sets, schemes, fx, seed, mode, place, backgrounds, cameras, look + styleWhy …), over its part\'s',
};

/** The fields that follow from the parts: composition, move, palette, particles, lyric treatment and look. */
function derive(sb, scene, lines, bars = [], force = false) {
  // a shot longer than 16 s is cut in two at the bar line nearest its middle: a new composition at least every
  // 16 s (the check allows 20)
  for (let i = 0; i < sb.shots.length; i++) {
    const s = sb.shots[i];
    if (s.to - s.from <= 16) continue;
    const mid = (s.from + s.to) / 2;
    const cut = bars.filter((t) => t > s.from + 4 && t < s.to - 4).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0] ?? mid;
    sb.shots.splice(i + 1, 0, { ...s, from: r3(cut) });
    s.to = r3(cut);
    i--;
  }
  const shots = sb.shots;
  const pals = sb.palettes;
  // palettes in time order: the first until the first chorus, the last from the last chorus, the others between
  const opens = shots.filter((s, i) => OPEN.has(s.part) && !(i > 0 && OPEN.has(shots[i - 1].part)));
  const chorusStarts = opens.map((s) => s.from);
  const lastStart = shots.find((s) => s.part === 'last-chorus')?.from ?? chorusStarts[chorusStarts.length - 1] ?? sb.end;
  const palAt = (t) => {
    if (pals.length === 1) return pals[0];
    if (t >= lastStart - 0.01) return pals[pals.length - 1];
    if (pals.length === 2 || !chorusStarts.length || t < chorusStarts[0] - 0.01) return pals[0];
    return pals[1 + Math.min(pals.length - 3, Math.floor(((t - chorusStarts[0]) / Math.max(1, lastStart - chorusStarts[0])) * (pals.length - 2)))];
  };
  const detail = Object.keys(scene.framings).find((k) => !['full', 'wide', 'sky', 'light', 'subject', 'close'].includes(k)) ?? 'wide';
  const count = {};
  shots.forEach((s, i) => {
    const prev = shots[i - 1];
    const k = prev && prev.part === s.part ? (count[s.part] ?? 0) + 1 : 0;
    count[s.part] = k;
    const list = FRAMINGS[s.part] ?? ['wide'];
    let framing = list[k % list.length];
    if (framing === 'detail') framing = detail;
    const pal = palAt(s.from);
    const key = scene.palettes.find((p) => p.name === pal)?.text ?? 'light';
    const ls = lines.filter((l) => l.time >= s.from - 0.4 && l.time < s.to - 0.4);
    const auto = s.auto ?? {};
    // a field still holding the value fill set last time (or empty) is fill's; one changed by hand stays
    const set = (f, v) => {
      if (force || s[f] === undefined || s[f] === '' || (f in auto && JSON.stringify(s[f]) === JSON.stringify(auto[f]))) {
        s[f] = v;
        auto[f] = v;
      }
    };
    s.from = r3(s.from);
    s.to = r3(s.to);
    set('palette', pal);
    set('move', MOVES[s.part] ?? 'drift');
    set('lyrics', ls.length ? sb.text ?? 'motion' : 'none');
    // the composition: the part's own (never the one of the shot before: the picture must keep changing). When the
    // shot puts its words in a quiet box ("place": "quiet"), a composition that has one: light words on dark flat
    // parts, or dark words on light ones (the palette's choice first); else the next composition of its part, then
    // sky / wide / light / full, that has one; if none has, the quietest of them
    let text = key;
    const E = engineFor(sb, s);
    const own = list.map((f) => (f === 'detail' ? detail : f));
    const prevF = shots[i - 1]?.framing;
    if (s.lyrics !== 'none' && scene.quiet && E.place !== 'quiet') {
      // the engine has the whole frame: the part's own composition (not the one of the shot before); the words'
      // colour that has more quiet room in it
      if (framing === prevF) framing = own.find((f) => f !== prevF && scene.framings[f]) ?? framing;
      const share = (t) => placeWords(scene, { ...s, framing, text: t }, i, [16, 9], scene.size)?.share ?? 0;
      text = share(key) >= share(key === 'dark' ? 'light' : 'dark') - 0.05 ? key : key === 'dark' ? 'light' : 'dark';
    } else if (s.lyrics !== 'none' && scene.quiet) {
      // "place": "quiet" — the words in a quiet box: the composition is chosen for it
      const tries = [...new Set([framing, ...own.slice(own.indexOf(framing) + 1), ...own, 'sky', 'wide', 'light', 'full'])].filter((f) => scene.framings[f] && f !== prevF);
      // the words are on screen longer than the shot: its first line can start before the cut (the lyric clip
      // starts 0.2 s before it, over the shot before), and the last line of the shot before can still be sung
      // after the cut (its words stay where they were). The composition is scored over all that time: quiet
      // for the shot's own words, under its words before the cut, and under the held words after it
      const prev = shots[i - 1];
      const homes = lineHomes(lines, shots);
      const first = lines.find((l, k) => homes[k] === i);
      const lead = prev && first ? Math.max(0, s.from - (first.time - 0.2)) : 0;
      const held = prev && prev.lyrics && prev.lyrics !== 'none' ? heldOver(lines, shots, i, homes) : 0;
      const prevBox = held >= 0.5 ? placeWords(scene, prev, i - 1, [16, 9], scene.size)?.box : null;
      const D = s.to - s.from;
      const fit = (v) => Math.min(1, v / QUIET_NEED);
      const scored = tries.flatMap((f) =>
        [key, key === 'dark' ? 'light' : 'dark'].map((t) => {
          const P = placeWords(scene, { ...s, framing: f, text: t }, i, [16, 9], scene.size);
          const own = P?.share ?? 0;
          const before = P && lead >= 0.5 ? quietShare(scene, { ...prev, text: t }, i - 1, P.box, { at: 'end' }) : 1;
          const after = prevBox ? quietShare(scene, { ...s, framing: f, text: prev.text }, i, prevBox, { at: 'start' }) : 1;
          const L = lead >= 0.5 ? lead : 0;
          const Hd = prevBox ? held : 0;
          return [f, t, own, (D * fit(own) + L * fit(before) + Hd * fit(after)) / (D + L + Hd), before, after];
        }),
      );
      if (process.env.SB_DEBUG)
        console.log(i + 1, s.part, s.palette, lead >= 0.5 ? `lead ${lead.toFixed(1)} s` : '', prevBox ? `held ${held.toFixed(1)} s` : '', scored.map(([f, t, v, sc, be, af]) => `${f}/${t}:${v.toFixed(2)}=${sc.toFixed(2)}(${be.toFixed(2)},${af.toFixed(2)})`).join(' '));
      // the first one whose own words are quiet and that stays quiet (nearly) all the time — the part's own
      // compositions first; the words come in over the picture before the cut for a moment, so a little less
      // there is fine — else the first whose own words are quiet; else the best score
      [framing, text] =
        scored.find((x) => x[2] >= QUIET_NEED && x[3] >= 0.97) ?? scored.find((x) => x[2] >= QUIET_NEED) ?? scored.slice().sort((x, y) => y[3] - x[3])[0] ?? [framing, key];
    }
    set('text', ls.length ? text : null);
    set('framing', framing);
    set('particles', PARTICLES[s.part] ?? null);
    // the lyric look is the film's (lyricEngine.look) now: a look fill set before (the old calm / open looks) goes;
    // one changed by hand stays (the shot's own: an exception, see "styleWhy")
    if ('look' in auto) {
      if (JSON.stringify(s.look) === JSON.stringify(auto.look)) delete s.look;
      delete auto.look;
    }
    s.auto = auto;
    s.lines = ls.length;
    s.first = ls[0]?.text?.slice(0, 18) ?? '';
  });
}

function table(sb, file) {
  const shots = sb.shots;
  console.log(`${path.resolve(file)}: ${shots.length} shots over ${mmss(sb.end)}`);
  console.log('  #   from    to      part         framing  move   palette  lyrics  look     text   first line');
  const mark = (s, f) => `${s[f] ?? '-'}${s.auto && f in s.auto && JSON.stringify(s[f]) !== JSON.stringify(s.auto[f]) ? '*' : ''}`;
  shots.forEach((s, i) =>
    console.log(`  ${String(i + 1).padEnd(3)} ${mmss(s.from).padEnd(7)} ${mmss(s.to).padEnd(7)} ${s.part.padEnd(12)} ${mark(s, 'framing').padEnd(8)} ${mark(s, 'move').padEnd(6)} ${mark(s, 'palette').padEnd(8)} ${mark(s, 'lyrics').padEnd(7)} ${(s.lyrics === 'none' ? '-' : lookOf(sb, s)).padEnd(8)} ${mark(s, 'text').padEnd(6)} ${s.first}`),
  );
  if (shots.some((s) => s.auto && Object.keys(s.auto).some((f) => JSON.stringify(s[f]) !== JSON.stringify(s.auto[f])))) console.log('  (* = changed by hand: fill keeps it; fill --force sets it again)');
  const longest = Math.max(...shots.map((s) => s.to - s.from));
  const gaps = shots.slice(1).filter((s, i) => Math.abs(s.from - shots[i].to) > 0.01);
  console.log(`longest shot ${longest.toFixed(1)} s${longest > 16 ? ' — longer than 16 s: fill cuts it in two' : ''}`);
  if (gaps.length) console.log(`WARNING: shots must follow each other without gaps or overlaps: check the shot starting at ${gaps.map((s) => mmss(s.from)).join(', ')}`);
  for (const z of shotLengthProblems(shots)) console.log(`WARNING: ${z}`);
}

function fill(o, pos) {
  const file = pos[0];
  if (!file) die('usage: node storyboard.mjs fill storyboard.json [--force]');
  const sb = read(file);
  const base = path.dirname(path.resolve(file));
  const scene = read(path.resolve(base, sb.scene));
  const lines = readLrc(path.resolve(base, sb.lyrics));
  sb.shots.sort((a, b) => a.from - b.from);
  for (const s of sb.shots) if (!FRAMINGS[s.part]) die(`part "${s.part}" (shot at ${mmss(s.from)}): one of ${Object.keys(FRAMINGS).join(', ')}`);
  derive(sb, scene, lines, barsOfFilm(path.resolve(base, sb.film)), !!o.force);
  sb.help = HELP;
  fs.writeFileSync(file, JSON.stringify(sb, null, 2) + '\n');
  table(sb, file);
  return 0;
}

// ------------------------------------------------------------------ apply

/** The camera group's transform that shows `rect` ([x, y, w, h] fractions of the picture) on the canvas. */
function camera(rect, pic, canvas) {
  const [W, H] = canvas;
  const [pw, ph] = pic;
  const s = W / (rect[2] * pw);
  // the picture is centred on the canvas: picture px → content coords
  const cx = (rect[0] + rect[2] / 2) * pw - (pw - W) / 2;
  const cy = (rect[1] + rect[3] / 2) * ph - (ph - H) / 2;
  return { s, c: [cx, cy], pos: [W / 2 - s * (cx - W / 2), H / 2 - s * (cy - H / 2)] };
}
/** a rect moved by a camera move over a shot: push = 7 % closer, pull = 7 % back, drift = 5 % sideways */
function moved(rect, move, k) {
  const [x, y, w, h] = rect;
  if (move === 'push' || move === 'pull') {
    const f = move === 'push' ? 0.93 : 1 / 0.93;
    const nw = Math.min(1, w * f);
    const nh = Math.min(1, h * f);
    return clampRect([x + (w - nw) / 2, y + (h - nh) / 2, nw, nh]);
  }
  if (move === 'drift') return clampRect([x + (k % 2 ? -1 : 1) * w * 0.05, y, w, h]);
  return rect;
}
const clampRect = ([x, y, w, h]) => [Math.max(0, Math.min(1 - w, x)), Math.max(0, Math.min(1 - h, y)), w, h];

function apply(o, pos) {
  const [sbFile, film] = pos;
  if (!sbFile || !film) die('usage: node storyboard.mjs apply storyboard.json film.json [--no-import-pins]');
  const sb = read(sbFile);
  const p = read(film);
  const dir = path.dirname(path.resolve(film));
  const rel = (f) => path.relative(dir, path.resolve(path.dirname(path.resolve(sbFile)), f)).split(path.sep).join('/');
  const scenePath = path.resolve(path.dirname(path.resolve(sbFile)), sb.scene);
  const scene = read(scenePath);
  const artDir = path.relative(dir, path.dirname(scenePath)).split(path.sep).join('/') || '.';
  const W = p.canvas.width;
  const H = p.canvas.height;
  const fps = p.canvas.fps ?? 30;
  const pic = scene.size;
  const shots = sb.shots;
  const badLen = shotLengthProblems(shots);
  if (badLen.length) die(`${badLen.join('\n')}\nfix "from" / "to" in ${path.basename(sbFile)} (a shot's "to" is the next one's "from"), then fill and apply again`);
  for (const [i, s] of shots.entries()) {
    if (s.media !== undefined) {
      const f = typeof s.media === 'string' ? path.resolve(path.dirname(path.resolve(sbFile)), s.media) : null;
      if (!f || !fs.existsSync(f)) die(`shot ${i + 1}: "media" ${JSON.stringify(s.media)} — no such file (a picture or a video, relative to ${path.basename(sbFile)})`);
      if (s.in !== undefined && !(typeof s.in === 'number' && s.in >= 0)) die(`shot ${i + 1}: "in" is the second of the video the shot starts at (a number ≥ 0)`);
      if (s.speed !== undefined && !(typeof s.speed === 'number' && s.speed > 0 && s.speed <= 4)) die(`shot ${i + 1}: "speed" is the video's playback rate (0.25 … 4; 0.5 = slow motion)`);
    }
    if (!scene.framings[s.framing]) die(`shot ${i + 1}: framing "${s.framing}" is not in ${sb.scene} (${Object.keys(scene.framings).join(', ')})`);
    if (!scene.palettes.find((x) => x.name === s.palette)) die(`shot ${i + 1}: palette "${s.palette}" is not in ${sb.scene} (${scene.palettes.map((x) => x.name).join(', ')})`);
  }
  const lines = readLrc(path.resolve(path.dirname(path.resolve(sbFile)), sb.lyrics));
  const filmEnd = r3(sb.end + 4);
  const bar = (t) => {
    const b = p.beats ?? [];
    const i = b.findIndex((x) => x > t);
    const per = p.beatsPerBar ?? 4;
    if (i > 0 && i + per < b.length) return b[i + per - 1] - b[i - 1];
    return (60 / (p.bpm ?? 120)) * per;
  };
  // ---- the camera: per shot a start and an end composition; cuts between parts, moves inside a part, the
  // chorus "opens" (a quick pull out to its composition)
  const camKeys = { pos: [], scale: [] };
  const centres = []; // [t, content centre] for the parallax
  const push = (t, cam, ease) => {
    camKeys.pos.push({ t: r3(t), v: cam.pos.map(r3), ...(ease ? { ease } : {}) });
    camKeys.scale.push({ t: r3(t), v: r3(cam.s), ...(ease ? { ease } : {}) });
    centres.push([r3(t), cam.c, ease]);
  };
  // inside a part the move to the next composition waits for the words to change (when the last line of the
  // shot before is still sung after the bar line, up to two bars): a line never sits on a moving picture that
  // its words were not placed for
  const homes0 = lineHomes(lines, shots);
  const wordsChange = (i) => {
    const k = homes0.indexOf(i);
    if (k < 0 || homes0[k - 1] !== i - 1) return shots[i].from;
    const t = Math.floor((lines[k].time - 0.2) * fps + 1e-6) / fps;
    return t > shots[i].from && t - shots[i].from <= 2 * bar(shots[i].from) && t + bar(t) < shots[i].to - 1 ? t : shots[i].from;
  };
  shots.forEach((s, i) => {
    const a = scene.framings[s.framing];
    const b = s.move === 'still' ? a : moved(a, s.move, i);
    const A = camera(a, pic, [W, H]);
    const B = camera(b, pic, [W, H]);
    const prev = shots[i - 1];
    if (!prev) push(s.from, A);
    else if (OPEN.has(s.part) && !OPEN.has(prev.part)) push(s.from + Math.min(0.7, bar(s.from) / 3), A, 'easeOutExpo'); // the opening
    else if (prev.part === s.part) {
      // a move
      const t0 = wordsChange(i);
      if (t0 > s.from) push(t0, camera(prev.move === 'still' ? scene.framings[prev.framing] : moved(scene.framings[prev.framing], prev.move, i - 1), pic, [W, H]));
      push(t0 + Math.min(bar(t0), (s.to - t0) / 4), A, 'easeInOutSine');
    } else push(s.from, A, 'hold'); // a cut
    push(s.to - 1 / fps, B, 'easeInOutSine');
  });
  // ---- layers with parallax: farther layers move less than the camera, nearer ones more
  const layerKeys = (depth, t0, t1) => {
    const k = (depth - 0.45) * 0.16;
    const at = (c) => [r3(W / 2 - (c[0] - W / 2) * k), r3(H / 2 - (c[1] - H / 2) * k)];
    // the keys inside the clip (its own time); the first one where the clip starts, interpolated
    const inside = centres.filter(([t]) => t > t0 + 1e-3 && t <= t1 + 1e-3);
    const before = centres.filter(([t]) => t <= t0 + 1e-3).pop();
    const after = centres.find(([t]) => t > t0 + 1e-3);
    let c0 = before ? before[1] : centres[0][1];
    if (before && after && after[2] !== 'hold') {
      const u = (t0 - before[0]) / (after[0] - before[0]);
      c0 = [before[1][0] + (after[1][0] - before[1][0]) * u, before[1][1] + (after[1][1] - before[1][1]) * u];
    }
    return [{ t: 0, v: at(c0) }, ...inside.map(([t, c, ease]) => ({ t: r3(t - t0), v: at(c), ...(ease ? { ease } : {}) }))];
  };
  // palette runs (cross-fades over one bar at the change)
  const runs = [];
  for (const s of shots) {
    if (runs.length && runs[runs.length - 1].palette === s.palette) runs[runs.length - 1].to = s.to;
    else runs.push({ palette: s.palette, from: s.from, to: s.to });
  }
  const palGroups = runs.map((rn, i) => {
    const folder = scene.palettes.find((x) => x.name === rn.palette).folder;
    const fade = i > 0 ? r3(bar(rn.from)) : 0;
    const start = i > 0 ? r3(rn.from - fade / 2) : 0;
    const end = i < runs.length - 1 ? r3(rn.to + bar(rn.to) / 2) : filmEnd;
    return {
      id: `light-${i + 1}-${rn.palette}`,
      type: 'group',
      start,
      end,
      ...(fade ? { fadeIn: fade } : {}),
      clips: scene.layers.map((l) => {
        const src = `${artDir}/${folder === '.' ? '' : folder + '/'}${l.file}`.replace(/^\.\//, '');
        const clip = { id: `${l.name}-${i + 1}`, type: 'image', src, size: pic, end: 'end', position: layerKeys(l.depth, start, end) };
        // the subject on twos (12 drawings a second): drawn, while the camera stays smooth
        if (l.name === 'subject') return { id: `drawn-subject-${i + 1}`, type: 'group', drawRate: 12, end: 'end', clips: [clip] };
        return clip;
      }),
    };
  });
  // beat kicks in the open parts: a group per chorus run (a pulse covers one span)
  const openRuns = [];
  for (const s of shots) {
    if (!OPEN.has(s.part)) continue;
    if (openRuns.length && Math.abs(openRuns[openRuns.length - 1].to - s.from) < 0.01) openRuns[openRuns.length - 1].to = s.to;
    else openRuns.push({ from: s.from, to: s.to });
  }
  let inner = palGroups;
  openRuns.forEach((rn, i) => {
    inner = [{ id: `kick-${i + 1}`, type: 'group', end: 'end', scale: { pulse: { on: 'downbeats', from: rn.from, to: rn.to, base: 1, peak: 1.022, decay: 0.35 } }, clips: inner }];
  });
  const cam = {
    id: 'camera',
    type: 'group',
    start: 0,
    end: '@filmEnd',
    position: camKeys.pos,
    scale: camKeys.scale,
    filters: [{ type: 'lineBoil', amount: 1.1, scale: 40, drawRate: 12 }],
    clips: inner,
  };
  // ---- shots with their own picture or video ("media": the user's pictures, generated ones, footage): above the
  // painted picture, below everything else (particles, the look, flashes, lyrics, grain), so they are graded like it;
  // a picture pushes in slowly (unless the shot's "move" is "still"), a video plays muted from "in" at "speed"; a
  // project (.json: hand-made shot groups of 05-multi-scene.md, as long as the song) plays at the song's time
  const VIDEO = /\.(mp4|mov|webm|mkv|m4v|avi)$/i;
  const PROJECT = /\.jsonc?$/i;
  const mediaClips = [];
  shots.forEach((s, i) => {
    if (s.media === undefined) return;
    const src = rel(s.media);
    const end = i === shots.length - 1 ? '@filmEnd' : s.to;
    const inner = PROJECT.test(s.media)
      ? { id: `media-${i + 1}-shots`, type: 'comp', src, muted: true, end: 'end', in: s.in ?? s.from }
      : VIDEO.test(s.media)
        ? { id: `media-${i + 1}-video`, type: 'video', src, muted: true, end: 'end', ...(s.in ? { in: s.in } : {}), ...(s.speed ? { speed: s.speed } : {}) }
        : { id: `media-${i + 1}-picture`, type: 'image', src, end: 'end' };
    const still = s.move === 'still' || VIDEO.test(s.media) || PROJECT.test(s.media);
    mediaClips.push({ id: `media-${i + 1}`, type: 'group', start: s.from, end, ...(still ? {} : { scale: [{ t: 0, v: 1 }, { t: 'end', v: 1.06, ease: 'easeInOutSine' }] }), clips: [inner] });
  });
  // ---- particles (screen space), one clip per shot that has them
  const pk = scene.particles ?? {};
  const partClips = [];
  shots.forEach((s, i) => {
    if (!s.particles) return;
    // the palette's own particles first (a daylight palette: a few motes of dust, no sparkles; null = none)
    const own = scene.palettes.find((x) => x.name === s.palette)?.particles;
    if (own && s.particles in own && !own[s.particles]) return;
    const def = own?.[s.particles] ?? pk[s.particles] ?? (s.particles === 'open' ? { kind: 'sparkles', count: 90, color: '#fff2d8', particleSize: 3 } : { kind: 'dust', count: 45, color: '#ffe6c0', particleSize: 2 });
    const fade = r3(Math.min(0.8, (s.to - s.from) / 3));
    partClips.push({ id: `particles-${i + 1}`, type: 'particles', start: s.from, end: i === shots.length - 1 ? '@filmEnd' : s.to, fadeIn: fade, fadeOut: fade, decorative: true, seed: i + 3, ...def });
  });
  // ---- the look of the picture (below the lyrics): bloom; aberration on the chorus beats
  const grade = [{ id: 'look', type: 'adjustment', start: 0, end: '@filmEnd', filters: [{ type: 'bloom', threshold: 0.75, intensity: 0.4, radius: 60 }] }];
  openRuns.forEach((rn, i) =>
    grade.push({ id: `kick-ca-${i + 1}`, type: 'adjustment', start: rn.from, end: rn.to, filters: [{ type: 'chromaticAberration', amount: { pulse: { on: 'downbeats', base: 0, peak: 5, decay: 0.25 } } }] }),
  );
  // ---- one flash where each open part begins (never more: flash safety)
  const flashes = openRuns.map((rn, i) => ({
    id: `open-flash-${i + 1}`, type: 'color', color: '#ffffff', start: rn.from, duration: 0.6, decorative: true,
    opacity: [{ t: 0, v: 0.5 }, { t: 'end', v: 0, ease: 'easeOutCubic' }],
  }));
  // ---- lyrics: one clip per shot that has words, in the shot's quiet area (see placeWords); a line goes with
  // the shot where most of it is sung (a pickup line that starts just before a cut goes with the part after it)
  const textColor = (pal, text) => ((text ?? textOf(scene, pal)) === 'dark' ? '#1b2233' : '#f6f3ee');
  const lyricClips = [];
  const scrims = [];
  const lyricsRel = rel(sb.lyrics);
  const eng = engineConfig(sb);
  const homes = lineHomes(lines, shots);
  for (const [k, v] of Object.entries(sb.lyricEngine?.parts ?? {})) {
    if (isSetSwitch([k, v])) console.log(`note: "lyricEngine.parts.${k}": ${v}: read as the set switch "lyricEngine.sets.${k}" (write it there: "parts" holds the song's parts)`);
    else if (!shots.some((s) => s.part === k)) console.log(`note: "lyricEngine.parts.${k}": no shot has the part "${k}" (${[...new Set(shots.map((s) => s.part))].join(', ')})`);
  }
  const setProblems = badSets(sb);
  if (setProblems.length) die(`${setProblems.join('\n')}\nfix them in ${path.basename(sbFile)} and apply again`);
  const groups = [];
  shots.forEach((s, i) => {
    if (s.lyrics === 'none') return;
    const own = lines.filter((l, k) => homes[k] === i);
    if (!own.length) return;
    groups.push({ shot: i, mode: s.lyrics, part: s.part, palette: s.palette, text: s.text ?? textOf(scene, s.palette), framing: s.framing, from: s.from, to: s.to, own });
  });
  // a lyric clip starts just before its first line (typeset shows a line 0.2 s early; a whole frame)
  groups.forEach((g, i) => {
    g.start = r3(Math.max(i ? groups[i - 1].own[0].time + 0.3 : 0, Math.floor((g.own[0].time - 0.2) * fps + 1e-6) / fps));
  });
  const lastLyric = lines[lines.length - 1]?.time ?? sb.end - 10;
  // the last line stays until it is sung (the engine itself would give it a length from its characters: 2.5 s
  // for 10): the lyric clips run until then, and the last one tells the engine ("lastLineEnd")
  const sungEnd = lastLineEnd(sb, lines);
  const lyricsEnd = r3(Math.min(filmEnd - 4, Math.max(lastLyric + 4, (sungEnd ?? 0) + 0.15)));
  // pins: the storyboard's, and what was done in the film since the last apply (ave lyric pin / unpin) — the
  // storyboard keeps the result. "applied" remembers what apply wrote last, to tell the two apart
  // --no-import-pins: the storyboard's pins only (a film.json copied from another project keeps its pins in its lyric
  // clips: without the flag apply would take them back into the storyboard)
  const noImport = !!o['no-import-pins'];
  const rec = noImport ? { pins: eng.lines, fromFilm: 0, unpinned: 0, changed: false } : reconcilePins(eng.lines, previousPins(film), sb.lyricEngine?.applied);
  const pins = rec.pins;
  const say = (n, what) => n && console.log(`${n} pinned line${n > 1 ? 's' : ''} ${what}`);
  if (noImport) {
    // the film's pins the storyboard does not have (made with ave lyric pin since the last apply) are gone after this
    // apply: shown here, ready to paste, so none is lost by surprise
    const same = (a, b) => textKey(a.text) === textKey(b.text) && (a.nth ?? '') === (b.nth ?? '');
    const dropped = previousPins(film).filter((e) => !eng.lines.some((x) => same(x, e) && JSON.stringify(x) === JSON.stringify(e)));
    if (dropped.length) {
      console.log(`WARNING: ${dropped.length} pinned line${dropped.length > 1 ? 's' : ''} of ${path.basename(film)} ${dropped.length > 1 ? 'are' : 'is'} not in ${path.basename(sbFile)} and ${dropped.length > 1 ? 'are' : 'is'} dropped now (--no-import-pins). To keep ${dropped.length > 1 ? 'them' : 'it'}, add to "lyricEngine.lines" of ${path.basename(sbFile)}:`);
      for (const e of dropped) console.log(`  ${JSON.stringify(e)},`);
      console.log(`  (before this apply: node storyboard.mjs pins ${path.basename(film)} --merge ${path.basename(sbFile)} writes a film's pins into the storyboard)`);
    } else say(previousPins(film).length, `in ${path.basename(film)} not imported (--no-import-pins): the lyric clips get "lyricEngine.lines" of ${path.basename(sbFile)} only`);
  }
  say(rec.fromFilm, `found in ${path.basename(film)} kept in ${path.basename(sbFile)} ("lyricEngine.lines")`);
  say(rec.unpinned, `unpinned in ${path.basename(film)} (ave lyric unpin) taken out of ${path.basename(sbFile)} too`);
  const appliedNow = JSON.stringify(pins);
  if (rec.changed || JSON.stringify(sb.lyricEngine?.applied ?? null) !== appliedNow) {
    sb.lyricEngine = { ...(sb.lyricEngine ?? {}), lines: pins, applied: pins };
    fs.writeFileSync(sbFile, JSON.stringify(sb, null, 2) + '\n');
  }
  groups.forEach((g, i) => {
    const next = groups[i + 1];
    // a line runs to where the next one starts: the next clip (before a long instrumental gap the clip is cut
    // where its last shot ends, after the file is written: see trimGaps)
    const end = r3(Math.min(next ? next.start : lyricsEnd, filmEnd));
    const s = shots[g.shot];
    const E = engineFor(sb, s);
    const full = E.mode === 'full';
    // the words in a quiet box only when asked ("place": "quiet") — and always for plain text clips
    const boxed = !full && (E.place === 'quiet' || g.mode !== 'motion');
    // the clip's last line can still be on screen after the next cut (a line sung across the bar line): the box
    // must be quiet in those shots too — when no box is, the one quiet in its own shot (and a scrim)
    const more = boxed ? shots.map((t, j) => ({ s: t, i: j })).filter(({ s: t, i: j }) => j !== g.shot && Math.min(t.to, end) - Math.max(t.from, g.start) >= 0.5) : [];
    const alone = boxed ? placeWords(scene, s, g.shot, [W, H], pic) : null;
    const both = more.length ? placeWords(scene, s, g.shot, [W, H], pic, { more }) : null;
    const place = both && (both.share >= QUIET_NEED || !alone || both.share >= alone.share) ? both : alone;
    if (process.env.SB_DEBUG && boxed) console.log(g.shot + 1, more.map((m) => m.i + 1), alone?.share.toFixed(2), both?.share.toFixed(2), place?.box.map((v) => v.toFixed(2)).join(','));
    // the box exactly in the engine's aspect (the grid rounds its height)
    const box = place
      ? { size: [r3(place.box[2] * W), r3((place.box[2] * W) / place.ratio)], position: [r3((place.box[0] + place.box[2] / 2) * W), r3((place.box[1] + place.box[3] / 2) * H)] }
      : {};
    // no quiet area big enough: a soft scrim under the words (dark under light words, light under dark ones)
    if (place && place.share < QUIET_NEED) {
      const shade = g.text === 'dark' ? '#ffffff' : '#000000';
      scrims.push({
        id: `scrim-${i + 1}`, type: 'gradient', decorative: true, start: g.start, end, fadeIn: 0.4, fadeOut: 0.4,
        size: [r3(box.size[0] * 1.25), r3(box.size[1] * 1.3)], position: box.position,
        gradient: { type: 'radial', radius: 0.62, stops: [{ offset: 0, color: `${shade}${shade === '#000000' ? '8c' : '99'}` }, { offset: 0.65, color: `${shade}44` }, { offset: 1, color: `${shade}00` }] },
      });
    }
    if (g.mode === 'motion') {
      // a pin goes to the clip that shows its line (the nth time it is sung, when "nth" says which)
      const clipPins = pins.filter((e) => g.own.some((l) => l.key === textKey(e.text) && (e.nth === undefined || e.nth === 'all' || e.nth === l.occ)));
      const allow = [...mergeAllow(E.allowLayers), ...(E.backgrounds === false ? ['background:none'] : []), ...(E.cameras === false ? ['camera:push'] : [])];
      // a daylight palette has no stars: the engine's star decorations / starfield / glint stay off ("stars": true keeps them)
      const day = scene.palettes.find((x) => x.name === g.palette)?.day === true;
      const deny = day && E.stars !== true && !E.deny.includes('@stars') ? [...E.deny, '@stars'] : E.deny;
      const pass = Object.fromEntries(PASS.filter((k) => E[k] !== undefined).map((k) => [k, E[k]]));
      lyricClips.push({
        // the label names the storyboard's shot (check reads it: which part a lyric clip belongs to)
        id: `lyric-${i + 1}`, label: `shot ${g.shot + 1} · ${g.part}`, type: 'lyricMotion', start: g.start, end, offset: g.start, range: 'clip',
        ...box,
        // the film's one look (a part's or a shot's own only as a declared exception: "styleWhy")
        lyricsFile: lyricsRel, look: E.look ?? STYLE.look, seed: E.seed ?? 7 + i, typeset: E.typeset ?? true, beatSync: true,
        // a line sung again shows what it showed the first time (in this clip or an earlier one): "repeats": "engine" draws it anew
        repeats: E.repeats ?? 'same',
        // a line is one shot, from when it appears until it is sung ("/" in the lyrics cuts it there); a line the
        // engine does cut keeps one layout — "split": "engine" (with "fx": { "density" }) for word-by-word cuts
        split: E.split ?? 'line',
        lineLook: E.lineLook ?? 'line',
        ...(E.unify !== undefined ? { unify: E.unify } : {}),
        ...(full ? { mode: 'full' } : {}),
        // the whole engine unless the storyboard narrows it (lyricEngine, its parts, the shot's engine)
        ...(allow.length ? { allow } : {}),
        ...(deny.length ? { deny } : {}),
        // every part set of the engine is on (ave's default); a direction may switch some off
        ...(Object.keys(E.sets).length ? { sets: E.sets } : {}),
        ...(E.moods?.length ? { moods: E.moods } : {}),
        // over the picture: the colour schemes of the shot's words (light words on a dark picture); a full card: the engine's
        ...(E.schemes !== undefined ? { schemes: E.schemes } : full ? {} : { schemes: g.text === 'dark' ? 'dark-text' : 'light-text' }),
        // the engine's amounts, its own full-screen flash off (the film's flashes are counted by ave check)
        fx: { flash: false, ...E.fx },
        ...pass,
        // over the picture a soft shadow under light words (a glow under dark ones)
        ...(full ? {} : { filters: [{ type: 'dropShadow', color: g.text === 'dark' ? '#ffffffb0' : '#000000a0', blur: 14, offsetY: 2 }] }),
        ...(clipPins.length ? { lines: clipPins } : {}),
        // the clip with the song's last line: until when it is sung (lyric time = film time here)
        ...(sungEnd !== null && g.own.includes(lines[lines.length - 1]) ? { lastLineEnd: sungEnd } : {}),
      });
    } else {
      // plain text: big, inside the shot's quiet area, a line at its top or its bottom by turns; the hit line large
      const B = place ? place.box : [0.06, 0.08, 0.5, 0.3];
      g.own.forEach((l, k) => {
        const nextT = lines[lines.indexOf(l) + 1]?.time ?? (sungEnd !== null ? sungEnd + 0.05 : l.time + 5);
        const open = OPEN.has(g.part);
        const size = l.kime ? 150 : open ? 104 : 80;
        lyricClips.push({
          id: `line-${i + 1}-${k + 1}`, type: 'text', start: r3(l.time - 0.15), end: r3(Math.min(nextT - 0.05, l.time + 7, filmEnd)),
          text: l.raw.replace(/\|.*$/, '').replace(/!\s*$/, '').replace(/\//g, '\n').replace(/\*/g, ''),
          fontSize: size, fontWeight: open || l.kime ? 900 : 700, color: textColor(g.palette, g.text), lineHeight: 1.25, letterSpacing: open ? 6 : 3,
          align: 'center', anchor: [0.5, 0.5],
          position: [r3((B[0] + B[2] / 2) * W), r3((B[1] + B[3] * (l.kime ? 0.5 : k % 2 ? 0.68 : 0.32)) * H)],
          maxWidth: r3(B[2] * W * 0.94),
          shadow: { color: g.text === 'dark' ? '#ffffff88' : '#000000aa', blur: 18, offsetY: 2 },
          animIn: { type: 'chars', duration: open ? 0.35 : 0.6, distance: open ? 30 : 14 }, animOut: { type: 'fade', duration: 0.35 },
        });
      });
    }
  });
  // ---- the title card (frame 0 is the cover) and the end card: big, in the quiet area of their shot
  const firstLine = lines[0]?.time ?? 4;
  const endCardAt = r3(Math.min(filmEnd - 4, lyricsEnd - 0.4));
  const lastPal = runs[runs.length - 1].palette;
  const cardPlace = (s, i, opts) => {
    const best = ['light', 'dark'].map((text) => ({ text, p: placeWords(scene, { ...s, text }, i, [W, H], pic, opts) })).filter((x) => x.p);
    if (!best.length) return null;
    best.sort((x, y) => (y.p.share >= QUIET_NEED) - (x.p.share >= QUIET_NEED) || y.p.box[2] * y.p.box[3] - x.p.box[2] * x.p.box[3]);
    return { ...best[0].p, text: best[0].text };
  };
  const coverPlace = cardPlace(shots[0], 0, { minW: 0.5, at: 'start' });
  const endShot = shots.length - 1;
  const endPlace = cardPlace(shots[endShot], endShot, { minW: 0.5, at: 'end' });
  const titles = [
    titleCard('title-card', 0, r3(Math.max(0.9, Math.min(4, firstLine - 0.1))), coverPlace, textColor(shots[0].palette, coverPlace?.text), true, 1, sb, [W, H]),
    titleCard('end-card', endCardAt, filmEnd, endPlace, textColor(lastPal, endPlace?.text), false, 0.8, sb, [W, H]),
  ];
  // the film fades out to the darkest colour of the last palette's drawing (its ink): a bright palette (dawn) has a
  // light sky, and a fade to that would be no fade
  const darkest = (() => {
    try {
      const folder = path.join(path.dirname(scenePath), scene.palettes.find((x) => x.name === lastPal).folder);
      const cols = fs
        .readdirSync(folder)
        .filter((f) => f.endsWith('.svg') && f !== 'preview.svg')
        .flatMap((f) => fs.readFileSync(path.join(folder, f), 'utf8').match(/#[0-9a-f]{6}\b/gi) ?? []);
      const lum = (c) => 0.2126 * parseInt(c.slice(1, 3), 16) + 0.7152 * parseInt(c.slice(3, 5), 16) + 0.0722 * parseInt(c.slice(5, 7), 16);
      return cols.sort((a, b) => lum(a) - lum(b))[0] ?? '#05060c';
    } catch {
      return '#05060c';
    }
  })();
  // ---- the project
  p.markers = { ...(p.markers ?? {}), filmEnd };
  delete p.duration;
  p.audio = p.audio ?? { loudness: -14 };
  p.tracks = [
    { id: 'scene', type: 'visual', clips: [cam] },
    ...(mediaClips.length ? [{ id: 'media', type: 'visual', label: 'shots with their own picture or video ("media" in the storyboard)', clips: mediaClips }] : []),
    { id: 'particles', type: 'visual', clips: partClips },
    { id: 'grade', type: 'visual', clips: grade },
    ...(scrims.length ? [{ id: 'scrims', type: 'visual', label: 'soft scrims under words where the picture is not quiet enough', clips: scrims }] : []),
    { id: 'flash', type: 'visual', clips: flashes },
    { id: 'lyrics', type: 'visual', label: `lyrics (${shots.some((s) => s.lyrics === 'motion') ? 'lyric engine' : 'text'}; storyboard.mjs)`, clips: lyricClips },
    { id: 'titles', type: 'visual', clips: titles },
    { id: 'finish', type: 'visual', clips: [
      { id: 'film', type: 'adjustment', start: 0, end: '@filmEnd', filters: [{ type: 'filmGrain', amount: 0.1, size: 1.4 }, { type: 'lensVignette', amount: 0.28 }] },
      { id: 'fade-out', type: 'color', color: darkest, start: r3(filmEnd - 2.5), end: '@filmEnd', opacity: [{ t: 0, v: 0 }, { t: 'end', v: 1, ease: 'easeInSine' }] },
    ] },
    { id: 'music', type: 'audio', clips: [{ id: 'song', type: 'audio', src: p.tracks?.find((t) => t.id === 'music')?.clips?.[0]?.src ?? 'media/song.mp3', start: 0, end: '@filmEnd', fadeOut: 1 }] },
  ];
  // styles and constants of the template that nothing uses any more
  const used = JSON.stringify(p.tracks);
  for (const k of Object.keys(p.styles ?? {})) if (!used.includes(`"${k}"`)) delete p.styles[k];
  const usedAll = used + JSON.stringify(p.styles ?? {});
  for (const k of Object.keys(p.constants ?? {})) if (!usedAll.includes('$' + k)) delete p.constants[k];
  const head = `// still MV — tracks written by storyboard.mjs from ${path.basename(sbFile)} (edit the storyboard and apply again)\n`;
  fs.writeFileSync(film, head + JSON.stringify(p, null, 2) + '\n');
  if (lyricClips.some((c) => c.type === 'lyricMotion')) trimGaps(film, p, head);
  console.log(`${path.resolve(film)}: ${shots.length} shots, ${runs.length} palette${runs.length > 1 ? 's' : ''} (${runs.map((r) => r.palette).join(' → ')}), ${openRuns.length} open part${openRuns.length === 1 ? '' : 's'}, ${lyricClips.length} lyric clip${lyricClips.length === 1 ? '' : 's'}, film end ${mmss(filmEnd)}`);
  const bad = lyricClips.some((c) => c.type === 'lyricMotion') ? picksSummary(film, groups, shots) : 0;
  console.log(`next: ave validate ${film}; ave frame ${film} --sheet auto -o out/sheet.png; node storyboard.mjs check ${film}`);
  return bad ? 1 : 0;
}

/**
 * Last of apply: what the lyric clips name that the engine can never draw at random (validate's "random picks:"
 * issues: a part of "allow" switched off by its part set, in "deny", outside "moods"; a category left with
 * nothing, which makes the engine draw its plain part for every shot), each with its clip's part of the song.
 * Returns the number of errors (the film is invalid until they are fixed).
 */
function picksSummary(film, groups, shots) {
  const r = spawnSync(aveCmd()[0], [...aveCmd().slice(1), 'validate', film, '--json', '--no-audio-check'], { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true, shell: process.platform === 'win32' && aveCmd()[0] === 'ave' });
  let j;
  try {
    j = JSON.parse(r.stdout);
  } catch {
    console.log(`note: could not validate ${film} (${aveCmd().join(' ')} validate …): the parts the engine cannot draw are not listed`);
    return 0;
  }
  const p = read(film);
  // lyric-<n> is the n-th group of lines (see apply): its part of the song
  const partOf = (id) => {
    const g = groups[Number(/^lyric-(\d+)$/.exec(id)?.[1]) - 1];
    return g ? shots[g.shot].part : null;
  };
  // where an issue is: its clip (or, said once for several clips, "[in 7 lyric clips: …]"), by part of the song
  const whose = (issue) => {
    const many = /\[in (\d+) lyric clips: ([^\]]+)\]$/.exec(issue.message);
    if (many) {
      const ids = many[2].split(', ');
      const byPart = new Map();
      for (const id of ids) byPart.set(partOf(id) ?? '?', (byPart.get(partOf(id) ?? '?') ?? 0) + 1);
      return `${ids.length} clips (${[...byPart].map(([pt, n]) => `${pt} ×${n}`).join(', ')}: ${ids.join(', ')})`;
    }
    const m = /^tracks\[(\d+)\]\.clips\[(\d+)\]/.exec(issue.path ?? '');
    const c = m ? p.tracks[+m[1]]?.clips?.[+m[2]] : null;
    if (!c) return issue.path ?? '';
    const pt = partOf(c.id);
    return `${c.id}${pt ? ` (${pt}, ${mmss(c.start)})` : ''} ${issue.path.replace(/^tracks\[\d+\]\.clips\[\d+\]\.?/, '')}`.trim();
  };
  const bare = (i) => i.message.replace(/^random picks:\s*/, '').replace(/\s*\[in \d+ lyric clips: [^\]]+\]$/, '');
  // pinned lines the engine does not show as pinned (a transition replaces an exit, …), or a pin that changes another
  // line: ave validate says it, so does apply (and ave lyric pin)
  const pinWarns = (j.warnings ?? []).filter((i) => /\.(lines|repeats)(\[|\.|$)/.test(i.path ?? '') && !/^random picks:/.test(i.message));
  const sayPins = () => {
    if (!pinWarns.length) return;
    console.log('');
    console.log(`pinned lines — not shown as pinned (${pinWarns.length}; ave validate says the same):`);
    for (const i of pinWarns.slice(0, 20)) console.log(`  ${whose(i)}: ${i.message}`);
    if (pinWarns.length > 20) console.log(`  … and ${pinWarns.length - 20} more (ave validate ${film})`);
  };
  const errs = (j.errors ?? []).filter((i) => /^random picks:/.test(i.message));
  const warns = (j.warnings ?? []).filter((i) => /^random picks:/.test(i.message));
  const other = (j.errors ?? []).filter((i) => !/^random picks:/.test(i.message));
  if (!errs.length && !warns.length) {
    console.log('random picks: every part the storyboard names can be drawn');
    sayPins();
    if (other.length) console.log(`note: ave validate ${film} reports ${other.length} other error${other.length === 1 ? '' : 's'} (not about the lyric engine's picks)`);
    return 0;
  }
  console.log('');
  {
    console.log(`random picks — what the storyboard names that the lyric engine never draws (${errs.length} error${errs.length === 1 ? '' : 's'}, ${warns.length} warning${warns.length === 1 ? '' : 's'}):`);
    for (const i of errs) console.log(`  ERROR ${whose(i)}: ${bare(i)}`);
    for (const i of warns) console.log(`  ${whose(i)}: ${bare(i)}`);
  }
  sayPins();
  if (other.length) console.log(`note: ave validate ${film} reports ${other.length} other error${other.length === 1 ? '' : 's'} (not about the lyric engine's picks)`);
  if (errs.length) console.log(`fix the storyboard ("sets", "allow", "deny", "moods") and apply again: ${film} does not render until then`);
  return errs.length;
}

/**
 * In a long gap after a line (an instrumental part) the lyric engine fills the pause with an "interlude" shot of
 * its own (the title or a counter): a lyric clip followed by such a gap ends where its last line's last shot ends,
 * so the picture has the instrumental part to itself. Asks ave where the shots are (ave lyric show --json).
 */
function trimGaps(film, p, head) {
  const r = spawnSync(aveCmd()[0], [...aveCmd().slice(1), 'lyric', 'show', film, '--json'], { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true, shell: process.platform === 'win32' && aveCmd()[0] === 'ave' });
  if (r.status !== 0) {
    console.log(`note: could not ask ave where the lyric shots end (${aveCmd().join(' ')} lyric show …): lyric clips before instrumental gaps are not trimmed; set AVE_CMD="node <ave>/ave.mjs" if ave is not on PATH`);
    return;
  }
  const shows = JSON.parse(r.stdout).clips ?? [];
  const clips = p.tracks.find((t) => t.id === 'lyrics').clips;
  let n = 0;
  for (const c of clips) {
    const s = shows.find((x) => x.clip === c.id);
    if (!s || !s.lines?.length) continue;
    const lastShot = Math.max(...s.lines.flatMap((l) => (l.shots ?? []).map((x) => x.end)));
    const shownTo = r3(c.start + lastShot + 0.15);
    if (Number.isFinite(lastShot) && c.end - shownTo > 1) {
      c.end = shownTo;
      n++;
    }
  }
  if (n) {
    fs.writeFileSync(film, head + JSON.stringify(p, null, 2) + '\n');
    console.log(`${n} lyric clip${n > 1 ? 's' : ''} end where ${n > 1 ? 'their' : 'its'} last line does (an instrumental part follows)`);
  }
}

// ------------------------------------------------------------------ the lyric engine, the quiet areas, the cards

/** A clip's words must sit on this share of quiet cells (else the box gets a scrim). */
const QUIET_NEED = 0.85;
/** The lyric engine's random picks for a still MV: readable parts only, nothing that covers, flashes or breaks words. */

/** Light or dark words for a palette (scene.json "palettes"). */
const textOf = (scene, pal) => scene.palettes.find((x) => x.name === pal)?.text ?? 'light';

/** Shots of no length or running backwards (a row copied without changing "from" / "to"). */
function shotLengthProblems(shots) {
  return shots.flatMap((s, i) => (s.to > s.from ? [] : [`shot ${i + 1} has no length: from ${mmss(s.from)} to ${mmss(s.to)} (${r3(s.to - s.from)} s)`]));
}

/** The storyboard's "lyricEngine" for the whole film (its pinned lines). */
function engineConfig(sb) {
  const e = sb.lyricEngine ?? {};
  return { lines: e.lines ?? [] };
}

/** lyric clip fields a direction may set as they are */
const PASS = ['centerFree', 'centerDir', 'colors', 'fontRoles', 'lang', 'glyphRes', 'aspect'];

/**
 * The lyric engine's part sets (its packs of parts: 追加分, 追加分2, 和風, 文字PV系, キネティック, ホラー). Every one
 * is on unless a direction switches it off with "sets": { "<set>": false }. "sets" is the name in a storyboard
 * and in a lyric clip; the old name was "parts", which in a storyboard also names the song's parts ("verse",
 * "chorus" … in "lyricEngine.parts"): a "parts" holding only these switches is read as "sets".
 */
const SET_KEYS = ['extra', 'extra2', 'wa', 'typo', 'kinetic', 'horror'];
const isSetSwitch = ([k, v]) => SET_KEYS.includes(k) && typeof v === 'boolean';
const isSetMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0 && Object.entries(v).every(isSetSwitch);

/**
 * A shot's lyric engine direction: the storyboard's "lyricEngine", then its part's ("lyricEngine.parts"), then
 * the shot's own ("engine"). How each field merges (09-lyric-motion.md §6): "allow" category by category (a layer
 * that names layouts replaces only the layouts of the layers before; "allowReplace": true replaces all of them);
 * "deny" (and the old "denyMore") add up; "fx", "sets", "fontRoles" and "colors" merge by key (a part's second
 * look keeps the film's fonts and colours); every other field: the later wins. A shot's "look" changed by hand
 * (the table's column) counts as the shot's own.
 */
function engineFor(sb, s) {
  const g = sb.lyricEngine ?? {};
  const E = { deny: [], fx: {}, sets: {}, allowLayers: [] };
  const shotOwn = { ...(handLook(s) ? { look: s.look } : {}), ...(s.engine ?? {}) };
  // the film's "parts" holds the song's parts; set switches written there by mistake (the old name) count for the film
  Object.assign(E.sets, Object.fromEntries(Object.entries(g.parts ?? {}).filter(isSetSwitch)));
  const own = g.parts?.[s.part];
  for (const L of [g, own && typeof own === 'object' ? own : {}, shotOwn])
    for (const [k, v] of Object.entries(L)) {
      if (k === 'lines' || k === 'applied' || v === undefined || v === null) continue;
      if (k === 'parts') {
        // in a part's or a shot's direction "parts" can only be the old name of "sets"
        if (L !== g && isSetMap(v)) Object.assign(E.sets, v);
        continue;
      }
      if (k === 'deny' || k === 'denyMore') E.deny.push(...v.filter((x) => !E.deny.includes(x)));
      else if (k === 'fx' || k === 'sets') Object.assign(E[k], v);
      else if (k === 'fontRoles' || k === 'colors') E[k] = { ...(E[k] ?? {}), ...v };
      else if (k === 'allow') E.allowLayers.push({ allow: v, replace: L.allowReplace === true });
      else if (k === 'allowReplace') continue;
      else E[k] = v;
    }
  return E;
}

/** A shot's "look" set by hand (not one an older fill set: those were the calm / open looks of the parts). */
function handLook(s) {
  return s.look !== undefined && s.look !== null && !(s.auto && 'look' in s.auto && JSON.stringify(s.auto.look) === JSON.stringify(s.look));
}
/** The lyric look a shot gets: its own, its part's, the film's, the template's. */
const lookOf = (sb, s) => engineFor(sb, s).look ?? STYLE.look;
/**
 * Why a shot may look otherwise than the film ("styleWhy" of its part or its own engine direction): its look, the
 * fonts it draws and its colours then do not count against "one film" (check lists them as declared).
 */
function styleWhyOf(sb, s) {
  if (!s) return null;
  const own = sb.lyricEngine?.parts?.[s.part];
  return s.engine?.styleWhy ?? (own && typeof own === 'object' ? own.styleWhy : undefined) ?? null;
}

// ---- "allow", category by category: which categories each entry names, read from the engine (ave list lyric-parts)
const CAT_KEYS = ['layout', 'enter', 'hold', 'exit', 'decor', 'treatment', 'background', 'camera', 'effect', 'transition'];
let partsIndex = null;
const listIndex = new Map();
function aveJson(args) {
  const r = spawnSync(aveCmd()[0], [...aveCmd().slice(1), ...args], { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true, shell: process.platform === 'win32' && aveCmd()[0] === 'ave' });
  try {
    return JSON.parse(r.stdout);
  } catch {
    return null;
  }
}
/** [category, id] of every part of the engine, or null when ave cannot say */
function enginePartsIndex() {
  if (partsIndex === null) partsIndex = (aveJson(['list', 'lyric-parts', '--json'])?.['lyric-parts'] ?? []).map((p) => [p.category, p.id]);
  return partsIndex.length ? partsIndex : null;
}
function listPartsOf(name) {
  if (!listIndex.has(name)) listIndex.set(name, aveJson(['list', 'lyric-parts', `@${name}`, '--json'])?.lists?.[`@${name}`]?.parts ?? []);
  return listIndex.get(name);
}
const globRe = (p) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i');
/** the categories an "allow" entry names: "layout:…", "enter:@readable", "@readable", "huge" (where that id is) */
function catsOfEntry(e, idx) {
  let m = /^([A-Za-z]+):@[\w-]+$/.exec(e);
  if (m) return [m[1]];
  m = /^@([\w-]+)$/.exec(e);
  if (m) return [...new Set(listPartsOf(m[1]).map((x) => x.split(':')[0]))];
  m = /^([A-Za-z]+|\*):(.+)$/.exec(e);
  if (m && m[1] !== '*') return [m[1]];
  const re = globRe(m ? m[2] : e);
  return [...new Set(idx.filter(([, id]) => re.test(id)).map(([k]) => k))];
}
/** an entry limited to one category ("@readable" → "enter:@readable", "*:ty*" → "layout:ty*", "huge" → "layout:huge") */
function scopeEntry(e, k) {
  if (/^@[\w-]+$/.test(e)) return `${k}:${e}`;
  const m = /^\*:(.+)$/.exec(e);
  if (m) return `${k}:${m[1]}`;
  return /^[A-Za-z]+:/.test(e) ? e : `${k}:${e}`;
}
/**
 * The "allow" of a shot from its layers (film, part, shot): for each category the last layer that names it decides;
 * an entry of an earlier layer that also names other categories is kept for those ("@readable" → "enter:@readable"
 * …). A layer with "allowReplace": true drops everything the layers before it allowed.
 */
function mergeAllow(layers) {
  if (!layers.length) return [];
  if (layers.length === 1 && !layers[0].replace) return [...layers[0].allow];
  const idx = enginePartsIndex();
  if (!idx) {
    console.log(`note: ave could not list the lyric parts: "allow" of a part replaces the film's whole (set AVE_CMD="node <ave>/ave.mjs")`);
    return [...layers[layers.length - 1].allow];
  }
  const owner = new Map();
  layers.forEach((L, li) => {
    if (L.replace) owner.clear();
    for (const e of L.allow) for (const k of catsOfEntry(e, idx)) owner.set(k, li);
  });
  const out = [];
  layers.forEach((L, li) => {
    for (const e of L.allow) {
      const ks = catsOfEntry(e, idx);
      // an entry that names no part stays where it is last written (ave names it)
      if (!ks.length) {
        if (li === layers.length - 1 || !layers.slice(li + 1).some((x) => x.replace)) out.push(e);
        continue;
      }
      const mine = ks.filter((k) => owner.get(k) === li);
      if (mine.length === ks.length) out.push(e);
      else for (const k of mine) out.push(scopeEntry(e, k));
    }
  });
  return [...new Set(out)];
}

/** "sets" of a direction that are not set switches (a typo), for apply to name. */
function badSets(sb) {
  const out = [];
  const g = sb.lyricEngine ?? {};
  const look = (where, v) => {
    if (v === undefined) return;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return out.push(`${where}: write { "extra2": false, … } (the sets: ${SET_KEYS.join(', ')})`);
    for (const [k, x] of Object.entries(v)) if (!isSetSwitch([k, x])) out.push(`${where}.${k}: ${SET_KEYS.includes(k) ? 'true or false' : `not a set (the sets: ${SET_KEYS.join(', ')})`}`);
  };
  look('lyricEngine.sets', g.sets);
  for (const [k, v] of Object.entries(g.parts ?? {})) if (v && typeof v === 'object') look(`lyricEngine.parts.${k}.sets`, v.sets);
  sb.shots.forEach((s, i) => look(`shots[${i}].engine.sets`, s.engine?.sets));
  return out;
}

/** A line's text reduced for matching (markup, spaces and punctuation out). */
const textKey = (t) => String(t).replace(/\[[^\]]*\]/g, '').replace(/\|.*$/, '').replace(/[*!/\s、。，,.!?！？・…ー〜~「」『』()（）]/g, '');

/**
 * Which shot each line belongs to: the one where the middle of the line is sung (a pickup that starts just
 * before a cut goes with the part after it); a line whose middle falls in a shot without words goes with the
 * shot it starts in, or the last shot with words before it.
 */
function lineHomes(lines, shots) {
  const at = (t) => {
    const k = shots.findIndex((s) => t >= s.from - 1e-6 && t < s.to - 1e-6);
    return k < 0 ? (t < shots[0].from ? 0 : shots.length - 1) : k;
  };
  return lines.map((l, k) => {
    const next = lines[k + 1]?.time ?? l.time + 4;
    const mid = l.time + Math.min(Math.max(0.5, next - l.time), 4) / 2;
    let h = at(mid);
    if (shots[h].lyrics === 'none') h = at(l.time);
    while (h > 0 && shots[h].lyrics === 'none') h--;
    return h;
  });
}

/** The "lines" (pinned parts) of the lyric clips of an existing film — ave lyric pin writes them there. */
function previousPins(film) {
  try {
    const p = read(film);
    const out = [];
    for (const t of p.tracks ?? []) for (const c of t.clips ?? []) if (c.type === 'lyricMotion' && Array.isArray(c.lines)) out.push(...c.lines);
    return out;
  } catch {
    return [];
  }
}

/**
 * The pinned lines after an apply: the storyboard's ("lines"), the film's (what ave lyric pin / unpin left in its
 * lyric clips) and what the last apply wrote ("applied") — by text and nth. Changed in the film since: the
 * film's wins (a new pin, a changed one, an unpinned one); changed in the storyboard: the storyboard's; neither:
 * as it is. Without "applied" (an older storyboard): the storyboard's, plus the film's it has no entry for.
 */
function reconcilePins(sbLines, filmLines, applied) {
  const id = (e) => `${textKey(e.text)}#${e.nth ?? ''}`;
  const J = (e) => JSON.stringify(e);
  const A = new Map((applied ?? []).map((e) => [id(e), J(e)]));
  const F = new Map();
  for (const e of filmLines) if (!F.has(id(e))) F.set(id(e), e);
  const out = [];
  const seen = new Set();
  let fromFilm = 0;
  let unpinned = 0;
  for (const e of sbLines) {
    const k = id(e);
    seen.add(k);
    const f = F.get(k);
    const sbEdited = !A.has(k) || A.get(k) !== J(e);
    if (f) {
      if (!sbEdited && J(f) !== A.get(k)) (out.push(f), fromFilm++);
      else out.push(e);
    } else if (A.has(k) && !sbEdited) unpinned++;
    else out.push(e);
  }
  for (const [k, f] of F) {
    if (seen.has(k)) continue;
    // in the film as the last apply wrote it, gone from the storyboard: taken out of the storyboard by hand
    if (A.has(k) && A.get(k) === J(f)) continue;
    out.push(f);
    fromFilm++;
  }
  return { pins: out, fromFilm, unpinned, changed: fromFilm > 0 || unpinned > 0 };
}

/**
 * Where a shot's words go: the biggest box of a lyric engine aspect over quiet cells of the picture (scene.json
 * "quiet", measured by scenery.mjs) for the whole shot — at the start and at the end of its camera move — away
 * from the subject. null when the scene has no quiet map (then the words go where the engine puts them).
 */
function placeWords(scene, s, i, canvas, pic, opts = {}) {
  const t = quietTest(scene, s, i, opts);
  // at least half the frame wide: the engine sizes the words to the box, and they must stay big
  return t && bestBox(t.ok, t.gx, t.gy, { minW: opts.minW ?? 0.5, need: QUIET_NEED, screenAspect: canvas[0] / canvas[1] });
}

/** How much of a given box (fractions of the screen) is quiet for shot s (its words' colour, its picture). */
function quietShare(scene, s, i, box, opts = {}) {
  const t = quietTest(scene, s, i, opts);
  if (!t) return 1;
  const c0 = Math.round(box[0] * t.gx);
  const r0 = Math.round(box[1] * t.gy);
  const c1 = Math.max(c0 + 1, Math.round((box[0] + box[2]) * t.gx));
  const r1 = Math.max(r0 + 1, Math.round((box[1] + box[3]) * t.gy));
  let n = 0;
  let good = 0;
  for (let r = r0; r < Math.min(r1, t.gy); r++) for (let c = c0; c < Math.min(c1, t.gx); c++) (n++, (good += t.ok(c, r) ? 1 : 0));
  return n ? good / n : 0;
}

/** How long (s) the last line of shot i - 1 is still sung after shot i starts (0: none). */
function heldOver(lines, shots, i, homes = lineHomes(lines, shots)) {
  const k = homes.lastIndexOf(i - 1);
  if (k < 0) return 0;
  const end = lines[k + 1]?.time ?? lines[k].time + 4;
  return Math.max(0, Math.min(end, shots[i].to) - shots[i].from);
}

/** The test behind placeWords: is a cell of the screen grid (48 × 27) quiet in the whole shot? */
function quietTest(scene, s, i, opts = {}) {
  const q = scene.quiet?.[s.palette];
  if (!q) return null;
  // where the shot's picture is at its start and at its end (the move); and the shots the words run on into
  // (opts.more: a line still on screen after the cut) — the box must be quiet in all of them
  const views = (t, k, at) => {
    const a = scene.framings[t.framing];
    const b = t.move === 'still' ? a : moved(a, t.move, k);
    const qt = scene.quiet?.[t.palette] ?? q;
    return (at === 'end' ? [b] : at === 'start' ? [a] : [a, b]).map((R) => [R, qt]);
  };
  const rects = [...views(s, i, opts.at), ...(opts.more ?? []).flatMap((m) => views(m.s, m.i))];
  const okSet = (s.text ?? textOf(scene, s.palette)) === 'dark' ? 'lm' : 'dm';
  const sub = scene.subject;
  const sh = sub ? sub.bottom - sub.top : 0;
  const inSubject = (x, y) => sub && x > sub.x - sub.width * 1.1 && x < sub.x + sub.width * 1.1 && y > sub.top - sh * 0.15 && y < sub.bottom + sh * 0.05;
  const gx = 48;
  const gy = 27;
  const samples = [[0.15, 0.15], [0.85, 0.15], [0.5, 0.5], [0.15, 0.85], [0.85, 0.85]];
  const ok = (c, r) => {
    for (const [R, qr] of rects)
      for (const [u, v] of samples) {
        const x = R[0] + ((c + u) / gx) * R[2];
        const y = R[1] + ((r + v) / gy) * R[3];
        if (inSubject(x, y) || !okSet.includes(cellAt(qr, x, y))) return false;
      }
    return true;
  };
  return { ok, gx, gy };
}

/**
 * A title card: the song's title large in the quiet area of its shot (a fifth to a quarter of the frame high for a
 * short title), a thin rule, the artist under it; a soft scrim when the area is not quiet enough. The cover
 * (frame 0) is on screen from the first frame (no fade in).
 */
function titleCard(id, start, end, place, tc, cover, k, sb, [W, H]) {
  const B = place ? [place.box[0] * W, place.box[1] * H, place.box[2] * W, place.box[3] * H] : [W * 0.08, H * 0.08, W * 0.6, H * 0.45];
  const title = sb.title || 'Title';
  const n = Math.max(1, [...title].length);
  const size = Math.round(Math.max(96, Math.min(300, (B[2] * 0.8) / (n * 1.12), B[3] * 0.48)) * k);
  const cx = B[0] + B[2] / 2;
  const cy = B[1] + B[3] * 0.42;
  const shade = tc === '#1b2233' ? '#ffffff' : '#000000';
  const scrim = place && place.share >= QUIET_NEED ? '40' : '80';
  const ruleW = Math.min(B[2] * 0.6, size * n * 0.95);
  return {
    id, type: 'group', start: r3(start), end: r3(end), fadeOut: r3(Math.min(0.8, (end - start) * 0.5)), ...(cover ? {} : { fadeIn: 1.2 }),
    clips: [
      { type: 'gradient', decorative: true, size: [r3(Math.min(W, B[2] * 1.2)), r3(Math.min(H, B[3] * 1.2))], position: [r3(cx), r3(cy + size * 0.2)], gradient: { type: 'radial', radius: 0.6, stops: [{ offset: 0, color: `${shade}${scrim}` }, { offset: 1, color: `${shade}00` }] } },
      { type: 'text', text: title, fontSize: size, fontWeight: 800, color: tc, align: 'center', anchor: [0.5, 0.5], position: [r3(cx), r3(cy)], letterSpacing: Math.round(size * 0.12), shadow: { color: `${shade}99`, blur: Math.round(size * 0.12), offsetY: 2 } },
      { type: 'shape', decorative: true, size: [r3(ruleW), Math.max(3, Math.round(size * 0.018))], position: [r3(cx), r3(cy + size * 0.62)], fill: tc, opacity: 0.85 },
      ...(sb.artist ? [{ type: 'text', text: sb.artist, fontSize: Math.max(34, Math.round(size * 0.22)), fontWeight: 700, color: tc, align: 'center', anchor: [0.5, 0], position: [r3(cx), r3(cy + size * 0.74)], letterSpacing: Math.max(4, Math.round(size * 0.04)), shadow: { color: `${shade}99`, blur: 12, offsetY: 2 } }] : []),
    ],
  };
}

// ------------------------------------------------------------------ check

function aveCmd() {
  if (process.env.AVE_CMD) return process.env.AVE_CMD.split(' ');
  return ['ave'];
}
const FASTFAIL = new Set([3221226505, -1073740791]); // 0xC0000409 (STATUS_STACK_BUFFER_OVERRUN: a fast-fail abort)
function run(cmd, args, opts = {}) {
  const go = () => spawnSync(cmd[0], [...cmd.slice(1), ...args], { encoding: opts.binary ? 'buffer' : 'utf8', maxBuffer: 1 << 30, windowsHide: true, shell: process.platform === 'win32' && cmd[0] === 'ave' });
  let r = go();
  if (FASTFAIL.has(r.status)) {
    // seen now and then on Windows (a child Node / Chrome aborting at exit); the same command again has passed
    console.log(`note: ${[...cmd.slice(-1), ...args.slice(0, 2)].join(' ')} … exited with 0xC0000409 (a crash of the child process${String(r.stderr ?? '').trim() ? `: ${String(r.stderr).trim().split('\n').pop()}` : ''}); retried once`);
    r = go();
  }
  if (r.status !== 0 && !opts.allowFail) die(`${[...cmd, ...args].join(' ')} failed (exit ${r.status}${FASTFAIL.has(r.status) ? ' = 0xC0000409, twice' : ''}):\n${String(r.stderr ?? '').slice(-1500)}`, 1);
  return r.stdout;
}

/**
 * Words on quiet parts of the picture: every 2 s while lyrics are on, the film and the film without words are
 * rendered at 1/4 size; the words are where the two differ; around them the picture must be flat (no lit windows,
 * wires, stars, cloud edges: a luma step over 0.06 within 4 px) and dark under light words / light under dark
 * words. A frame is named when more than a third of its words' pixels sit on such a place.
 */
function wordsOnQuiet(film, p, picProject, dir) {
  const fps = p.canvas.fps ?? 30;
  const filmEnd = typeof p.markers?.filmEnd === 'number' ? p.markers.filmEnd : 1e9;
  const num = (v) => (typeof v === 'number' ? v : v === '@filmEnd' ? filmEnd : NaN);
  const spans = (p.tracks.find((t) => t.id === 'lyrics')?.clips ?? []).map((c) => [num(c.start), num(c.end ?? c.start + (c.duration ?? 0))]).filter(([a, b]) => b > a);
  if (!spans.length) return null;
  const times = [];
  for (let t = Math.min(...spans.map((s) => s[0])) + 0.5; t < Math.max(...spans.map((s) => s[1])) - 0.2; t += 2) if (spans.some(([a, b]) => t >= a && t < b)) times.push(r3(t));
  const work = path.join(dir, 'out', 'words-check');
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  const tmpPic = path.join(dir, '.words-picture.json');
  fs.writeFileSync(tmpPic, JSON.stringify(picProject));
  const at = times.flatMap((t) => ['--time', String(t)]);
  const ave = aveCmd();
  run(ave, ['frame', tmpPic, ...at, '--scale', '0.25', '--suffix', '-o', path.join(work, 'p.png')]);
  run(ave, ['frame', film, ...at, '--scale', '0.25', '--suffix', '-o', path.join(work, 'f.png')]);
  fs.rmSync(tmpPic, { force: true });
  const list = (pre) => fs.readdirSync(work).filter((f) => f.startsWith(`${pre}_f`)).sort();
  const P = list('p');
  const F = list('f');
  const flagged = [];
  let sampled = 0;
  for (let k = 0; k < Math.min(P.length, F.length); k++) {
    const a = decodePng(path.join(work, P[k]));
    const b = decodePng(path.join(work, F[k]));
    const { w, h } = a;
    const La = lumaOf(a);
    const Lb = lumaOf(b);
    const D = detailOf(La, w, h);
    // the words: where the film differs clearly from the picture alone
    const mask = new Uint8Array(w * h);
    let n = 0;
    let up = 0;
    for (let i = 0; i < w * h; i++)
      if (Math.abs(Lb[i] - La[i]) > 0.25) {
        mask[i] = 1;
        n++;
        if (Lb[i] > La[i]) up++;
      }
    if (n < w * h * 0.0015) continue;
    sampled++;
    const light = up > n / 2; // light words on the picture (else dark ones)
    let bad = 0;
    // a detail within 4 px of a word's pixel (16 px of the film: a window, a wire, a star next to a stroke)
    const R = 4;
    for (let y = R; y < h - R; y++)
      for (let x = R; x < w - R; x++) {
        const i = y * w + x;
        if (!mask[i]) continue;
        let edgy = false;
        for (let dy = -R; dy <= R && !edgy; dy++) for (let dx = -R; dx <= R; dx++) if (D[i + dy * w + dx] > 0.06 && !mask[i + dy * w + dx]) { edgy = true; break; }
        if (edgy || (light && La[i] > 0.62) || (!light && La[i] < 0.38)) bad++;
      }
    const share = bad / n;
    const t = Number(/_f(\d+)/.exec(F[k])[1]) / fps;
    if (share > 1 / 3) flagged.push({ t, share });
  }
  return { sampled, flagged, folder: work };
}

/**
 * How far the mean colour must move when the palette changes (CIELAB ΔE, mean of the picture). Measured on a whole
 * film (4 min, 1/8 size, no words): dusk-city's old palettes gave night → blue 14.0 and blue → dawn 17.5 — "the
 * same light, a little brighter" to the eye, the progression readable only at the very end; its new ones 25.7 and 37.7.
 */
const TIME_DE = 20;

/** sRGB (0–255) → CIELAB (D65). */
function toLab(r, g, b) {
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const R = lin(r / 255);
  const G = lin(g / 255);
  const B = lin(b / 255);
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const X = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047);
  const Y = f(0.2126 * R + 0.7152 * G + 0.0722 * B);
  const Z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
  return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
}

/** The mean CIELAB colour of RGB frames (each a Uint8 array of r, g, b …), or null when there are none. */
function meanLab(frames) {
  let L = 0;
  let A = 0;
  let B = 0;
  let n = 0;
  for (const f of frames)
    for (let i = 0; i + 2 < f.length; i += 3) {
      const [l, a, b] = toLab(f[i], f[i + 1], f[i + 2]);
      L += l;
      A += a;
      B += b;
      n++;
    }
  return n ? [L / n, A / n, B / n] : null;
}
const deltaE = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

/** Every lyric line's shots (ave lyric show --json): counts, the shortest, those under 0.8 s, lines that change layout. */
function lyricShots(film) {
  let j;
  try {
    j = JSON.parse(run(aveCmd(), ['lyric', 'show', film, '--json'], { allowFail: true }));
  } catch {
    return null;
  }
  const out = { lines: 0, shots: 0, single: 0, min: Infinity, short: [], mixed: [], last: null };
  for (const c of j.clips ?? [])
    for (const l of c.lines ?? []) {
      if (l.interlude || !l.shots?.length) continue;
      // the song's last line (film time): where its last shot ends
      const at0 = c.start + l.start;
      if (!out.last || at0 > out.last.start) out.last = { clip: c.clip, n: l.n, text: l.text, start: at0, shownEnd: c.start + Math.max(...l.shots.map((s) => s.end)) };
      out.lines++;
      out.shots += l.shots.length;
      if (l.shots.length === 1) out.single++;
      const at = (s) => mmss(c.start + s.start);
      // the last shot of a line runs until the next line: only cuts inside a line are counted short
      for (const s of l.shots.slice(0, -1)) {
        const d = s.end - s.start;
        out.min = Math.min(out.min, d);
        if (d < 0.8) out.short.push(`#${l.n} at ${at(s)} ${d.toFixed(2)} s`);
      }
      if (l.shots.length === 1) out.min = Math.min(out.min, l.shots[0].end - l.shots[0].start);
      if (new Set(l.shots.map((s) => s.layout)).size > 1) out.mixed.push(`#${l.n} at ${at(l.shots[0])} (${[...new Set(l.shots.map((s) => s.layout))].join(' / ')})`);
    }
  if (!Number.isFinite(out.min)) out.min = 0;
  return out;
}

/**
 * "One film": what the lyric engine really draws (ave lyric fonts: every lyric shot drawn at two moments) — the font
 * families (the HUD's mono face not counted), the looks and the colours of the lyric clips. At most FONT_FAMILIES
 * families; one look, a second one only in shots whose part or own direction says why ("styleWhy") and in at most
 * SECOND_LOOK_PARTS parts; the same accent and ghost colours in every clip. Shots with a "styleWhy" do not count
 * against the families and the colours; they are listed. Null when ave cannot say.
 */
function oneFilm(film, p, sb) {
  // no answer is a FAIL with what ave said (never a pass by silence)
  const cmd = aveCmd();
  const r = spawnSync(cmd[0], [...cmd.slice(1), 'lyric', 'fonts', film, '--json'], { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true, shell: process.platform === 'win32' && cmd[0] === 'ave' });
  const tail = (s) => String(s ?? '').trim().split(/\r?\n/).filter(Boolean).slice(-4).join(' | ').slice(0, 600);
  if (r.error) return { ok: false, detail: `could not be measured: ${cmd.join(' ')} did not start (${r.error.message}) — AVE_CMD="node <ave>/ave.mjs"` };
  let j = null;
  try {
    j = JSON.parse(r.stdout);
  } catch {
    /* below */
  }
  if (r.status !== 0 || !j?.ok) return { ok: false, detail: `could not be measured: ave lyric fonts ${film} exited with ${r.status}: ${tail(r.stderr) || tail(r.stdout) || 'no message'} — run it alone to see it` };
  if (!j.shots?.length) return { ok: false, detail: 'could not be measured: ave lyric fonts found no lyric shot' };
  // a lyric clip's storyboard shot: apply writes it in the clip's label ("shot 12 · chorus")
  const clips = p.tracks.flatMap((t) => t.clips ?? []).filter((c) => c.type === 'lyricMotion');
  const shotIdx = new Map(clips.map((c) => [c.id, Number(/^shot (\d+)/.exec(c.label ?? '')?.[1] ?? 0) - 1]));
  const sbShot = (clip) => (sb ? sb.shots[shotIdx.get(clip) ?? -1] : null);
  const why = (clip) => (sb ? styleWhyOf(sb, sbShot(clip)) : null);
  const partOf = (clip) => sbShot(clip)?.part ?? clips.find((c) => c.id === clip)?.label?.replace(/^shot \d+ · /, '') ?? clip;
  const at = (s) => `#${s.n}${s.shot ? `/${s.shot.split('/')[0]}` : ''} ${mmss(s.t)} (${s.clip}, ${partOf(s.clip)}${s.layout ? `, layout ${s.layout}` : ''})`;
  const list = (xs, n = 6) => xs.slice(0, n).map(at).join('; ') + (xs.length > n ? `; … ${xs.length - n} more` : '');
  const problems = [];
  const said = [];
  // fonts: by shots, the declared exceptions left out
  const fam = new Map();
  for (const s of j.shots) {
    if (why(s.clip)) continue;
    for (const u of s.families) {
      if (u.hud) continue;
      const e = fam.get(u.family) ?? { family: u.family, shots: [] };
      e.shots.push(s);
      fam.set(u.family, e);
    }
  }
  const fams = [...fam.values()].sort((a, b) => b.shots.length - a.shots.length);
  const hud = (j.families ?? []).filter((f) => f.hud);
  said.push(`${fams.length} font famil${fams.length === 1 ? 'y' : 'ies'} (${fams.map((f) => `${f.family} ${f.shots.length}`).join(', ')}${hud.length ? `; HUD ${hud.map((f) => f.family).join(', ')} not counted` : ''}; at most ${FONT_FAMILIES})`);
  // the film's voice: the families of the clips' font roles ("fontRoles", else the looks' own); a family drawn
  // outside them comes from a part with a font of its own — named shot by shot
  const clipsIn = (j.clips ?? []).filter((c) => !why(c.id));
  const roleFams = new Set(clipsIn.flatMap((c) => Object.values(c.roles ?? {}).flat()).map((f) => f.toLowerCase()));
  const unpinned = clipsIn.filter((c) => !c.pinned);
  const outside = roleFams.size ? fams.filter((f) => !roleFams.has(f.family.toLowerCase())) : [];
  const ofOwn = (f) => `${f.family} in ${f.shots.length} shot${f.shots.length === 1 ? '' : 's'} — ${list(f.shots)}`;
  if (fams.length > FONT_FAMILIES) {
    // too many: the ones outside the font roles, shot by shot; and the roles themselves when they are too many
    for (const f of outside) problems.push(`a family of its own (none of the font roles): ${ofOwn(f)}: pin another layout on those lines (ave lyric pin …), or deny the part ("@own-fonts" lists the parts that draw their own fonts)`);
    if (roleFams.size > FONT_FAMILIES)
      problems.push(`the font roles alone are ${roleFams.size} families (${[...new Set(clipsIn.flatMap((c) => Object.values(c.roles ?? {}).flat()))].join(', ')})${unpinned.length ? ` — ${unpinned.length} clip${unpinned.length === 1 ? ' has' : 's have'} no "fontRoles" (each look picks from 1–3 fonts a role, shot by shot): pin them in lyricEngine` : ': pin fewer families in "fontRoles"'}`);
    if (!outside.length && roleFams.size <= FONT_FAMILIES) for (const f of fams.slice(FONT_FAMILIES)) problems.push(`a family more: ${ofOwn(f)}`);
  } else if (outside.length) said.push(`outside the font roles: ${outside.map(ofOwn).join('; ')}`);
  // looks: the main one (most shots); the others only with a reason, one other look, in one or two parts
  const byLook = new Map();
  for (const s of j.shots) byLook.set(s.look, [...(byLook.get(s.look) ?? []), s]);
  const looks = [...byLook.entries()].sort((a, b) => b[1].length - a[1].length);
  const main = looks[0][0];
  const others = j.shots.filter((s) => s.look !== main);
  said.push(`look ${looks.map(([k, v]) => `${k} ${v.length} shots`).join(', ')}`);
  const bare = others.filter((s) => !why(s.clip));
  if (bare.length) problems.push(`another look without a reason ("styleWhy" in its part's or its shot's direction): ${[...new Set(bare.map((s) => s.look))].join(', ')} in ${bare.length} shot${bare.length === 1 ? '' : 's'} — ${list(bare)}`);
  const declaredLooks = [...new Set(others.filter((s) => why(s.clip)).map((s) => s.look))];
  const declaredParts = [...new Set(others.filter((s) => why(s.clip)).map((s) => partOf(s.clip)))];
  if (declaredLooks.length > 1) problems.push(`${declaredLooks.length + 1} looks (${main}, ${declaredLooks.join(', ')}): one look for the film, a second one at most`);
  if (declaredParts.length > SECOND_LOOK_PARTS) problems.push(`a second look in ${declaredParts.length} parts (${declaredParts.join(', ')}): at most ${SECOND_LOOK_PARTS}`);
  // colours: one set (accent, ghosts) in every clip
  const sets = (j.colors ?? []).map((c) => ({ ...c, clips: c.clips.filter((id) => !why(id)) })).filter((c) => c.clips.length);
  const key = (c) => `${c.accent ?? '-'} ${c.ghostA ?? '-'} ${c.ghostB ?? '-'}`;
  if (sets.length > 1) {
    const top = sets[0];
    for (const c of sets.slice(1)) problems.push(`other colours (accent ${c.accent ?? "the look's own"}, ghosts ${c.ghostA ?? '-'} ${c.ghostB ?? '-'}; the film's: ${key(top)}) in ${c.clips.join(', ')} — one "colors" in lyricEngine, no other in a part or a shot`);
  }
  const none = sets.length === 1 && !sets[0].accent && !sets[0].ghostA && !sets[0].ghostB;
  if (none && looks.length > 1) problems.push(`no "colors": each look draws its own accent and ghosts — set "lyricEngine.colors" ({ "accent", "ghostA", "ghostB" })`);
  said.push(sets.length === 1 ? (none ? "the look's own colours (no \"colors\")" : `colours ${key(sets[0])} in every lyric clip`) : `${sets.length} colour sets`);
  const declared = j.shots.filter((s) => why(s.clip));
  if (declared.length) said.push(`declared: ${[...new Set(declared.map((s) => `${partOf(s.clip)} (${why(s.clip)})`))].join('; ')} — ${declared.length} shot${declared.length === 1 ? '' : 's'} not counted for fonts and colours`);
  return { ok: !problems.length, detail: said.join('; ') + (problems.length ? `\n      ${problems.join('\n      ')}` : '') };
}

/** Lines cut where a lyric clip ends (validate names them), and pickups that start before a part's first cut. */
function boundaryLines(film, sb, lines) {
  const r = run(aveCmd(), ['validate', film, '--json'], { allowFail: true });
  let cut = [];
  try {
    const j = JSON.parse(r);
    cut = [...(j.errors ?? []), ...(j.warnings ?? [])].filter((i) => /starts in this clip .* but ends/.test(i.message)).map((i) => i.message.replace(/: lengthen the clip.*$/, ''));
  } catch {
    /* no JSON: nothing to report */
  }
  const pickups = [];
  if (sb) {
    const homes = lineHomes(lines, sb.shots);
    sb.shots.forEach((s, i) => {
      const prev = sb.shots[i - 1];
      if (!prev || prev.part === s.part) return;
      lines.forEach((l, k) => {
        if (!(l.time < s.from && l.time > s.from - 1.2)) return;
        const after = homes[k] >= i;
        pickups.push(`${mmss(l.time)} "${l.text.slice(0, 16)}" starts ${(s.from - l.time).toFixed(2)} s before the ${s.part} at ${mmss(s.from)} — ${after ? `most of it is sung in the ${s.part}: shown with it (a pickup)` : `most of it is sung before: shown with the ${prev.part}`}`);
      });
    });
  }
  return { cut, pickups };
}

function check(o, pos) {
  const film = pos[0];
  if (!film) die('usage: node storyboard.mjs check film.json [--storyboard storyboard.json] [--window 20] [--no-words] [--no-fonts]');
  const p = read(film);
  const dir = path.dirname(path.resolve(film));
  const win = Number(o.window ?? 20);
  // the picture only: tracks with words (lyrics, titles) left out
  const hasText = (clips) => (clips ?? []).some((c) => c.type === 'text' || c.type === 'lyricMotion' || (c.type === 'group' && hasText(c.clips)));
  const pic = { ...p, tracks: p.tracks.filter((t) => t.type !== 'visual' || !hasText(t.clips)) };
  const tmp = path.join(dir, '.variety.json');
  fs.writeFileSync(tmp, JSON.stringify(pic));
  const outDir = path.join(dir, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const mp4 = path.join(outDir, 'variety.mp4');
  const ave = aveCmd();
  console.log('rendering the picture without lyrics at 1/8 size …');
  run(ave, ['render', tmp, '-o', mp4, '--scale', '0.125', '--no-audio', '-q']);
  fs.rmSync(tmp, { force: true });
  const picProject = pic;
  // 2 frames a second, 32×18 RGB
  const raw = run(['ffmpeg'], ['-v', 'error', '-i', mp4, '-vf', 'fps=2,scale=32:18:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { binary: true });
  const N = 32 * 18 * 3;
  const frames = [];
  for (let i = 0; i + N <= raw.length; i += N) frames.push(raw.subarray(i, i + N));
  const diff = (a, b) => {
    let s = 0;
    for (let i = 0; i < N; i++) s += Math.abs(a[i] - b[i]);
    return s / N / 255;
  };
  const luma = (f) => {
    let s = 0;
    for (let i = 0; i < N; i += 3) s += 0.2126 * f[i] + 0.7152 * f[i + 1] + 0.0722 * f[i + 2];
    return s / (N / 3) / 255;
  };
  // a visible change: the picture differs from how it was by 4 % on average (a new composition, a new light)
  const T = Number(o.threshold ?? 0.04);
  let best = { len: 0, at: 0 };
  for (let i = 0; i < frames.length; i++) {
    let j = i + 1;
    while (j < frames.length && diff(frames[i], frames[j]) < T) j++;
    if (j - i > best.len) best = { len: j - i, at: i };
  }
  const stillest = best.len / 2;
  const results = [];
  const rule = (ok, name, detail) => results.push({ ok, name, detail });
  rule(stillest <= win, `the picture changes visibly at least every ${win} s`, `longest unchanged stretch ${stillest.toFixed(1)} s, from ${mmss(best.at / 2)} (threshold ${T * 100} % mean change)`);
  const first = luma(frames[0]);
  const last = luma(frames[frames.length - 1]);
  // a picture has light and dark in it; a black frame with grain does not (its brightness can still be 8 %)
  const spread = (f) => {
    const v = [];
    for (let i = 0; i < N; i += 3) v.push((0.2126 * f[i] + 0.7152 * f[i + 1] + 0.0722 * f[i + 2]) / 255);
    const m = v.reduce((s, x) => s + x, 0) / v.length;
    return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / v.length);
  };
  const contrast = spread(frames[0]);
  rule(first > 0.08 && contrast > 0.04, 'the first frame is a picture (the cover), not black', `first frame brightness ${(first * 100).toFixed(0)} %, contrast ${(contrast * 100).toFixed(1)} % (a picture: > 8 % and > 4 %)`);
  // an ending fades: the last frame is clearly darker than three seconds before it (a hard cut is not)
  const before = luma(frames[Math.max(0, frames.length - 7)]);
  rule(last < before * 0.8, 'the film ends on a fade (after its end card)', `last frame brightness ${(last * 100).toFixed(0)} %, 3 s before ${(before * 100).toFixed(0)} %`);
  if (o.storyboard) {
    const sb = read(o.storyboard);
    const mean = (part) => {
      const fr = [];
      for (const s of sb.shots.filter((x) => (part === 'open' ? OPEN.has(x.part) : ['verse', 'pre', 'bridge'].includes(x.part))))
        for (let t = Math.ceil(s.from * 2); t < s.to * 2 && t < frames.length; t++) fr.push(frames[t]);
      if (!fr.length) return null;
      const m = new Float64Array(N);
      for (const f of fr) for (let i = 0; i < N; i++) m[i] += f[i] / fr.length;
      return m;
    };
    const a = mean('open');
    const b = mean('calm');
    if (a && b) {
      const d = diff(a, b);
      rule(d > 0.05, 'the choruses look different from the verses', `mean difference ${(d * 100).toFixed(1)} % of the picture without lyrics (composition, light — the lyric look does not count)`);
    }
    // time moves on: every change of palette is another light at a glance — the mean colour of the picture (CIELAB,
    // over the frames of each run of one palette, the cross-fades left out) moves by at least TIME_DE
    const runs = [];
    for (const s of sb.shots) {
      if (runs.length && runs[runs.length - 1].palette === s.palette) runs[runs.length - 1].to = s.to;
      else runs.push({ palette: s.palette, from: s.from, to: s.to });
    }
    if (runs.length > 1) {
      const labs = runs.map((r) => meanLab(frames.filter((_, t) => t / 2 >= r.from + 1.5 && t / 2 < r.to - 0.5)));
      const steps = runs.slice(1).map((r, i) => ({ a: runs[i], b: r, d: labs[i] && labs[i + 1] ? deltaE(labs[i], labs[i + 1]) : null, dl: labs[i] && labs[i + 1] ? labs[i + 1][0] - labs[i][0] : null }));
      const known = steps.filter((x) => x.d !== null);
      if (known.length)
        rule(
          known.every((x) => x.d >= TIME_DE),
          'time moves on: every change of palette is another light',
          `${known.map((x) => `${x.a.palette} → ${x.b.palette} at ${mmss(x.b.from)}: ΔE ${x.d.toFixed(1)}, brightness ${x.dl >= 0 ? '+' : ''}${x.dl.toFixed(1)} L*`).join('; ')} (ΔE of the mean colour, CIELAB; at least ${TIME_DE}; the palettes side by side: node scenery.mjs … --palettes)`,
        );
    }
  }
  // the words: on quiet parts of the picture; no line cut where a lyric clip ends
  let words = null;
  if (!o['no-words']) {
    console.log('rendering the lyrics every 2 s at 1/4 size, with and without the words …');
    words = wordsOnQuiet(film, p, picProject, dir);
    if (words) {
      const limit = Math.max(1, Math.floor(words.sampled * 0.05));
      const worst = words.flagged.slice().sort((x, y) => y.share - x.share).slice(0, 10).map((f) => `${mmss(f.t)} (${Math.round(f.share * 100)} %)`);
      // a hint, not a rule: words over the picture on lit windows are worth a look; a full-frame design, a text card
      // or big type over everything is a choice
      console.log(`hint  words over busy or bright parts of the picture: ${words.flagged.length} of ${words.sampled} sampled frames have more than a third of their words there${worst.length ? `: ${worst.join(', ')}` : ''} — look at those frames (out/words-check): a choice (big type, a card) is fine; small words lost on lit windows are not (pin that line, or "place": "quiet" for that shot)${words.flagged.length > limit ? '' : ''}`);
    }
  }
  const sbFile = o.storyboard;
  const sbData = sbFile ? read(sbFile) : null;
  const lyricLines = sbData ? readLrc(path.resolve(path.dirname(path.resolve(sbFile)), sbData.lyrics)) : [];
  const bl = boundaryLines(film, sbData, lyricLines);
  rule(!bl.cut.length, 'no lyric line is cut where a lyric clip ends', bl.cut.length ? bl.cut.slice(0, 5).join('; ') : 'none');
  if (sbData) {
    const bad = shotLengthProblems(sbData.shots);
    rule(!bad.length, 'every shot of the storyboard has a length', bad.length ? bad.join('; ') : 'yes');
  }
  // one film: the type, the look and the colours of the lyrics (what the engine really draws)
  if (!o['no-fonts'] && p.tracks.some((t) => (t.clips ?? []).some((c) => c.type === 'lyricMotion'))) {
    console.log('drawing every lyric shot twice to see its fonts (ave lyric fonts) …');
    const one = oneFilm(film, p, sbData);
    rule(one.ok, 'one film: one type voice, one look, one set of colours', one.detail);
  }
  const sh = lyricShots(film);
  // the last line stays until it is sung: the storyboard's end of it (end mark of the lyrics, else the music's end),
  // else what the film's lyric clip says ("lastLineEnd")
  if (sh?.last) {
    const clipOf = (id) => p.tracks.flatMap((t) => t.clips ?? []).find((c) => c.id === id);
    const lc = clipOf(sh.last.clip);
    const of = sbData && lyricLines.length ? lastLineEndOf(sbData, lyricLines) : null;
    const sung = of ? of.t : typeof lc?.lastLineEnd === 'number' ? lc.lastLineEnd - (lc.offset ?? 0) + lc.start : null;
    const from = of ? of.from : `the clip's "lastLineEnd"`;
    if (sung !== null) {
      const clipEnd = typeof lc?.end === 'number' ? lc.end : Infinity;
      const shown = Math.min(sh.last.shownEnd, clipEnd);
      const why = shown >= sung - 0.5 ? '' : clipEnd < sh.last.shownEnd - 1e-3 ? ` — the lyric clip "${lc.id}" ends at ${mmss(clipEnd)}: apply again (it runs the clips until the last line is sung)` : ` — the engine ended the line there: give the clip "lastLineEnd": ${r3(sung - lc.start + (lc.offset ?? 0))} (apply does), or an end mark after the last line in the lyrics ("[mm:ss.xx]-")`;
      rule(shown >= sung - 0.5, 'the last line is on screen until it is sung', `#${sh.last.n} "${String(sh.last.text).slice(0, 16)}" from ${mmss(sh.last.start)} to ${mmss(shown)}, sung until ${mmss(sung)} (${from})${why}`);
    }
  }
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}: ${r.detail}`);
  if (sh) {
    console.log(`note  lyric shots: ${sh.lines} lines in ${sh.shots} shots (${sh.single} lines in one shot); the shortest ${sh.min.toFixed(2)} s`);
    if (sh.short.length) console.log(`hint  shots shorter than 0.8 s (too short to read): ${sh.short.length} — ${sh.short.slice(0, 8).join(', ')} — "split": "line", or "single" / "cuts" on that line (09-lyric-motion.md)`);
    if (sh.mixed.length) console.log(`hint  lines whose shots change layout (a line in several unrelated looks): ${sh.mixed.length} — ${sh.mixed.slice(0, 8).join(', ')} — "lineLook": "line", or pin one layout on the line`);
  }
  for (const x of bl.pickups) console.log(`note  pickup: ${x}`);
  console.log(`(the picture without lyrics: ${path.relative(process.cwd(), mp4)}${words ? `; the frames of the words check: ${path.relative(process.cwd(), words.folder)}` : ''})`);
  return results.every((r) => r.ok) ? 0 : 1;
}

// ------------------------------------------------------------------ pins

/**
 * The pinned lines of a film's lyric clips (what ave lyric pin wrote there), as entries of "lyricEngine.lines": printed
 * (to paste into a storyboard), or with --merge storyboard.json written into it (an entry for the same line and
 * "nth" is replaced; the next apply takes them from there).
 */
function pinsCmd(o, pos) {
  const film = pos[0];
  if (!film) die('usage: node storyboard.mjs pins film.json [--merge storyboard.json]');
  const pins = previousPins(film);
  if (!o.merge) {
    console.log(JSON.stringify(pins, null, 2));
    if (!pins.length) console.error(`${film}: no pinned line in its lyric clips`);
    return 0;
  }
  const sb = read(o.merge);
  const same = (a, b) => textKey(a.text) === textKey(b.text) && (a.nth ?? '') === (b.nth ?? '');
  const lines = [...(sb.lyricEngine?.lines ?? [])];
  let added = 0;
  let replaced = 0;
  for (const e of pins) {
    const k = lines.findIndex((x) => same(x, e));
    if (k < 0) (lines.push(e), added++);
    else if (JSON.stringify(lines[k]) !== JSON.stringify(e)) (lines.splice(k, 1, e), replaced++);
  }
  sb.lyricEngine = { ...(sb.lyricEngine ?? {}), lines };
  fs.writeFileSync(o.merge, JSON.stringify(sb, null, 2) + '\n');
  console.log(`${o.merge}: ${added} pinned line${added === 1 ? '' : 's'} added, ${replaced} replaced from ${film} ("lyricEngine.lines", ${lines.length} in all)`);
  return 0;
}

// ------------------------------------------------------------------ main

const { pos, o } = args();
const cmd = pos.shift();
const code = cmd === 'draft' ? draft(o, pos) : cmd === 'fill' ? fill(o, pos) : cmd === 'apply' ? apply(o, pos) : cmd === 'check' ? check(o, pos) : cmd === 'pins' ? pinsCmd(o, pos) : die('usage: node storyboard.mjs draft | fill | apply | check | pins …  (see the top of this file)');
process.exit(code);
