// `ave color …`: color grading helpers for agents (docs/color.md).
//   sample  the color at a point / area traced through a clip's grade, layer by layer
import { loadProject } from '../../server/project-loader.ts';
import { formatTime } from '../../core/time.ts';
import { allClips } from '../../core/resolve.ts';
import { chroma } from '../../core/grade/hue.ts';
import { resolveInputSpace } from '../../core/grade/spaces.ts';
import { DARK_FINESSE, pickInfo, suggestQualifier } from '../../core/grade/key.ts';
import type { V3 } from '../../core/grade/matrix.ts';
import { runJob } from '../frame-job.ts';
import { EXIT, UsageError, err, ms, out, parse, parseFrames, printIssues, printJson, splitIssues } from '../util.ts';

export const usage =
  'ave color sample <project.json> --clip <id> --time <t> --at x,y[,w,h] [--suggest-qualifier [--layer n]] [--json] [--no-daemon]\n' +
  '       --suggest-qualifier: a "qualifier" that selects the colors of the area, for a new layer at the end of the stack (--layer n: for layer n, which sees the colors the layers before it made)';

const pct = (v: number) => (v * 100).toFixed(1).padStart(5);
const rgbStr = (v: number[]) => `R ${pct(v[0])}  G ${pct(v[1])}  B ${pct(v[2])} %`;
function look(v: number[]): string {
  const c = chroma(Math.max(0, Math.min(1, v[0])), Math.max(0, Math.min(1, v[1])), Math.max(0, Math.min(1, v[2])));
  return `Y′ ${pct(c.y)}  hue ${c.sat < 0.02 ? '  –' : `${Math.round(c.hue)}°`.padStart(4)}  sat ${c.sat.toFixed(2)}`;
}

