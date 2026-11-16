import fs from 'node:fs';
import path from 'node:path';
import { loadProject } from '../../server/project-loader.ts';
import { projectOrMedia } from '../../server/media-project.ts';
import { formatTime } from '../../core/time.ts';
import { outputSizeFor } from '../../render/size.ts';
import { autoPicks } from '../../core/sheet-picks.ts';
import { gridStep } from '../../render/grid-overlay.ts';
import type { FrameJob, Written } from '../frame-job.ts';
import { runJob } from '../frame-job.ts';
import { EXIT, UsageError, err, ms, out, parse, parseBoundary, parseFrames, printIssues, printJson, splitIssues } from '../util.ts';

export const usage =
  'ave frame <project.json | media file> --time <t> [--time <t> ...] -o <out.png> [--suffix] [--scale s] [--boxes] [--grid [--grid-step px]] [--hash] [--json]\n' +
  '       a media file (footage, a rendered mp4, a song) is shown as it is: its size, fps and length\n' +
  '       --grid: a pixel grid with coordinates (on a media file: source pixels, what "crop": {"rect": [x, y, w, h]} takes)\n' +
  '       file names: one frame -> exactly <out.png>; several -> <out>_f00030.png; --suffix: always _fNNNNN;\n' +
  '       or put {frame} / {time} in -o (out/m_{frame}.png); --grade off|split: without color grades / original | graded\n' +
  '       --matte <clip>:<layer>: the key of a grade layer (white = selected) on black; --highlight: its selection in color, the rest gray\n' +
  '       ave frame <project.json> --sheet <N|auto> | --every <sec> | --at <t,t,…>  -o <sheet.png>\n' +
  '                 [--from t] [--to t] [--cols c] [--width px] [--boxes] [--waveform] [--json]\n' +
  '       --width: the width of EACH thumbnail (default 400; 320 with 5 columns); a sheet stays under 8000 px wide and 40 megapixels\n' +
  '   time formats: 2.5 | 2.5s | 75f | 0:02.5';

/**
 * Output file per frame. `-o` with {frame} / {time}: substituted. Otherwise one frame is written to
 * exactly `-o`, several to `<base>_f00030<ext>`; `suffix` = always add _fNNNNN (scripts that pass a
 * variable number of times get one naming scheme).
 */
export function outputNames(out: string, frames: number[], fps: number, suffix = false): string[] {
  if (frames.length === 1 && !suffix && !/\{(frame|time)\}/.test(out)) return [out];
  const ext = path.extname(out) || '.png';
  const base = out.slice(0, out.length - path.extname(out).length);
  return frames.map((f) => {
    if (/\{(frame|time)\}/.test(out)) {
      return out.replace(/\{frame\}/g, String(f).padStart(5, '0')).replace(/\{time\}/g, (f / fps).toFixed(3));
    }
    return `${base}_f${String(f).padStart(5, '0')}${ext}`;
  });
}

/** a clip anywhere in the project (groups included) by id */
function findClip(p: { tracks: Array<{ clips?: any[] }> }, id: string): any {
  const walk = (cs: any[] | undefined): any => {
    for (const c of cs ?? []) {
      if (c.id === id) return c;
      const d = walk(c.children);
      if (d) return d;
    }
    return null;
  };
  for (const t of p.tracks) {
    const c = walk(t.clips);
    if (c) return c;
  }
  return null;
}

