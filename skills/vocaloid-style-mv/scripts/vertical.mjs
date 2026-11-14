#!/usr/bin/env node
// A 9:16 edit of a 16:9 film — a re-layout, not a crop: the film without its lyrics (a comp clip with
// "hideTracks") in a band across the middle, a blurred, darkened picture of the film's world behind it, a
// small title at the top; the lyrics set again for the tall frame:
//   - the film's lyric engine clips (lyricMotion) are copied, laid out for 9:16 with the middle kept free
//     ("centerFree", top and bottom bands: the band with the picture sits between them); the band is 16:9;
//   - text lyrics: afterwards  ave lrc clips <lyrics.lrc> --project <vertical.json> --layout vertical
//
//   node vertical.mjs <film.json> -o <vertical.json> [--hide lyrics,chorusLyrics,titles] [--band 6:5|16:9]
//                     [--ambience art/sky.svg] [--title "…"] [--sub "…"]
//
// The band: "6:5" (default) shows the middle of the picture big (most subjects sit there; check every
// shot); "16:9" shows the whole frame smaller (titles, wide compositions). The ambience is an image of the
// film's world (default: the first image clip of the film, e.g. its sky layer), blurred and darkened —
// cheap to render; nothing of the lyrics shows through it.
import fs from 'node:fs';
import path from 'node:path';

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}
const film = process.argv[2];
const out = arg('o') ?? (process.argv.includes('-o') ? process.argv[process.argv.indexOf('-o') + 1] : undefined);
if (!film || !out || film.startsWith('-')) {
  console.error('usage: node vertical.mjs <film.json> -o <vertical.json> [--hide lyrics,titles] [--band 6:5|16:9] [--ambience image] [--title "…"] [--sub "…"]');
  process.exit(2);
}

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

