// Component presets: a folder per imported component, in a project ("components/<id>/" next to the
// project file) or in this machine's library (AVE_LIBRARY_DIR, default "library/" in the tool's
// folder; never committed). Layout of a preset folder:
//
//   component.json   what it is (title, category, size, duration, vars, fonts, source, license, notes)
//   clip.html        the converted HTML clip document — what a clip's "src" points to
//   <the item's files, unmodified, at their own paths> (the original composition, its assets)
//   fonts/           font files mapped at import (--font "Family=file")
//   LICENSE.md       source, author, license, what was changed; plus the license text (Apache-2.0.txt)
//   poster.png       a frame rendered at import (the library card)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { TOOL_ROOT } from '../server/paths.ts';
import { readToolConfig } from '../server/config.ts';
import type { HfCategory, HfConverted, HfAnalysis } from './convert.ts';
import type { HfSource } from './registry.ts';
import { TITLE_PRESETS, TITLES_DIR } from '../presets/titles.ts';
import { scanHtmlDoc } from '../core/html-doc.ts';

export interface ComponentMeta {
  ave: 1;
  id: string;
  title: string;
  description: string;
  category: HfCategory | 'opening' | 'chapter' | 'lower-third' | 'corner' | 'info' | 'list' | 'ending';
  tags: string[];
  /** the converted document, relative to the preset folder */
  entry: string;
  size: [number, number] | null;
  duration: number;
  vars: Array<{ name: string; type: string; label?: string; default: unknown; options?: string[] }>;
  fonts: { mapped: Record<string, string>; requested: string[]; fallback: string[] };
  source: { kind: 'hyperframes' | 'builtin'; item: string; type: string; origin: string; registry?: string; importedAt: string; files: Array<{ path: string; sha256: string }> };
  /** the HTML driver its document needs ("gsap" / "hyperframes" need GSAP: hidden when it is turned off) */
  driver?: string;
  license: string;
  author?: string;
  notes: string[];
  /** its script uses GSAP callbacks: render it in time order ("sequential": true on the clip) */
  sequential?: boolean;
}

export interface PresetRef {
  id: string;
  where: 'project' | 'library' | 'builtin';
  dir: string;
  meta: ComponentMeta;
}

/** this machine's component library: AVE_LIBRARY_DIR, else "libraryDir" in ave.config.json, else library/ in the tool folder */
export const libraryRoot = () => (process.env.AVE_LIBRARY_DIR ? path.resolve(process.env.AVE_LIBRARY_DIR) : (readToolConfig().libraryDir ?? path.join(TOOL_ROOT, 'library')));
export const projectComponentsDir = (projectFile: string) => path.join(path.dirname(path.resolve(projectFile)), 'components');
export const libraryComponentsDir = () => path.join(libraryRoot(), 'components');

export const validId = (id: string) => /^[a-z0-9][a-z0-9-]{0,63}$/.test(id);

/** The license line of an item: its own, or the registry's (Apache-2.0) when it names none. */
export function licenseOf(src: HfSource): string {
  return src.item.license?.trim() || 'Apache-2.0 (the license of the hyperframes registry; the item names none of its own)';
}

const LICENSE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'licenses');

