#!/usr/bin/env node
// The storyboard of a still MV: which part of the song gets which composition of the picture, which light
// (palette), which lyric treatment — written as a small table you can read and edit, then turned into the
// film's tracks, then checked.
//
//   node storyboard.mjs draft film.json --analysis analysis/song.json --scene art/scene.json --lyrics lyrics/mv.lrc
//                       [--title "…"] [--artist "…"] [--text motion|plain] -o storyboard.json
//   node storyboard.mjs fill storyboard.json            (after correcting "part" / "from" / "to": the rest again)
//   node storyboard.mjs apply storyboard.json film.json
//   node storyboard.mjs check film.json [--storyboard storyboard.json] [--window 20]
//
// draft: cuts the song into shots of about 8 bars at the section lines of `ave beats --write`, names each part
//   (intro, verse, pre, chorus, interlude, bridge, last-chorus, outro — from where the lyrics are and which
//   lines repeat), and gives every part its default composition, camera move, palette and lyric look. Prints
//   the table. Edit storyboard.json if a part is named wrong or you want another choice (the fields are listed
//   in the file's "help").
// apply: rewrites the film's tracks from the storyboard (camera, parallax layers, palettes, particles, beat
//   kicks, flashes, lyrics, title and end cards, grain). Keeps canvas, beats, markers, styles.
// check: renders the picture without lyrics at 1/8 size and measures what a viewer feels: the longest time the
//   picture stays the same (composition and colour), the first and last frames, how different the choruses
//   look from the verses. Prints PASS / FAIL per rule with the times to look at.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// ------------------------------------------------------------------ small helpers

function args() {
  const a = process.argv.slice(2);
  const pos = [];
  const o = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '-o') o.o = a[++i];
    else if (a[i].startsWith('--')) {
      const k = a[i].slice(2);
      if (i + 1 < a.length && !a[i + 1].startsWith('--')) o[k] = a[++i];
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

/** The lyric lines of an LRC file: time, text (markup removed), the raw text, repeated or not. */
function readLrc(file) {
  const lines = [];
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (/^\s*\{.*\}\s*$/.test(raw)) continue; // a player's JSON credits line
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!stamps.length) continue;
    const body = raw.replace(/\[[^\]]*\]/g, '').trim();
    if (!body || /^(作词|作曲|编曲|作詞|編曲|词|曲|Lyrics?|Composer|Arranger|Lyricist)\s*[:：]/i.test(body)) continue;
    if (!/[\p{L}\p{N}]/u.test(body)) continue; // an end marker ("-", "…"), not a line
    const text = body.replace(/\|.*$/, '').replace(/[*!]/g, '').replace(/\//g, ' ').trim();
    for (const s of stamps) lines.push({ time: Number(s[1]) * 60 + Number(s[2]), text, raw: body, kime: /!\s*(\|.*)?$/.test(body) });
  }
  lines.sort((a, b) => a.time - b.time);
  const key = (t) => t.replace(/[\s、。，,.!?！？・…ー〜~「」『』()（）]/g, '');
  const count = new Map();
  for (const l of lines) count.set(key(l.text), (count.get(key(l.text)) ?? 0) + 1);
  for (const l of lines) l.repeated = count.get(key(l.text)) > 1;
  return lines;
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
// The lyric engine's looks (JIZURA): calm parts in one look, the choruses in another — the change itself tells
// the viewer "this is the chorus". Light text over dark pictures, dark text over light ones.
const LOOKS = {
  light: { calm: 'ocean', open: 'sunset' },
  dark: { calm: 'paper', open: 'sumi' },
};
const OPEN = new Set(['chorus', 'last-chorus']);
// screen effects that break the words apart (noise, blocks, mosaics, a full-screen invert): not over an illustration
const GLITCH = ['vhsRoll', 'slice', 'block', 'mosaic', 'invert', 'pixelSort', 'macroBlock', 'interlace'].map((id) => `effect:${id}`);
// comic speech balloons: a joke register that breaks an emotional song (a taste choice, not a cover problem)
const BALLOONS = ['layout:bubble', 'layout:crowdBubbles', 'decor:xlBubbleLine'];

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
  const end = an.music?.end ?? an.duration;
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
    shots: blocks.map((b) => ({ from: b.start, to: b.end, part: b.part })),
  };
  derive(sb, scene, lines, bars);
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
    'other fields again from the parts. Change single fields by hand after that',
  framing: 'a name of art/scene.json "framings" (full, wide, sky, light, subject, close, and the theme\'s own one)',
  move: 'push (slowly closer) | drift (slowly sideways) | pull (slowly back) | still',
  palette: 'a palette of art/scene.json; a change between two shots cross-fades over one bar',
  particles: 'calm | open | null (none)',
  lyrics: 'motion (the lyric engine) | plain (text clips) | none',
  look: 'a lyric engine look (ave list lyric-looks) for motion lyrics',
};