export async function colorCmd(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (sub === 'copy' || sub === 'preset' || sub === 'window') return (await import('./color-edit.ts')).colorEditCmd(sub, rest);
  if (sub !== 'sample') throw new UsageError(`unknown "ave color" command "${sub ?? ''}"\nusage: ${usage}`);
  const { values, positionals } = parse(
    rest,
    { clip: { type: 'string' }, time: { type: 'string', short: 't' }, at: { type: 'string' }, 'suggest-qualifier': { type: 'boolean' }, layer: { type: 'string' }, json: { type: 'boolean' }, 'no-daemon': { type: 'boolean' } },
    usage,
  );
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
  if (!values.clip || !values.time || !values.at) throw new UsageError(`--clip, --time and --at are required\nusage: ${usage}`);
  const at = values.at.split(',').map(Number);
  if (!(at.length === 2 || at.length === 4) || at.some((n) => !Number.isFinite(n))) throw new UsageError('--at must be x,y or x,y,w,h in canvas pixels');
  const [x, y, w = 1, h = 1] = at;
  if (values.layer !== undefined && !values['suggest-qualifier']) throw new UsageError('--layer goes with --suggest-qualifier');
  if (values.layer !== undefined && !/^\d+$/.test(values.layer)) throw new UsageError(`--layer must be a layer index (its position in the clip's "grade" array)`);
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
  const [frame] = parseFrames([values.time], p);
  if (frame < clip.startFrame || frame >= clip.endFrame) throw new UsageError(`clip "${clip.id}" is not on screen at frame ${frame} (it runs ${clip.startFrame}–${clip.endFrame - 1})`);
  const grade0 = (clip.props.grade ?? []) as unknown[];
  const suggestAt = values['suggest-qualifier'] ? (values.layer !== undefined ? Number(values.layer) : grade0.length) : undefined;
  if (suggestAt !== undefined && suggestAt > grade0.length) throw new UsageError(`--layer ${suggestAt}: the clip has ${grade0.length} grade layers (0-${grade0.length - 1}; ${grade0.length} = a new one at the end)`);
  const r = await runJob(load, { mode: 'call', frames: [frame], scale: 1, format: 'png', hash: false, call: { fn: 'colorSample', arg: { frame, clip: clip.id, x, y, w, h, suggestAt } } }, { noDaemon: values['no-daemon'] });
  if (r.invalid) {
    printIssues(r.invalid);
    return EXIT.INVALID;
  }
  const v = r.result!.value as { trace: any; shown: number[]; shownWithoutGrades: number[]; framePixels?: number[][] };
  // the eyedropper: the area's colors at the input of that layer (an ungraded clip: the frame there)
  const pix = (v.trace?.pixels ?? v.framePixels ?? []) as V3[];
  const suggested = suggestAt !== undefined && pix.length ? suggestQualifier(pix) : undefined;
  const info = suggested ? pickInfo(pix) : undefined;
  // why the suggestion looks the way it does (a luma-only qualifier is not a mistake)
  const notes = info
    ? [
        ...(info.neutral ? [`the area is close to neutral (median saturation ${info.medianSat.toFixed(2)}): its hue is noise, so it is selected by luma only`] : []),
        ...(info.dark ? [`the area is dark (median luma ${info.medianLuma.toFixed(2)}): matte finesse added (denoise ${DARK_FINESSE.denoise}, blur ${DARK_FINESSE.blur}, clean ${DARK_FINESSE.cleanBlack} / ${DARK_FINESSE.cleanWhite}) so the key stays clean on noise`] : []),
      ]
    : [];
  delete (v as any).framePixels;
  if (v.trace) delete v.trace.pixels;
  const grade = (clip.props.grade ?? []) as any[];
  const skipped = grade.map((l, i) => ({ i, l })).filter(({ i }) => !v.trace?.stages.some((s: any) => s.layer === i));
  if (values.json) {
    printJson({ ok: true, clip: clip.id, frame, time: frame / p.fps, at: [x, y, w, h], colorSpace: resolveInputSpace(clip.props.colorSpace), ...v, ...(suggestAt !== undefined ? { suggestedQualifier: suggested ?? null, suggestedNotes: notes, pick: info ?? null, suggestedFor: suggestAt >= grade0.length ? 'a new layer at the end' : `layer ${suggestAt}` } : {}), skippedLayers: skipped.map(({ i, l }) => ({ layer: i, type: l.type, why: l.enabled === false ? 'disabled' : 'neutral / opacity 0 at this time' })), elapsedMs: Date.now() - t0 });
    return EXIT.OK;
  }
  out(`clip "${clip.id}" (${clip.type}) frame ${frame} @ ${formatTime(frame / p.fps)}, canvas area ${x},${y} ${w}×${h} px`);
  const tr = v.trace;
  if (!tr) out('  the clip has no active grade at this time (no layers, or all neutral / disabled) — values below are the frame');
  else {
    out(`  graded ${tr.domain === 'source' ? 'in the source' : 'on its layer'}: raster ${tr.raster.width}×${tr.raster.height}, area ${tr.raster.x},${tr.raster.y} ${tr.raster.w}×${tr.raster.h} px; input space ${resolveInputSpace(clip.props.colorSpace).id}`);
    out(`  ${"input".padEnd(26)}${rgbStr(tr.input)}   ${look(tr.input)}   (ACEScct ${tr.working0.map((n: number) => n.toFixed(4)).join(' ')})`);
    for (const s of tr.stages) {
      const label = `after layer ${s.layer} ${s.type}`;
      out(`  ${label.padEnd(26)}${rgbStr(s.display)}   ${look(s.display)}${s.key < 1 - 1e-6 ? `   key ${s.key.toFixed(3)}` : ''}${s.name ? `   "${s.name}"` : ''}`);
    }
    out('  (display values are not clipped here: above 100 % / below 0 % is clipped by the output)');
    if (tr.cpu) {
      let maxErr = 0;
      tr.cpu.stages.forEach((s: any, i: number) => s.working.forEach((c: number, k: number) => (maxErr = Math.max(maxErr, Math.abs(c - tr.stages[i].working[k])))));
      out(`  (CPU reference of the same stack: max |GPU − CPU| ${maxErr.toExponential(1)} in ACEScct)`);
    }
  }
  for (const { i, l } of skipped) out(`  layer ${i} ${l.type}: ${l.enabled === false ? 'disabled' : 'neutral at this time (skipped)'}`);
  out(`  ${"shown in the frame".padEnd(26)}${rgbStr(v.shown)}   ${look(v.shown)}`);
  out(`  ${"without any grade".padEnd(26)}${rgbStr(v.shownWithoutGrades)}   ${look(v.shownWithoutGrades)}`);
  if (suggestAt !== undefined) {
    const what = suggestAt >= grade0.length ? 'a new layer at the end of the stack' : `layer ${suggestAt}`;
    out(suggested ? `  suggested qualifier for ${what} (paste into the layer):\n  "qualifier": ${JSON.stringify(suggested)}` : `  no suggestion: the area has no pixels`);
    for (const n of notes) out(`  note: ${n}`);
  }
  err(`done in ${ms(Date.now() - t0)}`);
  return EXIT.OK;
}
