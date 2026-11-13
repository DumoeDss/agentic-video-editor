import fs from 'node:fs';
import path from 'node:path';
import { loadProject } from '../../server/project-loader.ts';
import { formatTime } from '../../core/time.ts';
import { allClips } from '../../core/resolve.ts';
import { checkLayout, isBackground, problems, quietReason, quietSummary, type LayoutItem, type LayoutWarning } from '../../core/layout-check.ts';
import { cacheSubdir } from '../../server/paths.ts';
import { runJob } from '../frame-job.ts';
import { htmlTextAreas, lyricAreas, readRgba, readability, textClipAreas, textlessProject, type ReadabilityNote } from '../readability.ts';
import { EXIT, UsageError, err, out, parse, parseFrames, printIssues, printJson, splitIssues } from '../util.ts';

export const usage = 'ave layout <project.json> --time <t> [--time <t> ...] | --every <sec>  [--all] [--no-contrast] [--no-lyric-contrast] [--json]\n' +
  '  readability: text clips, the texts inside HTML clips (title components too) and lyric motion layers; --no-lyric-contrast leaves the lyric layers out\n' +
  '  only problems are listed; overlaps with scrims (full-width/height fills), pictures enlarged past both edges and clips\n' +
  '  marked "decorative": true are counted on one line (--all lists them and every background box)';

const n = (v: number) => String(Math.round(v));
const rect = (r: { x: number; y: number; w: number; h: number }) => `${n(r.x)},${n(r.y)} ${n(r.w)}×${n(r.h)}`;

