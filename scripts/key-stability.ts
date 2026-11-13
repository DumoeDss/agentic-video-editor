#!/usr/bin/env node
// How clean and how stable keys are on dark footage (docs/color.md, "Qualifiers and windows"):
// for each qualifier, raw and with matte finesse, over consecutive frames:
//   speckles  connected specks of the key (≤ 20 px, key > 0.5) per frame — edge noise and dots;
//   flicker   pixels whose key jumps by more than 0.2 between two frames although their color
//             changed by at most 3 codes (noise, not motion) — % of those pixels.
// Footage: a synthetic static dark shot with temporal noise and compression (every change between
// frames is noise), the generated low-key plate examples/assets/dark-plate.mp4 (moving light, grain),
// and the dark 3D plate promo/assets/plate2.mp4 when it is there (camera moving).
// Usage: node scripts/key-stability.ts [--out dir] [--plate path]      exit 1 when a check fails
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { DARK_FINESSE } from '../src/core/grade/key.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { out: { type: 'string' }, plate: { type: 'string' } } });
const dir = path.resolve(values.out ?? path.join(root, 'out', 'key-stability'));
fs.mkdirSync(dir, { recursive: true });
const sh = (cmd: string, args: string[], input?: Buffer) => {
  const r = spawnSync(cmd, args, { cwd: root, maxBuffer: 1 << 30, windowsHide: true, input });
  if (r.status !== 0) throw new Error(`${cmd} ${args.slice(0, 6).join(' ')} … -> ${r.status}\n${String(r.stderr).slice(-1500)}`);
  return r.stdout as Buffer;
};
const ave = (...a: string[]) => String(sh(process.execPath, ['ave.mjs', ...a]));
const lines: string[] = [];
const report: Record<string, unknown> = {};
let failed = 0;
const check = (ok: boolean, msg: string) => {
  lines.push(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) failed++;
};

// ------------------------------------------------------------------ footage
// a static dark shot: a dim gradient, a teal disc, a warm patch, temporal noise (σ ≈ 4 codes), x264
const synth = path.join(dir, 'dark-noisy.mp4');
if (!fs.existsSync(synth)) {
  const lum = "if(lt(hypot(X-420,Y-360),160),70,if(between(X,820,1080)*between(Y,250,470),95,18+26*X/W))";
  const cb = "if(lt(hypot(X-420,Y-360),160),146,if(between(X,820,1080)*between(Y,250,470),116,128))";
  const cr = "if(lt(hypot(X-420,Y-360),160),112,if(between(X,820,1080)*between(Y,250,470),146,128))";
  sh('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=1280x720:r=30:d=1.5', '-vf', `format=yuv444p,geq=lum='${lum}':cb='${cb}':cr='${cr}',noise=c0s=9:c1s=6:c2s=6:allf=t,format=yuv420p`, '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', synth]);
}
const plate = path.resolve(values.plate ?? path.join(root, 'promo', 'assets', 'plate2.mp4'));

interface Shot {
  name: string;
  src: string;
  size: [number, number];
  start: number;
  frames: number;
  /** areas (canvas px) for the eyedropper: name → x,y,w,h */
  picks: Record<string, string>;
  /** keys written by hand: name → qualifier */
  keys?: Record<string, Record<string, unknown>>;
  /** nothing moves: every pixel counts for flicker */
  still?: boolean;
  /** keys reported but not held to the thresholds (a key edge inside a noisy gradient) */
  reportOnly?: string[];
}
const shots: Shot[] = [
  { name: 'synthetic static dark shot (noise σ ≈ 4 codes, x264)', src: synth, size: [1280, 720], start: 0, frames: 24, still: true, picks: { 'teal disc': '360,300,120,120', 'warm patch': '880,300,120,100' }, keys: { 'deep shadows (luma 0.03–0.12, soft 0.02)': { lum: { low: 0.03, high: 0.12, soft: 0.02 } }, 'deep shadows (luma 0.03–0.12, soft 0.05)': { lum: { low: 0.03, high: 0.12, soft: 0.05 } } }, reportOnly: ['deep shadows (luma 0.03–0.12, soft 0.02)'] },
];
// the repository's generated low-key plate (moving warm light on navy, grain): always there
const darkPlate = path.join(root, 'examples', 'assets', 'dark-plate.mp4');
if (fs.existsSync(darkPlate))
  shots.push({
    name: 'generated low-key plate (dark-plate.mp4, 1–1.8 s: median luma 2 %, grain, light moving)',
    src: darkPlate,
    size: [1920, 1080],
    start: 1,
    frames: 24,
    picks: {},
    keys: { 'warm light (hue 145 ± 15, sat ≥ 0.03)': { hue: { center: 145, width: 30, soft: 15 }, sat: { low: 0.03, soft: 0.02 } }, 'the lightest parts (luma ≥ 0.05, soft 0.03)': { lum: { low: 0.05, soft: 0.03 } } },
  });
