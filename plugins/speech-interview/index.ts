// First-party optional reference plugin: speech-interview (口播/采访增强).
// Standard AVE external plugin implementing deterministic transcript import,
// pause/filler/retake analysis, caption generation, and J/L-cut timing plans.
// 100% clean-room MIT implementation.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import type { AveExternalPlugin, PluginCommandContext, PluginCommandResult } from '../../src/core/ext-plugins.ts';
import { parseJsonc } from '../../src/core/jsonc.ts';
import { insertItem, replaceValue, setValue, valueAt } from '../../src/core/jsonc-edit.ts';
import {
  applyCutsToTrackClips,
  buildCaptionClips,
  buildJLCuts,
  detectFillers,
  detectPauses,
  detectRetakes,
  type EditableTrackClip,
  type JLInputClip,
} from './analyzers.ts';
import { parseTranscript, type Transcript } from './transcript.ts';

function parseActionArgs<O extends NonNullable<ParseArgsConfig['options']>>(argv: string[], options: O) {
  return parseArgs({ args: argv, options, allowPositionals: true as const, strict: true as const });
}

function numOpt(v: string | undefined, name: string, fallback: number): number {
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${name} expects a finite number, got "${v}"`);
  return n;
}

function loadTranscriptFile(fileArg: string | undefined, formatArg: string | undefined, cwd: string): { file: string; transcript: Transcript } {
  if (!fileArg) throw new Error('expected a transcript file path (.srt, .vtt, or .json)');
  const abs = path.resolve(cwd, fileArg);
  if (!fs.existsSync(abs)) throw new Error(`transcript file not found: ${abs}`);
  const fmt = (formatArg ?? 'auto') as 'srt' | 'vtt' | 'json' | 'auto';
  if (!['srt', 'vtt', 'json', 'auto'].includes(fmt)) {
    throw new Error(`--format must be srt, vtt, json, or auto (got "${formatArg}")`);
  }
  const content = fs.readFileSync(abs, 'utf8');
  return { file: abs, transcript: parseTranscript(content, fmt, abs) };
}

function readProjectFile(projectArg: string, cwd: string): { file: string; src: string; data: any } {
  const abs = path.resolve(cwd, projectArg);
  if (!fs.existsSync(abs)) throw new Error(`project file not found: ${abs}`);
  const src = fs.readFileSync(abs, 'utf8');
  const data = parseJsonc(src);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`project file is not a JSON object: ${abs}`);
  }
  return { file: abs, src, data };
}

function findTrackIndex(data: any, trackId: string | undefined, preferType: 'visual' | 'audio' = 'visual'): number {
  const tracks = Array.isArray(data?.tracks) ? data.tracks : [];
  if (trackId) {
    const idx = tracks.findIndex((t: any) => t?.id === trackId);
    if (idx < 0) throw new Error(`track "${trackId}" not found in project (tracks: ${tracks.map((t: any) => t?.id).join(', ') || 'none'})`);
    return idx;
  }
  const idx = tracks.findIndex((t: any) => t?.type === preferType);
  if (idx < 0) throw new Error(`no ${preferType} track found in project`);
  return idx;
}

function emitOutput(ctx: PluginCommandContext, json: boolean, payload: unknown, humanLines: string[]): PluginCommandResult {
  if (json) ctx.out(JSON.stringify(payload, null, 2));
  else for (const line of humanLines) ctx.out(line);
  return { exitCode: 0, data: payload };
}

function ensureWriteTarget(write: boolean, dryRun: boolean, projectArg: string | undefined): boolean {
  if (write && dryRun) return false;
  if (write && !projectArg) throw new Error('--write requires --project <project.json>');
  return write && !dryRun;
}

function writeMarkersToProject(projectFile: string, src: string, markers: Record<string, number>): string {
  const old = (valueAt(src, ['markers']) ?? {}) as Record<string, unknown>;
  const base = old && typeof old === 'object' && !Array.isArray(old) ? old : {};
  const next = setValue(src, ['markers'], { ...base, ...markers });
  fs.writeFileSync(projectFile, next, 'utf8');
  return next;
}

// ------------------------------------------------------------------ 1. import-transcript

async function cmdImportTranscript(args: string[], ctx: PluginCommandContext): Promise<PluginCommandResult> {
  const { values, positionals } = parseActionArgs(args, {
    format: { type: 'string' },
    o: { type: 'string', short: 'o' },
    out: { type: 'string' },
    project: { type: 'string' },
    prefix: { type: 'string' },
    write: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    json: { type: 'boolean' },
  });
  const dryRun = Boolean(values['dry-run']);
  const doWrite = Boolean(values.write) && !dryRun;
  const json = Boolean(values.json);
  const { file, transcript } = loadTranscriptFile(positionals[0], values.format as string | undefined, ctx.cwd);
  const outArg = (values.out ?? values.o) as string | undefined;

  let writtenJsonFile: string | null = null;
  if (outArg && !dryRun) {
    writtenJsonFile = path.resolve(ctx.cwd, outArg);
    fs.mkdirSync(path.dirname(writtenJsonFile), { recursive: true });
    fs.writeFileSync(writtenJsonFile, JSON.stringify(transcript, null, 2) + '\n', 'utf8');
  }

  let markersWritten = 0;
  let writtenProject: string | null = null;
  if (doWrite && values.project) {
    const prefix = (values.prefix as string | undefined) ?? 'seg';
    if (!/^[A-Za-z_][\w-]*$/.test(prefix)) throw new Error('--prefix must start with a letter/_ and use only letters, digits, _, -');
    const proj = readProjectFile(values.project as string, ctx.cwd);
    const markers: Record<string, number> = {};
    transcript.segments.forEach((seg, i) => {
      markers[`${prefix}${i + 1}`] = seg.start;
    });
    writeMarkersToProject(proj.file, proj.src, markers);
    markersWritten = Object.keys(markers).length;
    writtenProject = proj.file;
  }

  const payload = {
    ok: true,
    action: 'import-transcript',
    dryRun,
    written: Boolean(writtenJsonFile || writtenProject),
    sourceFile: file,
    ...(writtenJsonFile ? { outFile: writtenJsonFile } : {}),
    ...(writtenProject ? { project: writtenProject, markersWritten } : {}),
    stats: {
      format: transcript.format,
      wordCount: transcript.words.length,
      segmentCount: transcript.segments.length,
      speakers: [...new Set(transcript.words.map((w) => w.speaker).filter(Boolean))],
    },
    transcript,
  };

  return emitOutput(ctx, json, payload, [
    `imported ${transcript.format.toUpperCase()} transcript: ${transcript.words.length} word(s), ${transcript.segments.length} segment(s) from ${file}`,
    ...(writtenJsonFile ? [`wrote normalized JSON -> ${writtenJsonFile}`] : []),
    ...(writtenProject ? [`wrote ${markersWritten} segment marker(s) -> ${writtenProject}`] : []),
  ]);
}

// ------------------------------------------------------------------ 2. analyze

async function cmdAnalyze(args: string[], ctx: PluginCommandContext): Promise<PluginCommandResult> {
  const { values, positionals } = parseActionArgs(args, {
    format: { type: 'string' },
    lang: { type: 'string' },
    'min-gap': { type: 'string' },
    'keep-pad': { type: 'string' },
    'extra-words': { type: 'string' },
    project: { type: 'string' },
    write: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    json: { type: 'boolean' },
  });
  const dryRun = Boolean(values['dry-run']);
  const doWrite = ensureWriteTarget(Boolean(values.write), dryRun, values.project as string | undefined);
  const json = Boolean(values.json);
  const { file, transcript } = loadTranscriptFile(positionals[0], values.format as string | undefined, ctx.cwd);

  const lang = ((values.lang as string | undefined) ?? 'auto') as 'auto' | 'en' | 'zh';
  if (!['auto', 'en', 'zh'].includes(lang)) throw new Error(`--lang must be auto, en, or zh (got "${values.lang}")`);
  const minGapSec = numOpt(values['min-gap'] as string | undefined, 'min-gap', 0.6);
  const keepPadSec = numOpt(values['keep-pad'] as string | undefined, 'keep-pad', 0.15);
  const extraWords = values['extra-words']
    ? String(values['extra-words'])
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;

  const pauses = detectPauses(transcript.words, { minGapSec, keepPadSec });
  const fillers = detectFillers(transcript.words, { lang, extraWords });
  const retakes = detectRetakes(transcript.words);

  let writtenProject: string | null = null;
  let markersWritten = 0;
  if (doWrite && values.project) {
    const proj = readProjectFile(values.project as string, ctx.cwd);
    const markers: Record<string, number> = {};
    pauses.cuts.forEach((c, i) => {
      markers[`pause${i + 1}`] = c.start;
    });
    fillers.matches.forEach((m, i) => {
      markers[`filler${i + 1}`] = m.start;
    });
    retakes.retakes.forEach((r, i) => {
      markers[`retake${i + 1}`] = r.discardStart;
    });
    writeMarkersToProject(proj.file, proj.src, markers);
    writtenProject = proj.file;
    markersWritten = Object.keys(markers).length;
  }

  const payload = {
    ok: true,
    action: 'analyze',
    dryRun,
    written: Boolean(writtenProject),
    sourceFile: file,
    ...(writtenProject ? { project: writtenProject, markersWritten } : {}),
    summary: {
      words: transcript.words.length,
      pauses: pauses.stats.pauseCount,
      pauseRemovedSec: pauses.stats.totalRemovedSec,
      fillers: fillers.stats.fillerCount,
      fillerRemovedSec: fillers.stats.totalRemovedSec,
      retakes: retakes.stats.retakeCount,
      retakeRemovedSec: retakes.stats.totalRemovedSec,
    },
    pauses,
    fillers,
    retakes,
  };

  return emitOutput(ctx, json, payload, [
    `analysis of ${file} (${transcript.words.length} words):`,
    `  pauses:  ${pauses.stats.pauseCount} cut(s), ${pauses.stats.totalRemovedSec}s removable`,
    `  fillers: ${fillers.stats.fillerCount} match(es), ${fillers.stats.totalRemovedSec}s removable`,
    `  retakes: ${retakes.stats.retakeCount} false start(s), ${retakes.stats.totalRemovedSec}s removable`,
    ...(writtenProject ? [`  wrote ${markersWritten} review marker(s) -> ${writtenProject}`] : []),
  ]);
}

// ------------------------------------------------------------------ 3. cut-pauses

async function cmdCutPauses(args: string[], ctx: PluginCommandContext): Promise<PluginCommandResult> {
  const { values, positionals } = parseActionArgs(args, {
    format: { type: 'string' },
    'min-gap': { type: 'string' },
    'keep-pad': { type: 'string' },
    project: { type: 'string' },
    track: { type: 'string' },
    write: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    json: { type: 'boolean' },
  });
  const dryRun = Boolean(values['dry-run']);
  const doWrite = ensureWriteTarget(Boolean(values.write), dryRun, values.project as string | undefined);
  const json = Boolean(values.json);
  const { file, transcript } = loadTranscriptFile(positionals[0], values.format as string | undefined, ctx.cwd);

  const minGapSec = numOpt(values['min-gap'] as string | undefined, 'min-gap', 0.6);
  const keepPadSec = numOpt(values['keep-pad'] as string | undefined, 'keep-pad', 0.15);
  const plan = detectPauses(transcript.words, { minGapSec, keepPadSec });

  let editResult: { project: string; track: string; originalClips: number; newClips: number; removedSec: number } | undefined;
  if (values.project) {
    const proj = readProjectFile(values.project as string, ctx.cwd);
    const trackIdx = findTrackIndex(proj.data, values.track as string | undefined, 'visual');
    const track = proj.data.tracks[trackIdx];
    const applied = applyCutsToTrackClips((track.clips ?? []) as EditableTrackClip[], plan.cuts);
    editResult = {
      project: proj.file,
      track: track.id,
      originalClips: applied.originalClipCount,
      newClips: applied.newClipCount,
      removedSec: applied.removedSec,
    };
    if (doWrite) {
      const nextSrc = replaceValue(proj.src, ['tracks', trackIdx, 'clips'], applied.clips);
      fs.writeFileSync(proj.file, nextSrc, 'utf8');
    }
  }

  const payload = {
    ok: true,
    action: 'cut-pauses',
    dryRun,
    written: Boolean(doWrite && editResult),
    sourceFile: file,
    plan,
    ...(editResult ? { edit: editResult } : {}),
  };

  return emitOutput(ctx, json, payload, [
    `cut-pauses (${dryRun ? 'dry-run' : doWrite ? 'write' : 'plan'}): ${plan.stats.pauseCount} pause(s), ${plan.stats.totalRemovedSec}s removable`,
    ...(editResult
      ? [`  track "${editResult.track}" in ${editResult.project}: ${editResult.originalClips} -> ${editResult.newClips} clip(s), removed ${editResult.removedSec}s`]
      : []),
  ]);
}

// ------------------------------------------------------------------ 4. cut-fillers

async function cmdCutFillers(args: string[], ctx: PluginCommandContext): Promise<PluginCommandResult> {
  const { values, positionals } = parseActionArgs(args, {
    format: { type: 'string' },
    lang: { type: 'string' },
    'extra-words': { type: 'string' },
    pad: { type: 'string' },
    project: { type: 'string' },
    track: { type: 'string' },
    write: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    json: { type: 'boolean' },
  });
  const dryRun = Boolean(values['dry-run']);
  const doWrite = ensureWriteTarget(Boolean(values.write), dryRun, values.project as string | undefined);
  const json = Boolean(values.json);
  const { file, transcript } = loadTranscriptFile(positionals[0], values.format as string | undefined, ctx.cwd);

  const lang = ((values.lang as string | undefined) ?? 'auto') as 'auto' | 'en' | 'zh';
  if (!['auto', 'en', 'zh'].includes(lang)) throw new Error(`--lang must be auto, en, or zh (got "${values.lang}")`);
  const padSec = numOpt(values.pad as string | undefined, 'pad', 0);
  const extraWords = values['extra-words']
    ? String(values['extra-words'])
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;

  const plan = detectFillers(transcript.words, { lang, extraWords, padSec });

  let editResult: { project: string; track: string; originalClips: number; newClips: number; removedSec: number } | undefined;
  if (values.project) {
    const proj = readProjectFile(values.project as string, ctx.cwd);
    const trackIdx = findTrackIndex(proj.data, values.track as string | undefined, 'visual');
    const track = proj.data.tracks[trackIdx];
    const applied = applyCutsToTrackClips((track.clips ?? []) as EditableTrackClip[], plan.cuts);
    editResult = {
      project: proj.file,
      track: track.id,
      originalClips: applied.originalClipCount,
      newClips: applied.newClipCount,
      removedSec: applied.removedSec,
    };
    if (doWrite) {
      const nextSrc = replaceValue(proj.src, ['tracks', trackIdx, 'clips'], applied.clips);
      fs.writeFileSync(proj.file, nextSrc, 'utf8');
    }
  }

  const payload = {
    ok: true,
    action: 'cut-fillers',
    dryRun,
    written: Boolean(doWrite && editResult),
    sourceFile: file,
    plan,
    ...(editResult ? { edit: editResult } : {}),
  };

  return emitOutput(ctx, json, payload, [
    `cut-fillers (${dryRun ? 'dry-run' : doWrite ? 'write' : 'plan'}): ${plan.stats.fillerCount} filler(s), ${plan.stats.totalRemovedSec}s removable`,
    ...(editResult
      ? [`  track "${editResult.track}" in ${editResult.project}: ${editResult.originalClips} -> ${editResult.newClips} clip(s), removed ${editResult.removedSec}s`]
      : []),
  ]);
}

// ------------------------------------------------------------------ 5. captions

async function cmdCaptions(args: string[], ctx: PluginCommandContext): Promise<PluginCommandResult> {
  const { values, positionals } = parseActionArgs(args, {
    format: { type: 'string' },
    'max-chars': { type: 'string' },
    'max-lines': { type: 'string' },
    track: { type: 'string' },
    style: { type: 'string' },
    'speaker-prefix': { type: 'boolean' },
    project: { type: 'string' },
    write: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    json: { type: 'boolean' },
  });
  const dryRun = Boolean(values['dry-run']);
  const doWrite = ensureWriteTarget(Boolean(values.write), dryRun, values.project as string | undefined);
  const json = Boolean(values.json);
  const { file, transcript } = loadTranscriptFile(positionals[0], values.format as string | undefined, ctx.cwd);

  const trackId = (values.track as string | undefined) ?? 'captions';
  const styleName = (values.style as string | undefined) ?? 'caption';
  if (!/^[A-Za-z_][\w-]*$/.test(trackId)) throw new Error('--track must be a valid identifier');
  if (!/^[A-Za-z_][\w-]*$/.test(styleName)) throw new Error('--style must be a valid identifier');

  let canvasWidth = 1920;
  let canvasHeight = 1080;
  let proj: { file: string; src: string; data: any } | null = null;
  if (values.project) {
    proj = readProjectFile(values.project as string, ctx.cwd);
    if (typeof proj.data?.canvas?.width === 'number') canvasWidth = proj.data.canvas.width;
    if (typeof proj.data?.canvas?.height === 'number') canvasHeight = proj.data.canvas.height;
  }

  const plan = buildCaptionClips(transcript.words, {
    maxCharsPerLine: numOpt(values['max-chars'] as string | undefined, 'max-chars', 32),
    maxLines: numOpt(values['max-lines'] as string | undefined, 'max-lines', 2),
    track: trackId,
    style: styleName,
    canvasWidth,
    canvasHeight,
    speakerPrefix: Boolean(values['speaker-prefix']),
  });

  let writtenProject: string | null = null;
  if (doWrite && proj) {
    let src = proj.src;
    const existingStyles = (proj.data?.styles ?? {}) as Record<string, unknown>;
    if (!(styleName in existingStyles)) {
      src = setValue(src, ['styles', styleName], plan.styleDef);
    }
    const newTrack = { id: trackId, type: 'visual', label: 'captions (speech-interview)', clips: [] as unknown[] };
    const tracks = (proj.data?.tracks ?? []) as Array<{ id?: string; type?: string }>;
    const at = tracks.findIndex((t) => t?.id === trackId);
    if (at >= 0) {
      src = setValue(src, ['tracks', at], newTrack);
      src = replaceValue(src, ['tracks', at, 'clips'], plan.clips);
    } else {
      let pos = tracks.length;
      for (let k = tracks.length - 1; k >= 0; k--) {
        if (tracks[k]?.type === 'visual') {
          pos = k + 1;
          break;
        }
      }
      src = insertItem(src, ['tracks'], pos, newTrack);
      src = replaceValue(src, ['tracks', pos, 'clips'], plan.clips);
    }
    fs.writeFileSync(proj.file, src, 'utf8');
    writtenProject = proj.file;
  }

  const payload = {
    ok: true,
    action: 'captions',
    dryRun,
    written: Boolean(writtenProject),
    sourceFile: file,
    ...(writtenProject ? { project: writtenProject } : {}),
    plan,
  };

  return emitOutput(ctx, json, payload, [
    `captions (${dryRun ? 'dry-run' : doWrite ? 'write' : 'plan'}): ${plan.stats.clipCount} text clip(s) on track "${trackId}" (style "${styleName}")`,
    ...(writtenProject ? [`  wrote track "${trackId}" -> ${writtenProject}`] : []),
  ]);
}

// ------------------------------------------------------------------ 6. jl-cut

async function cmdJlCut(args: string[], ctx: PluginCommandContext): Promise<PluginCommandResult> {
  const { values, positionals } = parseActionArgs(args, {
    project: { type: 'string' },
    track: { type: 'string' },
    'audio-track': { type: 'string' },
    lead: { type: 'string' },
    lag: { type: 'string' },
    mode: { type: 'string' },
    crossfade: { type: 'string' },
    write: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    json: { type: 'boolean' },
  });
  const projectArg = (values.project as string | undefined) ?? positionals[0];
  if (!projectArg) throw new Error('jl-cut requires --project <project.json>');
  const dryRun = Boolean(values['dry-run']);
  const doWrite = Boolean(values.write) && !dryRun;
  const json = Boolean(values.json);

  const mode = ((values.mode as string | undefined) ?? 'auto') as 'auto' | 'j' | 'l';
  if (!['auto', 'j', 'l'].includes(mode)) throw new Error(`--mode must be auto, j, or l (got "${values.mode}")`);
  const leadSec = numOpt(values.lead as string | undefined, 'lead', 0.35);
  const lagSec = numOpt(values.lag as string | undefined, 'lag', 0.35);
  const crossfadeSec = numOpt(values.crossfade as string | undefined, 'crossfade', 0.08);
  const audioTrackId = (values['audio-track'] as string | undefined) ?? 'dialogue-audio';
  if (!/^[A-Za-z_][\w-]*$/.test(audioTrackId)) throw new Error('--audio-track must be a valid identifier');

  const proj = readProjectFile(projectArg, ctx.cwd);
  const trackIdx = findTrackIndex(proj.data, values.track as string | undefined, 'visual');
  const track = proj.data.tracks[trackIdx];
  const rawClips = Array.isArray(track.clips) ? track.clips : [];

  const jlInputs: JLInputClip[] = [];
  let seqCursor = 0;
  for (let i = 0; i < rawClips.length; i++) {
    const c = rawClips[i];
    if (!c || c.type !== 'video' || typeof c.src !== 'string') continue;
    const start = typeof c.start === 'number' ? c.start : seqCursor;
    const end = typeof c.end === 'number' ? c.end : typeof c.duration === 'number' ? start + c.duration : null;
    if (end === null || end <= start) continue;
    jlInputs.push({
      id: typeof c.id === 'string' ? c.id : `${track.id}-${i + 1}`,
      src: c.src,
      start,
      end,
      ...(typeof c.in === 'number' ? { in: c.in } : {}),
      ...(typeof c.speed === 'number' ? { speed: c.speed } : {}),
      ...(typeof c.volume === 'number' ? { volume: c.volume } : {}),
    });
    seqCursor = end;
  }

  const plan = buildJLCuts(jlInputs, { leadSec, lagSec, mode, crossfadeSec });

  let writtenProject: string | null = null;
  if (doWrite) {
    let src = proj.src;
    const mutedVisualClips = rawClips.map((c: any) => (c && c.type === 'video' ? { ...c, muted: true } : c));
    src = replaceValue(src, ['tracks', trackIdx, 'clips'], mutedVisualClips);

    const tracks = (proj.data?.tracks ?? []) as Array<{ id?: string; type?: string }>;
    const audioTrackObj = { id: audioTrackId, type: 'audio', label: 'dialogue J/L-cut audio (speech-interview)', clips: [] as unknown[] };
    const at = tracks.findIndex((t) => t?.id === audioTrackId);
    if (at >= 0) {
      src = setValue(src, ['tracks', at], audioTrackObj);
      src = replaceValue(src, ['tracks', at, 'clips'], plan.audioClips);
    } else {
      src = insertItem(src, ['tracks'], tracks.length, audioTrackObj);
      src = replaceValue(src, ['tracks', tracks.length, 'clips'], plan.audioClips);
    }
    fs.writeFileSync(proj.file, src, 'utf8');
    writtenProject = proj.file;
  }

  const payload = {
    ok: true,
    action: 'jl-cut',
    dryRun,
    written: Boolean(writtenProject),
    project: proj.file,
    visualTrack: track.id,
    audioTrack: audioTrackId,
    plan,
  };

  return emitOutput(ctx, json, payload, [
    `jl-cut (${dryRun ? 'dry-run' : doWrite ? 'write' : 'plan'}): ${plan.stats.cutCount} cut(s) (${plan.stats.jCuts} J-cut, ${plan.stats.lCuts} L-cut) across ${jlInputs.length} video clip(s)`,
    ...(writtenProject ? [`  muted "${track.id}" and wrote audio track "${audioTrackId}" -> ${writtenProject}`] : []),
  ]);
}

// ------------------------------------------------------------------ Plugin export

export const plugin: AveExternalPlugin = {
  name: 'speech-interview',
  commands: {
    'import-transcript': cmdImportTranscript,
    analyze: cmdAnalyze,
    'cut-pauses': cmdCutPauses,
    'cut-fillers': cmdCutFillers,
    captions: cmdCaptions,
    'jl-cut': cmdJlCut,
  },
  analyzers: {
    detectPauses,
    detectFillers,
    detectRetakes,
  },
  transforms: {
    parseTranscript,
    buildCaptionClips,
    buildJLCuts,
    applyCutsToTrackClips,
  },
};

export default plugin;
