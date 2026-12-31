import fs from 'node:fs';
import path from 'node:path';
import { loadProject, type LoadResult } from '../../server/project-loader.ts';
import { isKeyframed } from '../../core/anim.ts';
import { JsonParseError, parseJsonc } from '../../core/jsonc.ts';
import { fmtSec } from '../../core/time.ts';
import type { RClip, RProject } from '../../core/types.ts';
import { allClips } from '../../core/resolve.ts';
import { applyVariantText, listVariants, VARIANT_CLI_OPTIONS, VariantError, type VariantInfo } from '../../core/variants.ts';
import { plainText } from '../../plugins/clip-types/text.ts';
import { EXIT, UsageError, err, out, parse, printIssues, printJson, splitIssues } from '../util.ts';

export const usage = 'ave info <project.json> [--variant <name>] [--set k=v] [--json]';

export { VARIANT_CLI_OPTIONS };

export interface VariantLoadOptions {
  variant?: string;
  set?: readonly string[] | Record<string, unknown>;
}

export interface VariantLoadResult extends LoadResult {
  variant?: string;
  variants: VariantInfo[];
}

/**
 * Load a project with optional `--variant <name>` and `--set k=v` constant overrides.
 * Shared helper so `info`, `validate`, and `render` can support variants cleanly without duplicating parsing.
 */
export async function loadProjectVariant(file: string, opts: VariantLoadOptions = {}): Promise<VariantLoadResult> {
  const abs = path.resolve(file);
  const variant = opts.variant?.trim() ? opts.variant.trim() : undefined;
  const hasSet = Array.isArray(opts.set)
    ? opts.set.length > 0
    : opts.set !== undefined && Object.keys(opts.set).length > 0;

  if (!fs.existsSync(abs)) {
    const load = await loadProject(file);
    return { ...load, variant, variants: [] };
  }

  const text = fs.readFileSync(abs, 'utf8');
  if (!variant && !hasSet) {
    let variants: VariantInfo[] = [];
    try {
      variants = listVariants(parseJsonc(text));
    } catch {
      /* let loadProject report the JSONC parse error */
    }
    const load = await loadProject(file);
    return { ...load, variants };
  }

  let appliedText: string;
  let variants: VariantInfo[] = [];
  try {
    const res = applyVariantText(text, variant, opts.set);
    appliedText = res.text;
    variants = res.availableVariants;
  } catch (e) {
    if (e instanceof JsonParseError) {
      return {
        ok: false,
        file: abs,
        variant,
        variants,
        issues: [{ severity: 'error', path: '', message: `${e.message}${e.snippet ? `\n${e.snippet}` : ''}` }],
      };
    }
    if (e instanceof VariantError) {
      return {
        ok: false,
        file: abs,
        variant,
        variants,
        issues: [{ severity: 'error', path: 'variants', message: e.message }],
      };
    }
    throw e;
  }
  const load = await loadProject(file, [], appliedText);
  return { ...load, variant, variants };
}