/** The fields that follow from the parts: composition, move, palette, particles, lyric treatment and look. */
function derive(sb, scene, lines, bars = []) {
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
    Object.assign(s, {
      from: r3(s.from),
      to: r3(s.to),
      framing,
      move: MOVES[s.part] ?? 'drift',
      palette: pal,
      particles: PARTICLES[s.part] ?? null,
      lyrics: ls.length ? sb.text ?? 'motion' : 'none',
      look: ls.length ? LOOKS[key][OPEN.has(s.part) ? 'open' : 'calm'] : null,
      lines: ls.length,
      first: ls[0]?.text?.slice(0, 18) ?? '',
    });
  });
}

function table(sb, file) {
  const shots = sb.shots;
  console.log(`${path.resolve(file)}: ${shots.length} shots over ${mmss(sb.end)}`);
  console.log('  #   from    to      part         framing  move   palette  lyrics  look     first line');
  shots.forEach((s, i) =>
    console.log(`  ${String(i + 1).padEnd(3)} ${mmss(s.from).padEnd(7)} ${mmss(s.to).padEnd(7)} ${s.part.padEnd(12)} ${s.framing.padEnd(8)} ${s.move.padEnd(6)} ${s.palette.padEnd(8)} ${s.lyrics.padEnd(7)} ${(s.look ?? '-').padEnd(8)} ${s.first}`),
  );
  const longest = Math.max(...shots.map((s) => s.to - s.from));
  const gaps = shots.slice(1).filter((s, i) => Math.abs(s.from - shots[i].to) > 0.01);
  console.log(`longest shot ${longest.toFixed(1)} s${longest > 16 ? ' — longer than 16 s: fill cuts it in two' : ''}`);
  if (gaps.length) console.log(`WARNING: shots must follow each other without gaps or overlaps: check the shot starting at ${gaps.map((s) => mmss(s.from)).join(', ')}`);
}

