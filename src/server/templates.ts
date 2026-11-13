// Project templates (templates/<id>/): a commented project file, the placeholder media it uses (made with
// ffmpeg: src/server/placeholders.ts), and the built-in title components / files it needs. Used by
// `ave init --template <id>` and the editor's "New project". "blank" is the minimal starter.
import fs from 'node:fs';
import path from 'node:path';
import { TOOL_ROOT } from './paths.ts';
import { makePlaceholders, type PlaceholderSpec } from './placeholders.ts';
import { TITLES_DIR } from '../presets/titles.ts';
import { parseJsonc } from '../core/jsonc.ts';

export const TEMPLATES_DIR = path.join(TOOL_ROOT, 'templates');

export interface TemplateInfo {
  id: string;
  /** place in lists */
  order?: number;
  title: string;
  titleZh: string;
  description: string;
  descriptionZh: string;
  placeholders: PlaceholderSpec[];
  /** built-in title components copied to components/<id>/ */
  components?: string[];
  /** other files of the template folder copied as they are (lyrics …) */
  files?: string[];
  /** "lyric-engine": its lyric clips need the user's local lyric-motion engine */
  needs?: string;
  /** canvas of the project (read from it) */
  canvas: { width: number; height: number; fps: number };
}

export function listTemplates(): TemplateInfo[] {
  if (!fs.existsSync(TEMPLATES_DIR)) return [];
  return fs
    .readdirSync(TEMPLATES_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(TEMPLATES_DIR, e.name, 'template.json')))
    .map((e) => readTemplate(e.name))
    .sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.id.localeCompare(b.id));
}

export function readTemplate(id: string): TemplateInfo {
  const dir = path.join(TEMPLATES_DIR, id);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'template.json'), 'utf8'));
  const project = parseJsonc(fs.readFileSync(path.join(dir, 'project.json'), 'utf8')) as any;
  return { id, ...meta, canvas: { width: project.canvas.width, height: project.canvas.height, fps: project.canvas.fps } };
}

/** The template's project file text (comments kept). */
export function templateText(id: string): string {
  return fs.readFileSync(path.join(TEMPLATES_DIR, id, 'project.json'), 'utf8');
}

/** The minimal starter (ave init without a template): a gradient and a title. */
export function minimalProject(name: string, width = 1920, height = 1080, fps = 30): object {
  return {
    schemaVersion: 1,
    name,
    canvas: { width, height, fps, background: '#0b0d12' },
    tracks: [
      {
        id: 'bg',
        type: 'visual',
        clips: [
          {
            id: 'bg-gradient',
            type: 'gradient',
            start: 0,
            duration: 4,
            gradient: { type: 'linear', angle: 135, stops: [{ offset: 0, color: '#1e293b' }, { offset: 1, color: '#0f172a' }] },
          },
        ],
      },
      {
        id: 'titles',
        type: 'visual',
        clips: [
          {
            id: 'title',
            type: 'text',
            start: 0.3,
            duration: 3.4,
            text: 'Hello',
            fontSize: Math.round(height / 9),
            fontWeight: 700,
            color: '#ffffff',
            position: [width / 2, height / 2],
            animIn: { type: 'slideUp', duration: 0.6 },
            animOut: { type: 'fade', duration: 0.4 },
          },
        ],
      },
    ],
  };
}

/**
 * Write a project from a template ("blank": the minimal starter): the project file, its placeholder media
 * (missing ones only), the title components and files it uses. Returns the files written.
 */
export async function createFromTemplate(id: string, file: string, opts: { force?: boolean } = {}): Promise<string[]> {
  if (fs.existsSync(file) && !opts.force) throw new Error(`${file} already exists (use --force to overwrite)`);
  const dir = path.dirname(file);
  const name = path.basename(file, path.extname(file));
  fs.mkdirSync(dir, { recursive: true });
  if (id === 'blank') {
    fs.writeFileSync(file, JSON.stringify(minimalProject(name), null, 2) + '\n');
    return [file];
  }
  const t = listTemplates().find((x) => x.id === id);
  if (!t) throw new Error(`no template "${id}"; templates: ${listTemplates().map((x) => x.id).join(', ')}`);
  const written: string[] = [];
  fs.writeFileSync(file, templateText(id).replace(/("name"\s*:\s*)"[^"]*"/, (_, a) => `${a}${JSON.stringify(name)}`));
  written.push(file);
  for (const c of t.components ?? []) {
    const to = path.join(dir, 'components', c);
    if (!fs.existsSync(path.join(to, 'clip.html'))) {
      fs.cpSync(path.join(TITLES_DIR, c), to, { recursive: true });
      written.push(path.join(to, 'clip.html'));
    }
  }
  for (const f of t.files ?? []) {
    const to = path.join(dir, f);
    if (!fs.existsSync(to)) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(TEMPLATES_DIR, id, f), to);
      written.push(to);
    }
  }
  written.push(...(await makePlaceholders(dir, t.placeholders)));
  return written;
}