if (fs.existsSync(plate))
  shots.push({
    name: 'dark 3D plate (plate2.mp4, 6.0–6.8 s, camera moving)',
    src: plate,
    size: [1920, 1080],
    start: 6,
    frames: 24,
    picks: { 'glowing bars': '200,480,400,160' },
    keys: { 'warm tint of the glow (hue 157 ± 15, sat ≥ 0.03)': { hue: { center: 157, width: 30, soft: 15 }, sat: { low: 0.03, soft: 0.02 } }, 'deep shadows (luma 0.03–0.12, soft 0.02)': { lum: { low: 0.03, high: 0.12, soft: 0.02 } }, 'deep shadows (luma 0.03–0.12, soft 0.05)': { lum: { low: 0.03, high: 0.12, soft: 0.05 } } },
    reportOnly: ['deep shadows (luma 0.03–0.12, soft 0.02)'],
  });
/** matte finesse presets (KEY_SWEEP=1 runs them all; otherwise raw and the recommended one) */
const PRESETS: Record<string, Record<string, number>> = JSON.parse(process.env.KEY_PRESETS ?? 'null') ?? { raw: {}, finesse: { ...DARK_FINESSE } };
const FINESSE = PRESETS.finesse ?? Object.values(PRESETS)[1] ?? {};

function gray(png: string): Uint8Array {
  return sh('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', png, '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
}
function rgb(png: string): Uint8Array {
  return sh('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', png, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
}
/** connected specks (8-neighbours) of the key > 0.5 with at most 20 px */
function speckles(k: Uint8Array, w: number, h: number): number {
  const seen = new Uint8Array(w * h);
  let n = 0;
  const stack: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || k[i] <= 128) continue;
    let size = 0;
    stack.push(i);
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop()!;
      size++;
      const x = j % w;
      const y = (j / w) | 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const q = yy * w + xx;
          if (!seen[q] && k[q] > 128) {
            seen[q] = 1;
            stack.push(q);
          }
        }
    }
    if (size <= 20) n++;
  }
  return n;
}

