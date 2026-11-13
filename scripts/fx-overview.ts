// Overview of EVERY transition and effect as contact sheets, on different kinds of pictures (the
// same effect looks very different on dark live action and on saturated flat graphics).
//
//   node scripts/fx-overview.ts [outDir] [--only name,name] [--video] [--width 1280] [--plate real-footage.mp4]
//
// transitions-sheet.png: one row per transition: in / middle / out (20 %, 50 %, 80 % of the window)
//   on dark live action (--plate, or the generated stand-in examples/assets/dark-plate.mp4), then
//   on flat saturated graphics.
// effects-sheet.png: one row per effect at its DEFAULT parameters (what you get when you drop it on
//   a clip): original | effect on dark live action, flat graphics, and a bright picture.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import '../src/core/registries.ts';
import { reg } from '../src/core/hub.ts';
import { dropInEffect } from '../src/plugins/effects/drop-in.ts';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--only', '--width', '--plate'].includes(args[i - 1])));
const outDir = path.resolve(positional[0] ?? path.join(root, 'out', 'r7', 'overview'));
const flag = (n: string) => args.includes(`--${n}`);
const opt = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const only = opt('only')?.split(',');
const W = parseInt(opt('width') ?? '1280', 10);
const H = Math.round((W * 9) / 16);
fs.mkdirSync(outDir, { recursive: true });
const relTo = (p: string) => path.relative(outDir, p).replace(/\\/g, '/');
const A = relTo(path.join(root, 'examples', 'assets')) + '/';
// dark live action: a real clip with --plate <file> (at least 32 s), else the generated stand-in
const plateArg = process.argv.indexOf('--plate');
const plate = relTo(plateArg > 0 ? path.resolve(process.argv[plateArg + 1]) : path.join(root, 'examples', 'assets', 'dark-plate.mp4'));
const fps = 30;

// ------------------------------------------------------------------ pictures
type Kind = 'dark' | 'graphic' | 'bright';
const live = (id: string, dur: number, inPt: number) => ({ id, type: 'video', src: plate, in: inPt, duration: dur, muted: true, fit: 'cover' });
const graphicA = (id: string, dur: number) => ({
  id,
  type: 'group',
  duration: dur,
  clips: [
    { type: 'gradient', gradient: { type: 'linear', angle: 135, stops: [{ offset: 0, color: '#1f2bd1' }, { offset: 1, color: '#6a0fb8' }] } },
    { type: 'shape', shape: 'ellipse', size: [H * 0.62, H * 0.62], position: [W * 0.68, H * 0.5], fill: '#ff7a1a' },
    { type: 'shape', size: [W * 0.22, H * 0.06], position: [W * 0.24, H * 0.68], fill: '#ffe04a', radius: H * 0.03 },
    { type: 'text', text: 'POP', fontSize: H * 0.24, fontWeight: 900, color: '#ffffff', position: [W * 0.24, H * 0.42] },
  ],
});
const graphicB = (id: string, dur: number) => ({
  id,
  type: 'group',
  duration: dur,
  clips: [
    { type: 'color', color: '#ff2d7a' },
    { type: 'shape', size: [W * 0.5, H], position: [W * 0.75, H * 0.5], fill: '#ffd400' },
    { type: 'shape', shape: 'ellipse', size: [H * 0.36, H * 0.36], position: [W * 0.5, H * 0.5], fill: '#00c2d6' },
    { type: 'text', text: 'Bold', fontSize: H * 0.2, fontWeight: 800, color: '#14102a', position: [W * 0.22, H * 0.5] },
  ],
});
const bright = (id: string, dur: number) => ({
  id,
  type: 'group',
  duration: dur,
  clips: [
    { type: 'image', src: A + 'photo-gradient.png', fit: 'cover' },
    { type: 'color', color: '#ffffff', opacity: 0.25 },
    { type: 'shape', shape: 'ellipse', size: [H * 0.4, H * 0.4], position: [W * 0.7, H * 0.4], fill: '#fffaf0' },
    { type: 'text', text: 'Daylight', fontSize: H * 0.13, fontWeight: 700, color: '#2b2f3a', position: [W * 0.27, H * 0.55] },
  ],
});
const scene = (kind: Kind, which: 'a' | 'b', id: string, dur: number) =>
  kind === 'dark' ? live(id, dur, which === 'a' ? 6 : 20.5) : kind === 'graphic' ? (which === 'a' ? graphicA(id, dur) : graphicB(id, dur)) : bright(id, dur);