const p = jsonc(fs.readFileSync(film, 'utf8'));
const dir = path.dirname(path.resolve(out));
const rel = (f) => path.relative(dir, path.resolve(path.dirname(film), f)).split(path.sep).join('/');
const ids = (p.tracks ?? []).map((t) => t.id);
// tracks with words on them (lyrics, titles: at any depth of groups) are left out of the band by default
const hasText = (clips) => (clips ?? []).some((c) => c.type === 'text' || c.type === 'lyricMotion' || (c.type === 'group' && hasText(c.clips)));
// (and the soft scrims storyboard.mjs puts under the words: they belong to the words, which move out of the band)
const textTracks = (p.tracks ?? []).filter((t) => t.type === 'visual' && (hasText(t.clips) || t.id === 'scrims')).map((t) => t.id);
const hide = (arg('hide') ?? textTracks.join(',')).split(',').filter(Boolean);
for (const h of hide) if (!ids.includes(h)) (console.error(`--hide ${h}: the film has no track "${h}" (its tracks: ${ids.join(', ')})`), process.exit(2));
// the ambience: the first image clip of the film (its sky), or the given picture
let amb = arg('ambience');
if (!amb) {
  const find = (clips) => {
    for (const c of clips ?? []) {
      if (c.type === 'image' && typeof c.src === 'string') return c.src;
      if (c.style && typeof p.styles?.[c.style]?.type === 'string' && p.styles[c.style].type === 'image' && c.src) return c.src;
      const r = find(c.clips);
      if (r) return r;
    }
    return null;
  };
  for (const t of p.tracks ?? []) if (!amb) amb = find(t.clips);
}
// the ambience in the film's palette: the stops of its first gradientMap (or a dark blue-grey ramp)
let ramp = ['#05070f', '#141c33', '#2c3a5c', '#56688c'];
const findMap = (o) => {
  if (!o || typeof o !== 'object') return null;
  if (o.type === 'gradientMap' && Array.isArray(o.stops)) return o.stops;
  for (const v of Object.values(o)) {
    const r = findMap(v);
    if (r) return r;
  }
  return null;
};
const filmRamp = findMap(p.tracks);
if (filmRamp) ramp = filmRamp.slice(0, Math.max(2, filmRamp.length - 1)).map((x) => (Array.isArray(x) ? x[1] : x));
// the film's lyric engine clips, if any: they are laid out again for the tall frame
const motion = [];
for (const t of p.tracks ?? []) for (const c of t.clips ?? []) if (c.type === 'lyricMotion') motion.push(c);
const band = arg('band', motion.length ? '16:9' : '6:5');
if (!['6:5', '16:9'].includes(band)) (console.error('--band 6:5 or 16:9'), process.exit(2));
const W = 1080;
const H = 1920;
const bandH = band === '6:5' ? 900 : 608;
const filmRel = rel(film);
const title = arg('title');
const sub = arg('sub');
const v = {
  schemaVersion: 1,
  name: `${p.name ?? 'film'} (9:16)`,
  canvas: { width: W, height: H, fps: p.canvas?.fps ?? 30, background: '#05060c' },
  ...(p.beats ? { beats: p.beats } : {}),
  ...(p.bpm ? { bpm: p.bpm } : {}),
  ...(p.beatOffset !== undefined ? { beatOffset: p.beatOffset } : {}),
  ...(p.markers ? { markers: p.markers } : {}),
  audio: p.audio ?? { loudness: -14 },
  tracks: [
    {
      id: 'ambience',
      type: 'visual',
      clips: [
        amb
          ? { id: 'world', type: 'image', src: rel(amb), start: 0, end: '@filmCut', fit: 'cover', size: [W * 1.1, H * 1.1],
              filters: [{ type: 'softBlur', radius: 36 }, { type: 'gradientMap', stops: ramp }, { type: 'colorGrade', exposure: -0.6 }],
              scale: [{ t: 0, v: 1 }, { t: 'end', v: 1.06 }] }
          : { id: 'world', type: 'comp', src: filmRel, hideTracks: hide, muted: true, start: 0, end: '@filmCut', fit: 'cover',
              filters: [{ type: 'softBlur', radius: 40 }, { type: 'colorGrade', exposure: -1.2 }] },
        { id: 'shade', type: 'gradient', start: 0, end: '@filmCut', decorative: true,
          gradient: { type: 'linear', angle: 180, stops: [{ offset: 0, color: '#00000099' }, { offset: 0.45, color: '#00000033' }, { offset: 1, color: '#000000aa' }] } },
      ],
    },
    {
      id: 'band',
      type: 'visual',
      sequence: true,
      clips: [
        { id: 'picture', type: 'comp', src: filmRel, hideTracks: hide, start: 0, end: '@filmCut', size: [W, bandH], position: [W / 2, 960 - 30],
          fit: 'cover', ...(band === '6:5' ? { crop: { aspect: 'box', center: [0.5, 0.5] } } : {}),
          filters: [{ type: 'dropShadow', color: '#000000b0', blur: 40, offsetY: 10 }] },
      ],
    },
    {
      id: 'header',
      type: 'visual',
      clips: title
        ? [
            { id: 'v-title', type: 'text', text: title, start: 0, end: '@filmCut', fontSize: motion.length ? 48 : 64, fontWeight: 800, color: '#f4f7ff', align: 'left', anchor: [0, 0.5],
              position: [72, motion.length ? 96 : 300], letterSpacing: 6, shadow: { color: '#00000099', blur: 14, offsetY: 2 } },
            ...(sub ? [{ id: 'v-sub', type: 'text', text: sub, start: 0, end: '@filmCut', fontSize: motion.length ? 24 : 30, fontWeight: 700, color: '#dfe6ff', align: 'left', anchor: [0, 0.5],
              position: [76, motion.length ? 146 : 368], letterSpacing: 4, shadow: { color: '#00000099', blur: 10, offsetY: 2 } }] : []),
          ]
        : [],
    },
  ],
};
// the film's length, once: every clip ends there
v.markers = { ...(v.markers ?? {}), filmCut: typeof p.duration === 'number' ? p.duration : (p.markers?.filmEnd ?? '@filmEnd') };
if (v.markers.filmCut === '@filmEnd' && !p.markers?.filmEnd) (console.error('the film has neither "duration" nor a marker "filmEnd": give its length with "duration"'), process.exit(2));
if (motion.length) {
  // top and bottom bands around the middle (the picture's band), 9:16 design; the rest of each clip as in the film
  // the bands are over the dark ambience: light words everywhere (a dark-text look of the film becomes the
  // light-text look of the same part: calm → ocean, open → sunset), a dark shadow
  const lyr = motion.map((c) => {
    const { size, position, centerDir, aspect, ...rest } = c;
    const dark = c.schemes === 'dark-text';
    return {
      ...rest,
      centerFree: true,
      centerDir: 'tb',
      aspect: '9:16',
      lyricsFile: c.lyricsFile ? rel(c.lyricsFile) : undefined,
      ...(dark ? { look: c.look === 'paper' || (c.look !== 'sumi' && c.centerFree) ? 'ocean' : 'sunset', schemes: 'light-text' } : {}),
      filters: [{ type: 'dropShadow', color: '#000000a0', blur: 14, offsetY: 2 }],
    };
  });
  v.tracks.splice(2, 0, { id: 'lyrics', type: 'visual', clips: lyr });
}
if (!v.tracks[v.tracks.length - 1].clips.length) v.tracks.pop();
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(out, JSON.stringify(v, null, 2) + '\n');
console.log(`${path.resolve(out)}: 1080×1920 — the film (${filmRel}, without ${hide.join(', ') || 'nothing'}) in a ${band} band, ambience ${amb ? rel(amb) : 'the film blurred'}${title ? ', a title' : ''}`);
console.log(
  motion.length
    ? `the film's ${motion.length} lyric engine clip${motion.length > 1 ? 's' : ''} laid out for 9:16 (bands above and below the picture); next: ave validate / ave frame`
    : `next: ave lrc clips <lyrics.lrc> --project ${out} --layout vertical   (the lyrics, set for the tall frame), then ave validate / ave frame`,
);