export async function frameCmd(argv: string[]): Promise<number> {
  // a command that draws fetches the open fonts a project asks for and this machine lacks (docs/fonts.md)
  (await import('../../server/font-store.ts')).allowFontFetch();
  const { values, positionals } = parse(
    argv,
    {
      time: { type: 'string', short: 't', multiple: true },
      out: { type: 'string', short: 'o' },
      scale: { type: 'string' },
      sheet: { type: 'string' },
      every: { type: 'string' },
      at: { type: 'string', multiple: true },
      from: { type: 'string' },
      to: { type: 'string' },
      cols: { type: 'string' },
      width: { type: 'string' },
      boxes: { type: 'boolean' },
      grid: { type: 'boolean' },
      'grid-step': { type: 'string' },
      waveform: { type: 'boolean' },
      hash: { type: 'boolean' },
      suffix: { type: 'boolean' },
      grade: { type: 'string' },
      matte: { type: 'string' },
      highlight: { type: 'boolean' },
      json: { type: 'boolean' },
      'no-daemon': { type: 'boolean' },
    },
    usage,
  );
  if (values.suffix && (values.sheet !== undefined || values.every !== undefined || values.at?.length)) throw new UsageError('--suffix names the separate images of --time; a contact sheet is one file');
  if (positionals.length !== 1) throw new UsageError(`expected one project file (or a media file)\nusage: ${usage}`);
  if (!values.out) throw new UsageError(`missing -o <output.png>\nusage: ${usage}`);
  const sheetModes = [values.sheet !== undefined, values.every !== undefined, !!values.at?.length].filter(Boolean).length;
  const sheetMode = sheetModes > 0;
  if (sheetModes > 1) throw new UsageError('use one of --sheet, --every, --at');
  if (!sheetMode && !values.time?.length) throw new UsageError(`give --time <t> (repeatable) or --sheet <N|auto> / --every <sec> / --at <t,t,…>\nusage: ${usage}`);
  if (sheetMode && values.time?.length) throw new UsageError('use either --time (separate images) or a sheet option (--sheet/--every/--at), not both');
  if (!sheetMode && values.waveform) throw new UsageError('--waveform adds an audio strip to a contact sheet; use it with --sheet/--every/--at (or see `ave audio --waveform`)');
  if (sheetMode && (values.grid || values['grid-step'] !== undefined)) throw new UsageError('--grid draws on full frames: use it with --time');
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
  const outFile = path.resolve(values.out);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const ext = path.extname(outFile).toLowerCase();
  const format = ext === '.jpg' || ext === '.jpeg' ? 'jpeg' : 'png';
  if (ext && !['.png', '.jpg', '.jpeg'].includes(ext)) throw new UsageError(`output must be .png or .jpg, got "${ext}"`);

  let frames: number[];
  let labels: string[] | undefined;
  let how = '';
  const from = values.from ? parseBoundary(values.from, p, '--from') : 0;
  const to = values.to ? parseBoundary(values.to, p, '--to') : p.frameCount;
  if (to <= from) throw new UsageError(`--to must be after --from`);
  if (sheetMode) {
    if (values.at?.length) {
      frames = parseFrames(values.at, p, '--at');
      how = ' at given times';
    } else if (values.every !== undefined) {
      const step = parseFloat(values.every);
      if (!(step > 0)) throw new UsageError(`--every must be a positive number of seconds`);
      frames = [];
      for (let t = from / p.fps; Math.round(t * p.fps) < to; t += step) frames.push(Math.round(t * p.fps));
      how = ` every ${values.every}s`;
    } else if (values.sheet === 'auto' && src.media) {
      // a media file has one clip: "auto" = 12 frames over its length
      const last = to - 1;
      frames = Array.from({ length: 12 }, (_, i) => Math.round(from + ((last - from) * i) / 11));
      how = ' (12 over the media)';
    } else if (values.sheet === 'auto') {
      const picks = autoPicks(p, from, to);
      if (!picks.length) throw new UsageError('no clip starts or transitions in the selected range');
      frames = picks.map((x) => x.frame);
      labels = picks.map((x) => (x.kind === 'transition' ? `mid ${x.label}` : x.kind === 'clip' ? `start ${x.label}` : x.label));
      how = ' (first frame, clip starts, transition midpoints, last frame)';
    } else {
      const n = parseInt(values.sheet!, 10);
      if (!(n >= 1 && n <= 400)) throw new UsageError(`--sheet expects a frame count between 1 and 400, or "auto"`);
      const last = to - 1;
      frames = n === 1 ? [from] : Array.from({ length: n }, (_, i) => Math.round(from + ((last - from) * i) / (n - 1)));
    }
    if (!labels) frames = [...new Set(frames)];
  } else frames = parseFrames(values.time!, p);

  const scale = values.scale ? parseFloat(values.scale) : 1;
  if (!(scale > 0 && scale <= 4)) throw new UsageError('--scale must be in (0, 4]');

  let job: FrameJob;
  if (sheetMode) {
    const cols = values.cols ? parseInt(values.cols, 10) : Math.min(labels ? 5 : 4, frames.length);
    let thumbWidth = values.width ? parseInt(values.width, 10) : cols >= 5 ? 320 : 400;
    // a sheet stays a picture you can open: at most 8000 px wide and 40 megapixels (thumbnails shrink)
    {
      const c = Math.max(1, Math.min(cols, frames.length));
      const rows = Math.ceil(frames.length / c);
      const size = (w: number) => ({ w: c * (w + 10) + 10, h: rows * (Math.round((w * p.height) / p.width) + 46) + 40 });
      const want = size(thumbWidth);
      let w = thumbWidth;
      while (w > 40 && (size(w).w > 8000 || size(w).w * size(w).h > 40e6)) w = Math.floor(w * 0.9);
      if (w < thumbWidth) {
        err(`note: the sheet would be ${want.w}×${want.h} px; thumbnails made ${w} px wide (${size(w).w}×${size(w).h} px) — --width is the width of one thumbnail`);
        thumbWidth = w;
      }
    }
    const title = `${path.basename(src.media ? positionals[0] : p.file)}  ${p.width}x${p.height} ${p.fps}fps  ${formatTime(p.duration)}  — ${frames.length} frames${how}`;
    job = { mode: 'sheet', frames, scale: 1, format: 'png', hash: false, boxes: !!values.boxes, sheet: { file: outFile, thumbWidth, cols, title, labels } };
    if (values.waveform) {
      // the strip spans the sheet width under the grid
      const tw = outputSizeFor(p, thumbWidth / p.width).width;
      const c = Math.max(1, Math.min(cols, frames.length));
      const stripW = c * (tw + 10) - 10;
      const span = values.at?.length || values.sheet === 'auto' ? [values.from ? from : 0, values.to ? to : p.frameCount] : [from, to];
      const { mixAudio, waveColumns } = await import('../../server/audio.ts');
      const mix = await mixAudio(p, span[0], span[1]);
      job.sheet!.wave = { from: span[0] / p.fps, to: span[1] / p.fps, lane: { label: 'mix', ...waveColumns(mix.samples, stripW) } };
      if (!mix.sources) err('note: the project has no audio; the strip is flat');
    }
  } else if (values.matte !== undefined) {
    // the key of one grade layer (docs/color.md, "Qualifiers and windows")
    const m = /^(.+):(\d+)$/.exec(values.matte);
    if (!m) throw new UsageError('--matte <clip>:<layer>, e.g. --matte shot3:1 (the layer\'s index in the clip\'s "grade" array)');
    if (values.grade !== undefined || values.hash || values.boxes) throw new UsageError('--matte cannot be combined with --grade, --hash or --boxes');
    const [, clipId, li] = m;
    const target = load.project.tracks.length ? findClip(load.project, clipId) : null;
    if (!target) throw new UsageError(`no clip "${clipId}"`);
    const grade = (target.props.grade ?? []) as unknown[];
    if (Number(li) >= grade.length) throw new UsageError(`clip "${clipId}" has ${grade.length ? `grade layers 0-${grade.length - 1}` : 'no "grade"'}`);
    const files = outputNames(outFile, frames, p.fps, !!values.suffix);
    const names = frames.map((_, i) => String(i));
    job = {
      mode: 'call',
      frames,
      scale,
      format,
      hash: false,
      call: { fn: 'matteFrames', arg: { frames, names, scale, format, clip: clipId, layer: Number(li), mode: values.highlight ? 'highlight' : 'bw' }, files: Object.fromEntries(names.map((n, i) => [n, files[i]])) },
    };
  } else if (values.grade !== undefined && values.grade !== 'on') {
    // color grades off, or original | graded side by side (docs/color.md)
    if (values.grade !== 'off' && values.grade !== 'split') throw new UsageError('--grade must be "on", "off" (without color grades) or "split" (left: without, right: graded)');
    if (values.hash || values.boxes) throw new UsageError('--grade off/split cannot be combined with --hash or --boxes');
    const files = outputNames(outFile, frames, p.fps, !!values.suffix);
    const names = frames.map((_, i) => String(i));
    job = {
      mode: 'call',
      frames,
      scale,
      format,
      hash: false,
      call: { fn: 'compareFrames', arg: { frames, names, scale, format, mode: values.grade }, files: Object.fromEntries(names.map((n, i) => [n, files[i]])) },
    };
  } else {
    let grid: number | undefined;
    if (values.grid || values['grid-step'] !== undefined) {
      grid = values['grid-step'] !== undefined ? Number(values['grid-step']) : gridStep(p.width);
      if (!(Number.isFinite(grid) && grid >= 2)) throw new UsageError('--grid-step expects a step in canvas pixels (≥ 2)');
    }
    job = { mode: 'frames', frames, files: outputNames(outFile, frames, p.fps, !!values.suffix), scale, format, hash: !!values.hash, boxes: !!values.boxes, grid };
  }

  const r = await runJob(load, job, { noDaemon: values['no-daemon'] });
  if (r.invalid) {
    // the file changed between our validation and the daemon's
    if (values.json) printJson({ ok: false, file: load.file, ...splitIssues(r.invalid) });
    else {
      printIssues(r.invalid);
      err('project is invalid; nothing rendered');
    }
    return EXIT.INVALID;
  }
  if (r.daemonError) err(`warning: render daemon failed (${r.daemonError}); rendered in-process`);
  const written: Written[] = r.result!.written;
  for (const e of r.pageErrors) err(`warning: ${e}`);
  const { warnings } = splitIssues(load.issues);
  if (values.json) {
    printJson({
      ok: true,
      files: written.map((w) => (sheetMode ? { file: w.file, frames, ...(labels ? { labels } : {}) } : w)),
      elapsedMs: Date.now() - t0,
      warnings,
    });
  } else {
    for (const w of written) {
      if (!sheetMode) out(`${w.file}  frame ${w.frame} @ ${formatTime(w.time)}${w.hash ? `  sha256:${w.hash}` : ''}`);
      else if (labels) {
        out(`${w.file}  (${frames.length} frames)`);
        frames.forEach((f, i) => out(`  #${String(i + 1).padEnd(3)} f${String(f).padEnd(6)} ${formatTime(f / p.fps)}  ${labels![i]}`));
      } else out(`${w.file}  (${frames.length} frames: ${frames.join(',')})`);
    }
    err(`done in ${ms(Date.now() - t0)}${warnings.length ? ` (${warnings.length} warning(s); see ave validate)` : ''}`);
  }
  return EXIT.OK;
}
