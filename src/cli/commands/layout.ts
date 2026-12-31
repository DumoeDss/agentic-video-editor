import fs from 'node:fs';
import path from 'node:path';
import { loadProject } from '../../server/project-loader.ts';
import { formatTime } from '../../core/time.ts';
import { allClips } from '../../core/resolve.ts';
import { parseJsonc } from '../../core/jsonc.ts';
import { pathToString } from '../../core/errors.ts';
import { checkBrief, loadBrief, type BriefCheckResult } from '../../core/brief-check.ts';
import { createOwnerResolver, type OwnerResolver, type ProvenanceOwner } from '../../core/reason-codes.ts';
import {
  checkLayout,
  checkWrapConsistency,
  enrichLayoutItems,
  isBackground,
  problems,
  quietReason,
  quietSummary,
  type LayoutItem,
  type LayoutWarning,
} from '../../core/layout-check.ts';
import { cacheSubdir } from '../../server/paths.ts';
import { runJob } from '../frame-job.ts';
import { htmlTextAreas, lyricAreas, readRgba, readability, readabilitySkips, textClipAreas, textlessProject, type ReadabilityNote, type ReadabilitySkip } from '../readability.ts';
import { EXIT, UsageError, err, out, parse, parseFrames, printIssues, printJson, splitIssues } from '../util.ts';

export const usage = 'ave layout <project.json> --time <t> [--time <t> ...] | --every <sec>  [--all] [--no-contrast] [--no-lyric-contrast] [--brief <brief.md|brief.json>] [--json]\n' +
  '  readability: text clips, the texts inside HTML clips (title components too) and lyric motion layers; --no-lyric-contrast leaves the lyric layers out\n' +
  '  only problems are listed; overlaps with scrims (full-width/height fills), pictures enlarged past both edges and clips\n' +
  '  marked "decorative": true are counted on one line (--all lists them and every background box)';

const n = (v: number) => String(Math.round(v));
const rect = (r: { x: number; y: number; w: number; h: number }) => `${n(r.x)},${n(r.y)} ${n(r.w)}×${n(r.h)}`;

/** Extract clip style names from the raw project JSON so wrapOutlier groups clips by track + style. */
function rawClipStyles(raw: unknown): Map<string, string> {
  const styles = new Map<string, string>();
  if (!raw || typeof raw !== 'object') return styles;
  const walk = (clips: unknown, at: Array<string | number>) => {
    if (!Array.isArray(clips)) return;
    clips.forEach((c, i) => {
      if (!c || typeof c !== 'object') return;
      const obj = c as Record<string, unknown>;
      const p = [...at, i];
      if (obj.style !== undefined) {
        const key = Array.isArray(obj.style) ? obj.style.map(String).join('+') : String(obj.style);
        styles.set(pathToString(p), key);
        if (typeof obj.id === 'string') styles.set(obj.id, key);
      }
      if (Array.isArray(obj.clips)) walk(obj.clips, [...p, 'clips']);
    });
  };
  const tracks = (raw as Record<string, unknown>).tracks;
  if (Array.isArray(tracks)) {
    tracks.forEach((t, ti) => {
      if (t && typeof t === 'object') walk((t as Record<string, unknown>).clips, ['tracks', ti, 'clips']);
    });
  }
  return styles;
}

/** Resolve provenance owner for a layout finding on a clip, checking the most relevant field first. */
function ownerForClip(
  resolver: OwnerResolver | undefined,
  clipPathById: ReadonlyMap<string, Array<string | number>>,
  clipId: string,
  field?: string,
): ProvenanceOwner | undefined {
  if (!resolver) return undefined;
  const base = clipPathById.get(clipId);
  if (!base) return undefined;
  if (field) {
    const fieldOwner = resolver.ownerOf([...base, field]);
    if (fieldOwner && (fieldOwner.kind === 'style' || fieldOwner.kind === 'constant')) return fieldOwner;
  }
  return resolver.ownerOf(base);
}

function fieldForWarningKind(kind: LayoutWarning['kind']): string | undefined {
  if (kind === 'tooSmall') return 'fontSize';
  if (kind === 'tooBrief') return 'duration';
  if (kind === 'wrapOutlier') return 'maxWidth';
  if (kind === 'outside' || kind === 'overlap') return 'position';
  return undefined;
}

