// ave check: determinism self-check. Renders sample frames in two independent browsers — the first in
// time order, the second shuffled — and compares the pixels of every frame and of every module /
// HTML clip in it. Third-party code (GSAP callbacks, unseeded randomness, GPU canvases, engines with
// history) can produce differences that are invisible and appear only when frames are rendered in
// another order or by another worker; this finds them and names the clip.
import { loadProject } from '../../server/project-loader.ts';
import { openSession, prefetchVideoFrames } from '../session.ts';
import { allClips } from '../../core/resolve.ts';
import { rng } from '../../core/random.ts';
import { formatTime } from '../../core/time.ts';
import type { RProject } from '../../core/types.ts';
import { EXIT, UsageError, err, out, parse, printIssues, printJson } from '../util.ts';

export const usage = 'ave check <project.json> [--frames N] [--scale s] [--json]';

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
  const { values, positionals } = parse(argv, { frames: { type: 'string' }, scale: { type: 'string' }, json: { type: 'boolean' } }, usage);
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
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
  try {
    await prefetch;
    [A, B] = await Promise.all([
      s.pages[0].evaluate((o) => (window as any).__ave.checkFrames(o), { frames: asc, scale }) as Promise<Hashes>,
      s.pages[1].evaluate((o) => (window as any).__ave.checkFrames(o), { frames: shuffled, scale }) as Promise<Hashes>,
    ]);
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
    warnings,
  };
  if (values.json) {
    printJson(result);
    return result.ok ? EXIT.OK : EXIT.INVALID;
  }
  for (const w of warnings) err(`warning: ${w}`);
  out(`checked ${asc.length} frames at scale ${scale} in two separate browsers (one in time order, one shuffled) in ${result.seconds.toFixed(1)}s`);
  if (clips.length) out(`clips drawn by code: ${clips.map((c) => `"${c.id}" (${c.type}, ${c.src})`).join(', ')}`);
  if (result.ok) {
    out('ok: every frame and every module/HTML clip picture is identical in both');
    return EXIT.OK;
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
