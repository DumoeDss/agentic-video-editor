// ave lrc: LRC lyric files for lyric videos — check them (times, reading time, the beat each line
// falls on), clean them, write their line times into a project as markers, or write a track of text
// clips (one per line: "/" breaks, *emphasis* runs, a final "!" a hit line) that the project then styles.
import fs from 'node:fs';
import path from 'node:path';
import { cleanLrc, readLrc, readingTime, type LrcFile, type LrcLine } from '../../core/lrc.ts';
import { fmtStamp, skippedNote } from '../../core/lyrics.ts';
import { gridBeatIndex, hasGrid, type BeatGrid } from '../../core/timeexpr.ts';
import { insertItem, replaceValue, setValue, valueAt } from '../../core/jsonc-edit.ts';
import { parseJsonc } from '../../core/jsonc.ts';
import { loadProject } from '../../server/project-loader.ts';
import { EXIT, UsageError, err, out, parse, printJson } from '../util.ts';

export const usage =
  'ave lrc check <lyrics.lrc> [--project <project.json>] [--offset s] [--json]\n' +
  '       ave lrc clean <lyrics.lrc> -o <clean.lrc> [--shift s] [--json]\n' +
  '       ave lrc markers <lyrics.lrc> --project <project.json> [--prefix l] [--offset s] [--json]\n' +
  '       ave lrc clips <lyrics.lrc> --project <project.json> [--track lyrics] [--layout bottom|center|left|right|top|vertical]\n' +
  '                     [--style lyric] [--lead 0.15] [--hold 6] [--from t] [--to t] [--offset s] [--json]';

const mmss = (t: number) => `${Math.floor(t / 60)}:${(t - 60 * Math.floor(t / 60)).toFixed(2).padStart(5, '0')}`;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

function readFile(f: string): string {
  if (!fs.existsSync(f)) throw new UsageError(`${f}: no such file`);
  return fs.readFileSync(f, 'utf8').replace(/^﻿/, '');
}

async function gridOf(project: string | undefined): Promise<{ grid: BeatGrid | null; duration?: number; musicEnd?: number; canvas?: { width: number; height: number } }> {
  if (!project) return { grid: null };
  const l = await loadProject(project);
  if (!l.project) throw new UsageError(`${project}: the project does not load (ave validate ${project})`);
  const t = l.project.timing;
  const grid: BeatGrid | null = t && (t.beats?.length || t.bpm) ? { bpm: t.bpm, offset: t.beatOffset, beatsPerBar: t.beatsPerBar, fps: l.project.fps, map: t.beats } : null;
  const musicEnd = t?.markers?.musicEnd;
  return { grid, duration: l.project.duration, ...(typeof musicEnd === 'number' ? { musicEnd } : {}), canvas: { width: l.project.width, height: l.project.height } };
}

/**
 * when each line ends: the next line in time (the lines are sorted), or a bare stamp the player put there to end
 * it, at most `hold` s. The last line ends at `lastEnd` (the project's end, --to) — unless that is not after the
 * line (a project shorter than the song, e.g. still the template): then it gets `hold`, never a negative time.
 */
function ends(f: LrcFile, offset: number, hold: number, lastEnd: number | undefined): number[] {
  const marks = f.skipped
    .filter((s) => s.kind === 'empty' || s.kind === 'mark')
    .map((s) => /^\[(\d+):(\d+(?:[.:]\d+)?)\]/.exec(s.raw))
    .filter(Boolean)
    .map((m) => +m![1] * 60 + parseFloat(m![2].replace(':', '.')) + offset);
  return f.lines.map((l, i) => {
    const start = l.time + offset;
    let next = i + 1 < f.lines.length ? f.lines[i + 1].time + offset : (lastEnd ?? start + hold);
    if (!(next > start) && i + 1 >= f.lines.length) next = start + hold;
    let e = Math.min(next, start + hold);
    const m = marks.find((x) => x > start + 0.5 && x < next - 0.05);
    if (m !== undefined) e = Math.min(e, m + 0.3);
    return e;
  });
}