function fill(o, pos) {
  const file = pos[0];
  if (!file) die('usage: node storyboard.mjs fill storyboard.json');
  const sb = read(file);
  const base = path.dirname(path.resolve(file));
  const scene = read(path.resolve(base, sb.scene));
  const lines = readLrc(path.resolve(base, sb.lyrics));
  sb.shots.sort((a, b) => a.from - b.from);
  for (const s of sb.shots) if (!FRAMINGS[s.part]) die(`part "${s.part}" (shot at ${mmss(s.from)}): one of ${Object.keys(FRAMINGS).join(', ')}`);
  derive(sb, scene, lines, barsOfFilm(path.resolve(base, sb.film)));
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
  if (!sbFile || !film) die('usage: node storyboard.mjs apply storyboard.json film.json');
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
  for (const [i, s] of shots.entries()) {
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
  shots.forEach((s, i) => {
    const a = scene.framings[s.framing];
    const b = s.move === 'still' ? a : moved(a, s.move, i);
    const A = camera(a, pic, [W, H]);
    const B = camera(b, pic, [W, H]);
    const prev = shots[i - 1];
    if (!prev) push(s.from, A);
    else if (OPEN.has(s.part) && !OPEN.has(prev.part)) push(s.from + Math.min(0.7, bar(s.from) / 3), A, 'easeOutExpo'); // the opening
    else if (prev.part === s.part) push(s.from + Math.min(bar(s.from), (s.to - s.from) / 4), A, 'easeInOutSine'); // a move
    else push(s.from, A, 'hold'); // a cut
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
  // ---- particles (screen space), one clip per shot that has them
  const pk = scene.particles ?? {};
  const partClips = [];
  shots.forEach((s, i) => {
    if (!s.particles) return;
    const def = (pk[s.particles] ?? (s.particles === 'open' ? { kind: 'sparkles', count: 90, color: '#fff2d8', particleSize: 3 } : { kind: 'dust', count: 45, color: '#ffe6c0', particleSize: 2 }));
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
  // ---- lyrics
  const textColor = (pal) => (scene.palettes.find((x) => x.name === pal)?.text === 'dark' ? '#1b2233' : '#f6f3ee');
  const lyricClips = [];
  const lyricsRel = rel(sb.lyrics);
  // consecutive shots with the same lyric treatment and look: one clip (a look stays for a whole part)
  const groups = [];
  for (const s of shots) {
    const key = `${s.lyrics}|${s.look}|${s.part}`;
    if (s.lyrics !== 'none' && groups.length && groups[groups.length - 1].key === key && Math.abs(groups[groups.length - 1].to - s.from) < 0.01) groups[groups.length - 1].to = s.to;
    else if (s.lyrics !== 'none') groups.push({ key, mode: s.lyrics, look: s.look, part: s.part, from: s.from, to: s.to, palette: s.palette, framing: s.framing });
  }
  // a lyric clip starts where its first line starts (a line belongs to the clip it starts in)
  groups.forEach((g, i) => {
    const first = lines.find((l) => l.time >= g.from - 0.4 && l.time < g.to - 0.4);
    g.start = r3(Math.max(i ? groups[i - 1].from + 0.5 : 0, Math.floor(((first?.time ?? g.from) - 0.2) * fps + 1e-6) / fps));
  });
  const lastLyric = lines[lines.length - 1]?.time ?? sb.end - 10;
  const lyricsEnd = r3(Math.min(filmEnd - 4, lastLyric + 4));
  groups.forEach((g, i) => {
    const next = groups[i + 1];
    // a line runs to where the next one starts: the next clip (before a long instrumental gap the clip is cut
    // where its last shot ends, after the file is written: see trimGaps)
    const end = next ? next.start : lyricsEnd;
    if (g.mode === 'motion') {
      const calm = !OPEN.has(g.part);
      lyricClips.push({
        id: `lyric-${i + 1}`, type: 'lyricMotion', start: r3(g.start), end: r3(Math.min(end, filmEnd)), offset: r3(g.start), range: 'clip',
        lyricsFile: lyricsRel, look: g.look, seed: 7 + i, typeset: true, unify: true, beatSync: true,
        ...(calm ? { centerFree: true, centerDir: 'lr' } : {}),
        // nothing that covers the illustration: cards, plates, curtains (@opaque), slates and tickers, 3D boxes,
        // interface gimmicks; no screen flashes or colour blocks swept across the frame (@flashes: flash safety);
        // no effects that break the words apart
        deny: ['@opaque', '@slates', '@3d', '@ui', '@flashes', ...GLITCH, ...BALLOONS],
        moods: calm ? ['calm', 'emotional', 'editorial'] : ['emotional', 'graphic', 'pop', 'editorial'],
        schemes: scene.palettes.find((x) => x.name === g.palette)?.text === 'dark' ? 'dark-text' : 'light-text',
        // glitch and colour split low: the words stay readable over a busy picture
        fx: { hud: 'off', flash: false, density: calm ? 0.35 : 0.65, decor: calm ? 0.35 : 0.6, glitch: calm ? 0.15 : 0.3, chroma: calm ? 0.25 : 0.4 },
        // a soft shadow under light words (a glow under dark ones): readable over the bright parts of the sky
        filters: [{ type: 'dropShadow', color: scene.palettes.find((x) => x.name === g.palette)?.text === 'dark' ? '#ffffffb0' : '#000000a0', blur: 14, offsetY: 2 }],
      });
    } else {
      // plain text: big, in the free side of the picture, alternating; the hit line big in the middle
      const ls = lines.filter((l) => l.time >= g.start - 0.01 && l.time < end - 0.4);
      ls.forEach((l, k) => {
        const nextT = lines[lines.indexOf(l) + 1]?.time ?? l.time + 5;
        const open = OPEN.has(g.part);
        const left = k % 2 === 0;
        lyricClips.push({
          id: `line-${i + 1}-${k + 1}`, type: 'text', start: r3(l.time - 0.15), end: r3(Math.min(nextT - 0.05, l.time + 7, filmEnd)),
          text: l.raw.replace(/\|.*$/, '').replace(/!\s*$/, '').replace(/\//g, '\n').replace(/\*/g, ''),
          fontSize: l.kime ? 150 : open ? 104 : 76, fontWeight: open || l.kime ? 900 : 700, color: textColor(g.palette), lineHeight: 1.25, letterSpacing: open ? 6 : 3,
          align: l.kime ? 'center' : left ? 'left' : 'right', anchor: l.kime ? [0.5, 0.5] : left ? [0, 0.5] : [1, 0.5],
          position: l.kime ? [W / 2, H * 0.4] : left ? [W * 0.08, H * (open ? 0.28 : 0.2)] : [W * 0.92, H * (open ? 0.28 : 0.2)], // high, over the sky (the town and its windows are below)
          maxWidth: W * 0.62,
          shadow: { color: textColor(g.palette) === '#1b2233' ? '#ffffff88' : '#000000aa', blur: 18, offsetY: 2 },
          animIn: { type: 'chars', duration: open ? 0.35 : 0.6, distance: open ? 30 : 14 }, animOut: { type: 'fade', duration: 0.35 },
        });
      });
    }
  });
  // ---- the title card (frame 0 is the cover) and the end card
  const firstLine = lines[0]?.time ?? 4;
  const z = scene.lyricZones?.[0]?.rect ?? [0.06, 0.08, 0.4, 0.3];
  const camFull = camera(scene.framings[shots[0].framing], pic, [W, H]);
  const toCanvas = (fx, fy) => [camFull.pos[0] + camFull.s * (fx * pic[0] - (pic[0] - W) / 2 - W / 2), camFull.pos[1] + camFull.s * (fy * pic[1] - (pic[1] - H) / 2 - H / 2)];
  const [tx, ty] = toCanvas(z[0] + 0.02, z[1] + z[3] * 0.45);
  // each card in the colours of the light it is shown in (the end card: the last palette)
  const card = (id, start, end, size, keepFirstFrame, pal) => {
    const tc = textColor(pal);
    const shade = tc === '#1b2233' ? '#ffffff' : '#000000';
    return {
    id, type: 'group', start: r3(start), end: r3(end), fadeOut: r3(Math.min(0.8, (end - start) * 0.5)), ...(keepFirstFrame ? {} : { fadeIn: 1.2 }),
    clips: [
      { type: 'gradient', decorative: true, size: [W * 0.62, H * 0.5], position: [tx + W * 0.2, ty], gradient: { type: 'radial', radius: 0.6, stops: [{ offset: 0, color: `${shade}${tc === "#1b2233" ? "a0" : "55"}` }, { offset: 1, color: `${shade}00` }] } },
      { type: 'text', text: sb.title || 'Title', fontSize: size, fontWeight: 800, color: tc, align: 'left', anchor: [0, 1], position: [tx, ty], letterSpacing: Math.round(size * 0.12), shadow: { color: `${shade}99`, blur: 20, offsetY: 2 } },
      { type: 'shape', decorative: true, size: [size * 2.2, 3], position: [tx + size * 1.1, ty + size * 0.22], fill: tc, opacity: 0.8 },
      ...(sb.artist ? [{ type: 'text', text: sb.artist, fontSize: Math.round(size * 0.36), fontWeight: 800, color: tc, align: 'left', anchor: [0, 0], position: [tx + 4, ty + size * 0.36], letterSpacing: 6, shadow: { color: `${shade}99`, blur: 12, offsetY: 2 } }] : []),
    ],
    };
  };
  const endCardAt = r3(Math.min(filmEnd - 4, lyricsEnd - 0.4));
  // the title card is the cover (frame 0) and leaves before the first line is sung
  const lastPal = runs[runs.length - 1].palette;
  const titles = [card('title-card', 0, r3(Math.max(0.9, Math.min(4, firstLine - 0.1))), 150, true, shots[0].palette), card('end-card', endCardAt, filmEnd, 110, false, lastPal)];
  const darkest = (() => {
    try {
      const svg = fs.readFileSync(path.join(path.dirname(scenePath), scene.palettes.find((x) => x.name === lastPal).folder, 'sky.svg'), 'utf8');
      return svg.match(/stop-color="(#[0-9a-f]{6})"/i)?.[1] ?? '#05060c';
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
    { id: 'particles', type: 'visual', clips: partClips },
    { id: 'grade', type: 'visual', clips: grade },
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
  console.log(`next: ave validate ${film}; ave frame ${film} --sheet auto -o out/sheet.png; node storyboard.mjs check ${film}`);
  return 0;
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

// ------------------------------------------------------------------ check

function aveCmd() {
  if (process.env.AVE_CMD) return process.env.AVE_CMD.split(' ');
  return ['ave'];
}
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd[0], [...cmd.slice(1), ...args], { encoding: opts.binary ? 'buffer' : 'utf8', maxBuffer: 1 << 30, windowsHide: true, shell: process.platform === 'win32' && cmd[0] === 'ave' });
  if (r.status !== 0) die(`${[...cmd, ...args].join(' ')} failed (exit ${r.status}):\n${String(r.stderr ?? '').slice(-1500)}`, 1);
  return r.stdout;
}

function check(o, pos) {
  const film = pos[0];
  if (!film) die('usage: node storyboard.mjs check film.json [--storyboard storyboard.json] [--window 20]');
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
      rule(d > 0.05, 'the choruses look different from the verses', `mean difference ${(d * 100).toFixed(1)} % (composition, light)`);
    }
  }
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}: ${r.detail}`);
  console.log(`(the picture without lyrics: ${path.relative(process.cwd(), mp4)})`);
  return results.every((r) => r.ok) ? 0 : 1;
}

// ------------------------------------------------------------------ main

const { pos, o } = args();
const cmd = pos.shift();
const code = cmd === 'draft' ? draft(o, pos) : cmd === 'fill' ? fill(o, pos) : cmd === 'apply' ? apply(o, pos) : cmd === 'check' ? check(o, pos) : die('usage: node storyboard.mjs draft | fill | apply | check …  (see the top of this file)');
process.exit(code);
