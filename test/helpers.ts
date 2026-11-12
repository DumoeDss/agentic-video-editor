import '../src/core/registries.ts';
import { projectSchema } from '../src/core/schema.ts';
import { fromZod, type Issue } from '../src/core/errors.ts';
import { collectMediaRefs, resolveProject, type MediaLookup } from '../src/core/resolve.ts';
import type { AssetInfo, RProject } from '../src/core/types.ts';

/** Fake media: any src containing "video" is a 10 s 1280x720 30 fps video with audio, "png" an image, "wav" audio. */
export function fakeAsset(src: string): AssetInfo {
  const id = src.replace(/[^a-z0-9]/gi, '').slice(0, 12).toLowerCase() || 'x';
  if (src.includes('missing')) throw new Error('missing');
  if (src.endsWith('.png')) return { id, path: '/abs/' + src, url: '/media/' + id, kind: 'image', version: '1', width: 800, height: 400 };
  if (src.endsWith('.wav')) return { id, path: '/abs/' + src, url: '/media/' + id, kind: 'audio', version: '1', duration: 4, hasAudio: true };
  if (src.endsWith('.ttf')) return { id, path: '/abs/' + src, url: '/media/' + id, kind: 'font', version: '1' };
  return { id, path: '/abs/' + src, url: '/media/' + id, kind: 'video', version: '1', width: 1280, height: 720, duration: 10, fps: 30, hasVideo: true, hasAudio: true, videoStart: 0, formatStart: 0 };
}

export interface Checked {
  project?: RProject;
  issues: Issue[];
  errors: Issue[];
  warnings: Issue[];
}

/** Validate + resolve a raw project object exactly like the loader does, with fake media. */
export function check(raw: unknown): Checked {
  const parsed = projectSchema().safeParse(raw, { reportInput: true });
  let issues: Issue[];
  let project: RProject | undefined;
  if (!parsed.success) issues = fromZod(parsed.error.issues, raw);
  else {
    const media = new Map<string, MediaLookup>();
    for (const ref of collectMediaRefs(parsed.data)) {
      try {
        media.set(ref.src, { abs: '/abs/' + ref.src, asset: fakeAsset(ref.src) });
      } catch {
        media.set(ref.src, { abs: '/abs/' + ref.src, error: `file not found: /abs/${ref.src}` });
      }
    }
    const r = resolveProject(parsed.data, raw, '/abs/project.json', media);
    issues = r.issues;
    project = r.project;
  }
  return {
    project,
    issues,
    errors: issues.filter((i) => i.severity === 'error'),
    warnings: issues.filter((i) => i.severity === 'warning'),
  };
}

export function base(clips: unknown[], extraTracks: unknown[] = []): any {
  return {
    schemaVersion: 1,
    canvas: { width: 1920, height: 1080, fps: 30 },
    tracks: [{ id: 'main', type: 'visual', clips }, ...extraTracks],
  };
}