export async function lrcCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(
    argv,
    {
      json: { type: 'boolean' },
      project: { type: 'string' },
      offset: { type: 'string' },
      shift: { type: 'string' },
      o: { type: 'string', short: 'o' },
      prefix: { type: 'string' },
      track: { type: 'string' },
      style: { type: 'string' },
      layout: { type: 'string' },
      lead: { type: 'string' },
      hold: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
    },
    usage,
  );
  const [sub, file] = positionals;
  if (!sub || !['check', 'clean', 'markers', 'clips'].includes(sub)) throw new UsageError(`expected check, clean, markers or clips\nusage: ${usage}`);
  if (!file) throw new UsageError(`expected an .lrc file\nusage: ${usage}`);
  const num = (v: string | undefined, name: string, def: number) => {
    if (v === undefined) return def;
    const n = Number(v);
    if (!Number.isFinite(n)) throw new UsageError(`--${name} expects seconds, got "${v}"`);
    return n;
  };
  const offset = num(values.offset, 'offset', 0);
  const text = readFile(file);
  const f = readLrc(text);

  // ------------------------------------------------------------ clean
  if (sub === 'clean') {
    if (!values.o) throw new UsageError('clean writes a file: -o <clean.lrc>');
    const c = cleanLrc(text, num(values.shift, 'shift', 0));
    fs.writeFileSync(values.o, c.text);
    if (values.json) printJson({ ok: true, file: path.resolve(values.o), lines: c.lines, removed: c.removed, untimed: f.untimed });
    else {
      out(`${path.resolve(values.o)}: ${c.lines} timed lines${f.untimed.length ? `, ${f.untimed.length} without a time (kept at the end)` : ''}`);
      if (c.removed.length) out(skippedNote(c.removed));
    }
    return EXIT.OK;
  }

  // ------------------------------------------------------------ check
  if (sub === 'check') {
    const { grid, duration, musicEnd } = await gridOf(values.project);
    // where the song ends: the "musicEnd" marker ave beats writes; else the project's length (before ave beats
    // it may still be a template's placeholder length — then later lines are simply counted to their own length)
    const songEnd = musicEnd !== undefined ? Math.max(musicEnd, duration ?? 0) : duration;
    const E = ends(f, offset, 6, songEnd);
    const after = songEnd !== undefined ? f.lines.filter((l) => l.time + offset >= songEnd) : [];
    const rows = f.lines.map((l, i) => {
      const start = l.time + offset;
      const shown = E[i] - start;
      const need = l.interlude ? 0 : readingTime(l.text);
      let beat: { index: number; off: number; bar: number; inBar: number } | undefined;
      if (grid && hasGrid(grid)) {
        const x = gridBeatIndex(grid, start);
        const k = Math.round(x);
        beat = { index: k, off: r3(x - k), bar: Math.floor(k / grid.beatsPerBar), inBar: ((k % grid.beatsPerBar) + grid.beatsPerBar) % grid.beatsPerBar };
      }
      return { n: i + 1, row: l.row, time: r3(start), until: r3(E[i]), shown: r3(shown), need: r3(need), short: !l.interlude && shown < need - 1e-6, text: l.text, kime: l.kime, emphasis: l.rows.some((r) => r.some((p) => p.emph)), interlude: l.interlude, beat };
    });
    const issues = f.issues;
    if (values.json) {
      printJson({ ok: !issues.some((i) => i.severity === 'error'), file: path.resolve(file), lines: rows, untimed: f.untimed, skipped: f.skipped, issues, ...(after.length ? { projectEnd: r3(songEnd!), linesAfterProjectEnd: after.length } : {}) });
      return issues.some((i) => i.severity === 'error') ? EXIT.INVALID : EXIT.OK;
    }
    out(`lrc      ${path.resolve(file)}: ${rows.length} timed lines${f.untimed.length ? `, ${f.untimed.length} without a time (rows ${f.untimed.join(', ')}: give them one)` : ''}`);
    if (f.skipped.length) out(skippedNote(f.skipped));
    out(`  #    time      shown   need  ${grid ? 'beat (bar.beat, off)  ' : ''}line`);
    for (const r of rows) {
      const b = r.beat ? `${String(r.beat.index).padStart(4)} (${r.beat.bar}.${r.beat.inBar + 1}, ${r.beat.off >= 0 ? '+' : ''}${r.beat.off.toFixed(2)})`.padEnd(22) : '';
      out(`  ${String(r.n).padEnd(4)} ${mmss(r.time).padEnd(9)} ${r.shown.toFixed(2).padStart(5)}s ${r.need.toFixed(2).padStart(5)}s  ${b}${r.interlude ? '[interlude]' : r.text}${r.kime ? '  !' : ''}${r.short ? '   ← short: on screen less than it takes to read' : ''}`);
    }
    for (const i of issues) (i.severity === 'error' ? err : out)(`${i.severity}: line ${i.row}: ${i.message}`);
    const short = rows.filter((r) => r.short).length;
    if (short) out(`${short} line(s) are on screen for less than they take to read (max(0.7 s, 0.09 s per character)): show two short lines together, or let a line stay over the next one's start`);
    if (after.length)
      out(
        musicEnd !== undefined
          ? `note: ${after.length} line(s) start after the song ends (its "musicEnd" marker, ${mmss(songEnd!)}): from #${f.lines.indexOf(after[0]) + 1} at ${mmss(after[0].time + offset)} — is the LRC for this recording?`
          : `(the project is ${r3(songEnd!)} s long so far — a placeholder length, nothing wrong with the lyrics: the ${after.length === f.lines.length ? 'lines' : `${after.length} line(s) from #${f.lines.indexOf(after[0]) + 1}`} after it are counted to their own length. ` +
              `It goes away when the project has the song's length: ave beats <song> --project ${values.project} writes "musicEnd")`,
      );
    if (!grid && values.project) out(`(the project has no beat grid: ave beats <song> --project ${values.project} writes one, then the beat of each line is shown)`);
    return issues.some((i) => i.severity === 'error') ? EXIT.INVALID : EXIT.OK;
  }

  // ------------------------------------------------------------ markers / clips: write into the project
  if (!values.project) throw new UsageError(`${sub} writes into a project: --project <project.json>`);
  if (!fs.existsSync(values.project)) throw new UsageError(`${values.project}: no such file`);
  let src = fs.readFileSync(values.project, 'utf8');
  let input: any;
  try {
    input = parseJsonc(src);
  } catch (e) {
    throw new UsageError(`${values.project}: not a readable project file (${(e as Error).message})`);
  }
  const from = num(values.from, 'from', -Infinity);
  const to = num(values.to, 'to', Infinity);
  const sel = f.lines.map((l, i) => ({ l, i })).filter(({ l }) => l.time + offset >= from - 1e-9 && l.time + offset < to);

  if (sub === 'markers') {
    const prefix = values.prefix ?? 'l';
    if (!/^[A-Za-z_][\w-]*$/.test(prefix)) throw new UsageError('--prefix: letters, digits, _ and - (a marker name starts with a letter)');
    const old = (valueAt(src, ['markers']) ?? {}) as Record<string, unknown>;
    const mine = new RegExp(`^${prefix}\\d+$`);
    const kept = Object.fromEntries(Object.entries(old && typeof old === 'object' ? old : {}).filter(([k]) => !mine.test(k)));
    const ms: Record<string, number> = {};
    sel.forEach(({ l, i }) => !l.interlude && (ms[`${prefix}${i + 1}`] = r3(l.time + offset)));
    src = setValue(src, ['markers'], { ...kept, ...ms });
    fs.writeFileSync(values.project, src);
    if (values.json) printJson({ ok: true, project: path.resolve(values.project), markers: ms });
    else out(`${path.resolve(values.project)}: markers ${Object.keys(ms)[0]} … ${Object.keys(ms).slice(-1)[0]} (${Object.keys(ms).length} lines; "@${prefix}12" = line 12, "@${prefix}12~b" = its nearest beat)`);
    return EXIT.OK;
  }

  // clips
  const W: number = input?.canvas?.width ?? 1920;
  const H: number = input?.canvas?.height ?? 1080;
  const layout = values.layout ?? (H > W ? 'vertical' : 'bottom');
  const LAYOUTS: Record<string, Record<string, unknown>> = {
    bottom: { position: [W / 2, Math.round(H * 0.86)], anchor: [0.5, 1], align: 'center', maxWidth: Math.round(W * 0.8), fontSize: Math.round(H * 0.056) },
    top: { position: [W / 2, Math.round(H * 0.12)], anchor: [0.5, 0], align: 'center', maxWidth: Math.round(W * 0.8), fontSize: Math.round(H * 0.056) },
    center: { position: [W / 2, H / 2], align: 'center', maxWidth: Math.round(W * 0.8), fontSize: Math.round(H * 0.075) },
    left: { position: [Math.round(W * 0.08), Math.round(H * 0.5)], anchor: [0, 0.5], align: 'left', maxWidth: Math.round(W * 0.42), fontSize: Math.round(H * 0.065) },
    right: { position: [Math.round(W * 0.92), Math.round(H * 0.5)], anchor: [1, 0.5], align: 'right', maxWidth: Math.round(W * 0.42), fontSize: Math.round(H * 0.065) },
    vertical: { position: [W / 2, Math.round(H * 0.79)], anchor: [0.5, 1], align: 'center', maxWidth: Math.round(W * 0.84), fontSize: Math.round(W * 0.066) },
  };
  if (!LAYOUTS[layout]) throw new UsageError(`--layout ${layout}: one of ${Object.keys(LAYOUTS).join(', ')}`);
  const trackId = values.track ?? 'lyrics';
  // the look of these lines: a style of the project (default "lyric"); another name for a part of the song
  // (e.g. "lyricChorus" for the chorus) is created as "lyric" + nothing else, for you to change
  const baseStyle = values.style ?? 'lyric';
  if (!/^[A-Za-z_][\w-]*$/.test(baseStyle)) throw new UsageError('--style: a style name (letters, digits, _ and -)');
  if (!/^[A-Za-z_][\w-]*$/.test(trackId)) throw new UsageError('--track: an id (letters, digits, _ and -)');
  const lead = num(values.lead, 'lead', 0.15);
  const hold = num(values.hold, 'hold', 6);
  const E = ends(f, offset, hold, typeof input?.duration === 'number' ? input.duration : undefined);
  const clips: Array<Record<string, unknown>> = [];
  const short: string[] = [];
  sel.forEach(({ l, i }) => {
    if (l.interlude) return;
    const start = Math.max(0, r3(l.time + offset - lead));
    // a line ends at the next one (at most --hold s), and never after --to: the range is all it covers
    const end = Math.max(start + 0.3, r3(Math.min(E[i] - Math.min(lead, 0.1), to)));
    if (end - start < readingTime(l.text)) short.push(`${i + 1} "${l.text}" (${(end - start).toFixed(2)} s)`);
    const runs: Array<string | Record<string, unknown>> = [];
    l.rows.forEach((row, k) => {
      if (k) runs.push('\n');
      for (const p of row) runs.push(p.emph ? { text: p.text, style: 'lyricEmph' } : p.text);
    });
    // runs only where there is emphasis; plain text otherwise (one string, "\n" for the breaks)
    const plain = runs.every((x) => typeof x === 'string') ? (runs as string[]).join('') : null;
    const merged: Array<string | Record<string, unknown>> = [];
    for (const x of runs) {
      const last = merged[merged.length - 1];
      if (typeof x === 'string' && typeof last === 'string') merged[merged.length - 1] = last + x;
      else merged.push(x);
    }
    clips.push({ id: `${trackId}-${i + 1}`, type: 'text', style: l.kime ? [baseStyle, 'lyricKime'] : baseStyle, start, end, text: plain ?? merged });
  });
  if (!clips.length) throw new UsageError('no timed lyric lines in that range');
  // the styles the clips use (written only when the project has none of that name: yours stay)
  const styles = (input?.styles ?? {}) as Record<string, unknown>;
  const base = LAYOUTS[layout];
  const fontSize = base.fontSize as number;
  const want: Record<string, unknown> = {
    lyric: {
      ...base,
      fontWeight: 700,
      color: '#f4efe6',
      lineHeight: 1.3,
      shadow: { color: '#00000099', blur: Math.round(fontSize * 0.25), offsetY: 2 },
      animIn: { type: 'chars', duration: 0.45, distance: Math.round(fontSize * 0.2) },
      animOut: { type: 'fade', duration: 0.25 },
    },
    lyricEmph: { color: '#ffb35c' },
    // a hit line is bigger — less so on a narrow (portrait) canvas, where long lines would wrap
    lyricKime: { fontSize: Math.round(fontSize * (layout === 'vertical' ? 1.2 : 1.45)), fontWeight: 900, animIn: { type: 'pop', duration: 0.3 } },
  };
  if (baseStyle !== 'lyric') want[baseStyle] = { style: 'lyric' };
  const added: string[] = [];
  for (const [k, v] of Object.entries(want))
    if (!(k in styles)) {
      src = setValue(src, ['styles', k], v);
      added.push(k);
    }
  const track = { id: trackId, type: 'visual', label: 'lyrics (ave lrc clips)', clips };
  const tracks = (input?.tracks ?? []) as Array<{ id?: string; type?: string }>;
  const at = tracks.findIndex((t) => t?.id === trackId);
  if (at >= 0) {
    src = setValue(src, ['tracks', at], { ...track, clips: [] });
    src = replaceValue(src, ['tracks', at, 'clips'], clips);
  } else {
    let pos = tracks.length;
    for (let k = tracks.length - 1; k >= 0; k--)
      if (tracks[k]?.type === 'visual') {
        pos = k + 1;
        break;
      }
    src = insertItem(src, ['tracks'], pos, { ...track, clips: [] });
    src = replaceValue(src, ['tracks', pos, 'clips'], clips);
  }
  fs.writeFileSync(values.project, src);
  if (values.json) printJson({ ok: true, project: path.resolve(values.project), track: trackId, clips: clips.length, styles: added, short });
  else {
    out(`${path.resolve(values.project)}: track "${trackId}" with ${clips.length} text clips (${fmtStamp(clips[0].start as number)} … ${fmtStamp(clips[clips.length - 1].end as number)}), layout ${layout}`);
    if (added.length) out(`styles written: ${added.join(', ')} — the look of every line: change the style, not the clips (fontFamily, size, color, animIn)`);
    if (short.length) out(`short (on screen less than it takes to read): ${short.join('; ')}`);
    out('then: ave validate, ave layout --every 2 (readability), ave frame --sheet auto');
  }
  return EXIT.OK;
}

export type { LrcLine };
