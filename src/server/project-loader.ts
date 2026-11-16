// Load a project file from disk: parse (JSONC), validate (zod), probe media, resolve.
import fs from 'node:fs';
import path from 'node:path';
import '../core/registries.ts';
import { parseJsonc, JsonParseError } from '../core/jsonc.ts';
import { validateProject } from '../core/validate.ts';
import type { Issue, JsonPath } from '../core/errors.ts';
import { allClips, collectMediaRefs, resolveProject, type MediaLookup } from '../core/resolve.ts';
import { didYouMean } from '../core/strings.ts';
import { suggest } from '../core/strings.ts';
import { assetFromProbe, probe, sha1 } from './probe.ts';
import { getPtsIndex } from './vframes.ts';
import { bundleModule } from './modules.ts';
import { parseShaderFile } from '../core/shader-source.ts';
import { loadHtmlAsset } from './html-assets.ts';
import { vendorStatus, vendorVersion } from './vendor.ts';
import { prepareLyricClips } from './lyric-clips.ts';
import { installedFamilies } from './system-fonts.ts';
import { TOOL_ROOT } from './paths.ts';
import { stackSource, textFontStacks, idList } from '../core/font-usage.ts';
import { missingFontHint, provideFamilies } from './font-attach.ts';
import { storeFamily } from './font-store.ts';

/** HTML clips' font stacks are checked against the fonts installed here (read once, cached on disk). */
const fontInstalled = (family: string) => installedFamilies().has(family.toLowerCase());
import type { RClip, RProject } from '../core/types.ts';
import { loadLutAsset } from './lut-asset.ts';

export interface LoadResult {
  ok: boolean;
  file: string;
  project?: RProject;
  issues: Issue[];
}

/** "examples/assets/…": the example media, made by a script (one hint per load is enough). */
const isExampleMedia = (abs: string) => path.resolve(abs).toLowerCase().startsWith(path.join(TOOL_ROOT, 'examples', 'assets').toLowerCase() + path.sep);

function missingFileMessage(abs: string, src: string, hint: { given: boolean }): string {
  let msg = `file not found: ${abs}`;
  if (!path.isAbsolute(src)) msg += ` (from "${src}", relative to the project file's folder)`;
  const dir = path.dirname(abs);
  if (fs.existsSync(dir)) {
    try {
      const names = fs.readdirSync(dir);
      const s = suggest(path.basename(abs), names);
      if (s) msg += `; did you mean "${path.join(path.dirname(src), s).replace(/\\/g, '/')}"?`;
    } catch {
      /* ignore */
    }
  } else msg += `; folder does not exist: ${dir}`;
  // the example media are made by a script, not stored in the repository
  if (isExampleMedia(abs) && !hint.given) {
    hint.given = true;
    msg += ' — the example media are generated, not part of the checkout: run "npm run assets" once in the ave folder (ffmpeg, ~20 s)';
  }
  return msg;
}

/**
 * Load, validate, probe and resolve a project. `stack` = the chain of project files that include
 * this one as a nested composition (cycle detection).
 */
