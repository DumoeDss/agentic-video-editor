#!/usr/bin/env node
// Numeric checks of the keys of grade layers (docs/color.md, "Qualifiers and windows"), on the GPU of
// a real render page:
//   1. GPU key == CPU reference: qualifier (hue / saturation / luma ranges, clean, invert) and every
//      window type (rotated ellipse, rounded rotated rect, smooth path subtracted, inverted gradient)
//      on random colors, through a rotated and scaled raster → box mapping;
//   2. soft edges have no steps: a gradient window drives a steep curve (the key's middle is
//      stretched ×5): the float key gives a smooth ramp; the same measure on an 8-bit key sees steps;
//   3. the order of keyed layers: a qualifier reads the output of the layers before it (GPU == CPU,
//      and the two orders differ);
//   4. radii of the key are project px: the blur of a key has the same width whatever the raster's
//      resolution (a source twice the project's size), and "denoise" calms a noisy key.
// Usage: node scripts/color-key-check.ts [--out report.json]      exit 1 when a check fails
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import '../src/core/registries.ts';
import { redirectTempDir } from '../src/server/paths.ts';
import { loadProject } from '../src/server/project-loader.ts';
import { openSession } from '../src/cli/session.ts';
import { reg } from '../src/core/hub.ts';
import { keyCpu } from '../src/core/grade/key.ts';
import { chroma } from '../src/core/grade/hue.ts';
import { gradeCpu } from '../src/core/grade/reference.ts';
import { odtCpu, resolveInputSpace } from '../src/core/grade/spaces.ts';
import type { V3 } from '../src/core/grade/matrix.ts';

redirectTempDir();
const { values } = parseArgs({ options: { out: { type: 'string' } } });
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'out', 'color-key-check');
fs.mkdirSync(dir, { recursive: true });

const pfile = path.join(dir, 'probe.json');
fs.writeFileSync(pfile, JSON.stringify({ schemaVersion: 1, canvas: { width: 64, height: 36, fps: 30 }, tracks: [{ id: 'v', type: 'visual', clips: [{ type: 'color', color: '#808080', start: 0, duration: 1 }] }] }));
const load = await loadProject(pfile);
if (!load.ok) throw new Error(JSON.stringify(load.issues));
const session = await openSession(load, 1);
const page = session.pages[0];
const lines: string[] = [];
const report: Record<string, unknown> = {};
let failed = 0;
const check = (ok: boolean, msg: string) => {
  lines.push(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) failed++;
};
const withDefaults = (layers: any[]) => layers.map((l) => reg().gradeLayers.require(l.type).schema().parse(l) as Record<string, any>);
type Mat = [number, number, number, number, number, number];
const raster = (o: { grade: any[]; colors: number[][]; width: number; height: number; box: Mat; matte?: number }) => page.evaluate((x) => (window as any).__ave.gradeRaster(x), o) as Promise<{ key?: number[]; out?: number[] }>;
let seed = 12345;
const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
const sp = resolveInputSpace('rec709');

