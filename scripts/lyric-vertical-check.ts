#!/usr/bin/env node
// Where the lyrics of a 9:16 lyric motion clip land: the lyric layer alone (over black) at sampled times,
// for "centerFree" off / "centerDir": "tb" / "lr". Prints, per variant, the share of lyric pixels in the
// centre band the engine keeps free (tb: the middle third of the height; lr: the middle 32 % of the width)
// and outside the vertical-video safe area (x 60–930, y 250–1520 of 1080×1920; docs/agent/checklist.md).
//   node scripts/lyric-vertical-check.ts [--lyrics file.lrc] [--look crimson] [--seed 13] [--out out/lyric-vertical]
// (also used by test/lyric-vertical.test.ts at a smaller size)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { readRgba } from '../src/cli/readability.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export interface VerticalStats {
  variant: string;
  frames: number;
  /** lyric pixels (any channel > 40) per frame, average share of the frame */
  ink: number;
  /** share of the lyric pixels in the centre band */
  centre: number;
  /** share of the lyric pixels outside the safe area */
  unsafe: number;
}

export function verticalCheck(o: { lyrics: string; look: string; seed: number; out: string; width?: number; times?: number[]; duration?: number; box?: { size: [number, number]; position: [number, number] } }): VerticalStats[] {
  const W = o.width ?? 270;
  const H = Math.round((W * 16) / 9);
  const scale = W / 1080;
  fs.mkdirSync(o.out, { recursive: true });
  const lrc = path.join(o.out, 'lyrics.lrc');
  fs.copyFileSync(o.lyrics, lrc);
  const dur = o.duration ?? 11.5;
  const times = o.times ?? Array.from({ length: Math.floor(dur / 0.5) - 1 }, (_, i) => +(0.5 + i * 0.5).toFixed(2));
  const res: VerticalStats[] = [];
  for (const [variant, extra] of [
    ['off', {}],
    ['tb', { centerFree: true, centerDir: 'tb' }],
    ['lr', { centerFree: true, centerDir: 'lr' }],
  ] as const) {
    const file = path.join(o.out, `layer-${variant}.json`);
    fs.writeFileSync(
      file,
      JSON.stringify({ schemaVersion: 1, canvas: { width: 1080, height: 1920, fps: 30, background: '#000000' }, tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'lyric', type: 'lyricMotion', start: 0, duration: dur, lyricsFile: 'lyrics.lrc', look: o.look, seed: o.seed, aspect: '9:16', fx: { hud: 'off' }, ...(o.box ?? {}), ...extra }] }] }),
    );
    const png = path.join(o.out, `${variant}.png`);
    const r = spawnSync(process.execPath, [path.join(root, 'ave.mjs'), 'frame', file, '--time', times.join(','), '--scale', String(scale), '-o', png, '--json', '--no-daemon'], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 });
    if (r.status !== 0) throw new Error(`ave frame ${variant}: ${r.stderr}`);
    const files: string[] = JSON.parse(r.stdout).files.map((f: any) => f.file ?? f.path ?? f);
    let ink = 0;
    let centre = 0;
    let unsafe = 0;
    let total = 0;
    for (const f of files) {
      const { w, h, px } = readRgba(f);
      let n = 0;
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          if (px[i] <= 40 && px[i + 1] <= 40 && px[i + 2] <= 40) continue;
          n++;
          const X = (x / w) * 1080;
          const Y = (y / h) * 1920;
          if (variant === 'lr' ? X >= 1080 * 0.34 && X < 1080 * 0.66 : Y >= 1920 / 3 && Y < (1920 * 2) / 3) centre++;
          if (X < 60 || X > 930 || Y < 250 || Y > 1520) unsafe++;
        }
      ink += n / (w * h);
      total += n;
    }
    res.push({ variant, frames: files.length, ink: ink / files.length, centre: total ? centre / total : 0, unsafe: total ? unsafe / total : 0 });
  }
  return res;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { lyrics: { type: 'string' }, look: { type: 'string' }, seed: { type: 'string' }, out: { type: 'string' }, width: { type: 'string' }, safe: { type: 'boolean' } } });
  const stats = verticalCheck({
    lyrics: values.lyrics ?? path.join(root, 'examples/lyric-motion/lyrics/zh-marked.lrc'),
    look: values.look ?? 'crimson',
    seed: values.seed ? +values.seed : 13,
    out: values.out ?? path.join(root, 'out', 'lyric-vertical'),
    width: values.width ? +values.width : 270,
    // --safe: the clip in a 9:16 box inside the safe area (714×1270 centred on it)
    ...(values.safe ? { box: { size: [714, 1270] as [number, number], position: [495, 885] as [number, number] } } : {}),
  });
  for (const s of stats)
    console.log(`${s.variant.padEnd(4)} ${s.frames} frames · lyric pixels ${(s.ink * 100).toFixed(1)} % of the frame · in the centre band ${(s.centre * 100).toFixed(1)} % · outside the safe area ${(s.unsafe * 100).toFixed(1)} %`);
}