export async function loadProject(file: string, stack: string[] = [], text?: string): Promise<LoadResult> {
  const abs = path.resolve(file);
  if (text === undefined && !fs.existsSync(abs)) {
    return { ok: false, file: abs, issues: [{ severity: 'error', path: '', message: `project file not found: ${abs}` }] };
  }
  let raw: unknown;
  try {
    // `text`: the editor's not-yet-saved version of the file (validated before it is written)
    raw = parseJsonc(text ?? fs.readFileSync(abs, 'utf8'));
  } catch (e) {
    if (e instanceof JsonParseError) {
      return {
        ok: false,
        file: abs,
        issues: [{ severity: 'error', path: '', message: `${e.message}${e.snippet ? `\n${e.snippet}` : ''}` }],
      };
    }
    throw e;
  }
  const v = validateProject(raw);
  if (!v.input) return { ok: false, file: abs, issues: v.rep.issues };
  const input: any = v.input;

  // probe all referenced media (in parallel)
  const dir = path.dirname(abs);
  const media = new Map<string, MediaLookup>();
  const refs = collectMediaRefs(input);
  const kindOf = new Map(refs.map((r) => [r.src, r.kind]));
  const nestedProjects = new Map<string, RProject>();
  const assetsHint = { given: false };
  await Promise.all(
    [...new Set(refs.map((r) => r.src))].map(async (src) => {
      const p = path.resolve(dir, src);
      if (!fs.existsSync(p)) {
        media.set(src, { abs: p, error: missingFileMessage(p, src, assetsHint) });
        return;
      }
      if (kindOf.get(src) === 'comp') {
        const chain = [...stack, abs];
        if (chain.some((x) => x.toLowerCase() === p.toLowerCase())) {
          media.set(src, { abs: p, error: `composition cycle: ${[...chain, p].map((x) => path.basename(x)).join(' → ')}` });
          return;
        }
        const nested = await loadProject(p, chain);
        if (!nested.ok || !nested.project) {
          const errs = nested.issues.filter((i) => i.severity === 'error');
          media.set(src, {
            abs: p,
            error: `nested project "${src}" is invalid (${errs.length} error(s)): ${errs
              .slice(0, 3)
              .map((i) => `${i.path || '(root)'}: ${i.message}`)
              .join(' | ')}`,
          });
          return;
        }
        const np = nested.project;
        const id = sha1('comp|' + p.toLowerCase()).slice(0, 12);
        scopeClips(np, id);
        nestedProjects.set(id, np);
        const deps = [p, ...Object.values(np.assets).flatMap((a) => [a.path, ...(a.deps ?? [])])];
        const version = sha1(deps.map((d) => `${d}|${fileSig(d)}`).join('|')).slice(0, 12);
        media.set(src, {
          abs: p,
          asset: { id, path: p, url: '', kind: 'comp', version, width: np.width, height: np.height, duration: np.duration, fps: np.fps, hasVideo: true, deps },
        });
        return;
      }
      if (kindOf.get(src) === 'shader') {
        // custom shader file: parsed here, compiled by the page (errors with file:line there)
        try {
          const text = fs.readFileSync(p, 'utf8');
          const info = parseShaderFile(text);
          media.set(src, {
            abs: p,
            asset: { id: sha1('shader|' + p.toLowerCase()).slice(0, 12), path: p, url: '', kind: 'shader', version: sha1(text).slice(0, 12), shader: info, deps: [p] },
          });
        } catch (e) {
          media.set(src, { abs: p, error: `shader "${src}" cannot be read: ${(e as Error).message}` });
        }
        return;
      }
      if (kindOf.get(src) === 'lut') {
        media.set(src, loadLutAsset(p, src)); // .cube of a grade layer (docs/color.md)
        return;
      }
      if (kindOf.get(src) === 'html') {
        try {
          media.set(src, { abs: p, asset: loadHtmlAsset(p) });
        } catch (e) {
          media.set(src, { abs: p, error: `HTML file "${src}" cannot be read: ${(e as Error).message}` });
        }
        return;
      }
      if (kindOf.get(src) === 'module') {
        try {
          const b = await bundleModule(p);
          media.set(src, {
            abs: p,
            asset: { id: b.id, path: p, url: `/mod/${b.id}/module.js?v=${b.version}`, kind: 'module', version: b.version, exports: b.exports, deps: b.deps },
          });
        } catch (e) {
          media.set(src, { abs: p, error: `module "${src}" cannot be built: ${(e as Error).message}` });
        }
        return;
      }
      try {
        const info = await probe(p);
        const asset = assetFromProbe(info);
        if (asset.kind === 'video') {
          const idx = await getPtsIndex(asset);
          asset.videoStart = idx.first;
        }
        media.set(src, { abs: p, asset });
      } catch (e) {
        media.set(src, { abs: p, error: (e as Error).message });
      }
    }),
  );
  const res = resolveProject(input, v.rep, abs, media, { ...v, vendorStatus, vendorVersion, fontInstalled });
  if (res.project && nestedProjects.size) {
    attachComps(res.project, nestedProjects);
    for (const { clip: c } of allClips(res.project)) {
      const hide = c.type === 'comp' ? (c.props.hideTracks as string[] | undefined) : undefined;
      const np = hide && res.project.comps?.[c.asset!];
      if (!np) continue;
      const ids = np.tracks.map((t) => t.id);
      hide!.forEach((id, i) => {
        if (!ids.includes(id)) v.rep.error([...c.jsonPath, 'hideTracks', i], `"${c.props.src}" has no track "${id}"${didYouMean(id, ids)}; its tracks: ${ids.join(', ')}`);
      });
    }
    for (const t of res.project.tracks)
      for (const c of t.clips)
        if (c.type === 'comp' && !c.props.muted && Math.abs((c.props.speed ?? 1) - 1) > 1e-9 && Object.values(res.project.comps?.[c.asset!]?.assets ?? {}).some((a) => a.hasAudio))
          v.rep.warn([...c.jsonPath, 'speed'], `the audio of a nested composition is only mixed at speed 1; at speed ${c.props.speed} it is left out`);
  }
  if (res.project) markCpuModules(res.project);
  if (res.project) await textFontWarnings(res.project, (path, msg) => v.rep.warn(path, msg));
  await prepareLyricClips(input, res.project, v.rep, abs);
  const issues = v.rep.issues;
  return { ok: !!res.project && !issues.some((i) => i.severity === 'error'), file: abs, project: res.project, issues };
}