/** Write a preset folder (replacing one with the same id when `force`). Returns its folder. */
export function writePreset(
  root: string,
  id: string,
  src: HfSource,
  a: HfAnalysis,
  c: HfConverted,
  fonts: Record<string, string>,
  opts: { force?: boolean; poster?: Buffer } = {},
): { dir: string; meta: ComponentMeta } {
  if (!validId(id)) throw new Error(`"${id}" is not a valid component id (lower-case letters, digits, "-")`);
  const dir = path.join(root, id);
  if (fs.existsSync(dir)) {
    if (!opts.force) throw new Error(`a component "${id}" exists already (${dir}): use --force to replace it, or --id to give this one another name`);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  fs.mkdirSync(dir, { recursive: true });
  // the item's files as they came
  for (const f of src.files) {
    const out = path.join(dir, f.path);
    if (!out.startsWith(dir + path.sep)) throw new Error(`unsafe path in the item: ${f.path}`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, f.bytes);
  }
  const entryDir = path.posix.dirname(a.composition.path.replace(/\\/g, '/'));
  const taken = new Set(src.files.map((f) => f.path.replace(/\\/g, '/')));
  const entryName = taken.has(path.posix.join(entryDir, 'clip.html')) ? 'clip-ave.html' : 'clip.html';
  const entry = entryDir === '.' ? entryName : `${entryDir}/${entryName}`;
  const mapped: Record<string, string> = {};
  for (const [fam, file] of Object.entries(fonts)) {
    const rel = `fonts/${path.basename(file)}`;
    const out = path.join(dir, entryDir, rel);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.copyFileSync(file, out);
    mapped[fam] = rel;
  }
  fs.writeFileSync(path.join(dir, entry), c.html);
  const license = licenseOf(src);
  const meta: ComponentMeta = {
    ave: 1,
    id,
    title: src.item.title || src.item.name,
    description: src.item.description ?? '',
    category: a.category,
    tags: src.item.tags ?? [],
    entry,
    size: c.size,
    duration: c.duration,
    vars: Object.entries(c.vars).map(([name, d]) => ({ name, type: d.type, ...(d.label ? { label: d.label } : {}), default: d.default, ...(d.options ? { options: d.options } : {}) })),
    fonts: { mapped, requested: c.families, fallback: [] },
    source: {
      kind: 'hyperframes',
      item: src.item.name,
      type: src.item.type,
      origin: src.origin,
      ...(src.registry ? { registry: src.registry } : {}),
      importedAt: new Date().toISOString(),
      files: src.files.map((f) => ({ path: f.path, sha256: f.sha256 })),
    },
    license,
    driver: 'hyperframes',
    ...(src.item.author ? { author: src.item.author } : {}),
    notes: [...a.notes, ...c.notes],
  };
  // license and attribution
  const lic: string[] = [
    `# ${meta.title}`,
    '',
    `A hyperframes ${src.item.type.replace('hyperframes:', '')} ("${src.item.name}"), imported with \`ave import hyperframes\` on ${meta.source.importedAt.slice(0, 10)}.`,
    'It is third-party material under its own license, not part of ave.',
    '',
    `- Source: ${src.origin}`,
    `- Author: ${src.item.author ? `${src.item.author}${src.item.authorUrl ? ` (${src.item.authorUrl})` : ''}` : 'the hyperframes project (https://github.com/heygen-com/hyperframes)'}`,
    `- License: ${license}`,
    `- Unmodified files (as fetched): ${src.files.map((f) => `\`${f.path}\``).join(', ')}`,
    `- Modified file: \`${entry}\` — the composition converted to run in ave (the comment at its top lists the changes)`,
  ];
  if (Object.keys(mapped).length) lic.push(`- Font files added at import (their own licenses apply): ${Object.values(mapped).map((f) => `\`${f}\``).join(', ')}`);
  const texts: string[] = [];
  if (/apache/i.test(license)) {
    fs.copyFileSync(path.join(LICENSE_DIR, 'Apache-2.0.txt'), path.join(dir, 'Apache-2.0.txt'));
    texts.push('`Apache-2.0.txt` (Apache License 2.0)');
  }
  const own = src.files.filter((f) => /(^|\/)(license|licence|notice|copying)[^/]*$|ofl[^/]*\.txt$/i.test(f.path)).map((f) => `\`${f.path}\``);
  if (own.length) texts.push(`the item's own ${own.join(', ')}`);
  if (/\bMIT\b/.test(license)) texts.push('for the MIT-licensed parts: the copyright and license notices in those files');
  if (texts.length) lic.push('', `License texts: ${texts.join('; ')}.`);
  fs.writeFileSync(path.join(dir, 'LICENSE.md'), lic.join('\n') + '\n');
  if (opts.poster) fs.writeFileSync(path.join(dir, 'poster.png'), opts.poster);
  fs.writeFileSync(path.join(dir, 'component.json'), JSON.stringify(meta, null, 2) + '\n');
  return { dir, meta };
}

export function updateMeta(dir: string, patch: (m: ComponentMeta) => void): ComponentMeta {
  const f = path.join(dir, 'component.json');
  const m = JSON.parse(fs.readFileSync(f, 'utf8')) as ComponentMeta;
  patch(m);
  fs.writeFileSync(f, JSON.stringify(m, null, 2) + '\n');
  return m;
}

