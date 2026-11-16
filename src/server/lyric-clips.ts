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
import { checkLyrics, cleanLyrics, fmtStamp, skippedNote } from '../core/lyrics.ts';
import { didYouMean, suggest } from '../core/strings.ts';
import { fmtSec } from '../core/time.ts';
import type { AssetInfo, RClip, RProject } from '../core/types.ts';
import { ENGINE_NAME, engineEntry, engineMeta, howToPoint, locateEngine, lyricBundle, readToolConfig, type EngineMeta } from './lyric-engine.ts';
import { installedFamilies } from './system-fonts.ts';
import { missingFontHint, provideFamilies } from './font-attach.ts';
import { storeFamily } from './font-store.ts';
import { resolvePins, type PinIssue, type Resolved } from './lyric-pins.ts';
import { partSelection, rangeKeep, schemeSubset } from './lyric-select.ts';
import { applyPlanPatch, type LineParts, type PlanPatch } from '../core/lyric-parts.ts';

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

/** The whole engine project a plan is made from: the engine's defaults, the clip's fields, the lyrics (merged as the page does). */
export function enginePlanProject(J: any, project0: Record<string, any>, lyrics: string): Record<string, any> {
  const base = J.defaultProject();
  const p: Record<string, any> = { ...base, ...project0, lyrics };
  for (const k of ['fx', 'timing', 'colors']) if (project0[k]) p[k] = { ...base[k], ...project0[k] };
  return p;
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
  /** the font families the plan draws with, and what for (ave fonts --project) */
  fonts: Array<{ family: string; roles: string[] }>;
  /** pinned parts: ave's part of them, applied to the plan in the page too */
  patch: PlanPatch | null;
  /** every line with the parts of its shots (for `ave lyric` and the editor) */
  parts: LineParts[];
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
  // the project's own fonts and its "fontMap" (family names the engine asks for -> local files) are
  // loaded by every page; everything else must be installed
  const projectFonts = new Set<string>([...(input.fonts ?? []).filter(Boolean).map((f: any) => String(f.family)), ...Object.keys(input.fontMap ?? {})].map((f) => f.toLowerCase()));
  let installed: Set<string> | null = null;
  const has = (fam: string) => {
    const f = fam.toLowerCase();
    if (projectFonts.has(f)) return true;
    installed ??= installedFamilies();
    return installed.has(f);
  };
  const resolved = new Map<string, RClip>();
  if (project) for (const { clip } of allClips(project)) if (clip.type === LYRIC_TYPE && !clip.scope) resolved.set(clip.path, clip);
  const prepared: Prepared[] = [];
  // not problems: printed by validate as notes (a valid project only)
  const projectNotes: Array<{ path: string; message: string }> = [];
  const flushNotes = () => {
    if (project && projectNotes.length) project.notes = [...(project.notes ?? []), ...projectNotes.splice(0)];
  };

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
      // lines that are not lyrics (credits as JSON or "作词 : …", header tags, bare time stamps): left out, one note
      if (chk.skipped.length) projectNotes.push({ path: pathToString(lyricsAt), message: `${where}${skippedNote(chk.skipped)}` });
      // the engine gets the text without them (same line numbers; unchanged when there are none)
      text = cleanLyrics(text).text;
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
    if (c.beatSync && !(input.bpm > 0) && !Array.isArray(input.beats))
      rep.error(P('beatSync'), `"beatSync" uses the project's beats: give the project a beat map "beats" (ave beats <song> --project <project.json>), or a fixed grid "bpm" (and "beatOffset")`);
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
    const report = (issues: PinIssue[]) => {
      for (const i of issues) {
        const p = [...at, ...i.path];
        if (i.severity === 'note') projectNotes.push({ path: pathToString(p), message: i.message });
        else (i.severity === 'error' ? rep.error : rep.warn).call(rep, p, i.message);
      }
    };
    // ---- what random picks may use ("deny", "moods"): the engine's own "enabled" map (src/server/lyric-select.ts)
    const sel = partSelection(J, { ...J.defaultProject(), ...project0 }, c.deny, c.moods, c.allow);
    report(sel.issues);
    if (sel.enabled) project0.enabled = sel.enabled;
    // ---- plan in Node (the page computes the same one): line times for the editor and checks, the fonts
    // it draws with, the parts of every line, and what pinned parts ("lines") need (src/server/lyric-pins.ts)
    const offset: number = c.offset ?? 0;
    const full = enginePlanProject(J, project0, text);
    let pins: Resolved;
    try {
      pins = resolvePins(J, full, c.lines, offset, sel.off, { split: c.split, lineLook: c.lineLook });
    } catch (e) {
      rep.error(lyricsAt, `the engine could not lay out these lyrics: ${(e as Error).message}`);
      continue;
    }
    report(pins.issues);
    const plan = pins.plan;
    // ---- colour schemes ("schemes") and the lines this clip shows ("range"): ave's step on the plan
    const sch = schemeSubset(J, full, c.schemes);
    report(sch.issues);
    const rk = rangeKeep(plan, c.range, offset, rc?.duration ?? c.duration ?? Infinity, 1 / fps);
    report(rk.issues);
    const extra: PlanPatch = { ...(sch.indices ? { schemes: sch.indices } : {}), ...(rk.keep ? { keep: rk.keep } : {}) };
    if (extra.schemes || extra.keep) {
      applyPlanPatch(J, plan, extra, full);
      pins.patch = { ...(pins.patch ?? {}), ...extra };
    }
    const kept = rk.keep ? new Set(rk.keep.lines) : null;
    if (kept) pins.parts = pins.parts.filter((x) => kept.has(x.line));
    // (Array.from: the engine runs in its own vm realm; nothing of it ends up in the project)
    const lines = Array.from(plan.lines as ArrayLike<any>, (l) => ({ row: (l.src ?? 0) + 1, text: String(l.text ?? ''), start: l.start - offset, end: l.end - offset, stamp: l.lrc ?? null })).filter((_, i) => !kept || kept.has(i));
    if (rc && !kept) {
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
    const keys: string[] = Array.from(J.fontsOfPlan(plan) as ArrayLike<string>);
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
    // a family in the font store is loaded from its file (fetched now when the command draws and it is missing)
    const fromStore = await provideFamilies(project, faces.filter((f) => !projectFonts.has(f.family.toLowerCase()) && (storeFamily(f.family) || !has(f.family))).map((f) => f.family));
    const missing: string[] = [];
    const notes: string[] = [];
    const hints = new Set<string>();
    for (const f of faces) {
      const st = fromStore.get(f.family.toLowerCase());
      if (st?.state === 'store' || st?.state === 'fetched' || has(f.family)) continue;
      const stack = f.fb.split(',').map(familyOf).filter(Boolean);
      const fb = stack.find((s) => !GENERIC.has(s) && has(s)) ?? stack.find((s) => GENERIC.has(s)) ?? 'the browser default';
      missing.push(f.family);
      notes.push(`"${f.family}" (${f.roles.join(', ')}) → drawn with "${fb}"`);
      hints.add(missingFontHint(st));
    }
    if (notes.length)
      rep.warn(
        P('look'),
        `look "${c.look ?? 'noir'}" uses fonts that are not available here (not installed, not in the project's "fonts" or "fontMap"): ${notes.join('; ')} — ${[...hints].filter(Boolean).join('; ')}. ` +
          `A font file of your own: "fontMap": {"${missing[0]}": "fonts/…ttf"} (or add it to "fonts")`,
      );
    prepared.push({ path: at, lyrics: text, project: pins.overrides ? { ...project0, overrides: pins.overrides } : project0, patch: pins.patch, parts: pins.parts, lines, cuts: Array.from(plan.cuts as ArrayLike<any>, (x) => [x.start - offset, x.end - offset] as [number, number]), file: fileRel, missingFonts: missing, fonts: faces.map((f) => ({ family: f.family, roles: f.roles })) });
  }
  flushNotes();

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
  for (const x of prepared) {
    const rc = resolved.get(pathToString(x.path));
    if (!rc) continue;
    const c = rc.props;
    rc.asset = asset.id;
    let beats: number[] | undefined;
    const map = project.timing?.beats;
    if (c.beatSync && map?.length) {
      // the beat map: every beat where it really is (a song whose tempo moves stays on the beat); from the
      // beat before the clip starts to the beat after it ends, in lyric time (clip time + offset)
      const off = c.offset ?? 0;
      beats = map.filter((t, i) => (map[i + 1] ?? Infinity) >= rc.start && (map[i - 1] ?? -Infinity) < rc.end).map((t) => +(t - rc.start + off).toFixed(4));
    } else if (c.beatSync && project.timing?.bpm) {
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
      ...(x.patch ? { patch: x.patch } : {}),
    };
    // for the editor: where each line is (clip time) and where it is written
    c.lyricInfo = { lines: x.lines, cuts: x.cuts, file: x.file ?? null, stamps: x.lines.map((l) => (l.stamp === null ? null : fmtStamp(l.stamp))), parts: x.parts, fonts: x.fonts };
  }
}

/**
 * Every font family the engine can ask for: each font key of its styles in every language it sets lyrics in,
 * the language base faces, and the variable-weight families (ave fonts install --engine).
 */
export function engineFamilies(J: any): Array<{ family: string; weights: string[] }> {
  const fams = new Map<string, Set<string>>();
  const add = (family: unknown, weight: unknown) => {
    const f = familyOf(String(family));
    if (!f || GENERIC.has(f)) return;
    if (!fams.has(f)) fams.set(f, new Set());
    fams.get(f)!.add(String(weight));
  };
  const keys = Object.keys(J.FONTS ?? {});
  for (const lang of ['ja', 'zh-Hans', 'zh-Hant', 'ko', 'en']) {
    try {
      J.setLang(lang);
      for (const k of keys) {
        const f = J.faceOf(k);
        add(f.family, f.weight);
      }
      for (const x of J.langBaseFaces(keys)) add(x.family, x.weight);
    } catch {
      /* a language this engine version does not know */
    }
  }
  add('Noto Sans JP', '100 900');
  add('Noto Serif JP', '200 900');
  return [...fams].map(([family, w]) => ({ family, weights: [...w] })).sort((a, b) => a.family.localeCompare(b.family));
}
