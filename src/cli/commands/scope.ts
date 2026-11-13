// `ave scope`: waveform / RGB parade / vectorscope / histogram of frames, as an image and as numbers
// (docs/color.md). The numbers are what an agent "looks at" while grading.
import path from 'node:path';
import { loadProject } from '../../server/project-loader.ts';
import { projectOrMedia } from '../../server/media-project.ts';
import { formatTime } from '../../core/time.ts';
import { SCOPE_KINDS, type ScopeKind } from '../../core/scopes.ts';
import { runJob, type FrameJob } from '../frame-job.ts';
import { outputNames } from './frame.ts';
import { EXIT, UsageError, err, ms, out, parse, parseFrames, printIssues, printJson, splitIssues } from '../util.ts';

export const usage =
  'ave scope <project.json> --time <t> [--time <t> …] [-o <scopes.png>] [--kind waveform,parade,vector,histogram]\n' +
  '                 [--region x,y,w,h | --clip <id>] [--grade off] [--json] [--no-daemon]';

/** The box of a clip at a frame (canvas px), from the layout of the render page. */
async function clipRegion(load: Awaited<ReturnType<typeof loadProject>>, frame: number, id: string, noDaemon: boolean): Promise<[number, number, number, number]> {
  const r = await runJob(load, { mode: 'layout', frames: [frame], scale: 1, format: 'png', hash: false }, { noDaemon });
  const items = r.result?.layout?.[frame] ?? [];
  const it = items.find((i) => i.id === id);
  if (!it) throw new UsageError(`clip "${id}" is not visible at frame ${frame}; visible: ${items.map((i) => i.id).join(', ') || 'none'}`);
  const b = it.bounds;
  return [Math.max(0, b.x), Math.max(0, b.y), b.w, b.h];
}

export async function scopeCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(
    argv,
    {
      time: { type: 'string', short: 't', multiple: true },
      out: { type: 'string', short: 'o' },
      kind: { type: 'string' },
      region: { type: 'string' },
      clip: { type: 'string' },
      grade: { type: 'string' },
      json: { type: 'boolean' },
      'no-daemon': { type: 'boolean' },
    },
    usage,
  );
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
  if (!values.time?.length) throw new UsageError(`give --time <t> (repeatable)\nusage: ${usage}`);
  if (values.region && values.clip) throw new UsageError('use --region or --clip, not both');
  if (values.grade && values.grade !== 'off' && values.grade !== 'on') throw new UsageError('--grade must be "on" (default) or "off" (the frame without color grades)');
  const kinds = (values.kind ? values.kind.split(',').map((s) => s.trim()) : [...SCOPE_KINDS]) as ScopeKind[];
  for (const k of kinds) if (!SCOPE_KINDS.includes(k)) throw new UsageError(`unknown scope "${k}"; choose from ${SCOPE_KINDS.join(', ')}`);
  let region: [number, number, number, number] | undefined;
  if (values.region) {
    const v = values.region.split(',').map(Number);
    if (v.length !== 4 || v.some((n) => !Number.isFinite(n)) || v[2] <= 0 || v[3] <= 0) throw new UsageError('--region must be x,y,w,h in canvas pixels');
    region = v as [number, number, number, number];
  }
  const t0 = Date.now();
  const src = await projectOrMedia(positionals[0]);
  const load = await loadProject(src.file);
  if (!load.ok || !load.project) {
    if (values.json) printJson({ ok: false, file: load.file, ...splitIssues(load.issues) });
    else {
      printIssues(load.issues);
      err('project is invalid; nothing rendered');
    }
    return EXIT.INVALID;
  }
  const p = load.project;
  const frames = parseFrames(values.time, p);
  const files = values.out ? outputNames(path.resolve(values.out), frames, p.fps) : [];
  const results: Array<{ frame: number; time: number; file?: string; region: number[]; summary: any }> = [];
  for (const [i, f] of frames.entries()) {
    const reg = values.clip ? await clipRegion(load, f, values.clip, !!values['no-daemon']) : region;
    const title = `${path.basename(src.media ? positionals[0] : p.file)}  frame ${f} @ ${formatTime(f / p.fps)}${reg ? `  region ${reg.map((v) => Math.round(v)).join(',')}` : ''}${values.grade === 'off' ? '  (grades off)' : ''}`;
    const job: FrameJob = {
      mode: 'call',
      frames: [f],
      scale: 1,
      format: 'png',
      hash: false,
      call: { fn: 'scope', arg: { frame: f, kinds, region: reg, gradeOff: values.grade === 'off', title }, files: files[i] ? { '': files[i] } : undefined },
    };
    if (!files[i]) (job.call!.arg as any).noImage = true;
    const r = await runJob(load, job, { noDaemon: values['no-daemon'] });
    if (r.invalid) {
      printIssues(r.invalid);
      return EXIT.INVALID;
    }
    if (r.daemonError) err(`warning: render daemon failed (${r.daemonError}); rendered in-process`);
    const v = r.result!.value as { region: number[]; summary: any };
    results.push({ frame: f, time: f / p.fps, file: files[i], region: v.region, summary: v.summary });
  }
  if (values.json) printJson({ ok: true, file: p.file, frames: results, elapsedMs: Date.now() - t0 });
  else {
    for (const r of results) {
      out(`frame ${r.frame} @ ${formatTime(r.time)}  region ${r.region.join(',')}  (${r.summary.pixels} px)${r.file ? `  → ${r.file}` : ''}`);
      for (const l of r.summary.text) out(`  ${l}`);
    }
    err(`done in ${ms(Date.now() - t0)}`);
  }
  return EXIT.OK;
}
