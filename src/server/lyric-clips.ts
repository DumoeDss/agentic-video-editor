// Loader step for "lyricMotion" clips (src/plugins/clip-types/lyric-motion.ts), run by loadProject
// after the project is resolved: checks what needs the engine and the disk (the lyrics file, the lyric
// syntax with line numbers, the style, font roles, fonts), and gives every lyric clip what the page
// needs: the engine module (an asset of kind "module", CPU only) and its parameters. Projects without
// lyric clips return at the first line.
import fs from 'node:fs';
import path from 'node:path';
import type { Reporter, JsonPath } from '../core/errors.ts';
import { pathToString } from '../core/errors.ts';
import { walkInputClips } from '../core/validate.ts';
import { allClips } from '../core/resolve.ts';
import { checkLyrics, fmtStamp } from '../core/lyrics.ts';
import { didYouMean, suggest } from '../core/strings.ts';
import { fmtSec } from '../core/time.ts';
import type { AssetInfo, RClip, RProject } from '../core/types.ts';
import { ENGINE_NAME, engineEntry, engineMeta, howToPoint, locateEngine, lyricBundle, readToolConfig, type EngineMeta, type FontMapEntry } from './lyric-engine.ts';
import { installedFamilies } from './system-fonts.ts';
import { assetFromProbe, probe } from './probe.ts';

export const LYRIC_TYPE = 'lyricMotion';

/** design aspects the engine has, as width / height */
const ASPECTS: Array<[string, number]> = [
  ['16:9', 16 / 9],
  ['9:16', 9 / 16],
  ['1:1', 1],
  ['4:5', 4 / 5],
  ['21:9', 21 / 9],
  ['4:3', 4 / 3],
  ['3:4', 3 / 4],
];

export function aspectFor(w: number, h: number): { aspect: string; exact: boolean } {
  const r = w / h;
  let best = ASPECTS[0];
  for (const a of ASPECTS) if (Math.abs(Math.log(a[1] / r)) < Math.abs(Math.log(best[1] / r))) best = a;
  return { aspect: best[0], exact: Math.abs(Math.log(best[1] / r)) < 0.01 };
}

/** The engine's project fields from a clip's (validated) fields. */
export function engineProject(c: any, fps: number, aspect: string): Record<string, unknown> {
  const p: Record<string, unknown> = {
    style: c.look ?? 'noir',
    seed: c.seed ?? 1,
    lang: c.lang ?? 'auto',
    typeset: !!c.typeset,
    unify: !!c.unify,
    centerFree: !!c.centerFree,
    centerDir: c.centerDir ?? 'tb',
    title: c.title ?? '',
    artist: c.artist ?? '',
    aspect,
    fps,
    keyBg: 'off',
  };
  for (const [k, v] of Object.entries(c.parts ?? {})) p[k] = v;
  if (c.fx) p.fx = { ...c.fx, ...(c.fx.koma !== undefined ? { onTwos: c.fx.koma !== 0 } : {}) };
  p.timing = { snap: false, ...(c.timing?.lineScale !== undefined ? { lineScale: c.timing.lineScale } : {}), ...(c.timing?.start !== undefined ? { offset: c.timing.start } : {}) };
  if (c.colors) {
    const o = c.colors;
    p.colors = { enabled: !!(o.bg || o.fg || o.sub), bg: o.bg, fg: o.fg, sub: o.sub, accentOn: !!(o.accent || o.ghostA || o.ghostB), accent: o.accent, ghostA: o.ghostA, ghostB: o.ghostB };
  }
  if (c.fontRoles) p.fonts = { ...c.fontRoles };
  return p;
}

interface Prepared {
  path: Array<string | number>;
  lyrics: string;
  project: Record<string, unknown>;
  lines: Array<{ row: number; text: string; start: number; end: number; stamp: number | null }>;
  cuts: Array<[number, number]>;
  file?: string;
  missingFonts: string[];
}