try {
  // ------------------------------------------------------------------ 1. GPU key == CPU key
  {
    const W = 240;
    const H = 135;
    // box = rotate 30°, scale 1.5, offset: windows are in box px
    const c30 = Math.cos(Math.PI / 6) * 1.5;
    const s30 = Math.sin(Math.PI / 6) * 1.5;
    const box: Mat = [c30, s30, -s30, c30, 120, -40];
    const colors = Array.from({ length: W * H }, () => [rnd(), rnd(), rnd()]);
    const grade = withDefaults([
      { type: 'primary', saturation: 1.3, contrast: 1.1 },
      {
        type: 'primary',
        gain: [1.1, 1, 0.9, 1],
        qualifier: { hue: { center: 200, width: 50, soft: 25 }, sat: { low: 0.15, soft: 0.1 }, lum: { low: 0.2, high: 0.8, soft: 0.1 }, cleanBlack: 0.05, cleanWhite: 0.05 },
        windows: [
          { type: 'ellipse', center: [250, 150], radius: [90, 50], rotation: 20, feather: 30 },
          { type: 'rect', rect: [280, 60, 120, 80], radius: 15, rotation: -15, feather: 10 },
          { type: 'path', points: [[240, 130], [300, 120], [320, 170], [260, 190], [230, 160]], smooth: true, feather: 12, subtract: true },
        ],
      },
      { type: 'curves', luma: [[0, 0], [0.5, 0.6], [1, 1]], qualifier: { lum: { low: 0.5, soft: 0.2 }, invert: true }, windows: [{ type: 'gradient', from: [150, 0], to: [350, 250], invert: true }] },
    ]);
    const aa = Math.sqrt(Math.abs(box[0] * box[3] - box[1] * box[2]));
    let worst = 0;
    let soft = 0;
    for (const L of [1, 2]) {
      const gpuKey = (await raster({ grade, colors, width: W, height: H, box, matte: L })).key!;
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          const px = x + 0.5;
          const py = y + 0.5;
          const pos: [number, number] = [box[0] * px + box[2] * py + box[4], box[1] * px + box[3] * py + box[5]];
          // the layer's input: the CPU reference of the layers before it, at this pixel
          const before = gradeCpu(grade.slice(0, L), sp, colors[i] as V3, undefined, pos, aa)!;
          const want = keyCpu(grade[L], before.out, pos, aa)!;
          worst = Math.max(worst, Math.abs(gpuKey[i] - want));
          if (want > 0.02 && want < 0.98) soft++;
        }
    }
    report.keyGpuCpu = { maxDiff: worst, pixels: 2 * W * H, softPixels: soft };
    check(worst <= 1e-3, `GPU key == CPU reference: 2 keyed layers (qualifier: hue + saturation + luma + clean; 4 window types, rotated / scaled box) on ${2 * W * H} random colors (${soft} on soft edges): max |Δkey| ${worst.toExponential(2)}`);
  }

  // ------------------------------------------------------------------ 2. soft edges: no steps
  {
    const W = 4096;
    const ROWS = 32;
    // flat gray; layer 1 brightens it through a gradient window (key 1 → 0 across the raster);
    // layer 2 stretches the middle of that change ×5 (a steep luma curve): steps of an 8-bit key
    // would show there as bands
    const grade = withDefaults([
      { type: 'primary', offset: [0, 0, 0, 1.2], windows: [{ type: 'gradient', from: [W, 0], to: [0, 0] }] },
      { type: 'curves', luma: [[0, 0], [0.345, 0.03], [0.369, 0.97], [1, 1]] },
    ]);
    const box: Mat = [1, 0, 0, 1, 0, 0];
    const v0 = 0.3;
    const res = await raster({ grade, colors: [[v0, v0, v0]], width: W, height: ROWS, box });
    const codes = Array.from({ length: W * ROWS }, (_, i) => res.out![i * 3 + 1]);
    const keyAt = (x: number) => 1 - smoother01((W - (x + 0.5)) / W);
    function smoother01(t: number) {
      const u = Math.max(0, Math.min(1, t));
      return u * u * u * (u * (u * 6 - 15) + 10);
    }
    // the ideal (CPU, float key) and the CPU with the key rounded to 8 bits
    const at = (k: number) => {
      const l0 = { ...grade[0], windows: undefined, opacity: k };
      return Math.max(0, Math.min(1, gradeCpu([l0, grade[1]], sp, [v0, v0, v0])!.out[1])) * 255;
    };
    const ideal = Array.from({ length: W }, (_, x) => at(keyAt(x)));
    const ideal8 = Array.from({ length: W }, (_, x) => at(Math.round(keyAt(x) * 255) / 255));
    // the 8-bit key's output, dithered the same way (uniform ±0.5 LSB)
    const codes8 = Array.from({ length: W * ROWS }, (_, i) => Math.max(0, Math.min(255, Math.floor(ideal8[i % W] + rnd()))));
    const measure = (cs: number[]) => {
      const mean = Array.from({ length: W }, (_, x) => {
        let s = 0;
        for (let y = 0; y < ROWS; y++) s += cs[y * W + x];
        return s / ROWS;
      });
      const box9 = (a: number[]) => a.map((_, x) => {
        let s = 0;
        let n = 0;
        for (let d = -4; d <= 4; d++) if (x + d >= 0 && x + d < W) (s += a[x + d]), n++;
        return s / n;
      });
      const bm = box9(mean);
      const bi = box9(ideal);
      let maxErr = 0;
      for (let x = 16; x < W - 16; x++) if (ideal[x] > 2 && ideal[x] < 253) maxErr = Math.max(maxErr, Math.abs(bm[x] - bi[x]));
      const dwell = new Map<number, number>();
      for (let x = 16; x < W - 16; x++) dwell.set(Math.round(ideal[x]), (dwell.get(Math.round(ideal[x])) ?? 0) + 1);
      const used = new Set(cs);
      let missing = 0;
      let considered = 0;
      for (const [c, n] of dwell)
        if (n >= 2 && c > 2 && c < 253) {
          considered++;
          if (!used.has(c)) missing++;
        }
      return { maxErr, missing, codes: considered };
    };
    const mf = measure(codes);
    const m8 = measure(codes8);
    report.featherProof = { float: mf, key8: m8 };
    check(mf.maxErr <= 0.35 && mf.missing === 0, `soft edge of a window through a ×5 stretch: local mean (9 px × ${ROWS} rows) within ${mf.maxErr.toFixed(3)} codes of the ideal, ${mf.missing} of ${mf.codes} codes missing`);
    check(m8.maxErr > 0.5 && m8.missing > 0, `the same measure on the same edge with the key rounded to 8 bits (as an 8-bit mask) sees the steps: error up to ${m8.maxErr.toFixed(3)} codes, ${m8.missing} of ${m8.codes} codes missing`);
  }

  // ------------------------------------------------------------------ 3. order of keyed layers
  {
    const A = { type: 'curves', name: 'reds → greens', hueHue: [[0, 0], [103, 138], [200, 0]] };
    const B = { type: 'primary', name: 'greens → gray', saturation: 0, qualifier: { hue: { center: 241, width: 40, soft: 10 } } };
    const reds: V3[] = [[0.8, 0.1, 0.1], [0.6, 0.15, 0.12], [0.9, 0.3, 0.25]];
    const sat = (c: number[]) => chroma(c[0] / 255, c[1] / 255, c[2] / 255).sat;
    const res: Record<string, { gpu: number[][]; cpu: number[][] }> = {};
    for (const [name, stack] of [['A → B', [A, B]], ['B → A', [B, A]]] as const) {
      const g = withDefaults([...stack]);
      const probe = (await page.evaluate((o) => (window as any).__ave.gradeProbe(o), { grade: g, colors: reds })) as { out: number[][] };
      res[name] = { gpu: probe.out, cpu: reds.map((c) => gradeCpu(g, sp, c)!.out.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255))) };
    }
    const d = (a: number[][], b: number[][]) => Math.max(...a.flatMap((x, i) => x.map((v, k) => Math.abs(v - b[i][k]))));
    report.order = res;
    check(d(res['A → B'].gpu, res['A → B'].cpu) <= 1 && d(res['B → A'].gpu, res['B → A'].cpu) <= 1, `order of keyed layers on the GPU == CPU reference (8-bit, within 1 code)`);
    // an effect layer (its own shader passes, no CPU reference) keyed by a qualifier: colors outside
    // the key come out as without the layer, bit for bit; inside it the effect acts
    const fxStack = (q: boolean) => withDefaults([{ type: 'primary', contrast: 1.05 }, { type: 'effect', effect: 'look', look: 'tealOrange', amount: 1, ...(q ? { qualifier: { hue: { center: 103, width: 40, soft: 10 } } } : {}) }]);
    const mixed: V3[] = [[0.8, 0.1, 0.1], [0.4, 0.4, 0.4], [0.1, 0.3, 0.8], [0.2, 0.7, 0.3]];
    const run = async (grade: any[]) => ((await page.evaluate((o) => (window as any).__ave.gradeProbe(o), { grade, colors: mixed })) as { out: number[][] }).out;
    const keyed = await run(fxStack(true));
    const plain = await run(withDefaults([{ type: 'primary', contrast: 1.05 }]));
    const full = await run(fxStack(false));
    const same = (a: number[], b: number[]) => a.every((v, i) => v === b[i]);
    check(same(keyed[0], full[0]) && !same(keyed[0], plain[0]) && keyed.slice(1).every((c, i) => same(c, plain[i + 1])), `a keyed effect layer (look tealOrange on reds): the red as with the full effect (${keyed[0]} = ${full[0]}), gray / blue / green exactly as without it`);
    check(res['A → B'].gpu.every((c) => sat(c) < 0.02) && res['B → A'].gpu.every((c) => sat(c) > 0.3), `the qualifier reads its layer's input: reds turned green first are grayed (A → B: sat ${res['A → B'].gpu.map((c) => sat(c).toFixed(3)).join(' ')}); reds keyed before the turn stay colorful (B → A: ${res['B → A'].gpu.map((c) => sat(c).toFixed(2)).join(' ')})`);
  }

  // ------------------------------------------------------------------ 4. radii are project px; denoise
  {
    // left half red, right half blue, a hard hue key on red with blur 10 px; the raster is a source
    // twice the project's size (box = 0.5 px per raster px): the blur must still be 10 project px
    const W = 400;
    const H = 8;
    const colors = Array.from({ length: W * H }, (_, i) => ((i % W) < W / 2 ? [0.8, 0.1, 0.1] : [0.1, 0.1, 0.8]));
    const profile = async (scale: number) => {
      const grade = withDefaults([{ type: 'primary', saturation: 0.5, qualifier: { hue: { center: 103, width: 40, soft: 1 }, blur: 10 } }]);
      const k = (await raster({ grade, colors, width: W, height: H, box: [scale, 0, 0, scale, 0, 0], matte: 0 })).key!;
      // key 10 project px left / right of the edge: Gaussian σ = 10 → 0.841 / 0.159
      const row = 4 * W;
      const at = (dx: number) => k[row + Math.round(W / 2 + dx / scale - 0.5)];
      return { left: at(-10), mid: (k[row + W / 2 - 1] + k[row + W / 2]) / 2, right: at(10) };
    };
    const p1 = await profile(1);
    const p2 = await profile(0.5);
    report.blurUnits = { projectSize: p1, twiceSize: p2 };
    const ok = (p: { left: number; right: number; mid: number }) => Math.abs(p.left - 0.841) < 0.03 && Math.abs(p.right - 0.159) < 0.03 && Math.abs(p.mid - 0.5) < 0.05;
    check(ok(p1) && ok(p2), `key blur 10 px is 10 project px: key at −10 / 0 / +10 px from a hard edge ${p1.left.toFixed(3)} / ${p1.mid.toFixed(3)} / ${p1.right.toFixed(3)} (raster = project), ${p2.left.toFixed(3)} / ${p2.mid.toFixed(3)} / ${p2.right.toFixed(3)} (raster twice as large); Gaussian: 0.841 / 0.5 / 0.159`);
    // denoise: a noisy dark red patch (hue noise of ±25° around the soft edge of the key)
    const NW = 200;
    const NH = 100;
    const noisy = Array.from({ length: NW * NH }, () => {
      const h = 130 + (rnd() - 0.5) * 50;
      const a = (h * Math.PI) / 180;
      const y = 0.12;
      const cb = Math.cos(a) * 0.12;
      const cr = Math.sin(a) * 0.12;
      const r = y + 1.5748 * cr;
      const b = y + 1.8556 * cb;
      const g = (y - 0.2126 * r - 0.0722 * b) / 0.7152;
      return [r, g, b].map((v) => Math.max(0, Math.min(1, v)));
    });
    const keyStats = async (q: Record<string, unknown>) => {
      const k = (await raster({ grade: withDefaults([{ type: 'primary', gain: [1, 1, 1, 1.2], qualifier: q }]), colors: noisy, width: NW, height: NH, box: [1, 0, 0, 1, 0, 0], matte: 0 })).key!;
      const inner = k.filter((_, i) => i % NW > 10 && i % NW < NW - 10 && i / NW > 10 && i / NW < NH - 10);
      const mean = inner.reduce((a, b) => a + b, 0) / inner.length;
      return { mean, std: Math.sqrt(inner.reduce((a, b) => a + (b - mean) ** 2, 0) / inner.length) };
    };
    const base = { hue: { center: 103, width: 30, soft: 30 } };
    const raw = await keyStats(base);
    const den = await keyStats({ ...base, denoise: 2 });
    report.denoise = { raw, denoise2: den };
    check(den.std < raw.std * 0.25, `denoise 2 px on hue noise of ±25°: key std ${raw.std.toFixed(3)} → ${den.std.toFixed(3)} (mean ${raw.mean.toFixed(3)} → ${den.mean.toFixed(3)})`);
  }
  void odtCpu;
} finally {
  await session.close();
}

const out = values.out ?? path.join(dir, 'report.json');
fs.writeFileSync(out, JSON.stringify({ ...report, lines }, null, 1));
for (const l of lines) console.log(l);
process.exit(failed ? 1 : 0);