for (const s of shots) {
  lines.push(`${s.name}:`);
  const proj = path.join(dir, `${s.name.split(' ')[0]}-${s.size[0]}.json`);
  const project = (grade: unknown[]) => ({ schemaVersion: 1, canvas: { width: s.size[0], height: s.size[1], fps: 30 }, tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'shot', type: 'video', src: s.src, start: 0, in: s.start, duration: 1, grade }] }] });
  // the eyedropper's qualifiers (as an agent would get them), plus the hand-written ones
  fs.writeFileSync(proj, JSON.stringify(project([{ type: 'primary', name: 'probe' }])));
  const keys: Record<string, Record<string, unknown>> = { ...(s.keys ?? {}) };
  for (const [name, at] of Object.entries(s.picks)) {
    const j = JSON.parse(ave('color', 'sample', proj, '--clip', 'shot', '--time', '0.3', '--at', at, '--suggest-qualifier', '--json'));
    keys[`${name} (eyedropper: ${JSON.stringify(j.suggestedQualifier)})`] = j.suggestedQualifier;
  }
  const times = Array.from({ length: s.frames }, (_, i) => `${i}f`);
  // the picture itself (to tell noise from motion)
  const plain = path.join(dir, `${path.basename(proj, '.json')}-plain.json`);
  fs.writeFileSync(plain, JSON.stringify(project([])));
  ave('frame', plain, ...times.flatMap((t) => ['--time', t]), '-o', path.join(dir, `${path.basename(proj, '.json')}-pic_{frame}.png`));
  const pics = times.map((_, i) => rgb(path.join(dir, `${path.basename(proj, '.json')}-pic_${String(i).padStart(5, '0')}.png`)));
  const [w, h] = s.size;
  // static pixels between two frames: the color of the pixel and of its 9 × 9 neighbourhood changed by
  // at most 3 codes (the key of a pixel may read its neighbours: denoise, blur)
  const quietMasks = (reach: number) => pics.slice(1).map((b, i) => {
    if (s.still) return new Uint8Array(w * h).fill(1);
    const R = 4 + Math.ceil(reach);
    const a = pics[i];
    const moved = new Uint8Array(w * h);
    for (let p = 0; p < w * h; p++) moved[p] = Math.max(Math.abs(a[p * 3] - b[p * 3]), Math.abs(a[p * 3 + 1] - b[p * 3 + 1]), Math.abs(a[p * 3 + 2] - b[p * 3 + 2])) > 3 ? 1 : 0;
    // dilate by 4 px (separable max)
    const tmp = new Uint8Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let m = 0;
        for (let d = -R; d <= R && !m; d++) if (x + d >= 0 && x + d < w) m = moved[y * w + x + d];
        tmp[y * w + x] = m;
      }
    const quiet = new Uint8Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let m = 0;
        for (let d = -R; d <= R && !m; d++) if (y + d >= 0 && y + d < h) m = tmp[(y + d) * w + x];
        quiet[y * w + x] = m ? 0 : 1;
      }
    return quiet;
  });
  const results: Record<string, unknown> = {};
  for (const [kname, q] of Object.entries(keys)) {
    const res: Record<string, { speckles: number; flicker: number; flickerPx: number; quietPx: number }> = {};
    for (const [variant, preset] of Object.entries(PRESETS)) {
      const { denoise: _d, blur: _b, cleanBlack: _cb, cleanWhite: _cw, ...bare } = q as Record<string, unknown>;
      const qq = { ...bare, ...preset };
      const f = path.join(dir, `${path.basename(proj, '.json')}-k.json`);
      fs.writeFileSync(f, JSON.stringify(project([{ type: 'primary', saturation: 0.5, qualifier: qq }])));
      const pat = path.join(dir, `${path.basename(proj, '.json')}-${variant}_{frame}.png`);
      ave('frame', f, ...times.flatMap((t) => ['--time', t]), '--matte', 'shot:0', '-o', pat);
      const ks = times.map((_, i) => gray(pat.replace('{frame}', String(i).padStart(5, '0'))));
      let sp = 0;
      for (const k of ks) sp += speckles(k, w, h);
      let quiet = 0;
      let jumps = 0;
      const masks = quietMasks(3 * Math.max(Number(qq.denoise ?? 0), Number(qq.blur ?? 0)));
      for (let i = 1; i < ks.length; i++) {
        const qm = masks[i - 1];
        for (let p = 0; p < w * h; p++) {
          if (!qm[p]) continue;
          quiet++;
          if (Math.abs(ks[i][p] - ks[i - 1][p]) > 51) jumps++;
        }
      }
      res[variant] = { speckles: sp / ks.length, flicker: (100 * jumps) / Math.max(1, quiet), flickerPx: jumps / (ks.length - 1), quietPx: quiet / (ks.length - 1) };
      if (variant === 'finesse' && kname === Object.keys(keys)[0]) fs.copyFileSync(pat.replace('{frame}', '00012'), path.join(dir, `${path.basename(proj, '.json')}-example-finesse.png`));
      if (variant === 'raw' && kname === Object.keys(keys)[0]) fs.copyFileSync(pat.replace('{frame}', '00012'), path.join(dir, `${path.basename(proj, '.json')}-example-raw.png`));
    }
    results[kname] = res;
    lines.push(`     ${kname}`);
    for (const [v, m] of Object.entries(res)) lines.push(`       ${v.padEnd(9)} ${m.speckles.toFixed(1).padStart(7)} specks / frame, flicker ${m.flicker.toFixed(3)} % (${Math.round(m.flickerPx)} px / frame) of ${Math.round(m.quietPx)} static px  ${JSON.stringify(PRESETS[v])}`);
    const c = res.finesse ?? Object.values(res)[1];
    if (process.env.KEY_PRESETS || s.reportOnly?.some((k) => kname.startsWith(k))) continue;
    check(c.flicker <= 0.1 && c.speckles <= 6, `${s.name.split(' (')[0]} — ${kname.split(' (')[0]}: with matte finesse the key is clean (≤ 6 specks / frame: ${c.speckles.toFixed(1)}) and stable (≤ 0.1 % flicker: ${c.flicker.toFixed(3)} %)`);
  }
  report[s.name] = results;
}
fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify({ ...report, lines }, null, 1));
for (const l of lines) console.log(l);
process.exit(failed ? 1 : 0);
