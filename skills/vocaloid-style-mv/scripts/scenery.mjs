#!/usr/bin/env node
// Draw a layered illustration (vector SVG) for a still MV, without an image generator.
//
//   node scenery.mjs --theme dusk-city --out art/ [--seed 3] [--size 2400x1350] [--palette my-palette.json]
//   node scenery.mjs --list
//
// Writes one SVG per depth layer (sky = opaque, far / mid / near = transparent), wider than the film so
// the camera can drift and the layers can move at different speeds (parallax), a preview.svg with all
// layers stacked, and scene.json (the layers, the light source in fractions of the picture, where the
// lyrics read best). Look at the preview: ave frame art/preview.svg --time 0 -o out/art.png
// A palette file overrides the theme's colors: { "sky": ["#…", …], "near": "#…", … } (keys: --list).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { svgDoc } from './scenery/lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const themesDir = path.join(here, 'scenery');
const THEMES = fs
  .readdirSync(themesDir)
  .filter((f) => f.endsWith('.mjs') && f !== 'lib.mjs')
  .map((f) => f.replace(/\.mjs$/, ''));

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

async function main() {
  if (process.argv.includes('--list')) {
    for (const t of THEMES) {
      const m = await import(pathToFileURL(path.join(themesDir, `${t}.mjs`)).href);
      console.log(`${t.padEnd(14)} ${m.info.title}`);
      console.log(`${''.padEnd(14)} lyrics: ${m.info.lyricZone} · key: ${m.info.key}`);
      console.log(`${''.padEnd(14)} palette keys: ${Object.keys(m.palette).join(', ')}`);
    }
    return 0;
  }
  const theme = arg('theme');
  const out = arg('out');
  if (!theme || !THEMES.includes(theme) || !out) {
    console.error(`usage: node scenery.mjs --theme <${THEMES.join('|')}> --out <folder> [--seed n] [--size WxH] [--palette file.json]   (--list: the themes)`);
    return 2;
  }
  const seed = Number(arg('seed', '1'));
  const [w, h] = arg('size', '2400x1350').split('x').map(Number);
  if (!(w > 100 && h > 100) || !Number.isInteger(seed)) {
    console.error('--size WxH (e.g. 2400x1350) and --seed <integer>');
    return 2;
  }
  const m = await import(pathToFileURL(path.join(themesDir, `${theme}.mjs`)).href);
  const palFile = arg('palette');
  const pal = { ...m.palette, ...(palFile ? JSON.parse(fs.readFileSync(palFile, 'utf8')) : {}) };
  const res = m.draw({ w, h, seed, pal });
  fs.mkdirSync(out, { recursive: true });
  const order = Object.keys(res.layers);
  for (const name of order) fs.writeFileSync(path.join(out, `${name}.svg`), svgDoc(w, h, res.layers[name]));
  fs.writeFileSync(path.join(out, 'preview.svg'), svgDoc(w, h, order.map((n) => `<g id="${n}">${res.layers[n]}</g>`).join('\n')));
  // how far each layer is: 0 = infinitely far (moves least), 1 = closest (moves most)
  const depth = { sky: 0, far: 0.25, mid: 0.55, near: 1 };
  const scene = {
    theme,
    seed,
    size: [w, h],
    layers: order.map((n) => ({ name: n, file: `${n}.svg`, depth: depth[n] ?? 0.5 })),
    light: res.light,
    lyricZone: m.info.lyricZone,
    key: m.info.key,
    palette: pal,
  };
  fs.writeFileSync(path.join(out, 'scene.json'), JSON.stringify(scene, null, 2) + '\n');
  console.log(`${path.resolve(out)}: ${order.map((n) => `${n}.svg`).join(', ')}, preview.svg, scene.json (${w}×${h}, theme ${theme}, seed ${seed})`);
  console.log(`light at [${res.light.x.toFixed(2)}, ${res.light.y.toFixed(2)}] of the picture; lyrics read best: ${m.info.lyricZone}`);
  return 0;
}

main().then(
  (c) => process.exit(c),
  (e) => {
    console.error(e.stack ?? String(e));
    process.exit(1);
  },
);