export async function layoutCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(
    argv,
    {
      time: { type: 'string', short: 't', multiple: true },
      every: { type: 'string' },
      all: { type: 'boolean' },
      'no-contrast': { type: 'boolean' },
      'no-lyric-contrast': { type: 'boolean' },
      json: { type: 'boolean' },
      'no-daemon': { type: 'boolean' },
    },
    usage,
  );
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
  if (!values.time?.length && !values.every) throw new UsageError(`give --time <t> (repeatable, or comma separated) or --every <sec>\nusage: ${usage}`);
  if (values.time?.length && values.every) throw new UsageError('use either --time or --every');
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
  let frames: number[];
  if (values.every) {
    const step = parseFloat(values.every);
    if (!(step > 0)) throw new UsageError('--every expects seconds > 0');
    frames = [];
    for (let t = 0; Math.round(t * p.fps) < p.frameCount; t += step) frames.push(Math.round(t * p.fps));
  } else frames = parseFrames(values.time!, p);
  const r = await runJob(load, { mode: 'layout', frames, scale: 1, format: 'png', hash: false }, { noDaemon: values['no-daemon'] });
  if (r.invalid) {
    printIssues(r.invalid);
    return EXIT.INVALID;
  }
  for (const e of r.pageErrors) err(`warning: ${e}`);
  const layout = r.result!.layout!;
  const result = frames.map((f) => {
    const items: LayoutItem[] = layout[f] ?? [];
    const all = checkLayout(items, p.width, p.height);
    return { frame: f, time: f / p.fps, items, warnings: problems(all), folded: all.filter((w) => w.quiet), readability: [] as ReadabilityNote[] };
  });
  const foldedAll: LayoutWarning[] = result.flatMap((fr) => fr.folded);
  const foldLine = (ws: LayoutWarning[]) => `${ws.length} more finding(s) folded, not problems: ${quietSummary(ws)}${values.all ? '' : ' (--all lists them)'}`;
  const lineOf = (w: LayoutWarning) => `${w.kind}: ${w.message}${w.quiet ? ` [${w.quiet}]` : ''}`;

  // readability: the frames with text, rendered as they are and without their texts (src/cli/readability.ts)
  const lyricOn = !values['no-lyric-contrast'];
  const shows = (i: LayoutItem) => i.opacity >= 0.6 && !i.transition && !i.decorative;
  const withText = result.filter((fr) => fr.items.some((i) => (i.type === 'text' && i.ink && i.opacity >= 0.6) || (i.type === 'html' && shows(i)) || (lyricOn && i.type === 'lyricMotion' && shows(i))));
  if (!values['no-contrast'] && withText.length) {
    const scale = Math.min(1, 960 / p.width);
    const dir = path.join(cacheSubdir('readability'), `${process.pid}-${Date.now().toString(36)}`);
    fs.mkdirSync(dir, { recursive: true });
    const fs1 = withText.map((fr) => path.join(dir, `f${fr.frame}.png`));
    const fs2 = withText.map((fr) => path.join(dir, `f${fr.frame}-behind.png`));
    const behindFile = textlessProject(load.file, dir);
    try {
      // the texts inside HTML clips: boxes and colors from their documents at those frames
      const htmlFrames = withText.filter((fr) => fr.items.some((i) => i.type === 'html' && shows(i))).map((fr) => fr.frame);
      let htmlRuns: Record<string, Array<{ path: string; runs: any[] }>> = {};
      if (htmlFrames.length) {
        const h = await runJob(load, { mode: 'call', frames: htmlFrames, scale: 1, format: 'png', hash: false, call: { fn: 'htmlTexts', arg: { frames: htmlFrames } } }, { noDaemon: values['no-daemon'] });
        if (!h.invalid && h.result?.value) htmlRuns = h.result.value as typeof htmlRuns;
      }
      const a = await runJob(load, { mode: 'frames', frames: withText.map((fr) => fr.frame), files: fs1, scale, format: 'png', hash: false }, { noDaemon: values['no-daemon'] });
      const behindLoad = await loadProject(behindFile);
      const b = behindLoad.project
        ? await runJob(behindLoad, { mode: 'frames', frames: withText.map((fr) => fr.frame), files: fs2, scale, format: 'png', hash: false, hideText: true }, { noDaemon: values['no-daemon'] })
        : null;
      if (!a.invalid && b && !b.invalid) {
        const colors = new Map<string, string | undefined>();
        const fullLyric = new Set<string>();
        for (const { clip } of allClips(p)) {
          if (clip.type === 'text') colors.set(clip.id, typeof clip.props.color === 'string' ? clip.props.color : undefined);
          if (clip.type === 'lyricMotion' && clip.props.mode === 'full') fullLyric.add(clip.id);
        }
        withText.forEach((fr, i) => {
          const areas = [
            ...textClipAreas(fr.items, (id) => colors.get(id)),
            ...htmlTextAreas(fr.items, htmlRuns[fr.frame] ?? []),
            ...(lyricOn ? lyricAreas(fr.items, p.width, p.height, (id) => fullLyric.has(id)) : []),
          ];
          fr.readability = readability(areas, readRgba(fs1[i]), readRgba(fs2[i]), p.height, scale, fr.frame, p.fps);
        });
      } else err('note: the readability check could not render the frames; run with --no-contrast to skip it');
    } finally {
      fs.rmSync(behindFile, { force: true });
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  if (values.json) {
    printJson({ ok: true, file: p.file, canvas: { width: p.width, height: p.height }, frames: result });
    return EXIT.OK;
  }
  if (values.every) {
    // sampling the film: only what needs attention, one line per problem — the same problem (kind and
    // clips; a readability note: the same text) at later sampled frames is listed once, with those times
    const first = new Map<string, { frame: number; line: string; later: number[]; problem: boolean }>();
    for (const fr of result) {
      const found: Array<[string, string, boolean]> = [
        ...fr.warnings.map((w): [string, string, boolean] => [`${w.kind}|${w.ids.join('/')}`, lineOf(w), true]),
        ...fr.readability.map((n): [string, string, boolean] => [`readability|${n.source}|${n.id}|${n.text ?? ''}`, `readability: ${n.message}`, true]),
        ...(values.all ? fr.folded.map((w): [string, string, boolean] => [`folded|${w.kind}|${w.ids.join('/')}`, lineOf(w), false]) : []),
      ];
      for (const [key, line, problem] of found) {
        const e = first.get(key);
        if (e) e.later.push(fr.time);
        else first.set(key, { frame: fr.frame, line, later: [], problem });
      }
    }
    const problems = [...first.values()].filter((e) => e.problem).length;
    const sec = (t: number) => `${+t.toFixed(2)}`;
    for (const fr of result) {
      const here = [...first.values()].filter((e) => e.frame === fr.frame);
      if (!here.length) continue;
      out(`frame ${fr.frame} @ ${formatTime(fr.time)}`);
      for (const e of here)
        out(`  ${e.line}${e.later.length ? ` — again at ${e.later.slice(0, 6).map(sec).join(', ')}${e.later.length > 6 ? ` +${e.later.length - 6} more` : ''} s` : ''}`);
    }
    const texts = result.filter((fr) => fr.items.some((i) => i.type === 'text' || i.type === 'html' || (lyricOn && i.type === 'lyricMotion'))).length;
    out(
      `${result.length} frames every ${values.every}s (${texts} with text${values['no-contrast'] ? '' : ', checked for readability'}): ` +
        (problems ? `${problems} problem(s) above (each listed once, at the first sampled frame it shows); ave layout --time <t> lists every box of a frame` : 'no overlaps, nothing off-canvas, texts readable'),
    );
    if (foldedAll.length) out(`  ${foldLine(foldedAll)}`);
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
      const quiet = it.group ? (it.decorative ? 'decorative' : undefined) : bg ? 'background' : quietReason(it, p.width, p.height);
      if (quiet) extra.push(`(${quiet})`);
      const o = it.opacity < 1 ? it.opacity.toFixed(2) : '1';
      out(`  ${id}${it.type.padEnd(9)}${it.track.padEnd(10)}${rect(it.bounds).padEnd(24)}${(it.ink ? rect(it.ink) : '').padEnd(24)}${o.padEnd(6)} ${extra.join('  ')}`);
    }
    if (fr.warnings.length || fr.readability.length) {
      out('  warnings:');
      for (const w of fr.warnings) out(`    ${lineOf(w)}`);
      for (const w of fr.readability) out(`    readability: ${w.message}`);
    } else out(`  no overlaps, nothing off-canvas${fr.items.some((i) => i.type === 'text') && !values['no-contrast'] ? ', texts readable' : ''}`);
    if (fr.folded.length) {
      out(`  ${foldLine(fr.folded)}`);
      if (values.all) for (const w of fr.folded) out(`    ${lineOf(w)}`);
    }
    out('');
  }
  return EXIT.OK;
}
