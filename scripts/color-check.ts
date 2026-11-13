#!/usr/bin/env node
// Numeric checks of the color grading engine (docs/color.md), run on the GPU of a real render page:
//   1. GPU vs the CPU reference: every input space and every primary control on a grid of colors
//      (working space after each layer, and the dithered 8-bit output), plus anchor values from the
//      specifications ("this input color gives that output color");
//   2. the banding proof: a smooth ramp through a compress → contrast → expand stack, once as one
//      float chain (must be smooth) and once with 8-bit pictures between the layers (must band:
//      proves the measure can see banding).
// Usage: node scripts/color-check.ts [--out report.json]      exit 1 when a check fails
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import '../src/core/registries.ts';
import { redirectTempDir } from '../src/server/paths.ts';
import { loadProject } from '../src/server/project-loader.ts';
import { openSession } from '../src/cli/session.ts';
import { reg } from '../src/core/hub.ts';
import { COLOR_SPACES, TRANSFERS, fullToLegal, odtCpu, resolveInputSpace } from '../src/core/grade/spaces.ts';
import { gradeCpu } from '../src/core/grade/reference.ts';
import type { V3 } from '../src/core/grade/matrix.ts';
import { identity3d, writeCube } from '../src/core/grade/cube.ts';
import { lutStore } from '../src/core/grade/lut-store.ts';
import { decodeFrom, encodeTo } from '../src/plugins/grade-layers/lut.ts';

redirectTempDir();
const { values } = parseArgs({ options: { out: { type: 'string' } } });
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'out', 'color-check');
fs.mkdirSync(dir, { recursive: true });

// a tiny GPU project: the page only needs to exist (the checks call the engine directly)
const pfile = path.join(dir, 'probe.json');
fs.writeFileSync(pfile, JSON.stringify({ schemaVersion: 1, canvas: { width: 64, height: 36, fps: 30 }, tracks: [{ id: 'v', type: 'visual', clips: [{ type: 'color', color: '#808080', start: 0, duration: 1, grade: [{ type: 'primary', saturation: 0.9 }] }] }] }));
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
// defaults filled in; "asset" (set by the loader for LUT layers) kept
const withDefaults = (layers: any[]) =>
  layers.map(({ asset, ...l }) => {
    const p = reg().gradeLayers.require(l.type).schema().parse(l) as Record<string, unknown>;
    return asset ? { ...p, asset } : p;
  });