function animatedProps(c: RClip): string[] {
  const outp: string[] = [];
  const walk = (v: unknown, name: string) => {
    if (isKeyframed(v as any)) outp.push(name);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${name}[${i}]`));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, name ? `${name}.${k}` : k);
  };
  walk(c.props, '');
  return outp;
}

/** The list a clip lives in (its track, or its group's children). */
function siblings(p: RProject, c: RClip): RClip[] {
  if (c.parent) for (const { clip } of allClips(p)) if (clip.id === c.parent) return clip.children!;
  return p.tracks[c.trackIndex].clips;
}

function clipJson(p: RProject, c: RClip): any {
  const a = c.asset ? p.assets[c.asset] : undefined;
  const speed = c.props.speed ?? 1;
  const src = a
    ? {
        src: c.props.src,
        file: a.path,
        in: c.type === 'video' || c.type === 'audio' ? (c.props.in ?? 0) : undefined,
        out: c.type === 'video' || c.type === 'audio' ? (c.props.in ?? 0) + c.duration * speed : undefined,
        speed: speed !== 1 ? speed : undefined,
        mediaDuration: a.duration,
      }
    : undefined;
  return {
    id: c.id,
    type: c.type,
    label: c.label,
    start: c.start,
    end: c.end,
    duration: c.duration,
    startFrame: c.startFrame,
    endFrame: c.endFrame,
    ...(src ? { source: src } : {}),
    text: c.type === 'text' ? plainText(c.props.text) : undefined,
    group: c.parent,
    size: c.size ?? undefined,
    animIn: c.props.animIn?.type,
    animOut: c.props.animOut?.type,
    filters: c.props.filters?.map((f: any) => f.type),
    animated: animatedProps(c),
    transitionIn: c.transitionIn
      ? { type: c.transitionIn.type, start: c.transitionIn.startFrame / p.fps, end: c.transitionIn.endFrame / p.fps, startFrame: c.transitionIn.startFrame, endFrame: c.transitionIn.endFrame, from: siblings(p, c)[c.transitionIn.from].id }
      : undefined,
    ...(c.children ? { clips: c.children.map((ch) => clipJson(p, ch)) } : {}),
  };
}

export async function infoCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(
    argv,
    { json: { type: 'boolean' }, ...VARIANT_CLI_OPTIONS },
    usage,
  );
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
  const load = await loadProjectVariant(positionals[0], {
    variant: values.variant,
    set: values.set,
  });
  if (!load.ok || !load.project) {
    if (values.json) printJson({ ok: false, file: load.file, variant: load.variant ?? null, variants: load.variants, ...splitIssues(load.issues) });
    else {
      printIssues(load.issues);
      err('project is invalid; fix the errors above (see: ave validate)');
    }
    return EXIT.INVALID;
  }
  const p = load.project;
  const dir = path.dirname(p.file);
  if (values.json) {
    printJson({
      ok: true,
      file: p.file,
      ...(load.variant ? { variant: load.variant } : {}),
      ...(load.variants.length ? { variants: load.variants } : {}),
      canvas: { width: p.width, height: p.height, fps: p.fps, background: p.background },
      timing: p.timing ?? null,
      duration: p.duration,
      frames: p.frameCount,
      fonts: p.fonts.map((f) => ({ family: f.family, file: p.assets[f.asset].path, weight: f.weight, style: f.style })),
      tracks: p.tracks.map((t) => ({
        id: t.id,
        type: t.type,
        index: t.index,
        hidden: t.type === 'visual' ? t.hidden : undefined,
        muted: t.type === 'audio' ? t.muted : undefined,
        clips: t.clips.map((c) => clipJson(p, c)),
      })),
      warnings: splitIssues(load.issues).warnings,
    });
    return EXIT.OK;
  }
  out(`project  ${p.file}`);
  if (load.variant) out(`variant  ${load.variant}`);
  if (load.variants.length) out(`variants ${load.variants.map((v) => v.name).join(', ')}`);
  out(`canvas   ${p.width}x${p.height} @ ${p.fps} fps, background ${p.background}`);
  out(`duration ${fmtSec(p.duration)}s (${p.frameCount} frames, last frame ${p.frameCount - 1} = ${fmtSec((p.frameCount - 1) / p.fps)}s)`);
  for (const f of p.fonts) out(`font     "${f.family}" ${f.weight} ${f.style} <- ${path.relative(dir, p.assets[f.asset].path)}`);
  if (p.timing) {
    const t = p.timing;
    if (t.beats?.length) {
      const b = t.beats;
      const step = (i0: number, i1: number) => (b[Math.min(b.length - 1, i1)] - b[i0]) / (Math.min(b.length - 1, i1) - i0);
      const bpmAt = (i: number) => 60 / step(Math.max(0, Math.min(b.length - 2, i)), Math.max(0, Math.min(b.length - 2, i)) + 8);
      out(`beats    beat map: ${b.length} beats (beat 0 at ${fmtSec(b[0])}s, last at ${fmtSec(b[b.length - 1])}s), ${t.beatsPerBar} beats per bar; tempo ${bpmAt(0).toFixed(1)} → ${bpmAt(b.length - 9).toFixed(1)} bpm`);
    } else if (t.bpm) out(`beats    ${t.bpm} bpm = ${fmtSec(60 / t.bpm)}s per beat, ${t.beatsPerBar} beats per bar, beat 0 at ${fmtSec(t.beatOffset)}s`);
    for (const [k, v] of Object.entries(t.markers)) out(`marker   @${k} = ${fmtSec(v)}s (frame ${Math.round(v * p.fps)})`);
  }
  const pad = (s: string, n: number) => (s.length >= n ? s + ' ' : s + ' '.repeat(n - s.length));
  for (const t of p.tracks) {
    const flags = t.type === 'visual' ? (t.hidden ? ' HIDDEN' : '') : t.muted ? ' MUTED' : '';
    out(`\ntrack ${t.index} "${t.id}" (${t.type}${t.index === 0 && t.type === 'visual' ? ', bottom' : ''})${flags}`);
    if (!t.clips.length) out('  (empty)');
    const printClip = (c: RClip, depth: number) => {
      const j = clipJson(p, c);
      const ind = '  '.repeat(depth);
      let line = `  ${pad(ind + c.id, 16)}${pad(c.type, 9)}${pad(`${fmtSec(c.start)}–${fmtSec(c.end)}s`, 16)}${pad(`(${fmtSec(c.duration)}s)`, 10)}${pad(`f${c.startFrame}–${c.endFrame}`, 12)}`;
      if (j.source) {
        line += path.relative(dir, j.source.file).replace(/\\/g, '/');
        if (j.source.in !== undefined) line += ` [${fmtSec(j.source.in)}→${fmtSec(j.source.out!)}s${j.source.speed ? ` @${j.source.speed}x` : ''} of ${fmtSec(j.source.mediaDuration ?? 0)}s]`;
      }
      if (c.type === 'text') {
        const s = plainText(c.props.text).replace(/\n/g, '⏎');
        line += `"${s.length > 40 ? s.slice(0, 39) + '…' : s}"${Array.isArray(c.props.text) ? ` (${c.props.text.length} runs)` : ''}`;
      }
      if (c.children) line += `${c.children.length} clip(s)${c.props.sequence ? ', sequence' : ''}`;
      const exprs = (['start', 'end', 'duration'] as const).filter((k) => typeof c.props[k] === 'string').map((k) => `${k} "${c.props[k]}"`);
      if (exprs.length) line += `  ← ${exprs.join(', ')}`;
      if (c.label) line += `  (${c.label})`;
      out(line);
      const extra: string[] = [];
      if (j.animIn || j.animOut) extra.push(`anim ${j.animIn ?? '-'} / ${j.animOut ?? '-'}`);
      if (j.filters?.length) extra.push(`filters ${j.filters.join(',')}`);
      if (j.animated.length) extra.push(`keyframed ${j.animated.join(',')}`);
      if (c.props.fadeIn || c.props.fadeOut) extra.push(`fade ${c.props.fadeIn ?? 0}/${c.props.fadeOut ?? 0}s`);
      if (c.type === 'video' && c.props.muted) extra.push('muted');
      // the sound of a clip: its gain (a number: × and dB; keyframed: listed above) and the crossfade from the clip before it
      if (typeof c.props.volume === 'number' && c.props.volume !== 1) extra.push(`volume ${c.props.volume} (${c.props.volume > 0 ? (20 * Math.log10(c.props.volume)).toFixed(1) : '-inf'} dB)`);
      if (typeof c.props.crossfade === 'number') extra.push(`crossfade ${c.props.crossfade}s from the clip before (${fmtSec(c.start - c.props.crossfade / 2)}–${fmtSec(c.start + c.props.crossfade / 2)}s)`);
      if (extra.length) out(`  ${' '.repeat(16)}${ind}${extra.join(' · ')}`);
      if (j.transitionIn) {
        out(`  ${' '.repeat(16)}${ind}↳ transitionIn ${j.transitionIn.type} from "${j.transitionIn.from}" ${fmtSec(j.transitionIn.start)}–${fmtSec(j.transitionIn.end)}s (f${j.transitionIn.startFrame}–${j.transitionIn.endFrame})`);
      }
      for (const ch of c.children ?? []) printClip(ch, depth + 1);
    };
    for (const c of t.clips) printClip(c, 0);
  }
  const { warnings } = splitIssues(load.issues);
  if (warnings.length) {
    err('');
    printIssues(warnings);
  }
  return EXIT.OK;
}