const familyOf = (f: string) => String(f).replace(/^\s*["']|["']\s*$/g, '').trim();
const GENERIC = new Set(['sans-serif', 'serif', 'monospace', 'cursive', 'fantasy', 'system-ui']);

/**
 * Check every lyric clip of a validated project input; when the project resolved, attach the engine
 * module and the parameters to the resolved clips. `file` = the project file (lyrics files are relative to it).
 */
export async function prepareLyricClips(input: any, project: RProject | undefined, rep: Reporter, file: string): Promise<void> {
  const found = [...walkInputClips(input)].filter((x) => x.clip.type === LYRIC_TYPE);
  if (!found.length) return;
  const cfg = readToolConfig();
  for (const p of cfg.problems) rep.warn([], `ave.config.json: ${p}`);
  const dir = path.dirname(file);
  const { engine, error } = locateEngine(cfg);
  let meta: EngineMeta | null = null;
  if (engine) {
    try {
      meta = engineMeta(engine);
    } catch (e) {
      for (const { path: p } of found) rep.error([...p, 'type'], `the ${ENGINE_NAME} engine at ${engine.root} could not be loaded: ${(e as Error).message}`);
      return;
    }
  } else for (const { path: p } of found) rep.error([...p, 'type'], error!);

  const fps = input.canvas?.fps ?? 30;
  const projectFonts = new Set<string>((input.fonts ?? []).filter(Boolean).map((f: any) => String(f.family).toLowerCase()));
  const mapped = new Map(Object.entries(cfg.fonts ?? {}).map(([k, v]) => [k.toLowerCase(), { family: k, files: v }]));
  let installed: Set<string> | null = null;
  const has = (fam: string) => {
    const f = fam.toLowerCase();
    if (projectFonts.has(f) || mapped.has(f)) return true;
    installed ??= installedFamilies();
    return installed.has(f);
  };
  const resolved = new Map<string, RClip>();
  if (project) for (const { clip } of allClips(project)) if (clip.type === LYRIC_TYPE && !clip.scope) resolved.set(clip.path, clip);
  const prepared: Prepared[] = [];
  const fontsWanted = new Map<string, { family: string; files: FontMapEntry }>();

  for (const { clip: c, path: at } of found) {
    const P = (k: string): JsonPath => [...at, k];
    // ---- lyric text
    let text: string | null = null;
    let lyricsAt: JsonPath = P('lyrics');
    let fileRel: string | undefined;
    if (c.lyrics !== undefined && c.lyricsFile !== undefined) rep.error(P('lyricsFile'), `give either "lyrics" (the text) or "lyricsFile" (a text file), not both`);
    else if (c.lyrics === undefined && c.lyricsFile === undefined)
      rep.error(at, `"lyrics" (text, "[mm:ss.xx]line" per line) or "lyricsFile" (a text file with such lines, relative to the project file) is required for lyricMotion clips`);
    else if (c.lyricsFile !== undefined) {
      lyricsAt = P('lyricsFile');
      fileRel = c.lyricsFile;
      const abs = path.resolve(dir, c.lyricsFile);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        let msg = `lyrics file not found: ${abs}`;
        try {
          const s = suggest(path.basename(abs), fs.readdirSync(path.dirname(abs)));
          if (s) msg += `; did you mean "${path.join(path.dirname(c.lyricsFile), s).replace(/\\/g, '/')}"?`;
        } catch {
          msg += `; folder does not exist: ${path.dirname(abs)}`;
        }
        rep.error(lyricsAt, msg);
      } else {
        const buf = fs.readFileSync(abs);
        text = buf.toString('utf8').replace(/^\uFEFF/, '');
        if (text.includes('\uFFFD')) rep.warn(lyricsAt, `"${c.lyricsFile}" is not valid UTF-8; save it as UTF-8 (some characters are lost)`);
      }
    } else text = c.lyrics;
    if (text !== null) {
      const chk = checkLyrics(text);
      const where = fileRel ? `${fileRel} ` : '';
      for (const i of chk.issues) (i.severity === 'error' ? rep.error : rep.warn).call(rep, lyricsAt, i.row ? `${where}line ${i.row}: ${i.message}` : `${where}${i.message}`);
      if (chk.lines.length && !chk.lines.some((l) => l.times.length) && !chk.issues.some((i) => i.severity === 'error'))
        rep.warn(lyricsAt, `${where}no line has a time stamp: the engine estimates the times (about 1–5 s per line from its length); write "[mm:ss.xx]" at the start of each line to time them`);
    }
    if (!meta) continue;
    const J = meta.J;
    // ---- style, font roles
    const styleKeys = meta.styles.map((s) => s.key);
    let styleOk = true;
    if (c.look !== undefined && !styleKeys.includes(c.look)) {
      styleOk = false;
      rep.error(P('look'), `unknown look (engine style) "${c.look}"${didYouMean(c.look, styleKeys)}; the engine (${ENGINE_NAME} ${meta.version}) has: ${meta.styles.map((s) => `${s.key} (${s.name})`).join(', ')}`);
    }
    for (const [role, key] of Object.entries(c.fontRoles ?? {}) as Array<[string, string]>) {
      if (!J.FONTS[key]) rep.error([...at, 'fontRoles', role], `unknown font key "${key}"${didYouMean(key, Object.keys(J.FONTS))}; the engine's font keys: ${Object.keys(J.FONTS).join(', ')}`);
    }
    if (c.beatSync && !(input.bpm > 0)) rep.error(P('beatSync'), `"beatSync" uses the project's beat grid: set the project's "bpm" (and "beatOffset")`);
    if (text === null || !styleOk) continue;
    // ---- the box and the design aspect
    const rc = resolved.get(pathToString(at));
    const box = rc?.size ?? [input.canvas.width, input.canvas.height];
    let aspect = c.aspect && c.aspect !== 'auto' ? c.aspect : aspectFor(box[0], box[1]).aspect;
    if ((!c.aspect || c.aspect === 'auto') && !aspectFor(box[0], box[1]).exact)
      rep.warn(P('aspect'), `the clip box ${Math.round(box[0])}×${Math.round(box[1])} has none of the engine's aspects (16:9, 9:16, 1:1, 4:5, 21:9, 4:3, 3:4): drawn as ${aspect}, centred in the box`);
    else if (c.aspect && c.aspect !== 'auto' && Math.abs(Math.log(box[0] / box[1] / ASPECTS.find((x) => x[0] === c.aspect)![1])) > 0.01)
      rep.warn(P('aspect'), `"aspect": "${c.aspect}" differs from the clip box ${Math.round(box[0])}×${Math.round(box[1])}: drawn at ${c.aspect}, centred in the box`);
    const project0 = engineProject(c, fps, aspect);
    // ---- plan in Node: line times for the editor and checks, the fonts it draws with
    let plan: any;
    try {
      plan = J.plan({ ...J.defaultProject(), ...project0, lyrics: text, fx: { ...J.defaultProject().fx, ...((project0.fx as object) ?? {}) }, timing: { ...J.defaultProject().timing, ...(project0.timing as object) } }, null);
    } catch (e) {
      rep.error(lyricsAt, `the engine could not lay out these lyrics: ${(e as Error).message}`);
      continue;
    }
    const offset: number = c.offset ?? 0;
    const lines = (plan.lines as any[]).map((l) => ({ row: (l.src ?? 0) + 1, text: String(l.text ?? ''), start: l.start - offset, end: l.end - offset, stamp: l.lrc ?? null }));
    if (rc) {
      // lines outside the clip: one warning per clip (showing a part of the lyrics in a clip is normal)
      const after = lines.filter((l) => l.start >= rc.duration - 1e-6);
      const before = lines.filter((l) => l.end <= 1e-6);
      const q = (ls: typeof lines) => (ls.length === 1 ? `line ${ls[0].row} ("${ls[0].text.slice(0, 16)}")` : `lines ${ls.map((l) => l.row).join(', ')}`);
      const parts: string[] = [];
      if (before.length) parts.push(`${q(before)} end${before.length === 1 ? 's' : ''} before the clip starts`);
      if (after.length) parts.push(`${q(after)} start${after.length === 1 ? 's' : ''} after the clip ends (${fmtSec(after[0].start)}s into a ${fmtSec(rc.duration)}s clip)`);
      if (parts.length) rep.warn(lyricsAt, `${fileRel ? `${fileRel}: ` : ''}${parts.join(' and ')}${offset ? ` (offset ${offset}s)` : ''}: not shown`);
    }
    // ---- fonts: what the plan draws with, and what the browser will really use
    const keys: string[] = J.fontsOfPlan(plan);
    J.setLang(plan.lang);
    const faces: Array<{ family: string; weight: unknown; fb: string; roles: string[] }> = [];
    const addFace = (family: string, weight: unknown, fb: string, role: string) => {
      const fam = familyOf(family);
      const f = faces.find((x) => x.family === fam);
      if (f) {
        if (!f.roles.includes(role)) f.roles.push(role);
      } else faces.push({ family: fam, weight, fb, roles: [role] });
    };
    for (const k of keys.filter((x) => x !== '@var' && J.FONTS[x])) {
      const f = J.faceOf(k);
      addFace(f.family, f.weight, f.fb ?? '', k);
    }
    for (const b of J.langBaseFaces(keys)) addFace(b.family, b.weight, J.FONTS.gothic_bold.fb, 'language base');
    if (keys.includes('@var')) {
      addFace('Noto Sans JP', '100–900', J.FONTS.gothic_bold.fb, 'variable weight');
      addFace('Noto Serif JP', '200–900', J.FONTS.mincho.fb, 'variable weight');
    }
    const missing: string[] = [];
    const notes: string[] = [];
    for (const f of faces) {
      const m = mapped.get(f.family.toLowerCase());
      if (m && !projectFonts.has(f.family.toLowerCase())) fontsWanted.set(f.family.toLowerCase(), m);
      if (has(f.family)) continue;
      const stack = f.fb.split(',').map(familyOf).filter(Boolean);
      const fb = stack.find((s) => !GENERIC.has(s) && has(s)) ?? stack.find((s) => GENERIC.has(s)) ?? 'the browser default';
      missing.push(f.family);
      notes.push(`"${f.family}" (${f.roles.join(', ')}) → drawn with "${fb}"`);
    }
    if (notes.length)
      rep.warn(
        P('look'),
        `look "${c.look ?? 'noir'}" uses fonts that are not available here (not installed, not in the project's "fonts", not in the font map of ave.config.json): ${notes.join('; ')}. ` +
          `To get the real faces, add the font files to the project ("fonts": [{"family": "${missing[0]}", "src": "fonts/…"}]) or map the family to a local file in ave.config.json ("fonts": {"${missing[0]}": "D:/fonts/…"})`,
      );
    prepared.push({ path: at, lyrics: text, project: project0, lines, cuts: (plan.cuts as any[]).map((x) => [x.start - offset, x.end - offset]), file: fileRel, missingFonts: missing });
  }

  if (!project || !engine || !meta || rep.errorCount > 0) return;
  // ---- attach: the engine module (one asset for every lyric clip; each clip runs its own instance)
  let asset: AssetInfo;
  try {
    const entry = engineEntry(engine);
    const b = await lyricBundle(entry);
    const lyricFiles = prepared.filter((x) => x.file).map((x) => path.resolve(dir, x.file!));
    asset = { id: b.id, path: entry, url: `/mod/${b.id}/module.js?v=${b.version}`, kind: 'module', version: b.version, exports: b.exports, deps: [...b.deps, ...engine.files, ...lyricFiles], cpu: true };
  } catch (e) {
    for (const x of prepared) rep.error([...x.path, 'type'], `the ${ENGINE_NAME} engine module could not be built: ${(e as Error).message}. ${howToPoint()}`);
    return;
  }
  project.assets[asset.id] = asset;
  project.lyricEngine = { version: meta.version, root: engine.root, styles: meta.styles, fontKeys: Object.keys(meta.J.FONTS) };
  // font map entries for families the clips use
  for (const { family, files } of fontsWanted.values()) {
    // one file: every weight (a variable font, or one face used for all weights)
    const list = typeof files === 'string' ? [['100 900', files]] : Object.entries(files);
    for (const [weight, f] of list) {
      if (!fs.existsSync(f)) {
        rep.warn([], `ave.config.json: font file for "${family}" not found: ${f}`);
        continue;
      }
      try {
        const a = assetFromProbe(await probe(f));
        project.assets[a.id] = a;
        if (!project.fonts.some((x) => x.asset === a.id && x.family === family)) project.fonts.push({ family, asset: a.id, weight: String(weight), style: 'normal' });
      } catch (e) {
        rep.warn([], `ave.config.json: font file for "${family}" cannot be read: ${(e as Error).message}`);
      }
    }
  }
  for (const x of prepared) {
    const rc = resolved.get(pathToString(x.path));
    if (!rc) continue;
    const c = rc.props;
    rc.asset = asset.id;
    let beats: number[] | undefined;
    if (c.beatSync && project.timing?.bpm) {
      const step = 60 / project.timing.bpm;
      const off = c.offset ?? 0;
      beats = [];
      for (let t = project.timing.beatOffset; t < rc.end + step; t += step) if (t >= rc.start - step) beats.push(+(t - rc.start + off).toFixed(4));
    }
    c.params = {
      lyrics: x.lyrics,
      project: x.project,
      transparent: (c.mode ?? 'layer') === 'layer',
      offset: c.offset ?? 0,
      glyphRes: c.glyphRes ?? 768,
      clip: rc.id,
      expectMissing: x.missingFonts,
      ...(beats ? { beats } : {}),
    };
    // for the editor: where each line is (clip time) and where it is written
    c.lyricInfo = { lines: x.lines, cuts: x.cuts, file: x.file ?? null, stamps: x.lines.map((l) => (l.stamp === null ? null : fmtStamp(l.stamp))) };
  }
}
