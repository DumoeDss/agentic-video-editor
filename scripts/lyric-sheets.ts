#!/usr/bin/env node
// Coverage contact sheets for lyric motion clips: styles that look clearly different, landscape and
// portrait, Japanese and Chinese lyrics with and without markup, text layer and full picture.
// Writes one project and one contact sheet per case to out/lyric-sheets/ (needs the local JIZURA engine).
//
//   node scripts/lyric-sheets.ts [--only noir,crimson] [--frames 12]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
process.env.TEMP = process.env.TMP = path.join(root, '.cache', 'tmp');
fs.mkdirSync(process.env.TEMP, { recursive: true });
const { values } = parseArgs({ options: { only: { type: 'string' }, frames: { type: 'string', default: '12' } } });
const out = path.join(root, 'out', 'lyric-sheets');
fs.mkdirSync(out, { recursive: true });
const L = (f: string) => path.relative(out, path.join(root, 'examples', 'lyric-motion', 'lyrics', f)).replace(/\\/g, '/');
const video = path.relative(out, path.join(root, 'examples', 'assets', 'clip-720p30.mp4')).replace(/\\/g, '/');

interface Case {
  name: string;
  look: string;
  lyrics: string;
  portrait?: boolean;
  full?: boolean;
  /** what is under a text layer */
  under?: 'gradient' | 'video';
  extra?: Record<string, unknown>;
  seed: number;
}
const CASES: Case[] = [
  { name: '01-noir-ja-marked-16x9-layer', look: 'noir', lyrics: 'ja-marked.lrc', under: 'gradient', seed: 7, extra: { typeset: true, unify: true } },
  { name: '02-crimson-zh-marked-9x16-layer', look: 'crimson', lyrics: 'zh-marked.lrc', portrait: true, under: 'gradient', seed: 13, extra: { unify: true } },
  { name: '03-caution-ja-plain-16x9-full', look: 'caution', lyrics: 'ja-plain.lrc', full: true, seed: 3 },
  { name: '04-magenta-zh-plain-9x16-full', look: 'magenta', lyrics: 'zh-plain.lrc', portrait: true, full: true, seed: 5 },
  { name: '05-paper-ja-marked-16x9-full', look: 'paper', lyrics: 'ja-marked.lrc', full: true, seed: 11, extra: { typeset: true } },
  { name: '06-blueprint-zh-marked-16x9-layer-on-video', look: 'blueprint', lyrics: 'zh-marked.lrc', under: 'video', seed: 21 },
  { name: '07-sumi-ja-plain-9x16-layer', look: 'sumi', lyrics: 'ja-plain.lrc', portrait: true, under: 'gradient', seed: 17, extra: { typeset: true } },
  { name: '08-vapor-zh-plain-16x9-layer', look: 'vapor', lyrics: 'zh-plain.lrc', under: 'gradient', seed: 9 },
  { name: '09-hrCurse-ja-marked-16x9-full-horror', look: 'hrCurse', lyrics: 'ja-marked.lrc', full: true, seed: 4, extra: { parts: { horror: true } } },
  { name: '10-transit-ja-marked-9x16-full', look: 'transit', lyrics: 'ja-marked.lrc', portrait: true, full: true, seed: 8, extra: { unify: true, typeset: true } },
];

const only = values.only ? new Set(values.only.split(',')) : null;
const lines: string[] = [];
for (const c of CASES) {
  if (only && ![...only].some((o) => c.name.includes(o))) continue;
  const [w, h] = c.portrait ? [1080, 1920] : [1920, 1080];
  const dur = c.lyrics.startsWith('ja-marked') ? 17.5 : 11.5;
  const under =
    c.full || !c.under
      ? []
      : c.under === 'video'
        ? [{ id: 'v', type: 'video', src: video, start: 0, duration: dur, fit: 'cover', opacity: 0.8 }]
        : [
            {
              id: 'g',
              type: 'gradient',
              start: 0,
              duration: dur,
              gradient: { type: 'linear', angle: 160, stops: [{ offset: 0, color: '#18203a' }, { offset: 0.6, color: '#3a2a50' }, { offset: 1, color: '#8a3c5c' }] },
            },
          ];
  const project = {
    schemaVersion: 1,
    name: `lyric sheet ${c.name}`,
    canvas: { width: w, height: h, fps: 30, background: '#000000' },
    tracks: [
      ...(under.length ? [{ id: 'under', type: 'visual', clips: under }] : []),
      { id: 'lyrics', type: 'visual', clips: [{ id: 'lyric', type: 'lyricMotion', start: 0, duration: dur, lyricsFile: L(c.lyrics), look: c.look, seed: c.seed, ...(c.full ? { mode: 'full' } : {}), ...(c.extra ?? {}) }] },
    ],
  };
  const file = path.join(out, `${c.name}.json`);
  fs.writeFileSync(file, JSON.stringify(project, null, 2));
  const sheet = path.join(out, `${c.name}.png`);
  const r = spawnSync(process.execPath, ['ave.mjs', 'frame', file, '--sheet', values.frames!, '--from', '0.5', '--cols', c.portrait ? '6' : '4', '--width', c.portrait ? '260' : '420', '-o', sheet], { encoding: 'utf8' });
  const warn = (r.stderr.match(/^warning: .*$/gm) ?? []).map((x) => x.slice(0, 160));
  lines.push(`${r.status === 0 ? 'ok  ' : 'FAIL'} ${c.name} → ${path.relative(root, sheet)}${warn.length ? `\n     ${warn.join('\n     ')}` : ''}${r.status === 0 ? '' : `\n${r.stderr.slice(-800)}`}`);
  console.log(lines[lines.length - 1]);
}
fs.writeFileSync(path.join(out, 'index.txt'), lines.join('\n') + '\n');
