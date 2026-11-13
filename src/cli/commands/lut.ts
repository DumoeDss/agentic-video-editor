// `ave lut …`: .cube LUT files (docs/color.md, "LUT").
//   info    what a .cube file contains (sizes, domain, range, distance from the identity)
//   export  a clip's grade (or some of its layers) baked into a 3D .cube, evaluated by the render engine
import fs from 'node:fs';
import path from 'node:path';
import { loadProject } from '../../server/project-loader.ts';
import { allClips } from '../../core/resolve.ts';
import { evalDeep } from '../../core/anim.ts';
import { formatTime } from '../../core/time.ts';
import { describeCube, evalCube, parseCube, writeCube, type LutError } from '../../core/grade/cube.ts';
import { COLOR_SPACE_IDS, resolveInputSpace, type ColorSpaceId } from '../../core/grade/spaces.ts';
import { runJob } from '../frame-job.ts';
import { EXIT, UsageError, err, ms, out, parse, parseFrames, printIssues, printJson, splitIssues } from '../util.ts';

export const usage =
  'ave lut info <file.cube> [--json]\n' +
  '       ave lut export <project.json> --clip <id> -o <out.cube> [--layers a-b] [--time t] [--size 33] [--input <space>] [--skip-spatial] [--json] [--no-daemon]';

export async function lutCmd(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (sub === 'info') return info(rest);
  if (sub === 'export') return exportCmd(rest);
  throw new UsageError(`unknown "ave lut" command "${sub ?? ''}"\nusage: ${usage}`);
}

function info(argv: string[]): number {
  const { values, positionals } = parse(argv, { json: { type: 'boolean' } }, usage);
  if (positionals.length !== 1) throw new UsageError(`expected one .cube file\nusage: ${usage}`);
  const file = path.resolve(positionals[0]);
  let lut;
  try {
    lut = parseCube(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (values.json) printJson({ ok: false, file, error: (e as Error).message });
    else err(`${file}: ${(e as Error).message}`);
    return EXIT.INVALID;
  }
  const range = (d?: Float32Array) => {
    if (!d) return null;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < d.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], d[i]);
      hi[i % 3] = Math.max(hi[i % 3], d[i]);
    }
    return { min: lo, max: hi };
  };
  // how far from the identity (on a 17³ grid of its input domain)
  let dev = 0;
  for (let b = 0; b <= 16; b++)
    for (let g = 0; g <= 16; g++)
      for (let r = 0; r <= 16; r++) {
        const v = [r / 16, g / 16, b / 16].map((t, c) => (lut.size3 && !lut.size1 ? lut.min3[c] + t * (lut.max3[c] - lut.min3[c]) : lut.min1[c] + t * (lut.max1[c] - lut.min1[c]))) as [number, number, number];
        const o = evalCube(lut, v);
        for (let c = 0; c < 3; c++) dev = Math.max(dev, Math.abs(o[c] - v[c]));
      }
  const res = {
    ok: true,
    file,
    title: lut.title ?? null,
    description: describeCube(lut),
    size1D: lut.size1 ?? null,
    size3D: lut.size3 ?? null,
    domain1D: lut.size1 ? { min: lut.min1, max: lut.max1 } : null,
    domain3D: lut.size3 ? { min: lut.min3, max: lut.max3 } : null,
    range1D: range(lut.data1),
    range3D: range(lut.data3),
    maxDistanceFromIdentity: dev,
  };
  if (values.json) {
    printJson(res);
    return EXIT.OK;
  }
  out(`${path.basename(file)}: ${res.description}`);
  if (res.domain1D) out(`  1D input range ${res.domain1D.min.join(' ')} … ${res.domain1D.max.join(' ')}; output ${res.range1D!.min.map((x) => x.toFixed(4)).join(' ')} … ${res.range1D!.max.map((x) => x.toFixed(4)).join(' ')}`);
  if (res.domain3D) out(`  3D input range ${res.domain3D.min.join(' ')} … ${res.domain3D.max.join(' ')}; output ${res.range3D!.min.map((x) => x.toFixed(4)).join(' ')} … ${res.range3D!.max.map((x) => x.toFixed(4)).join(' ')}`);
  out(`  largest change of a color (17³ grid): ${dev.toFixed(4)}${dev < 1e-5 ? ' (the identity)' : ''}`);
  return EXIT.OK;
}

/** random colors on which `ave lut export` compares the LUT with the grade */
const SAMPLES = 20000;

