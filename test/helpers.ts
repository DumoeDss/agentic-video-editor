import '../src/core/registries.ts';
import { validateProject } from '../src/core/validate.ts';
import type { Issue } from '../src/core/errors.ts';
import { collectMediaRefs, resolveProject, type MediaLookup } from '../src/core/resolve.ts';
import type { AssetInfo, RProject } from '../src/core/types.ts';
import { parseShaderFile } from '../src/core/shader-source.ts';
import { scanHtmlDoc } from '../src/core/html-doc.ts';

/** Documents of fake HTML clip files (".html" srcs), by src. */
export const fakeHtml = new Map<string, string>();
/** Fake media: the length of a file, when a test needs another one than the default. */
export const fakeDuration = new Map<string, number>();

/** Sources of fake custom shader files (".glsl" srcs), by src. */
export const fakeShaders = new Map<string, string>();

/** Fake media: a 10 s 1280x720 30 fps video with audio, unless the name says otherwise: png/jpg/webp an image, wav a 4 s and mp3/m4a a 120 s audio file. */
export function fakeAsset(src: string): AssetInfo {
  // (long names that start alike — components/card-data/…, components/card-compare/… — stay apart)
  const plain = src.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'x';
  const id = plain.length <= 12 ? plain : plain.slice(0, 12) + [...src].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36);
  if (src.includes('missing')) throw new Error('missing');
  if (src.endsWith('.glsl')) {
    const text = fakeShaders.get(src);
    if (text === undefined) throw new Error('missing');
    return { id, path: '/abs/' + src, url: '', kind: 'shader', version: '1', shader: parseShaderFile(text), deps: ['/abs/' + src] };
  }
  if (src.endsWith('.html')) {
    const text = fakeHtml.get(src);
    if (text === undefined) throw new Error('missing');
    return { id, path: '/abs/' + src, url: `/html/${id}/index.html?v=1`, kind: 'html', version: '1', html: scanHtmlDoc(text), deps: ['/abs/' + src] };
  }
  if (/\.(jpe?g|webp|svg)$/.test(src)) return { id, path: '/abs/' + src, url: '/media/' + id, kind: 'image', version: '1', width: 1600, height: 1000 };
  if (/\.(mp3|m4a)$/.test(src)) return { id, path: '/abs/' + src, url: '/media/' + id, kind: 'audio', version: '1', duration: fakeDuration.get(src) ?? 120, hasAudio: true };
  if (src.endsWith('.png')) return { id, path: '/abs/' + src, url: '/media/' + id, kind: 'image', version: '1', width: 800, height: 400 };
  if (src.endsWith('.wav')) return { id, path: '/abs/' + src, url: '/media/' + id, kind: 'audio', version: '1', duration: fakeDuration.get(src) ?? 4, hasAudio: true };
  if (src.endsWith('.ttf')) return { id, path: '/abs/' + src, url: '/media/' + id, kind: 'font', version: '1' };
  if (/\.m?js$/.test(src)) return { id, path: '/abs/' + src, url: `/mod/${id}/module.js?v=1`, kind: 'module', version: '1', exports: src.includes('noexport') ? ['init'] : ['init', 'render'] };
  return { id, path: '/abs/' + src, url: '/media/' + id, kind: 'video', version: '1', width: 1280, height: 720, duration: fakeDuration.get(src) ?? 10, fps: 30, hasVideo: true, hasAudio: true, videoStart: 0, formatStart: 0 };
}

export interface Checked {
  project?: RProject;
  issues: Issue[];
  errors: Issue[];
  warnings: Issue[];
}

/** Validate + resolve a raw project object exactly like the loader does, with fake media. */
export function check(raw: unknown, opts: { vendorStatus?(lib: string): string | undefined; vendorVersion?(lib: string): string | undefined; fontInstalled?(family: string): boolean } = {}): Checked {
  const v = validateProject(raw);
  let project: RProject | undefined;
  if (v.input) {
    const media = new Map<string, MediaLookup>();
    for (const ref of collectMediaRefs(v.input)) {
      try {
        media.set(ref.src, { abs: '/abs/' + ref.src, asset: fakeAsset(ref.src) });
      } catch {
        media.set(ref.src, { abs: '/abs/' + ref.src, error: `file not found: /abs/${ref.src}` });
      }
    }
    project = resolveProject(v.input, v.rep, '/abs/project.json', media, { ...v, ...opts }).project;
  }
  const issues: Issue[] = v.rep.issues;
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