const label = (text: string, start: number, dur: number) => ({
  type: 'text',
  text,
  start,
  duration: dur,
  fontSize: Math.round(H * 0.036),
  fontFamily: 'Consolas, monospace',
  color: '#ffffff',
  position: [W - H * 0.03, H * 0.045],
  anchor: [1, 0.5],
  filters: [{ type: 'dropShadow', color: '#000000cc', blur: 6 }],
});

function ave(...a: string[]) {
  const r = spawnSync(process.execPath, [path.join(root, 'ave.mjs'), ...a], { encoding: 'utf8', cwd: root, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ave ${a.join(' ')}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}
// thumbnails with an exact (even) height: a rounded-up row would be background only, and distortion
// effects would smear it into the picture
const thumb = (cols: number) => {
  let w = Math.max(192, Math.min(420, Math.floor(2400 / cols)));
  while (((w * H) / W) % 2 !== 0) w--;
  return String(w);
};

// ------------------------------------------------------------------ transitions
const transitions = reg()
  .transitions.list()
  .filter((t) => !t.custom && (!t.legacy || only?.includes(t.name)) && (!only || only.includes(t.name)));
const SEG = 2.4;
const TD = 1.2;
if (transitions.length) {
  const tracks: Record<Kind, unknown[]> = { dark: [], graphic: [], bright: [] };
  const labels: unknown[] = [];
  const at: number[] = [];
  const kinds: Kind[] = ['dark', 'graphic'];
  let t0 = 0;
  for (const t of transitions) {
    for (const k of kinds) {
      tracks.dark.push(...(k === 'dark' ? [{ ...scene(k, 'a', `${t.name}-${k}-a`, SEG), start: t0 }, { ...scene(k, 'b', `${t.name}-${k}-b`, SEG), start: t0 + SEG, transitionIn: { type: t.name, duration: TD } }] : []));
      tracks.graphic.push(...(k === 'graphic' ? [{ ...scene(k, 'a', `${t.name}-${k}-a`, SEG), start: t0 }, { ...scene(k, 'b', `${t.name}-${k}-b`, SEG), start: t0 + SEG, transitionIn: { type: t.name, duration: TD } }] : []));
      labels.push(label(`${t.name} · ${t.category ?? 'basic'} · ${t.gpu ? 'gpu' : '2d'}`, t0, 2 * SEG));
      for (const p of [0.2, 0.5, 0.8]) at.push(+(t0 + SEG - TD / 2 + p * TD).toFixed(4));
      t0 += 2 * SEG;
    }
  }
  const proj = {
    schemaVersion: 1,
    canvas: { width: W, height: H, fps, background: '#000000' },
    tracks: [
      { id: 'dark', type: 'visual', clips: tracks.dark },
      { id: 'graphic', type: 'visual', clips: tracks.graphic },
      { id: 'labels', type: 'visual', clips: labels },
    ],
  };
  const file = path.join(outDir, 'transitions.json');
  fs.writeFileSync(file, JSON.stringify(proj, null, 1));
  const sheet = path.join(outDir, 'transitions-sheet.png');
  ave('frame', file, '--at', at.join(','), '-o', sheet, '--cols', '6', '--width', thumb(6));
  console.log(`${transitions.length} transitions → ${sheet} (per row: in / middle / out on live action, then on flat graphics)`);
  if (flag('video')) {
    ave('render', file, '-o', path.join(outDir, 'transitions.mp4'), '--preview');
    console.log(`  film: ${path.join(outDir, 'transitions.mp4')}`);
  }
}

// ------------------------------------------------------------------ effects
// every effect as the library drops it: GPU effects at their defaults, 2D effects with the editor's
// drop-in values (src/plugins/effects/drop-in.ts)
const effects = reg()
  .effects.list()
  // (shake moves the clip and dropShadow follows its alpha: nothing to see on an adjustment layer)
  .filter((e) => !e.custom && (!e.legacy || only?.includes(e.name)) && e.name !== 'shake' && e.name !== 'dropShadow' && (!only || only.includes(e.name)));
if (effects.length) {
  const base: unknown[] = [];
  const adj: unknown[] = [];
  const labels: unknown[] = [];
  const at: number[] = [];
  const kinds: Kind[] = ['dark', 'graphic', 'bright'];
  const S = 1.2;
  let t0 = 0;
  for (const e of effects) {
    for (const k of kinds) {
      // the same source frame twice: without, then with the effect
      base.push({ ...scene(k, 'a', `${e.name}-${k}-o`, S), start: t0 });
      base.push({ ...scene(k, 'a', `${e.name}-${k}-x`, S), start: t0 + S });
      adj.push({ type: 'adjustment', start: t0 + S, duration: S, filters: [dropInEffect(e.name)] });
      labels.push(label(`${e.name} · ${e.category ?? 'basic'} · ${e.gpu ? 'gpu' : '2d'}`, t0 + S, S));
      at.push(+(t0 + S * 0.5).toFixed(4), +(t0 + S * 1.5).toFixed(4));
      t0 += 2 * S;
    }
  }
  const proj = {
    schemaVersion: 1,
    canvas: { width: W, height: H, fps, background: '#000000' },
    tracks: [
      { id: 'scenes', type: 'visual', clips: base },
      { id: 'fx', type: 'visual', clips: adj },
      { id: 'labels', type: 'visual', clips: labels },
    ],
  };
  const file = path.join(outDir, 'effects.json');
  fs.writeFileSync(file, JSON.stringify(proj, null, 1));
  const sheet = path.join(outDir, 'effects-sheet.png');
  ave('frame', file, '--at', at.join(','), '-o', sheet, '--cols', '6', '--width', thumb(6));
  console.log(`${effects.length} effects → ${sheet} (per row: original | default effect, on live action, flat graphics, a bright picture)`);
  if (flag('video')) {
    ave('render', file, '-o', path.join(outDir, 'effects.mp4'), '--preview');
    console.log(`  film: ${path.join(outDir, 'effects.mp4')}`);
  }
}

// ------------------------------------------------------------------ looks: every look on every kind of picture, plus tone ramps
// looks-sheet.png: one row per look at its default amount: live action, flat graphics, bright, a gray
// ramp and a hue ramp. looks-check.txt: on the gray ramp (at the default amount and at amount 1)
// tones must stay in order (no reversal = no banding steps) and nothing above 2 % input may go to 0.
if (!only || only.includes('look')) {
  const { LOOKS } = await import('../src/plugins/effects/gl/look.ts');
  const ramps = (id: string, dur: number) => ({
    id,
    type: 'group',
    duration: dur,
    clips: [
      { type: 'gradient', size: [W, H / 2], position: [W / 2, H / 4], gradient: { type: 'linear', angle: 90, stops: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#ffffff' }] } },
      {
        type: 'gradient',
        size: [W, H / 2],
        position: [W / 2, (H * 3) / 4],
        gradient: { type: 'linear', angle: 90, stops: ['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ff0000'].map((c, i) => ({ offset: i / 6, color: c })) },
      },
    ],
  });
  const S = 1;
  const base: unknown[] = [];
  const adj: unknown[] = [];
  const labels: unknown[] = [];
  const at: number[] = [];
  let t0 = 0;
  for (const look of LOOKS) {
    for (const k of ['dark', 'graphic', 'bright', 'ramp'] as const) {
      base.push({ ...(k === 'ramp' ? ramps(`${look}-${k}`, S) : scene(k, 'a', `${look}-${k}`, S)), start: t0 });
      adj.push({ type: 'adjustment', start: t0, duration: S, filters: [{ type: 'look', look }] });
      labels.push(label(`look ${look} (default amount)`, t0, S));
      at.push(+(t0 + S / 2).toFixed(4));
      t0 += S;
    }
  }
  const proj = { schemaVersion: 1, canvas: { width: W, height: H, fps, background: '#000000' }, tracks: [{ id: 'scenes', type: 'visual', clips: base }, { id: 'fx', type: 'visual', clips: adj }, { id: 'labels', type: 'visual', clips: labels }] };
  const file = path.join(outDir, 'looks.json');
  fs.writeFileSync(file, JSON.stringify(proj, null, 1));
  const sheet = path.join(outDir, 'looks-sheet.png');
  ave('frame', file, '--at', at.join(','), '-o', sheet, '--cols', '4', '--width', thumb(4));
  // numeric check on the gray ramp
  const checks: string[] = [];
  let bad = 0;
  for (const amount of [undefined, 1]) {
    const pf = path.join(outDir, `looks-ramp-${amount ?? 'default'}.json`);
    const clips: unknown[] = [];
    const fx: unknown[] = [];
    LOOKS.forEach((look, i) => {
      clips.push({ ...ramps(`r${i}`, 1), start: i });
      fx.push({ type: 'adjustment', start: i, duration: 1, filters: [{ type: 'look', look, ...(amount !== undefined ? { amount } : {}) }] });
    });
    fs.writeFileSync(pf, JSON.stringify({ schemaVersion: 1, canvas: { width: W, height: H, fps }, tracks: [{ id: 'r', type: 'visual', clips }, { id: 'fx', type: 'visual', clips: fx }] }));
    const times = LOOKS.map((_, i) => `${i * fps + 15}f`).join(',');
    ave('frame', pf, '--time', times, '-o', pf.replace('.json', '.png'), '--suffix');
    LOOKS.forEach((look, i) => {
      const png = pf.replace('.json', `_f${String(i * fps + 15).padStart(5, '0')}.png`);
      const row = spawnSync('ffmpeg', ['-v', 'error', '-i', png, '-vf', `crop=${W}:1:0:${Math.round(H / 4)}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 26 }).stdout as Buffer;
      // canvas gradients are dithered (±1): compare 16-pixel averages, so a reversal is a real fold in the curve
      let reversals = 0;
      let crushed = 0;
      let prev = -1;
      let minOut = 255;
      const B = 16;
      for (let x0 = 0; x0 + B <= W; x0 += B) {
        let sum = 0;
        for (let x = x0; x < x0 + B; x++) {
          const l = 0.2126 * row[x * 3] + 0.7152 * row[x * 3 + 1] + 0.0722 * row[x * 3 + 2];
          sum += l;
          if (x / W > 0.02 && l < 0.5) crushed++;
          if (x / W > 0.02) minOut = Math.min(minOut, l);
        }
        const l = sum / B;
        if (prev >= 0 && l < prev - 0.25) reversals++;
        prev = l;
      }
      if (reversals || crushed) bad++;
      checks.push(`${look.padEnd(13)} amount ${String(amount ?? 'default').padEnd(7)} tone reversals ${reversals}, crushed pixels above 2 % input ${crushed}, darkest output there ${minOut.toFixed(1)}/255`);
    });
  }
  fs.writeFileSync(path.join(outDir, 'looks-check.txt'), checks.join('\n') + '\n');
  console.log(`${LOOKS.length} looks → ${sheet}; gray-ramp check: ${bad ? `${bad} problem(s)` : 'no tone reversals, no crushed blacks'} (looks-check.txt)`);
}
