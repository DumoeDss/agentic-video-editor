#!/usr/bin/env node
// Draw a layered illustration (vector SVG) for a still MV, without an image generator.
//
//   node scenery.mjs --list
//   node scenery.mjs --theme dusk-city --out art [--seed 3] [--palette dusk|<file.json>] [--size 2400x1350]
//   node scenery.mjs --theme dusk-city --out art --palettes night,dawn,dusk [--seed 3]
//
// Writes one SVG per depth layer — sky (opaque), far, mid, near, subject (transparent) — bigger than the film
// so the camera can frame wide shots and close-ups and the layers can move at different speeds (parallax);
// preview.svg with the layers stacked; scene.json: the layers and their depth, the light, the subject, where
// lyrics read best (lyricZones) and named compositions inside the picture (framings) for the storyboard.
// With --palettes, the same drawing in several lights, one folder each (art/night/…, art/dawn/…): the film
// can cross-fade between them (time passing). A palette file overrides a theme palette's colours (keys: --list).
// scene.json also gets each palette's quiet map ("quiet": where words read — flat, of the right brightness),
// measured on the drawing rendered small by ave (AVE_CMD="node <ave>/ave.mjs" when ave is not on PATH); the
// storyboard puts every shot's lyrics into the biggest quiet box of that shot.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resetIds, svgDoc } from './scenery/lib.mjs';
import { measurePicture } from './scenery/quiet.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const themesDir = path.join(here, 'scenery');
const THEMES = fs
  .readdirSync(themesDir)
  .filter((f) => f.endsWith('.mjs') && !['lib.mjs', 'figures.mjs', 'quiet.mjs'].includes(f))
  .map((f) => f.replace(/\.mjs$/, ''));

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}
const load = (t) => import(pathToFileURL(path.join(themesDir, `${t}.mjs`)).href);
const r3 = (v) => Math.round(v * 1000) / 1000;
/** a framing kept inside the picture */
const inside = ([x, y, fw, fh]) => {
  const ww = Math.min(1, fw);
  const hh = Math.min(1, fh);
  return [r3(Math.max(0, Math.min(1 - ww, x))), r3(Math.max(0, Math.min(1 - hh, y))), r3(ww), r3(hh)];
};