/**
 * Text clips' fonts: a family the font store has (or fetches now, when the command draws) is loaded from the
 * store; a stack nothing provides here (not in the project's fonts, not installed, not fetched) is warned.
 */
async function textFontWarnings(p: RProject, warn: (path: JsonPath, msg: string) => void): Promise<void> {
  const own = new Set(p.fonts.map((f) => f.family.toLowerCase()));
  const stacks = textFontStacks(p);
  const want = new Set<string>();
  for (const u of stacks) {
    const first = u.stack[0];
    if (!first || own.has(first.toLowerCase())) continue;
    if (storeFamily(first) || stackSource(u.stack, own, fontInstalled).source === 'missing') want.add(first);
  }
  const got = want.size ? await provideFamilies(p, [...want]) : new Map();
  const own2 = new Set(p.fonts.map((f) => f.family.toLowerCase()));
  for (const u of stacks) {
    if (stackSource(u.stack, own2, fontInstalled).source !== 'missing') continue;
    const names = u.stack.map((f) => `"${f}"`).join(', ');
    const hint = missingFontHint(got.get(u.stack[0]?.toLowerCase() ?? ''));
    warn(
      u.path,
      `font ${names} (text ${idList(u.clips)}) is not installed on this machine and not in the project's "fonts": the text is drawn with a fallback font ` +
        `(Segoe UI / Microsoft YaHei / PingFang SC / Noto Sans …) and its width changes${hint ? ` — ${hint}` : ''}; or add a font file to "fonts" ({ "family": ${JSON.stringify(u.stack[0])}, "src": "fonts/….ttf" }) ` +
        `or pick an installed font (ave fonts lists them)`,
    );
  }
}

/** Module files whose every clip says "gpu": false draw only on CPU 2D canvases: AssetInfo.cpu. */
export function markCpuModules(p: RProject): void {
  const cpu = new Map<string, boolean>();
  for (const { clip } of allClips(p)) if (clip.type === 'module' && clip.asset) cpu.set(clip.asset, (cpu.get(clip.asset) ?? true) && clip.props.gpu === false);
  for (const [id, yes] of cpu) if (yes && p.assets[id]) p.assets[id].cpu = true;
  for (const c of Object.values(p.comps ?? {})) markCpuModules(c);
}

function fileSig(f: string): string {
  try {
    const st = fs.statSync(f);
    return `${st.size}:${st.mtimeMs}`;
  } catch {
    return 'missing';
  }
}

/** Mark every clip of a nested project with its composition id (ids of different files may repeat). */
function scopeClips(p: RProject, id: string): void {
  const mark = (c: RClip) => {
    if (c.scope === undefined) c.scope = id;
    c.children?.forEach(mark);
    if (c.maskClip) mark(c.maskClip);
  };
  for (const t of p.tracks) t.clips.forEach(mark);
}

/** Make nested compositions (and theirs) available to the renderer, with their media and fonts. */
function attachComps(p: RProject, nested: Map<string, RProject>): void {
  p.comps ??= {};
  for (const [id, np] of nested) {
    p.comps[id] = np;
    if (np.gpu) p.gpu = true;
    if (np.html) p.html = true;
    if (np.browserFeatures) p.browserFeatures = [...new Set([...(p.browserFeatures ?? []), ...np.browserFeatures])];
    if (np.network === 'offline' || (np.network === 'allow' && !p.network)) p.network = np.network;
    for (const [k, v] of Object.entries(np.comps ?? {})) p.comps[k] = v;
    Object.assign(p.assets, np.assets);
    for (const f of np.fonts) if (!p.fonts.some((x) => x.asset === f.asset && x.family === f.family && x.weight === f.weight && x.style === f.style)) p.fonts.push(f);
  }
}
