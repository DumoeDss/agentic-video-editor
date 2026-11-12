import { loadProject } from '../../server/project-loader.ts';
import { formatTime } from '../../core/time.ts';
import { checkLayout, isBackground, type LayoutItem } from '../../core/layout-check.ts';
import { runJob } from '../frame-job.ts';
import { EXIT, UsageError, err, out, parse, parseFrames, printIssues, printJson, splitIssues } from '../util.ts';

export const usage = 'ave layout <project.json> --time <t> [--time <t> ...] [--all] [--json]';

const n = (v: number) => String(Math.round(v));
const rect = (r: { x: number; y: number; w: number; h: number }) => `${n(r.x)},${n(r.y)} ${n(r.w)}×${n(r.h)}`;

export async function layoutCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(
    argv,
    { time: { type: 'string', short: 't', multiple: true }, all: { type: 'boolean' }, json: { type: 'boolean' }, 'no-daemon': { type: 'boolean' } },
    usage,
  );
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
  if (!values.time?.length) throw new UsageError(`give --time <t> (repeatable, or comma separated)\nusage: ${usage}`);
  const load = await loadProject(positionals[0]);
  if (!load.ok || !load.project) {
    if (values.json) printJson({ ok: false, file: load.file, ...splitIssues(load.issues) });
    else {
      printIssues(load.issues);
      err('project is invalid; fix the errors above (see: ave validate)');
    }
    return EXIT.INVALID;
  }
  const p = load.project;
  const frames = parseFrames(values.time, p);
  const r = await runJob(load, { mode: 'layout', frames, scale: 1, format: 'png', hash: false }, { noDaemon: values['no-daemon'] });
  if (r.invalid) {
    printIssues(r.invalid);
    return EXIT.INVALID;
  }
  for (const e of r.pageErrors) err(`warning: ${e}`);
  const layout = r.result!.layout!;
  const result = frames.map((f) => {
    const items: LayoutItem[] = layout[f] ?? [];
    return { frame: f, time: f / p.fps, items, warnings: checkLayout(items, p.width, p.height) };
  });
  if (values.json) {
    printJson({ ok: true, file: p.file, canvas: { width: p.width, height: p.height }, frames: result });
    return EXIT.OK;
  }
  for (const fr of result) {
    out(`frame ${fr.frame} @ ${formatTime(fr.time)} — ${fr.items.filter((i) => !i.group).length} visible clip(s), canvas ${p.width}×${p.height}`);
    out(`  ${'id'.padEnd(18)}${'type'.padEnd(9)}${'track'.padEnd(10)}${'box x,y w×h'.padEnd(24)}${'text ink x,y w×h'.padEnd(24)}opacity`);
    for (const it of fr.items) {
      const bg = isBackground(it, p.width, p.height);
      if (bg && !values.all && !it.group) {
        out(`  ${it.id.padEnd(18)}${it.type.padEnd(9)}${it.track.padEnd(10)}(full-canvas background)`);
        continue;
      }
      const indent = '  '.repeat(it.groups.length);
      const id = (indent + it.id).padEnd(18);
      const extra: string[] = [];
      if (it.transition) extra.push(`${it.transition.role} ${it.transition.type} ${Math.round(it.transition.progress * 100)}%`);
      if (it.text) extra.push(`"${it.text.replace(/\n/g, '⏎').slice(0, 30)}"`);
      const o = it.opacity < 1 ? it.opacity.toFixed(2) : '1';
      out(`  ${id}${it.type.padEnd(9)}${it.track.padEnd(10)}${rect(it.bounds).padEnd(24)}${(it.ink ? rect(it.ink) : '').padEnd(24)}${o.padEnd(6)} ${extra.join('  ')}`);
    }
    if (fr.warnings.length) {
      out('  warnings:');
      for (const w of fr.warnings) out(`    ${w.kind}: ${w.message}`);
    } else out('  no overlaps, nothing off-canvas');
    out('');
  }
  return EXIT.OK;
}