async function main() {
  if (process.argv.includes('--list')) {
    for (const t of THEMES) {
      const m = await load(t);
      console.log(`${t.padEnd(14)} ${m.info.title}`);
      console.log(`${''.padEnd(14)} subject: ${m.info.subject} · key: ${m.info.key}`);
      console.log(`${''.padEnd(14)} palettes: ${Object.keys(m.palettes).join(', ')} (default ${Object.keys(m.palettes)[0]})`);
      console.log(`${''.padEnd(14)} palette keys: ${Object.keys(m.palette).join(', ')}`);
    }
    return 0;
  }
  const theme = arg('theme');
  const out = arg('out');
  if (!theme || !THEMES.includes(theme) || !out) {
    console.error(`usage: node scenery.mjs --theme <${THEMES.join('|')}> --out <folder> [--seed n] [--palette name|file.json | --palettes a,b,c] [--size WxH]   (--list: the themes)`);
    return 2;
  }
  const seed = Number(arg('seed', '1'));
  const [w, h] = arg('size', '2400x1350').split('x').map(Number);
  if (!(w > 100 && h > 100) || !Number.isInteger(seed)) {
    console.error('--size WxH (e.g. 2400x1350) and --seed <integer>');
    return 2;
  }
  const m = await load(theme);
  const names = Object.keys(m.palettes);
  const many = arg('palettes')?.split(',').map((s) => s.trim()).filter(Boolean);
  const one = arg('palette', names[0]);
  const wanted = many ?? [one];
  const pals = [];
  for (const p of wanted) {
    if (m.palettes[p]) pals.push({ name: p, pal: m.palettes[p] });
    else if (fs.existsSync(p)) pals.push({ name: path.basename(p, '.json'), pal: { ...m.palette, ...JSON.parse(fs.readFileSync(p, 'utf8')) } });
    else {
      console.error(`unknown palette "${p}": the theme ${theme} has ${names.join(', ')} (or give a palette file)`);
      return 2;
    }
  }
  fs.mkdirSync(out, { recursive: true });
  // how far each layer is: 0 = infinitely far (moves least), 1 = closest (moves most)
  const depth = { sky: 0, far: 0.2, mid: 0.5, near: 0.9, subject: 0.9 };
  let res;
  const folders = [];
  for (const { name, pal } of pals) {
    res = m.draw({ w, h, seed, pal });
    const dir = many ? path.join(out, name) : out;
    fs.mkdirSync(dir, { recursive: true });
    const order = Object.keys(res.layers);
    for (const n of order) {
      fs.writeFileSync(path.join(dir, `${n}.svg`), svgDoc(w, h, res.layers[n]));
    }
    resetIds();
    fs.writeFileSync(path.join(dir, 'preview.svg'), svgDoc(w, h, order.map((n) => `<g id="${n}">${res.layers[n]}</g>`).join('\n')));
    // day: a bright sky (no stars: the storyboard gives its shots no starry particles and keeps the lyric engine's star
    // decorations off); particles: the palette's own (open / calm parts of the song; null = none)
    folders.push({ name, folder: many ? name : '.', text: pal.text ?? 'light', ...(pal.day ? { day: true } : {}), ...(pal.particles ? { particles: pal.particles } : {}) });
  }
  const order = Object.keys(res.layers);
  const scene = {
    theme,
    seed,
    size: [w, h],
    layers: order.map((n) => ({ name: n, file: `${n}.svg`, depth: depth[n] ?? 0.5 })),
    palettes: folders,
    light: { x: r3(res.light.x), y: r3(res.light.y) },
    subject: Object.fromEntries(Object.entries(res.subject).map(([k, v]) => [k, r3(v)])),
    lyricZones: res.lyricZones.map((z) => ({ ...z, rect: inside(z.rect) })),
    framings: Object.fromEntries(Object.entries(res.framings).map(([k, v]) => [k, inside(v)])),
    key: m.info.key,
  };
  // the quiet map of every palette (the same drawing in another light: other dark and light areas)
  const quiet = {};
  for (const f of folders) {
    try {
      quiet[f.name] = measurePicture(path.join(out, f.folder, 'preview.svg'), path.join(out, `.quiet-${f.name}.png`));
    } catch (e) {
      console.log(`note: quiet areas not measured (${String(e.message).split('\n')[0].slice(0, 160)}): the storyboard then lets the lyric engine place words anywhere. Set AVE_CMD="node <ave>/ave.mjs" if ave is not on PATH`);
      break;
    }
  }
  if (Object.keys(quiet).length === folders.length) scene.quiet = quiet;
  fs.writeFileSync(path.join(out, 'scene.json'), JSON.stringify(scene, null, 2) + '\n');
  console.log(`${path.resolve(out)}: ${folders.map((f) => (many ? `${f.name}/` : '')).join(' ')}${order.map((n) => `${n}.svg`).join(', ')}, preview.svg, scene.json (${w}×${h}, theme ${theme}, seed ${seed})`);
  console.log(`light at [${scene.light.x}, ${scene.light.y}]; subject at [${scene.subject.x}, ${scene.subject.y}]; lyrics: ${scene.lyricZones.map((z) => `${z.name} [${z.rect.join(', ')}]`).join(', ')}`);
  console.log(`framings: ${Object.keys(scene.framings).join(', ')}${scene.quiet ? '; quiet areas measured' : ''}`);
  return 0;
}

main().then(
  (c) => process.exit(c),
  (e) => {
    console.error(e.stack ?? String(e));
    process.exit(1);
  },
);