try {
  // ------------------------------------------------------------------ 1. GPU == CPU
  const levels = [0, 0.02, 0.1, 0.18, 0.35, 0.5, 0.7, 0.85, 1];
  const colors: V3[] = [];
  for (const r of levels) for (const g of levels) for (const b of levels) colors.push([r, g, b]);
  const P = (o: Record<string, unknown>) => ({ type: 'primary', ...o });
  const stacks: Array<{ name: string; grade: any[]; space?: unknown }> = [
    ...Object.keys(COLOR_SPACES).map((s) => ({ name: `input ${s}`, grade: [], space: s })),
    { name: 'lift', grade: [P({ lift: [0.03, 0, -0.02, 0.04] })] },
    { name: 'gamma', grade: [P({ gamma: [0, 0.02, 0.04, 0.08] })] },
    { name: 'gain', grade: [P({ gain: [1.05, 1, 0.95, 1.08] })] },
    { name: 'offset', grade: [P({ offset: [0.1, 0, -0.1, -0.5] })] },
    { name: 'temperature/tint', grade: [P({ temperature: 25, tint: -10 })] },
    { name: 'contrast/pivot', grade: [P({ contrast: 1.3, pivot: 0.38 })] },
    { name: 'saturation', grade: [P({ saturation: 1.4 })] },
    { name: 'shadows/highlights/whites/blacks', grade: [P({ shadows: 0.4, highlights: -0.6, whites: -0.3, blacks: 0.2 })] },
    { name: '3 layers with opacity (order matters)', grade: [P({ offset: [0, 0, 0, -1] }), P({ contrast: 1.4, saturation: 0.6, opacity: 0.7 }), P({ gain: [1.02, 1, 0.97, 1.1], gamma: [0, 0, 0, 0.05] })] },
    { name: 'log input + grade', space: 'logc3-awg3', grade: [P({ offset: [0, 0, 0, 0.5], contrast: 1.1 })] },
    { name: 'curves: luma S + handles', grade: [{ type: 'curves', luma: [[0, 0.02], [0.25, 0.18], [0.6, 0.66, -0.1, -0.08, 0.1, 0.12], [1, 0.97]] }] },
    { name: 'curves: red / green / blue', grade: [{ type: 'curves', red: [[0, 0], [0.5, 0.56], [1, 1]], green: [[0, 0.03], [1, 0.95]], blue: [[0, 0], [0.3, 0.25], [0.7, 0.78], [1, 1]] }] },
    { name: 'curves: hue / lum / sat curves', grade: [{ type: 'curves', hueHue: [[80, 0], [103, 15], [130, 0]], hueSat: [[300, 1], [318, 1.4], [340, 1]], hueLum: [[200, 1], [230, 0.7], [260, 1]], lumSat: [[0, 0.5], [0.4, 1], [1, 0.8]], satSat: [[0, 1], [0.6, 1.2], [1, 0.9]] }] },
    { name: 'LUT 3D 33 affine, tetrahedral', grade: [{ type: 'lut', src: 'affine.cube', asset: 'cc-affine' }] },
    { name: 'LUT 3D 17 v^0.7, trilinear', grade: [{ type: 'lut', src: 'gamma.cube', asset: 'cc-gamma', interpolation: 'trilinear' }] },
    { name: 'LUT 1D shaper + 3D, S-Log3 in, Rec.709 out', space: 'slog3-sgamut3cine', grade: [{ type: 'lut', src: 'tech.cube', asset: 'cc-tech', space: 'slog3-sgamut3cine', output: 'rec709' }] },
    { name: 'primary + curves + LUT (opacity 0.6)', grade: [P({ contrast: 1.2, gain: [1.03, 1, 0.96, 1] }), { type: 'curves', luma: [[0, 0], [0.5, 0.45], [1, 1]] }, { type: 'lut', src: 'gamma.cube', asset: 'cc-gamma', opacity: 0.6 }] },
  ];
  // the LUT files of these stacks: in the page and in the CPU reference's store
  const luts: Record<string, string> = {};
  {
    const affine = identity3d(33);
    for (let i = 0; i < affine.data3!.length; i += 3) {
      const [r, g, b] = affine.data3!.slice(i, i + 3);
      affine.data3!.set([0.85 * r + 0.1 * g + 0.05 * b + 0.01, 0.05 * r + 0.9 * g + 0.05 * b, 0.02 * r + 0.08 * g + 0.85 * b + 0.03], i);
    }
    luts['cc-affine'] = writeCube(affine);
    const gamma = identity3d(17);
    for (let i = 0; i < gamma.data3!.length; i++) gamma.data3![i] = Math.pow(gamma.data3![i], 0.7);
    luts['cc-gamma'] = writeCube(gamma);
    const tech = identity3d(33);
    for (let i = 0; i < tech.data3!.length; i += 3) {
      const x = decodeFrom('slog3-sgamut3cine', [tech.data3![i], tech.data3![i + 1], tech.data3![i + 2]]);
      tech.data3!.set(encodeTo('rec709', x).map((c) => Math.min(1, Math.max(0, c))), i);
    }
    // with a mild 1D shaper in front (a 1.1 power on the code values, undone by nothing: part of the look)
    const shaper = { ...tech, size1: 1024, data1: new Float32Array(1024 * 3) };
    for (let i = 0; i < 1024; i++) shaper.data1.fill(Math.pow(i / 1023, 1.1), i * 3, i * 3 + 3);
    luts['cc-tech'] = writeCube(shaper);
  }
  for (const [id, text] of Object.entries(luts)) {
    lutStore.load(id, 'v1', text);
    await page.evaluate((o) => (window as any).__ave.loadLut(o), { id, version: 'v1', text });
  }
  let worst = 0;
  let worstOut = 0;
  const per: Record<string, { working: number; out8: number }> = {};
  for (const s of stacks) {
    const grade = withDefaults(s.grade);
    const res = (await page.evaluate((o) => (window as any).__ave.gradeProbe(o), { grade, space: s.space, colors })) as { stages: number[][][]; out: number[][] };
    const space = resolveInputSpace(s.space);
    let w = 0;
    let o8 = 0;
    colors.forEach((c, i) => {
      const cpu = gradeCpu(grade, space, c)!;
      const cpuStages = [cpu.working0, ...cpu.stages.map((x) => x.working)];
      // absolute below 1, relative above (out-of-gamut extremes of camera gamuts reach large values)
      cpuStages.forEach((st, k) => st.forEach((v, ch) => (w = Math.max(w, Math.abs(v - res.stages[k][i][ch]) / Math.max(1, Math.abs(v))))));
      const exp = cpu.out.map((v) => Math.max(0, Math.min(1, v)) * 255);
      exp.forEach((v, ch) => (o8 = Math.max(o8, Math.abs(v - res.out[i][ch]))));
    });
    per[s.name] = { working: w, out8: o8 };
    worst = Math.max(worst, w);
    worstOut = Math.max(worstOut, o8);
  }
  report.gpuVsCpu = per;
  check(worst < 2e-4, `GPU == CPU reference on ${colors.length} colors × ${stacks.length} stacks (every input space, every primary control, curves, hue curves, 1D / 3D / shaper LUTs, layer stacks): max |Δ| in the working space ${worst.toExponential(2)} (limit 2e-4)`);
  // the dither alone moves a value by up to 1 code; the rest is float precision: the 32-bit GPU and the
  // 64-bit CPU differ most in a near-black channel of a fully saturated color after a display-domain
  // layer (the 1/2.4 power is steep near 0), up to about half a code
  check(worstOut <= 1.5, `dithered 8-bit output within ±1 code (dither) + 0.5 (float precision) of the CPU reference (max ${worstOut.toFixed(2)} codes)`);
  for (const [k, v] of Object.entries(per)) lines.push(`       ${k.padEnd(40)} working ${v.working.toExponential(1)}  8-bit ${v.out8.toFixed(2)}`);

  // anchors from the specifications: input color → output color
  const probe = async (grade: any[], space: unknown, c: V3) => ((await page.evaluate((o) => (window as any).__ave.gradeProbe(o), { grade: withDefaults(grade), space, colors: [c] })) as any) as { stages: number[][][]; out: number[][] };
  const sl = (420 - 64) / 876; // a legal-range S-Log3 signal at code 420: 18 % grey
  const a1 = await probe([], { space: 'slog3-sgamut3cine', toneMap: 'none' }, [sl, sl, sl]);
  const a1lin = TRANSFERS.acescct.dec(a1.stages[0][0][1]);
  check(Math.abs(a1lin - 0.18) < 5e-4, `S-Log3 code 420 → 18 % grey (scene linear ${a1lin.toFixed(5)}), shown at ${a1.out[0][1]}/255 (0.18^(1/2.4) = ${Math.round(Math.pow(0.18, 1 / 2.4) * 255)})`);
  const a2 = await probe([P({ offset: [0, 0, 0, 1] })], 'rec709', [0.5, 0.5, 0.5]);
  const want2 = 0.5 * Math.pow(2, 1 / 2.4) * 255;
  check(Math.abs(a2.out[0][1] - want2) <= 1, `offset +1 stop on 50 % grey → ${a2.out[0][1]}/255 (expected ${want2.toFixed(1)}: twice the light)`);
  const a3 = await probe([P({ gain: [1, 1, 1, 0.9] })], 'rec709', [1, 1, 1]);
  check(Math.abs(a3.out[0][0] - 229.5) <= 1, `gain 0.9 on white → ${a3.out[0][0]}/255 (expected 229.5)`);
  const a4 = await probe([P({ lift: [0, 0, 0, 0.05] })], 'rec709', [0, 0, 0]);
  check(Math.abs(a4.out[0][0] - 12.75) <= 1, `lift 0.05 on black → ${a4.out[0][0]}/255 (expected 12.75)`);
  const a5 = await probe([P({ saturation: 0 })], 'rec709', [0.8, 0.3, 0.1]);
  check(Math.abs(a5.out[0][0] - a5.out[0][1]) <= 1 && Math.abs(a5.out[0][1] - a5.out[0][2]) <= 1, `saturation 0 → gray ${a5.out[0].join(',')}`);
  const a6 = await probe([P({ temperature: 20 })], 'rec709', [0.5, 0.5, 0.5]);
  check(a6.out[0][0] > a6.out[0][1] && a6.out[0][1] > a6.out[0][2], `temperature +20 on gray → warmer ${a6.out[0].join(',')}`);
  const a7 = await probe([P({})], 'rec709', [0.2, 0.5, 0.9]);
  check(a7.out[0].every((v, i) => Math.abs(v - [0.2, 0.5, 0.9][i] * 255) <= 0.5), `neutral layer: 8-bit values pass through (${a7.out[0].join(',')})`);
  void fullToLegal;

  // ------------------------------------------------------------------ 2. banding proof
  const W = 2048;
  const ROWS = 16;
  const lo = 0.02;
  const hi = 0.98;
  const proofs = [
    { label: 'offset −2.5 st → contrast 1.25 → offset +2.2 st', stack: withDefaults([P({ offset: [0, 0, 0, -2.5], name: 'compress' }), P({ contrast: 1.25, name: 'contrast' }), P({ offset: [0, 0, 0, 2.2], name: 'expand' })]) },
    {
      label: 'offset −1.5 st → luma curve (S) → offset +1.4 st → 3D LUT (v^0.7)',
      stack: withDefaults([P({ offset: [0, 0, 0, -1.5] }), { type: 'curves', luma: [[0, 0], [0.3, 0.22], [0.7, 0.8], [1, 1]] }, P({ offset: [0, 0, 0, 1.4] }), { type: 'lut', src: 'gamma.cube', asset: 'cc-gamma' }]),
    },
  ];
  for (const [pi, { label, stack }] of proofs.entries()) {
    const ramp = (await page.evaluate((o) => (window as any).__ave.gradeRamp(o), { grade: stack, width: W, rows: ROWS, lo, hi })) as { float: number[]; chain8: number[] };
    const ideal = Array.from({ length: W }, (_, x) => {
      const v = lo + ((hi - lo) * x) / (W - 1);
      return Math.max(0, Math.min(1, gradeCpu(stack, resolveInputSpace('rec709'), [v, v, v])!.out[1])) * 255;
    });
    const measure = (codes: number[]) => {
      const mean = Array.from({ length: W }, (_, x) => {
        let s = 0;
        for (let y = 0; y < ROWS; y++) s += codes[y * W + x];
        return s / ROWS;
      });
      const box = (a: number[], k: number) => a.map((_, x) => {
        let s = 0;
        let n = 0;
        for (let d = -k; d <= k; d++) if (x + d >= 0 && x + d < W) (s += a[x + d]), n++;
        return s / n;
      });
      const bm = box(mean, 4);
      const bi = box(ideal, 4);
      let maxErr = 0;
      for (let x = 16; x < W - 16; x++) maxErr = Math.max(maxErr, Math.abs(bm[x] - bi[x]));
      // how many pixels the ideal curve spends on each code: a code the ideal shows over ≥ 3 px and
      // the output never shows is a missing step (a band edge)
      const dwell = new Map<number, number>();
      for (let x = 16; x < W - 16; x++) dwell.set(Math.round(ideal[x]), (dwell.get(Math.round(ideal[x])) ?? 0) + 1);
      const used = new Set(codes);
      let missing = 0;
      let considered = 0;
      for (const [c, n] of dwell)
        if (n >= 3 && c > 0 && c < 255) {
          considered++;
          if (!used.has(c)) missing++;
        }
      // plateaus: the longest run of one code beyond what the ideal curve spends on that code
      let plateau = 0;
      for (let y = 0; y < ROWS; y++) {
        let run = 1;
        for (let x = 17; x < W - 16; x++) {
          const c = codes[y * W + x];
          run = c === codes[y * W + x - 1] ? run + 1 : 1;
          if (c > 0 && c < 255) plateau = Math.max(plateau, run - (dwell.get(c) ?? 0));
        }
      }
      return { maxErr, missing, codes: considered, plateau };
    };
    const mf = measure(ramp.float);
    const m8 = measure(ramp.chain8);
    (report.banding ??= [] as unknown[] as any).push({ float: mf, chain8: m8, stack: label, ramp: `${W} px, ${ROWS} rows, ${lo}..${hi}` });
    lines.push(`     ${label}:`);
    check(mf.maxErr <= 0.35 && mf.missing === 0 && mf.plateau <= 8, `banding proof, float chain: local mean (9 px × ${ROWS} rows) within ${mf.maxErr.toFixed(3)} codes of the ideal curve, ${mf.missing} of ${mf.codes} codes missing, plateaus ≤ ${mf.plateau} px longer than the ideal`);
    check(m8.maxErr > 0.5 && m8.missing > 0, `the same measure on the 8-bit chain (8-bit pictures between the layers) sees the bands: error up to ${m8.maxErr.toFixed(3)} codes, ${m8.missing} of ${m8.codes} codes missing, plateaus up to ${m8.plateau} px longer than the ideal`);
    if (pi > 0) continue;
    // a picture of both (top: 8-bit chain, bottom: float chain), contrast-stretched ×8 so bands are visible
    const raw = Buffer.alloc(W * 2 * ROWS * 3);
    const mid = ideal[W >> 1];
    const put = (codes: number[], y0: number) => {
      for (let y = 0; y < ROWS; y++)
        for (let x = 0; x < W; x++) {
          const v = Math.max(0, Math.min(255, Math.round((codes[y * W + x] - ideal[x]) * 8 + 128)));
          raw.fill(v, ((y0 + y) * W + x) * 3, ((y0 + y) * W + x) * 3 + 3);
        }
    };
    void mid;
    put(ramp.chain8, 0);
    put(ramp.float, ROWS);
    fs.writeFileSync(path.join(dir, 'banding-error.rgb'), raw);
    report.bandingPicture = 'banding-error.rgb (2048 × 32 rgb24: rows 0-15 8-bit chain, 16-31 float; (value − ideal) × 8 + 128)';
  }
} finally {
  await session.close();
}

const out = values.out ?? path.join(dir, 'report.json');
fs.writeFileSync(out, JSON.stringify({ ...report, lines }, null, 1));
for (const l of lines) console.log(l);
process.exit(failed ? 1 : 0);
