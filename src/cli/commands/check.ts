// ave check: determinism self-check. Renders sample frames in two independent browsers — the first in
// time order, the second shuffled — and compares the pixels of every frame and of every module /
// HTML clip in it. Third-party code (GSAP callbacks, unseeded randomness, GPU canvases, engines with
// history) can produce differences that are invisible and appear only when frames are rendered in
// another order or by another worker; this finds them and names the clip.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { loadProject } from '../../server/project-loader.ts';
import { analyzeFlashes, linear8, type FlashReport } from '../../core/flashes.ts';
import { isMediaArg } from '../../server/media-project.ts';
import { probe } from '../../server/probe.ts';
import { FFMPEG } from '../../server/ffmpeg.ts';
import { openSession, prefetchVideoFrames } from '../session.ts';
import { allClips } from '../../core/resolve.ts';
import { rng } from '../../core/random.ts';
import { formatTime } from '../../core/time.ts';
import type { RProject } from '../../core/types.ts';
import { EXIT, UsageError, err, out, parse, printIssues, printJson } from '../util.ts';

export const usage = 'ave check <project.json | video> [--frames N] [--scale s] [--no-flashes] [--json]';

const COLS = 16;
const ROWS = 9;

/** A video file's frames as a 16×9 grid of cells (linear luminance, red share), decoded small by ffmpeg. */
async function mediaGrid(file: string): Promise<{ fps: number; luma: Float32Array[]; red: Float32Array[] }> {
  const info = await probe(file);
  if (!info.hasVideo) throw new UsageError(`${file} has no picture (a flash check needs a video or a project)`);
  const fps = info.fps ?? 30;
  const W = COLS * 4;
  const H = ROWS * 4;
  const buf: Buffer = await new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-v', 'error', '-nostdin', '-i', file, '-map', '0:v:0', '-vf', `scale=${W}:${H}:flags=area,format=rgb24`, '-f', 'rawvideo', 'pipe:1'], { windowsHide: true });
    const chunks: Buffer[] = [];
    let e = '';
    p.stdout.on('data', (c: Buffer) => chunks.push(c));
    p.stderr.on('data', (c) => (e += c));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`ffmpeg could not read ${file}: ${e.trim().slice(0, 300)}`))));
  });
  const size = W * H * 3;
  const luma: Float32Array[] = [];
  const red: Float32Array[] = [];
  for (let o = 0; o + size <= buf.length; o += size) {
    const L = new Float32Array(COLS * ROWS);
    const R = new Float32Array(COLS * ROWS);
    for (let cy = 0; cy < ROWS; cy++)
      for (let cx = 0; cx < COLS; cx++) {
        let sr = 0;
        let sg = 0;
        let sb = 0;
        for (let y = cy * 4; y < cy * 4 + 4; y++)
          for (let x = cx * 4; x < cx * 4 + 4; x++) {
            const i = o + (y * W + x) * 3;
            sr += linear8(buf[i]);
            sg += linear8(buf[i + 1]);
            sb += linear8(buf[i + 2]);
          }
        sr /= 16;
        sg /= 16;
        sb /= 16;
        L[cy * COLS + cx] = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
        R[cy * COLS + cx] = sr + sg + sb > 0.05 ? sr / (sr + sg + sb) : 0;
      }
    luma.push(L);
    red.push(R);
  }
  return { fps, luma, red };
}

const fmtT = (t: number) => `${Math.floor(t / 60)}:${(t - 60 * Math.floor(t / 60)).toFixed(2).padStart(5, '0')}`;

function printFlashes(f: FlashReport, fps: number): void {
  if (f.ok) {
    out(`flashes: ok — at most ${f.maxPerSecond} a second over a quarter of the screen (limit ${f.limit}; ${f.frames} frames at ${fps} fps), no saturated red flash`);
    return;
  }
  err(`FLASHES: too many for viewers with photosensitive epilepsy (more than ${f.limit} a second over a quarter of the screen, or a saturated red flash):`);
  for (const w of f.windows)
    err(`  ${fmtT(w.from)}–${fmtT(w.to)}  ${w.flashes > f.limit ? `up to ${w.flashes} flashes a second` : ''}${w.red ? `${w.flashes > f.limit ? ', ' : ''}saturated red flash` : ''}`);
  err(
    '  fix: fewer full-frame flashes (a beat at 120 BPM is 2 a second, at 180 BPM 3: flash on every other beat at most); or smaller ones (under a quarter of the screen) or gentler ones (less than 10 % of full brightness); no red flashes. ave check --no-flashes skips this check',
  );
}


