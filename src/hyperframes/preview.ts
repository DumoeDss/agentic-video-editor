// The library card of a component preset: a poster (a still) and a small looping preview (H.264, 320
// px wide, 12 frames per second, at most 60 frames: a long clip is shown in time-lapse), rendered by
// the real renderer from a throw-away project. Imported components get them at import (in their
// folder); the built-in title components on first use, cached in .cache/presets/.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { TMP_DIR, cacheSubdir } from '../server/paths.ts';
import { FFMPEG } from '../server/ffmpeg.ts';
import type { ComponentMeta, PresetRef } from './preset.ts';

export interface PreviewResult {
  errors: string[];
  warnings: string[];
  poster?: string;
  preview?: string;
}

const WIDTH = 320;
const FPS = 12;
const MAX_FRAMES = 60;

/** Where the poster and preview of a preset are: its folder (imported), or the cache (built-in, keyed by its file). */
export function previewPaths(p: Pick<PresetRef, 'where' | 'dir' | 'id'> & { meta: Pick<ComponentMeta, 'entry'> }): { poster: string; preview: string } {
  if (p.where !== 'builtin') return { poster: path.join(p.dir, 'poster.png'), preview: path.join(p.dir, 'preview.mp4') };
  const h = crypto.createHash('sha1').update(fs.readFileSync(path.join(p.dir, p.meta.entry))).digest('hex').slice(0, 10);
  const d = cacheSubdir('presets');
  return { poster: path.join(d, `${p.id}-${h}.png`), preview: path.join(d, `${p.id}-${h}.mp4`) };
}

/**
 * Render the poster (at `posterAt` of the clip, 0..1) and the looping preview of a preset into the
 * given files. Errors (the clip does not load or fails) and warnings (fonts …) are returned.
 */
export async function renderPreview(dir: string, meta: ComponentMeta, out: { poster: string; preview?: string }, opts: { posterAt?: number; noDaemon?: boolean } = {}): Promise<PreviewResult> {
  const { loadProject } = await import('../server/project-loader.ts');
  const { runJob } = await import('../cli/frame-job.ts');
  const tmp = path.join(TMP_DIR, `preset-preview-${meta.id}-${process.pid}-${Date.now().toString(36)}`);
  fs.mkdirSync(tmp, { recursive: true });
  try {
    const [W, H] = meta.size ?? [1920, 1080];
    const file = path.join(tmp, 'preview.json');
    const src = path.relative(tmp, path.join(dir, meta.entry)).replace(/\\/g, '/');
    fs.writeFileSync(
      file,
      JSON.stringify({
        schemaVersion: 1,
        canvas: { width: W, height: H, fps: 30, background: '#1c212b' },
        tracks: [
          { id: 'bg', type: 'visual', clips: [{ id: 'bg', type: 'gradient', start: 0, duration: meta.duration, gradient: { type: 'linear', angle: 160, stops: [{ offset: 0, color: '#2a3140' }, { offset: 1, color: '#161a22' }] } }] },
          { id: 'v', type: 'visual', clips: [{ id: 'component', type: 'html', src, start: 0, duration: meta.duration, ...(meta.sequential ? { sequential: true } : {}) }] },
        ],
      }),
    );
    const load = await loadProject(file);
    const errors = load.issues.filter((i) => i.severity === 'error').map((i) => i.message);
    const warnings = load.issues.filter((i) => i.severity === 'warning').map((i) => i.message);
    if (!load.ok || !load.project) return { errors: errors.length ? errors : ['the clip does not load'], warnings };
    const last = load.project.frameCount - 1;
    const n = out.preview ? Math.max(2, Math.min(MAX_FRAMES, Math.round(meta.duration * FPS))) : 0;
    const frames = Array.from({ length: n }, (_, i) => Math.min(last, Math.round((i / n) * (last + 1))));
    const posterFrame = Math.min(last, Math.round((opts.posterAt ?? 0.6) * last));
    const all = [posterFrame, ...frames];
    const files = all.map((_, i) => path.join(tmp, `f${String(i).padStart(3, '0')}.png`));
    try {
      const r = await runJob(load, { mode: 'frames', frames: all, files, scale: Math.min(1, WIDTH / W), format: 'png', hash: false }, { noDaemon: opts.noDaemon });
      if (r.invalid) return { errors: r.invalid.filter((i) => i.severity === 'error').map((i) => i.message), warnings };
      warnings.push(...r.pageErrors);
    } catch (e) {
      return { errors: [String((e as Error).message ?? e).replace(/^(?:page|frame)\.evaluate: (?:Error: )?/, '').replace(/\[ave:\w+:(?:retry|fatal):[^\]]*\] ?/g, '').split('\n')[0]], warnings };
    }
    fs.mkdirSync(path.dirname(out.poster), { recursive: true });
    fs.copyFileSync(files[0], out.poster);
    if (out.preview && n) {
      // frames 1..n -> a small looping H.264 (even size, no audio, starts playing at once)
      const tmpMp4 = path.join(tmp, 'preview.mp4');
      const enc = spawnSync(
        FFMPEG,
        ['-v', 'error', '-y', '-framerate', String(FPS), '-start_number', '1', '-i', path.join(tmp, 'f%03d.png'), '-frames:v', String(n), '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', tmpMp4],
        { encoding: 'utf8', windowsHide: true },
      );
      if (enc.status !== 0) warnings.push(`the preview could not be encoded: ${(enc.stderr ?? '').trim().slice(-300)}`);
      else fs.copyFileSync(tmpMp4, out.preview);
    }
    return { errors: [], warnings, poster: out.poster, ...(out.preview && fs.existsSync(out.preview) ? { preview: out.preview } : {}) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** One preview render at a time in this process (the library asks for many posters at once). */
let queue: Promise<unknown> = Promise.resolve();
const inFlight = new Map<string, Promise<PreviewResult>>();

/** The poster and preview of a preset, rendered when missing (queued, one at a time). */
export function ensurePreview(p: PresetRef): Promise<PreviewResult> {
  const out = previewPaths(p);
  if (fs.existsSync(out.poster) && fs.existsSync(out.preview)) return Promise.resolve({ errors: [], warnings: [], ...out });
  const key = out.poster;
  let job = inFlight.get(key);
  if (!job) {
    const run = queue.then(() => renderPreview(p.dir, p.meta, out, { posterAt: p.meta.category === 'transition' ? 0.3 : 0.6 }));
    job = run.finally(() => inFlight.delete(key));
    queue = job.catch(() => {});
    inFlight.set(key, job);
  }
  return job;
}

/**
 * Render the missing posters and previews of the built-in title components in the background — one at a
 * time, starting after `delayMs` — so the editor's library shows them at once (ave preview calls it at
 * start). AVE_PRERENDER=off skips it (the acceptance does: it checks the on-demand path).
 */
export function prerenderBuiltinPreviews(list: PresetRef[], delayMs = 4000): number {
  if (/^(0|off|false|no)$/i.test(process.env.AVE_PRERENDER ?? '')) return 0;
  const missing = list.filter((p) => {
    if (p.where !== 'builtin') return false;
    const o = previewPaths(p);
    return !(fs.existsSync(o.poster) && fs.existsSync(o.preview));
  });
  if (!missing.length) return 0;
  const t = setTimeout(() => {
    for (const p of missing) void ensurePreview(p).catch(() => {});
  }, delayMs);
  t.unref?.();
  return missing.length;
}