export async function layoutCmd(argv: string[]): Promise<number> {
  // a command that draws fetches the open fonts a project asks for and this machine lacks (docs/fonts.md)
  (await import('../../server/font-store.ts')).allowFontFetch();
  const { values, positionals } = parse(
    argv,
    {
      time: { type: 'string', short: 't', multiple: true },
      every: { type: 'string' },
      all: { type: 'boolean' },
      'no-contrast': { type: 'boolean' },
      'no-lyric-contrast': { type: 'boolean' },
      brief: { type: 'string' },
      json: { type: 'boolean' },
      'no-daemon': { type: 'boolean' },
    },
    usage,
  );
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
  if (!values.time?.length && !values.every) throw new UsageError(`give --time <t> (repeatable, or comma separated) or --every <sec>\nusage: ${usage}`);
  if (values.time?.length && values.every) throw new UsageError('use either --time or --every');
  let briefSpec: ReturnType<typeof loadBrief> | undefined;
  if (values.brief) {
    try {
      briefSpec = loadBrief(values.brief);
    } catch (e) {
      throw new UsageError((e as Error).message);
    }
  }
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

  // Build provenance owner resolver and clip style map from raw project source
  let ownerResolver: OwnerResolver | undefined;
  let clipStyles = new Map<string, string>();
  if (fs.existsSync(load.file)) {
    try {
      const rawText = fs.readFileSync(load.file, 'utf8');
      ownerResolver = createOwnerResolver(rawText);
      clipStyles = rawClipStyles(parseJsonc(rawText));
    } catch {
      /* ignore raw read errors */
    }
  }
  const clipPathById = new Map<string, Array<string | number>>();
  for (const { clip } of allClips(p)) if (!clipPathById.has(clip.id)) clipPathById.set(clip.id, clip.jsonPath);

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
  type EnrichedReadabilityNote = ReadabilityNote & { code?: 'LAYOUT_LOW_CONTRAST'; owner?: ProvenanceOwner };
  const attachOwner = (w: LayoutWarning): LayoutWarning => {
    const owner = w.ids[0] ? ownerForClip(ownerResolver, clipPathById, w.ids[0], fieldForWarningKind(w.kind)) : undefined;
    return owner ? { ...w, owner } : w;
  };
  const result = frames.map((f) => {
    const items: LayoutItem[] = enrichLayoutItems(layout[f] ?? [], p, clipStyles);
    const all = checkLayout(items, p.width, p.height).map(attachOwner);
    return {
      frame: f,
      time: f / p.fps,
      items,
      warnings: problems(all),
      folded: all.filter((w) => w.quiet),
      readability: [] as EnrichedReadabilityNote[],
      readabilitySkipped: [] as ReadabilitySkip[],
    };
  });

  // Cross-frame wrap consistency check (subtitles/captions typically appear on different frames)
  const crossWrap = checkWrapConsistency(result.flatMap((fr) => fr.items)).map(attachOwner);
  for (const w of crossWrap) {
    const targetId = w.ids[0];
    const already = result.some((fr) => fr.warnings.some((x) => x.kind === 'wrapOutlier' && x.ids[0] === targetId));
    if (already) continue;
    const firstFrame = result.find((fr) => fr.items.some((it) => it.id === targetId && !it.group));
    if (firstFrame) firstFrame.warnings.push(w);
  }

  const foldedAll: LayoutWarning[] = result.flatMap((fr) => fr.folded);
  const foldLine = (ws: LayoutWarning[]) => `${ws.length} more finding(s) folded, not problems: ${quietSummary(ws)}${values.all ? '' : ' (--all lists them)'}`;
  const lineOf = (w: LayoutWarning) => `${w.kind}: ${w.message}${w.quiet ? ` [${w.quiet}]` : ''}`;

  // readability: the frames with text, rendered as they are and without their texts (src/cli/readability.ts)
  const lyricOn = !values['no-lyric-contrast'];
  const judged = new Set<string>();
  const skipKey = (s: ReadabilitySkip) => `${s.source}|${s.id}|${s.text ?? ''}`;
  const skipName = (s: ReadabilitySkip) => (s.text !== undefined ? `"${s.text.length > 24 ? s.text.slice(0, 24) + '…' : s.text}" in "${s.id}"` : `"${s.id}"`);
  const skipWhy = (s: ReadabilitySkip) => (s.why === 'entering' && s.until !== undefined ? `entering, fully shown at ${+s.until.toFixed(2)} s` : s.why);
  const shows = (i: LayoutItem) => i.opacity >= 0.6 && !i.transition && !i.decorative;
  type FrameResult = (typeof result)[number] & { added?: string };
  /** Readability of these frames: rendered as they are and without their texts, every text judged or named as skipped. */
  const judgeFrames = async (frs: FrameResult[]): Promise<void> => {
    const withText = frs.filter((fr) => fr.items.some((i) => (i.type === 'text' && i.ink && i.opacity >= 0.6) || (i.type === 'html' && shows(i)) || (lyricOn && i.type === 'lyricMotion' && shows(i))));
    if (!withText.length) return;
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
      const ra = await runJob(load, { mode: 'frames', frames: withText.map((fr) => fr.frame), files: fs1, scale, format: 'png', hash: false }, { noDaemon: values['no-daemon'] });
      const behindLoad = await loadProject(behindFile);
      const rb = behindLoad.project
        ? await runJob(behindLoad, { mode: 'frames', frames: withText.map((fr) => fr.frame), files: fs2, scale, format: 'png', hash: false, hideText: true }, { noDaemon: values['no-daemon'] })
        : null;
      if (!ra.invalid && rb && !rb.invalid) {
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
          fr.readability = readability(areas, readRgba(fs1[i]), readRgba(fs2[i]), p.height, scale, fr.frame, p.fps).map((note) => {
            const owner = ownerForClip(ownerResolver, clipPathById, note.id, 'color');
            return { ...note, code: 'LAYOUT_LOW_CONTRAST' as const, ...(owner ? { owner } : {}) };
          });
          for (const area of areas) judged.add(`${area.source}|${area.id}|${/^text "(.*)" in HTML clip/.exec(area.label)?.[1] ?? ''}`);
          // on screen but not judged now: entering or leaving, fading, in a transition (another frame shows them fully)
          fr.readabilitySkipped = readabilitySkips(fr.items, htmlRuns[fr.frame] ?? [], lyricOn);
        });
      } else err('note: the readability check could not render the frames; run with --no-contrast to skip it');
    } finally {
      fs.rmSync(behindFile, { force: true });
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  if (!values['no-contrast']) {
    await judgeFrames(result);
    // sampling: a text the sampled frames only caught while it entered is judged at the frame it is fully shown
    if (values.every) {
      const want = new Map<number, string[]>();
      for (const fr of result)
        for (const sk of fr.readabilitySkipped) {
          if (sk.why !== 'entering' || sk.until === undefined || judged.has(skipKey(sk))) continue;
          const at = Math.min(p.frameCount - 1, Math.ceil(sk.until * p.fps - 1e-6));
          if (result.some((x) => x.frame === at)) continue;
          want.set(at, [...new Set([...(want.get(at) ?? []), skipName(sk)])]);
        }
      if (want.size) {
        const extra = [...want.keys()].sort((x, y) => x - y);
        const lr = await runJob(load, { mode: 'layout', frames: extra, scale: 1, format: 'png', hash: false }, { noDaemon: values['no-daemon'] });
        if (!lr.invalid && lr.result?.layout) {
          const added: FrameResult[] = extra.map((fx) => {
            const items: LayoutItem[] = enrichLayoutItems(lr.result!.layout![fx] ?? [], p, clipStyles);
            // only readability is asked of these frames: their boxes were not sampled
            return { frame: fx, time: fx / p.fps, items, warnings: [] as LayoutWarning[], folded: [] as LayoutWarning[], readability: [] as EnrichedReadabilityNote[], readabilitySkipped: [] as ReadabilitySkip[], added: `added where ${want.get(fx)!.join(', ')} ${want.get(fx)!.length > 1 ? 'are' : 'is'} fully shown` };
          });
          await judgeFrames(added);
          result.push(...added);
          result.sort((x, y) => x.frame - y.frame);
        }
      }
    }
  }

  let briefResult: BriefCheckResult | undefined;
  if (briefSpec) {
    briefResult = checkBrief(p, briefSpec, { layoutFrames: result });
  }
  const ok = !briefResult || briefResult.ok;

  if (values.json) {
    printJson({
      ok,
      file: p.file,
      canvas: { width: p.width, height: p.height },
      frames: result,
      ...(briefResult ? { brief: briefResult } : {}),
    });
    return ok ? EXIT.OK : EXIT.INVALID;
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
    const problemsCount = [...first.values()].filter((e) => e.problem).length;
    const sec = (t: number) => `${+t.toFixed(2)}`;
    for (const fr of result) {
      const here = [...first.values()].filter((e) => e.frame === fr.frame);
      if (!here.length) continue;
      out(`frame ${fr.frame} @ ${formatTime(fr.time)}${(fr as any).added ? ` (${(fr as any).added})` : ''}`);
      for (const e of here)
        out(`  ${e.line}${e.later.length ? ` — again at ${e.later.slice(0, 6).map(sec).join(', ')}${e.later.length > 6 ? ` +${e.later.length - 6} more` : ''} s` : ''}`);
    }
    const sampled = result.filter((fr) => !(fr as any).added);
    const addedN = result.length - sampled.length;
    const texts = sampled.filter((fr) => fr.items.some((i) => i.type === 'text' || i.type === 'html' || (lyricOn && i.type === 'lyricMotion'))).length;
    out(
      `${sampled.length} frames every ${values.every}s (${texts} with text${values['no-contrast'] ? '' : ', checked for readability'}${addedN ? `; ${addedN} frame(s) added where a text sampled only while entering is fully shown` : ''}): ` +
        (problemsCount ? `${problemsCount} problem(s) above (each listed once, at the first sampled frame it shows); ave layout --time <t> lists every box of a frame` : 'no overlaps, nothing off-canvas, texts readable'),
    );
    if (foldedAll.length) out(`  ${foldLine(foldedAll)}`);
    // texts the sampled frames caught entering, leaving, fading or in a transition: judged at other frames, or named
    const skipped = new Map<string, ReadabilitySkip>();
    for (const fr of result) if (!(fr as any).added) for (const s of fr.readabilitySkipped) if (!skipped.has(skipKey(s))) skipped.set(skipKey(s), s);
    if (skipped.size) {
      const never = [...skipped.entries()].filter(([k]) => !judged.has(k)).map(([, s]) => s);
      out(
        `  readability: ${skipped.size} text(s) were entering, leaving, fading or in a transition at some sampled frames (not judged there)` +
          (never.length ? `; never fully shown at a sampled frame: ${never.map((s) => `${skipName(s)} (${skipWhy(s)})`).join(', ')} — check with --time` : '; all judged at other frames'),
      );
    }
    if (briefResult) {
      out(`brief: ${briefResult.passed}/${briefResult.items.length} passed`);
      for (const item of briefResult.items) if (!item.ok) err(`  brief [${item.code}]: ${item.message}`);
    }
    return ok ? EXIT.OK : EXIT.INVALID;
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
    if (fr.readabilitySkipped.length)
      out(`  readability not judged at this frame: ${fr.readabilitySkipped.map((s) => `${skipName(s)} (${skipWhy(s)}${s.why === 'entering' && s.until !== undefined ? ` — ave layout --time ${+s.until.toFixed(2)} checks it` : ''})`).join(', ')}`);
    if (fr.folded.length) {
      out(`  ${foldLine(fr.folded)}`);
      if (values.all) for (const w of fr.folded) out(`    ${lineOf(w)}`);
    }
    out('');
  }
  if (briefResult) {
    out(`brief: ${briefResult.passed}/${briefResult.items.length} passed`);
    for (const item of briefResult.items) if (!item.ok) err(`  brief [${item.code}]: ${item.message}`);
  }
  return ok ? EXIT.OK : EXIT.INVALID;
}