type Hashes = Record<number, { frame: string; clips: Record<string, string> }>;

/** Clips whose pictures come from code (module and HTML clips), with their frame ranges. */
function codeClips(p: RProject): Array<{ key: string; id: string; type: string; startFrame: number; endFrame: number; src: string }> {
  const out: Array<{ key: string; id: string; type: string; startFrame: number; endFrame: number; src: string }> = [];
  for (const { clip } of allClips(p))
    // (and clip types that run a module, e.g. lyric motion clips)
    if (clip.type === 'module' || clip.type === 'html' || (!!clip.asset && p.assets[clip.asset]?.kind === 'module'))
      out.push({ key: `${clip.scope ?? ''}/${clip.id}`, id: clip.id, type: clip.type, startFrame: clip.startFrame, endFrame: clip.endFrame, src: String(clip.props.src ?? clip.props.lyricsFile ?? 'inline') });
  return out;
}

/** N frames spread over the film, plus the first, second, middle and last frame of every code clip. */
export function sampleFrames(p: RProject, n: number): number[] {
  const last = p.frameCount - 1;
  const set = new Set<number>();
  for (let i = 0; i < n; i++) set.add(Math.round((i * last) / Math.max(1, n - 1)));
  for (const c of codeClips(p))
    for (const f of [c.startFrame, c.startFrame + 1, Math.floor((c.startFrame + c.endFrame) / 2), c.endFrame - 1]) if (f >= 0 && f <= last && f < c.endFrame) set.add(f);
  return [...set].sort((a, b) => a - b);
}

