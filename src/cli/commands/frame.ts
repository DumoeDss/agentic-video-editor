import fs from 'node:fs';
import path from 'node:path';
import { loadProject } from '../../server/project-loader.ts';
import { formatTime } from '../../core/time.ts';
import { openSession, prefetchVideoFrames } from '../session.ts';
import { EXIT, UsageError, err, ms, out, parse, parseBoundary, parseFrames, printIssues, printJson, splitIssues } from '../util.ts';

export const usage =
  'ave frame <project.json> --time <t> [--time <t> ...] -o <out.png> [--scale s] [--hash] [--json]\n' +
  '       ave frame <project.json> --sheet <N> | --every <sec>  -o <sheet.png> [--from t] [--to t] [--cols c] [--width px] [--json]\n' +
  '   time formats: 2.5 | 2.5s | 75f | 0:02.5';

function outputNames(out: string, frames: number[], fps: number): string[] {
  if (frames.length === 1 && !/\{(frame|time)\}/.test(out)) return [out];
  const ext = path.extname(out) || '.png';
  const base = out.slice(0, out.length - path.extname(out).length);
  return frames.map((f) => {
    if (/\{(frame|time)\}/.test(out)) {
      return out.replace(/\{frame\}/g, String(f).padStart(5, '0')).replace(/\{time\}/g, (f / fps).toFixed(3));
    }
    return `${base}_f${String(f).padStart(5, '0')}${ext}`;
  });
}

export async function frameCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(
    argv,
    {
      time: { type: 'string', short: 't', multiple: true },
      out: { type: 'string', short: 'o' },
      scale: { type: 'string' },
      sheet: { type: 'string' },
      every: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      cols: { type: 'string' },
      width: { type: 'string' },
      hash: { type: 'boolean' },
      json: { type: 'boolean' },
    },
    usage,
  );
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
  if (!values.out) throw new UsageError(`missing -o <output.png>\nusage: ${usage}`);
  const sheetMode = values.sheet !== undefined || values.every !== undefined;
  if (!sheetMode && !values.time?.length) throw new UsageError(`give --time <t> (repeatable) or --sheet <N> / --every <sec>\nusage: ${usage}`);
  if (sheetMode && values.time?.length) throw new UsageError('use either --time or --sheet/--every, not both');
  const t0 = Date.now();
  const load = await loadProject(positionals[0]);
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
  if (sheetMode) {
    const from = values.from ? parseBoundary(values.from, p, '--from') : 0;
    const to = values.to ? parseBoundary(values.to, p, '--to') : p.frameCount;
    if (to <= from) throw new UsageError(`--to must be after --from`);
    if (values.every !== undefined) {
      const step = parseFloat(values.every);
      if (!(step > 0)) throw new UsageError(`--every must be a positive number of seconds`);
      frames = [];
      for (let t = from / p.fps; Math.round(t * p.fps) < to; t += step) frames.push(Math.round(t * p.fps));
    } else {
      const n = parseInt(values.sheet!, 10);
      if (!(n >= 1 && n <= 400)) throw new UsageError(`--sheet expects a frame count between 1 and 400`);
      const last = to - 1;
      frames = n === 1 ? [from] : Array.from({ length: n }, (_, i) => Math.round(from + ((last - from) * i) / (n - 1)));
    }
    frames = [...new Set(frames)];
  } else frames = parseFrames(values.time!, p);

  const scale = values.scale ? parseFloat(values.scale) : 1;
  if (!(scale > 0 && scale <= 4)) throw new UsageError('--scale must be in (0, 4]');

  const session = await (async () => {
    const pre = prefetchVideoFrames(p, frames);
    const s = await openSession(load, 1);
    await pre;
    return s;
  })();
  const written: Array<{ file: string; frame: number; time: number; hash?: string }> = [];
  try {
    const page = session.pages[0];
    if (sheetMode) {
      const cols = values.cols ? parseInt(values.cols, 10) : Math.min(4, frames.length);
      const width = values.width ? parseInt(values.width, 10) : cols >= 5 ? 320 : 400;
      const job = 'sheet';
      session.server.addSink(job, async (_k, body) => fs.writeFileSync(outFile, body));
      const title = `${path.basename(p.file)}  ${p.width}x${p.height} ${p.fps}fps  ${formatTime(p.duration)}  — ${frames.length} frames${values.every ? ` every ${values.every}s` : ''}`;
      await page.evaluate((o) => (window as any).__ave.contactSheet(o), { frames, thumbWidth: width, cols, sink: `/api/sink/${job}`, title });
      written.push({ file: outFile, frame: frames[0], time: frames[0] / p.fps });
    } else {
      const names = outputNames(outFile, frames, p.fps);
      session.server.addSink('frames', async (key, body) => {
        const file = names[parseInt(key, 10)];
        if (!file) throw new Error(`unexpected frame key ${key}`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, body);
      });
      const hashes: Record<string, string> = await page.evaluate((o) => (window as any).__ave.renderFrames(o), {
        frames,
        names: frames.map((_, i) => String(i)),
        scale,
        sink: '/api/sink/frames',
        format,
        quality: 0.92,
        hash: !!values.hash,
      });
      names.forEach((n, i) => written.push({ file: n, frame: frames[i], time: frames[i] / p.fps, hash: hashes[String(i)] }));
    }
  } finally {
    await session.closeFast();
  }
  for (const e of session.pageErrors) err(`warning: ${e}`);
  const { warnings } = splitIssues(load.issues);
  if (values.json) {
    printJson({ ok: true, files: written.map((w) => (sheetMode ? { file: w.file, frames } : w)), elapsedMs: Date.now() - t0, warnings });
  } else {
    for (const w of written) out(sheetMode ? `${w.file}  (${frames.length} frames: ${frames.join(',')})` : `${w.file}  frame ${w.frame} @ ${formatTime(w.time)}${w.hash ? `  sha256:${w.hash}` : ''}`);
    err(`done in ${ms(Date.now() - t0)}${warnings.length ? ` (${warnings.length} warning(s); see ave validate)` : ''}`);
  }
  return EXIT.OK;
}
