#!/usr/bin/env node
// The built-in grade presets on dark footage and on saturated graphics (docs/color.md, "Presets"):
// a contact sheet (rows: the original, then every preset; columns: the sources) and numbers per
// preset and source — mean luma, clipped white / crushed black, saturation — so a preset that breaks
// one kind of picture shows. Each preset runs as the grade of an adjustment layer over the source.
//   node scripts/grade-presets-sheet.ts [--plate dark-footage.mp4 --at 6] [--out dir]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { GRADE_PRESETS } from '../src/presets/grade-presets.ts';
import { chroma } from '../src/core/grade/hue.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { plate: { type: 'string' }, at: { type: 'string' }, out: { type: 'string' } } });
const dir = path.resolve(values.out ?? path.join(root, 'out', 'grade-presets'));
fs.mkdirSync(dir, { recursive: true });
process.env.TEMP = process.env.TMP = path.join(root, '.cache', 'tmp');
const sh = (cmd: string, args: string[]) => {
  const r = spawnSync(cmd, args, { cwd: root, maxBuffer: 1 << 30, windowsHide: true });
  if (r.status !== 0) throw new Error(`${cmd} ${args.slice(0, 5).join(' ')} … -> ${r.status}\n${String(r.stderr).slice(-1500)}`);
  return r.stdout as Buffer;
};
const plate = path.resolve(values.plate ?? path.join(root, 'examples', 'assets', 'dark-plate.mp4'));
const at = Number(values.at ?? (values.plate ? 6 : 2));
const slots = [null, ...GRADE_PRESETS];
const W = 960;
const H = 540;
const rel = (f: string) => path.relative(dir, f).replace(/\\/g, '/');

/** one source: the content (per slot) + an adjustment layer with the slot's preset */
function film(content: (slot: number) => unknown[]): unknown {
  return {
    schemaVersion: 1,
    canvas: { width: W, height: H, fps: 30 },
    tracks: [
      { id: 'v', type: 'visual', clips: slots.flatMap((_, i) => content(i)) },
      { id: 'g', type: 'visual', clips: slots.flatMap((p, i) => (p ? [{ id: `grade-${p.id}`, type: 'adjustment', start: i, duration: 1, grade: p.grade }] : [])) },
    ],
  };
}
const sources: Array<{ name: string; project: unknown }> = [
  { name: 'dark footage', project: film((i) => [{ type: 'video', src: rel(plate), start: i, duration: 1, in: at, muted: true }]) },
  {
    name: 'saturated graphics',
    project: film((i) => [
      { type: 'shape', start: i, duration: 1, size: [W, H], position: [W / 2, H / 2], fill: { type: 'linear', angle: 90, stops: [{ offset: 0, color: '#1d2b9e' }, { offset: 1, color: '#c2187a' }] } },
      ...['#ff2020', '#ff9a1a', '#ffe11a', '#22d33a', '#18d8e8', '#2d5bff'].map((c, k) => ({ type: 'shape', shape: 'ellipse', start: i, duration: 1, size: [110, 110], position: [110 + k * 148, 150], fill: c })),
      // a skin-tone patch and a gray ramp (tonality)
      { type: 'shape', start: i, duration: 1, size: [150, 110], position: [130, 330], fill: '#e0ac90', radius: 10 },
      { type: 'shape', start: i, duration: 1, size: [620, 70], position: [590, 330], fill: { type: 'linear', angle: 90, stops: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#ffffff' }] } },
      { type: 'text', start: i, duration: 1, text: 'Grade 调色', fontSize: 64, fontWeight: 800, color: '#ffffff', position: [W / 2, 460] },
    ]),
  },
];

const stats: Record<string, Record<string, { meanLuma: number; white: number; black: number; sat: number }>> = {};
const tiles: string[][] = slots.map(() => []);
for (const [si, s] of sources.entries()) {
  const f = path.join(dir, `source-${si}.json`);
  fs.writeFileSync(f, JSON.stringify(s.project, null, 1));
  const pat = path.join(dir, `s${si}_{frame}.png`);
  sh(process.execPath, ['ave.mjs', 'frame', f, ...slots.flatMap((_, i) => ['--time', `${i + 0.5}`]), '-o', pat]);
  slots.forEach((p, i) => {
    const png = pat.replace('{frame}', String(Math.round((i + 0.5) * 30)).padStart(5, '0'));
    tiles[i].push(png);
    const rgb = sh('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', png, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    let y = 0;
    let white = 0;
    let black = 0;
    let sat = 0;
    const n = rgb.length / 3;
    for (let k = 0; k < rgb.length; k += 3) {
      const c = chroma(rgb[k] / 255, rgb[k + 1] / 255, rgb[k + 2] / 255);
      y += c.y;
      sat += c.sat;
      if (rgb[k] >= 254 && rgb[k + 1] >= 254 && rgb[k + 2] >= 254) white++;
      if (rgb[k] <= 1 && rgb[k + 1] <= 1 && rgb[k + 2] <= 1) black++;
    }
    ((stats[p?.id ?? 'original'] ??= {})[s.name] = { meanLuma: Math.round((y / n) * 1000) / 10, white: Math.round((white / n) * 1000) / 10, black: Math.round((black / n) * 1000) / 10, sat: Math.round((sat / n) * 1000) / 1000 });
  });
}
// the sheet: one row per slot, one column per source, labelled
const rows = tiles.map((r, i) => {
  const out = path.join(dir, `row-${i}.png`);
  const label = (slots[i]?.name ?? 'original').replace(/'/g, '');
  sh('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...r.flatMap((x) => ['-i', x]), '-filter_complex', `${r.map((_, k) => `[${k}]scale=480:-1[t${k}]`).join(';')};${r.map((_, k) => `[t${k}]`).join('')}hstack=inputs=${r.length},drawbox=x=0:y=0:w=200:h=26:color=black@0.6:t=fill,drawtext=text='${label}':x=8:y=5:fontsize=16:fontcolor=white`, out]);
  return out;
});
const sheet = path.join(dir, 'presets-sheet.png');
sh('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...rows.flatMap((x) => ['-i', x]), '-filter_complex', `${rows.map((_, k) => `[${k}]`).join('')}vstack=inputs=${rows.length}`, sheet]);
fs.writeFileSync(path.join(dir, 'stats.json'), JSON.stringify(stats, null, 1));
console.log(`sheet: ${sheet}`);
for (const [id, per] of Object.entries(stats)) console.log(`${id.padEnd(16)} ${Object.entries(per).map(([src, v]) => `${src}: luma ${v.meanLuma}% sat ${v.sat} white ${v.white}% black ${v.black}%`).join(' | ')}`);