async function exportCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(
    argv,
    {
      clip: { type: 'string' },
      out: { type: 'string', short: 'o' },
      layers: { type: 'string' },
      time: { type: 'string', short: 't' },
      size: { type: 'string' },
      input: { type: 'string' },
      'skip-spatial': { type: 'boolean' },
      json: { type: 'boolean' },
      'no-daemon': { type: 'boolean' },
    },
    usage,
  );
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
  if (!values.clip || !values.out) throw new UsageError(`--clip and -o are required\nusage: ${usage}`);
  const size = values.size ? Number(values.size) : 33;
  if (!Number.isInteger(size) || size < 2 || size > 128) throw new UsageError('--size must be a whole number 2..128 (33 or 65 are the usual sizes)');
  if (values.input && !(COLOR_SPACE_IDS as string[]).includes(values.input)) throw new UsageError(`--input must be one of: ${COLOR_SPACE_IDS.join(', ')}`);
  const t0 = Date.now();
  const load = await loadProject(positionals[0]);
  if (!load.ok || !load.project) {
    if (values.json) printJson({ ok: false, file: load.file, ...splitIssues(load.issues) });
    else {
      printIssues(load.issues);
      err('project is invalid');
    }
    return EXIT.INVALID;
  }
  const p = load.project;
  const clip = [...allClips(p)].map((c) => c.clip).find((c) => c.id === values.clip);
  if (!clip) throw new UsageError(`no clip "${values.clip}"`);
  const grade = (clip.props.grade ?? []) as any[];
  if (!grade.length) throw new UsageError(`clip "${clip.id}" has no "grade"`);
  let from = 0;
  let to = grade.length - 1;
  if (values.layers) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(values.layers);
    if (!m) throw new UsageError('--layers must be an index or a range like 0-2 (positions in the clip\'s "grade" array)');
    from = Number(m[1]);
    to = m[2] !== undefined ? Number(m[2]) : from;
    if (to < from || to >= grade.length) throw new UsageError(`--layers ${values.layers}: the clip has layers 0-${grade.length - 1}`);
  }
  const [frame] = values.time ? parseFrames([values.time], p) : [clip.startFrame];
  const local = Math.max(0, Math.min(clip.duration, frame / p.fps - clip.start));
  const layers = grade.slice(from, to + 1).map((l) => evalDeep(l, local));
  // the encoding the LUT is fed with: --input, else the clip's own color space (full-range code values)
  const own = resolveInputSpace(clip.props.colorSpace);
  const inputId = (values.input ?? own.id) as ColorSpaceId;
  const input = { space: inputId, range: 'full', toneMap: inputId === own.id ? own.toneMap : 'none' };
  const r = await runJob(load, { mode: 'call', frames: [], scale: 1, format: 'png', hash: false, call: { fn: 'lutBake', arg: { grade: layers, input, size, skipSpatial: !!values['skip-spatial'], samples: SAMPLES } } }, { noDaemon: values['no-daemon'] });
  if (r.invalid) {
    printIssues(r.invalid);
    return EXIT.INVALID;
  }
  if (!r.result) {
    const msg = (r.pageErrors?.join('\n') || r.daemonError || 'the render page did not answer').replace(/^Error: /, '');
    if (values.json) printJson({ ok: false, error: msg });
    else err(msg);
    return EXIT.RUNTIME;
  }
  const v = r.result.value as { data: number[]; skipped: string[]; sampled: LutError | null };
  const file = path.resolve(values.out);
  const range = from === to ? `layer ${from}` : `layers ${from}-${to}`;
  const title = `${clip.id} ${range}`;
  const text = writeCube({ title, size3: size, data3: Float32Array.from(v.data), min1: [0, 0, 0], max1: [1, 1, 1], min3: [0, 0, 0], max3: [1, 1, 1] }, [
    `made by ave lut export: ${path.basename(load.file)}, clip "${clip.id}", ${range} at ${formatTime(frame / p.fps)}`,
    `input: ${inputId}${input.toneMap === 'soft' ? ' (with the clip\'s soft highlight roll-off)' : ''}, full-range code values; output: Rec.709 gamma 2.4 (display), clipped to 0..1`,
    ...v.skipped.map((s) => `left out (spatial): ${s}`),
    ...(v.sampled ? [errorLine(v.sampled)] : []),
  ]);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  const res = { ok: true, file, clip: clip.id, layers: [from, to], frame, input: inputId, size, skippedSpatial: v.skipped, sampledError: v.sampled, bytes: text.length, elapsedMs: Date.now() - t0 };
  if (values.json) printJson(res);
  else {
    out(`${file}: 3D ${size}³ from clip "${clip.id}" ${range} at ${formatTime(frame / p.fps)}; input ${inputId}, output Rec.709 gamma 2.4`);
    for (const s of v.skipped) out(`  left out (spatial): ${s}`);
    const sampled = v.sampled;
    if (sampled) {
      out(`  ${errorLine(sampled)}`);
      if (sampled.p99 > 1) out(`  a LUT approximates the grade${size < 128 ? ' (a larger --size follows it more closely)' : ''}; for the exact grade keep the grade layers in the project`);
    }
    err(`done in ${ms(Date.now() - t0)}`);
  }
  return EXIT.OK;
}

const errorLine = (e: LutError) =>
  `sampled error against the grade (${e.colors} random colors, ${e.interpolation}, codes of 255): mean ${e.mean.toFixed(2)}, p99 ${e.p99.toFixed(2)}, max ${e.max.toFixed(2)}`;