export async function checkCmd(argv: string[]): Promise<number> {
  // a command that draws fetches the open fonts a project asks for and this machine lacks (docs/fonts.md)
  (await import('../../server/font-store.ts')).allowFontFetch();
  const { values, positionals } = parse(argv, { frames: { type: 'string' }, scale: { type: 'string' }, json: { type: 'boolean' }, 'no-flashes': { type: 'boolean' } }, usage);
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
  const withFlashes = !values['no-flashes'];
  if (isMediaArg(positionals[0])) {
    // a video (the rendered film): the flash check only
    if (!withFlashes) throw new UsageError('a video file can only be checked for flashes (do not give --no-flashes)');
    const file = path.resolve(positionals[0]);
    const t0 = Date.now();
    const g = await mediaGrid(file);
    const f = analyzeFlashes({ fps: g.fps, cols: COLS, rows: ROWS, luma: g.luma, red: g.red });
    if (values.json) printJson({ ok: f.ok, file, seconds: (Date.now() - t0) / 1000, flashes: f });
    else {
      out(`checked ${file} for flashes (${g.luma.length} frames) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      printFlashes(f, g.fps);
    }
    return f.ok ? EXIT.OK : EXIT.INVALID;
  }
  const n = values.frames ? parseInt(values.frames, 10) : 24;
  if (!(n >= 2)) throw new UsageError('--frames must be at least 2');
  const scale = values.scale ? parseFloat(values.scale) : 1;
  if (!(scale > 0 && scale <= 4)) throw new UsageError('--scale must be in (0, 4]');
  const load = await loadProject(positionals[0]);
  if (!load.ok || !load.project) {
    printIssues(load.issues);
    err(`invalid project: ${load.file}`);
    return EXIT.INVALID;
  }
  const p = load.project;
  const frames = sampleFrames(p, n);
  const asc = [...frames];
  // shuffled with a fixed seed: the same order on every run
  const r = rng(0x5eed);
  const shuffled = [...frames];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const t0 = Date.now();
  const prefetch = prefetchVideoFrames(p, frames);
  // two pages in two separate Chrome processes: nothing is shared between the two renders
  const s = await openSession(load, 2);
  let A: Hashes;
  let B: Hashes;
  let warnings: string[];
  let flashes: FlashReport | null = null;
  try {
    await prefetch;
    [A, B] = await Promise.all([
      s.pages[0].evaluate((o) => (window as any).__ave.checkFrames(o), { frames: asc, scale }) as Promise<Hashes>,
      s.pages[1].evaluate((o) => (window as any).__ave.checkFrames(o), { frames: shuffled, scale }) as Promise<Hashes>,
    ]);
    if (withFlashes) {
      // every frame, small (about 192 px wide), half of the film in each page
      const fscale = Math.min(1, 192 / p.width);
      const all = Array.from({ length: p.frameCount }, (_, i) => i);
      const half = Math.ceil(all.length / 2);
      const parts = [all.slice(0, half), all.slice(half)];
      const got = await Promise.all(
        parts.map(async (fr, k) => {
          const L: number[][] = [];
          const R: number[][] = [];
          for (let i = 0; i < fr.length; i += 240) {
            const g = (await s.pages[k].evaluate((o) => (window as any).__ave.lumaGrid(o), { frames: fr.slice(i, i + 240), scale: fscale, cols: COLS, rows: ROWS })) as { luma: number[][]; red: number[][] };
            L.push(...g.luma);
            R.push(...g.red);
          }
          return { L, R };
        }),
      );
      const luma = [...got[0].L, ...got[1].L].map((x) => Float32Array.from(x));
      const red = [...got[0].R, ...got[1].R].map((x) => Float32Array.from(x));
      flashes = analyzeFlashes({ fps: p.fps, cols: COLS, rows: ROWS, luma, red });
    }
    warnings = [...new Set(s.pageErrors)];
  } finally {
    await s.closeFast();
  }
  const clips = codeClips(p);
  const byKey = new Map(clips.map((c) => [c.key, c]));
  const diffs: Array<{ frame: number; time: string; clips: string[]; whole: boolean }> = [];
  for (const f of asc) {
    const a = A[f];
    const b = B[f];
    const keys = new Set([...Object.keys(a.clips), ...Object.keys(b.clips)]);
    const bad = [...keys].filter((k) => a.clips[k] !== b.clips[k]);
    if (a.frame !== b.frame || bad.length) diffs.push({ frame: f, time: formatTime(f / p.fps), clips: bad, whole: a.frame !== b.frame });
  }
  const perClip = new Map<string, number[]>();
  for (const d of diffs) for (const k of d.clips) perClip.set(k, [...(perClip.get(k) ?? []), d.frame]);
  const result = {
    ok: diffs.length === 0,
    file: load.file,
    frames: asc.length,
    scale,
    seconds: (Date.now() - t0) / 1000,
    codeClips: clips.map((c) => ({ id: c.id, type: c.type, src: c.src, frames: [c.startFrame, c.endFrame], differing: perClip.get(c.key) ?? [] })),
    differences: diffs.map((d) => ({ frame: d.frame, time: d.time, wholeFrame: d.whole, clips: d.clips.map((k) => byKey.get(k)?.id ?? k) })),
    flashes,
    warnings,
  };
  const flashOk = !flashes || flashes.ok;
  if (values.json) {
    printJson({ ...result, ok: result.ok && flashOk, deterministic: result.ok });
    return result.ok && flashOk ? EXIT.OK : EXIT.INVALID;
  }
  for (const w of warnings) err(`warning: ${w}`);
  out(`checked ${asc.length} frames at scale ${scale} in two separate browsers (one in time order, one shuffled) in ${result.seconds.toFixed(1)}s`);
  if (clips.length) out(`clips drawn by code: ${clips.map((c) => `"${c.id}" (${c.type}, ${c.src})`).join(', ')}`);
  if (flashes) printFlashes(flashes, p.fps);
  if (result.ok) {
    out('ok: every frame and every module/HTML clip picture is identical in both');
    return flashOk ? EXIT.OK : EXIT.INVALID;
  }
  out(`NOT deterministic: ${diffs.length} of ${asc.length} frames differ`);
  for (const [k, fs] of perClip) {
    const c = byKey.get(k);
    out(`  clip "${c?.id ?? k}" (${c?.type}, ${c?.src}): ${fs.length} frame(s) differ: ${fs.slice(0, 12).join(', ')}${fs.length > 12 ? ' …' : ''}`);
  }
  const other = diffs.filter((d) => !d.clips.length);
  if (other.length)
    out(`  ${other.length} frame(s) differ with every module/HTML clip identical (GPU effects, video or compositing): ${other.slice(0, 12).map((d) => d.frame).join(', ')}${other.length > 12 ? ' …' : ''}`);
  out('see docs/html-clips.md (determinism rules) and docs/modules.md');
  return EXIT.INVALID;
}