function readPresets(root: string, where: PresetRef['where']): PresetRef[] {
  if (!fs.existsSync(root)) return [];
  const out: PresetRef[] = [];
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const dir = path.join(root, e.name);
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, 'component.json'), 'utf8')) as ComponentMeta;
      if (meta?.ave === 1 && meta.id && meta.entry && fs.existsSync(path.join(dir, meta.entry))) out.push({ id: meta.id, where, dir, meta });
    } catch {
      /* not a preset */
    }
  }
  return out.sort((a, b) => a.meta.title.localeCompare(b.meta.title));
}

/** The title components that come with ave (src/presets/titles.ts): presets like imported ones. */
export function builtinPresets(): PresetRef[] {
  return TITLE_PRESETS.filter((p) => fs.existsSync(path.join(TITLES_DIR, p.id, 'clip.html'))).map((p) => {
    const dir = path.join(TITLES_DIR, p.id);
    const info = scanHtmlDoc(fs.readFileSync(path.join(dir, 'clip.html'), 'utf8'));
    const meta: ComponentMeta = {
      ave: 1,
      id: p.id,
      title: p.title,
      description: p.description,
      category: p.category,
      tags: [],
      entry: 'clip.html',
      size: null,
      duration: p.duration,
      vars: info.vars.map((v) => ({ name: v.name, type: v.type, ...(v.label ? { label: v.label } : {}), default: v.default, ...(v.options ? { options: v.options } : {}) })),
      fonts: { mapped: {}, requested: info.families, fallback: [] },
      source: { kind: 'builtin', item: p.id, type: 'title', origin: 'ave', importedAt: '', files: [] },
      license: 'MIT (part of ave)',
      driver: info.usesGsap ? 'gsap' : 'custom',
      notes: [],
    };
    return { id: p.id, where: 'builtin' as const, dir, meta };
  });
}

/** The presets of a project (if any), of this machine's library, and the built-in title components. */
export function listPresets(projectFile?: string): PresetRef[] {
  return [...(projectFile ? readPresets(projectComponentsDir(projectFile), 'project') : []), ...readPresets(libraryComponentsDir(), 'library'), ...builtinPresets()];
}

const treeHash = (dir: string): string => {
  const h = crypto.createHash('sha256');
  const walk = (rel: string) => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(r);
      else if (e.name !== 'component.json') h.update(r).update(fs.readFileSync(path.join(dir, r)));
    }
  };
  walk('');
  return h.digest('hex');
};

/**
 * A preset ready to use in a project: a project preset as it is; a library preset is copied into the
 * project's components/ first (the same files there already: reused; another component with that
 * id: copied as <id>-2 …). Returns the clip "src" relative to the project file.
 */
export function usePreset(projectFile: string, id: string, where: PresetRef['where']): { src: string; meta: ComponentMeta; copied: boolean } {
  const presets = listPresets(projectFile);
  const p = presets.find((x) => x.id === id && x.where === where);
  if (!p) throw new Error(`no component "${id}" in the ${where === 'project' ? "project's components/" : 'library'}`);
  const projDir = path.dirname(path.resolve(projectFile));
  const rel = (dir: string) => path.relative(projDir, path.join(dir, p.meta.entry)).replace(/\\/g, '/');
  if (where === 'project') return { src: rel(p.dir), meta: p.meta, copied: false };
  // a library or built-in preset: the project gets its own copy
  const root = projectComponentsDir(projectFile);
  const hash = treeHash(p.dir);
  for (let n = 1; n < 100; n++) {
    const target = path.join(root, n === 1 ? id : `${id}-${n}`);
    if (fs.existsSync(target)) {
      if (fs.existsSync(path.join(target, 'component.json')) && treeHash(target) === hash) return { src: rel(target), meta: p.meta, copied: false };
      continue;
    }
    fs.mkdirSync(root, { recursive: true });
    fs.cpSync(p.dir, target, { recursive: true });
    // a built-in title has no component.json of its own: the copy gets one (so the project lists it)
    if (where === 'builtin') fs.writeFileSync(path.join(target, 'component.json'), JSON.stringify({ ...p.meta, source: { ...p.meta.source, importedAt: new Date().toISOString() } }, null, 2) + '\n');
    if (n > 1) updateMeta(target, (m) => (m.id = path.basename(target)));
    return { src: rel(target), meta: p.meta, copied: true };
  }
  throw new Error(`too many components named "${id}" in ${root}`);
}
