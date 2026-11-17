// `ave lyric try`: try lyric parts on your own picture and your own line — every part of a batch (a category,
// a pack, a search, a named list, N at random) put on one real lyric line of the project, over the picture
// that is under it in the film, one frame each (or entrance / hold / exit), on one labelled contact sheet.
// An agent picks from what it sees on its own film instead of from a list somebody else judged.
//
// How: one temporary project next to the film — the picture at that moment (rendered once, the lyric tracks
// left out) and one lyric clip that sings the line once per part, each time with that part pinned ("lines",
// nth) and the other categories as the film shows them on that line (--rest film), plain (--rest plain) or
// drawn by the engine (--rest random). The engine plans it once; the sheet is one render job.
import fs from 'node:fs';
import path from 'node:path';
import { loadProject } from '../../server/project-loader.ts';
import { allClips } from '../../core/resolve.ts';
import { parseJsonc } from '../../core/jsonc.ts';
import { fmtStamp } from '../../core/lyrics.ts';
import { CAT_KEYS, PART_CATEGORIES, fieldOf, type CatKey, type LineParts, type ShotParts } from '../../core/lyric-parts.ts';
import { formatTime } from '../../core/time.ts';
import type { RClip, RProject } from '../../core/types.ts';
import { runJob, type FrameJob } from '../frame-job.ts';
import { EXIT, UsageError, err, ms, out, parse, parseFrames, printIssues, printJson, splitIssues } from '../util.ts';

export const usage =
  'ave lyric try <project.json> (--line <n|text> | --time <t>) [--clip <id>] --parts <what>… [filters] -o <sheet.png>\n' +
  '  --parts: a category (layout), "category:pattern" (layout:ty*), a part id (huge), a named list (@opaque, @readable); repeatable\n' +
  '  filters: --search <text> --pack <pack> --set <set> --mood <tag>… --flag <mark>… --covers ">=30"   --random <N> [--seed <n>]\n' +
  '  --frames hold (default) | enter,hold,exit | all   --rest film (default: the line\'s other parts as in the film) | plain | random\n' +
  '  parts the clip never draws at random (its "deny", "sets", "moods") are left out; --all-parts shows them, marked on the sheet\n' +
  '  --look <look> --mode layer|full (default: the clip\'s)   --font-roles display=<key>,serif=<key>,body=<key> | look (the look\'s own fonts; default: the clip\'s "fontRoles")\n' +
  '  --cols <n> --width <px>   --measure (remember how much of the frame each part covers)\n' +
  '  --keep (keep the temporary project: .ave-try-*.json next to the film)   --json';

const PHASES = ['enter', 'hold', 'exit'] as const;
type Phase = (typeof PHASES)[number];
/** the plain part of each category (--rest plain): words in the middle, faded in and out, nothing else */
const PLAIN: Record<CatKey, string | string[]> = {
  layout: 'center',
  enter: 'fadeStagger',
  hold: 'still',
  exit: 'blur',
  decor: [],
  treatment: 'none',
  background: 'none',
  camera: 'push',
  effect: 'none',
  transition: 'none',
};
/** clip fields the try clip takes over from the film's clip (the rest is the try's own) */
const CARRY = ['look', 'seed', 'mode', 'aspect', 'lang', 'typeset', 'centerFree', 'centerDir', 'sets', 'parts', 'fx', 'colors', 'fontRoles', 'glyphRes', 'schemes', 'size', 'position', 'anchor', 'opacity', 'filters', 'blend'];

const lyricClips = (p: RProject): RClip[] => [...allClips(p)].map((x) => x.clip).filter((c) => c.type === 'lyricMotion' && !c.scope);
const partsOf = (c: RClip): LineParts[] => (c.props.lyricInfo?.parts ?? []) as LineParts[];
const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();

/** a seeded shuffle (mulberry32) */
function shuffled<T>(xs: T[], seed: number): T[] {
  let a = seed >>> 0 || 1;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const o = xs.slice();
  for (let i = o.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [o[i], o[j]] = [o[j], o[i]];
  }
  return o;
}

/** tracks of the input project that hold words (lyric motion or text clips, at any depth of groups) */
function wordTracks(input: any): Set<string> {
  const has = (cs: any[] | undefined): boolean => (cs ?? []).some((c) => c?.type === 'lyricMotion' || c?.type === 'text' || (c?.type === 'group' && has(c.clips)));
  return new Set((input.tracks ?? []).filter((t: any) => t?.type === 'visual' && has(t.clips)).map((t: any) => String(t.id)));
}

function at(obj: any, p: Array<string | number>): any {
  let o = obj;
  for (const k of p) o = o?.[k];
  return o;
}

export async function lyricTryCmd(argv: string[]): Promise<number> {
  // a command that draws fetches the open fonts a project asks for and this machine lacks (docs/fonts.md)
  (await import('../../server/font-store.ts')).allowFontFetch();
  const { values, positionals } = parse(
    argv,
    {
      clip: { type: 'string' },
      line: { type: 'string' },
      time: { type: 'string' },
      parts: { type: 'string', multiple: true },
      search: { type: 'string' },
      pack: { type: 'string' },
      set: { type: 'string' },
      mood: { type: 'string', multiple: true },
      flag: { type: 'string', multiple: true },
      covers: { type: 'string' },
      random: { type: 'string' },
      seed: { type: 'string' },
      frames: { type: 'string' },
      rest: { type: 'string' },
      look: { type: 'string' },
      'font-roles': { type: 'string' },
      mode: { type: 'string' },
      cols: { type: 'string' },
      width: { type: 'string' },
      measure: { type: 'boolean' },
      'all-parts': { type: 'boolean' },
      keep: { type: 'boolean' },
      out: { type: 'string', short: 'o' },
      json: { type: 'boolean' },
      'no-daemon': { type: 'boolean' },
    },
    usage,
  );
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
  if (!values.out) throw new UsageError(`missing -o <sheet.png>\nusage: ${usage}`);
  if (!values.line && !values.time) throw new UsageError(`which line: --line <n|text> (as ave lyric show numbers them) or --time <t> (the line on screen then)\nusage: ${usage}`);
  const filtered = !!(values.search || values.pack || values.set || values.mood?.length || values.flag?.length || values.covers);
  if (!values.parts?.length && !filtered) throw new UsageError(`which parts: --parts layout (a category), --parts layout:ty*, --parts huge, --parts @opaque … (and/or --search / --pack / --mood …)\nusage: ${usage}`);
  const rest = values.rest ?? 'film';
  if (!['film', 'plain', 'random'].includes(rest)) throw new UsageError('--rest is film (the other parts as the film shows them on that line), plain or random');
  const phases: Phase[] = !values.frames || values.frames === 'hold' ? ['hold'] : values.frames === 'all' ? [...PHASES] : (values.frames.split(',').map((x) => x.trim()) as Phase[]);
  for (const ph of phases) if (!PHASES.includes(ph)) throw new UsageError(`--frames: ${PHASES.join(', ')} (comma separated) or all`);
  if (values.mode && !['layer', 'full'].includes(values.mode)) throw new UsageError('--mode is layer (a text layer over the picture) or full (the engine\'s whole picture)');
  const t0 = Date.now();

  // ---- the film, its lyric clip and the line
  const l = await loadProject(positionals[0]);
  if (!l.ok || !l.project) {
    if (values.json) printJson({ ok: false, file: l.file, ...splitIssues(l.issues) });
    else {
      printIssues(l.issues);
      err('project is invalid (ave validate); fix it first');
    }
    return EXIT.INVALID;
  }
  const p = l.project;
  const clips = lyricClips(p).filter((c) => !values.clip || c.id === values.clip);
  if (!clips.length) throw new UsageError(values.clip ? `no lyric motion clip "${values.clip}" (${lyricClips(p).map((c) => c.id).join(', ')})` : 'the project has no lyric motion clip');
  let clip: RClip | undefined;
  let lp: LineParts | undefined;
  if (values.time) {
    const t = parseFrames([values.time], p)[0] / p.fps;
    for (const c of clips) {
      if (t < c.start - 1e-9 || t >= c.end - 1e-9) continue;
      const local = t - c.start;
      const hit = partsOf(c).find((x) => !x.interlude && local >= x.start - 1e-9 && local < x.end - 1e-9);
      if (hit) {
        clip = c;
        lp = hit;
        break;
      }
    }
    if (!lp) throw new UsageError(`no lyric line on screen at ${values.time} (ave lyric show --time ${values.time})`);
  } else {
    const spec = values.line!;
    for (const c of clips) {
      const hit = /^\d+$/.test(spec.trim()) ? partsOf(c).find((x) => x.n === Number(spec)) : partsOf(c).find((x) => !x.interlude && norm(x.text) === norm(spec.replace(/[*/]|!$/g, '')));
      if (hit && !hit.interlude) {
        clip = c;
        lp = hit;
        break;
      }
    }
    if (!lp) throw new UsageError(`--line ${JSON.stringify(spec)}: no lyric clip${values.clip ? ` "${values.clip}"` : ''} shows that line (ave lyric show numbers them)`);
  }
  const c = clip!;
  const line = lp!;
  const src = parseJsonc(fs.readFileSync(l.file, 'utf8')) as any;
  const raw = at(src, c.jsonPath) ?? {};
  const mode = values.mode ?? raw.mode ?? 'layer';
  const look = values.look ?? raw.look ?? 'noir';

  // ---- the parts to try
  const { locateEngine, engineMeta } = await import('../../server/lyric-engine.ts');
  const { partsCatalog, searchText, PART_FLAGS } = await import('../../server/lyric-catalog.ts');
  const { denyTargets, allowTargets } = await import('../../server/lyric-select.ts');
  const { ALLOW_LISTS } = await import('../../core/lyric-deny-lists.ts');
  const { measuredCovers, coversFilter, rememberCovers } = await import('../../server/lyric-measure.ts');
  const { engine, error } = locateEngine();
  if (!engine) throw new UsageError(error ?? 'no lyric motion engine');
  const J = engineMeta(engine).J;
  const cat = partsCatalog(engine);
  const info = new Map(cat.parts.map((x) => [`${x.category}:${x.id}`, x]));
  let picked: string[] = [];
  const add = (xs: string[]) => {
    for (const x of xs) if (!picked.includes(x)) picked.push(x);
  };
  for (const spec of values.parts ?? []) {
    if ((CAT_KEYS as string[]).includes(spec)) add(cat.parts.filter((x) => x.category === spec).map((x) => `${x.category}:${x.id}`));
    else {
      const r = spec.startsWith('@') && ALLOW_LISTS[spec.slice(1)] ? allowTargets(J, spec) : denyTargets(J, spec);
      if (r.error) throw new UsageError(`--parts ${spec}: ${r.error}`);
      if (!r.parts.length) throw new UsageError(`--parts ${spec}: no part of this engine matches (ave list lyric-parts --search …)`);
      add(r.parts);
    }
  }
  if (!values.parts?.length) picked = cat.parts.map((x) => `${x.category}:${x.id}`);
  const measured = measuredCovers(cat.engine.version);
  const coversOk = values.covers ? coversFilter(values.covers) : null;
  if (values.covers && !coversOk) throw new UsageError('--covers: a comparison with a percentage of the frame, e.g. ">=30" or "<10"');
  for (const f of values.flag ?? []) if (!PART_FLAGS[f]) throw new UsageError(`--flag "${f}": the engine's marks are ${Object.keys(PART_FLAGS).join(', ')}`);
  const q = values.search?.toLowerCase();
  picked = picked.filter((k) => {
    const x = info.get(k);
    if (!x) return !filtered;
    return (
      (!q || searchText(x).includes(q)) &&
      (!values.pack || x.pack === values.pack) &&
      (!values.set || x.set === values.set || (x.switches as string[]).includes(values.set)) &&
      (!values.mood?.length || values.mood.some((m) => x.tags.includes(m))) &&
      (!values.flag?.length || values.flag.every((f) => (x.flags ?? []).includes(f))) &&
      (!coversOk || (measured.has(k) && coversOk(measured.get(k)!.covers)))
    );
  });
  // what the clip's random picks can never use (its "deny", "sets", "moods" — not "allow": trying parts for a pool is
  // what this is for) is left out; --all-parts keeps it, marked on the sheet
  const { engineProject } = await import('../../server/lyric-clips.ts');
  const { partSelection, whyNotRandom } = await import('../../server/lyric-select.ts');
  const clipProject = { ...J.defaultProject(), ...engineProject(raw, p.fps, '16:9') };
  const clipSel = partSelection(J, clipProject, raw.deny, raw.moods, undefined);
  const whyOut = new Map(picked.map((x) => [x, whyNotRandom(J, clipProject, clipSel, x, { short: true })] as const).filter(([, w]) => !!w) as Array<[string, string]>);
  if (whyOut.size && !values['all-parts']) {
    const reasons = new Map<string, number>();
    for (const w of whyOut.values()) reasons.set(w, (reasons.get(w) ?? 0) + 1);
    err(`left out ${whyOut.size} part${whyOut.size === 1 ? '' : 's'} clip "${c.id}" never draws at random (${[...reasons].map(([w, n]) => `${n} ${w}`).join('; ')}) — --all-parts shows them, marked`);
    picked = picked.filter((x) => !whyOut.has(x));
  }
  if (values.random) {
    const n = parseInt(values.random, 10);
    if (!(n >= 1)) throw new UsageError('--random <N>: how many parts to draw from the selection');
    picked = shuffled(picked, values.seed ? parseInt(values.seed, 10) : 1).slice(0, n);
  }
  if (!picked.length) throw new UsageError('no part left to try (fewer filters?)');
  const perPart = phases.length;
  if (picked.length * perPart > 400)
    throw new UsageError(`${picked.length} parts × ${perPart} frame(s) = ${picked.length * perPart} frames: at most 400 on one sheet — narrow it (--search, --pack, --mood, --flag) or draw some (--random 60)`);

  // ---- the picture under the line (rendered once, the tracks with words left out)
  const dir = path.dirname(l.file);
  const tag = `.ave-try-${process.pid}-${Date.now().toString(36)}`;
  const temp: string[] = [];
  const W = p.width;
  const H = p.height;
  const L = Math.max(1.6, Math.min(6, line.end - line.start));
  const filmT = c.start + line.start + Math.min(L * 0.5, 1.5);
  const bgFile = `${tag}-picture.png`;
  const smallBg = `${tag}-picture-small.png`;
  const mScale = Math.min(1, 320 / W);
  try {
    if (mode === 'layer') {
      const words = wordTracks(src);
      const pic = { ...src, tracks: (src.tracks ?? []).filter((t: any) => !words.has(String(t.id))) };
      const picFile = path.join(dir, `${tag}-picture.json`);
      fs.writeFileSync(picFile, JSON.stringify(pic));
      temp.push(picFile);
      const pl = await loadProject(picFile);
      if (!pl.ok || !pl.project) throw new UsageError(`the picture without the words is invalid: ${splitIssues(pl.issues).errors.map((e) => e.message).slice(0, 2).join('; ')}`);
      const f = Math.min(pl.project.frameCount - 1, Math.round(filmT * p.fps));
      const files = [path.join(dir, bgFile), ...(values.measure ? [path.join(dir, smallBg)] : [])];
      temp.push(...files);
      const r1 = await runJob(pl, { mode: 'frames', frames: [f], files: [files[0]], scale: 1, format: 'png', hash: false }, { noDaemon: values['no-daemon'] });
      if (!r1.result) throw new Error('could not render the picture');
      if (values.measure) await runJob(pl, { mode: 'frames', frames: [f], files: [files[1]], scale: mScale, format: 'png', hash: false }, { noDaemon: values['no-daemon'] });
    }

    // ---- the try project: the line once per part (twice for a transition: into the next one)
    const shot0: ShotParts | undefined = line.shots[0];
    const restPins: Record<string, unknown> =
      rest === 'film' && shot0
        ? { layout: shot0.layout, enter: shot0.enter, hold: shot0.hold, exit: shot0.exit, decor: shot0.decor, treatment: shot0.treatment, background: shot0.background, camera: shot0.camera, effect: shot0.effect, transitionOut: 'none' }
        : rest === 'plain'
          ? Object.fromEntries(CAT_KEYS.map((k) => [fieldOf(k), PLAIN[k]]))
          : { transitionOut: 'none' };
    const runs: Array<{ part: string; occ: number; follow: boolean }> = [];
    let occ = 0;
    for (const k of picked) {
      const isTrans = k.startsWith('transition:');
      runs.push({ part: k, occ: occ++, follow: isTrans });
      if (isTrans) occ++;
    }
    const text = line.text;
    const t0line = 0.4;
    const lyrics = Array.from({ length: occ }, (_, i) => `${fmtStamp(t0line + i * L)}${text}`).join('\n') + `\n${fmtStamp(t0line + occ * L)}[interlude]`;
    const entries: any[] = [];
    for (const r of runs) {
      const [k, id] = [r.part.slice(0, r.part.indexOf(':')) as CatKey, r.part.slice(r.part.indexOf(':') + 1)];
      entries.push({ text, nth: r.occ + 1, ...restPins, [fieldOf(k)]: k === 'decor' ? [id] : id });
      if (r.follow) entries.push({ text, nth: r.occ + 2, ...restPins });
    }
    const total = +(t0line + occ * L + 0.6).toFixed(3);
    const tryClip: Record<string, unknown> = {};
    for (const k of CARRY) if (raw[k] !== undefined) tryClip[k] = raw[k];
    if (rest === 'random') for (const k of ['allow', 'deny', 'moods']) if (raw[k] !== undefined) tryClip[k] = raw[k];
    Object.assign(tryClip, { id: 'try', type: 'lyricMotion', start: 0, end: total, look, mode, lyrics, lines: entries, unify: false });
    // other fonts to compare: the look's own (--font-roles look), or roles given here
    const fr = values['font-roles'];
    // comparing looks with the clip's pinned fonts compares only their colours, textures and leanings
    if (values.look && values.look !== raw.look && raw.fontRoles && !fr && !values.json)
      err(`note: the clip pins its fonts ("fontRoles"): --look ${values.look} is drawn with those, in its colours — --font-roles look shows ${values.look}'s own fonts (to compare looks)`);
    if (fr === 'look') delete tryClip.fontRoles;
    else if (fr) tryClip.fontRoles = Object.fromEntries(fr.split(',').map((x) => x.split('=').map((y) => y.trim())).filter((x) => x.length === 2 && x[0] && x[1]));
    const tp = {
      schemaVersion: 1,
      name: 'lyric-try',
      canvas: src.canvas,
      ...(src.fonts ? { fonts: src.fonts } : {}),
      ...(src.fontMap ? { fontMap: src.fontMap } : {}),
      duration: total,
      tracks: [
        ...(mode === 'layer' ? [{ id: 'picture', type: 'visual', clips: [{ id: 'picture', type: 'image', src: bgFile, start: 0, end: total, size: [W, H], position: [W / 2, H / 2] }] }] : []),
        { id: 'lyrics', type: 'visual', clips: [tryClip] },
      ],
    };
    const tryFile = path.join(dir, `${tag}.json`);
    fs.writeFileSync(tryFile, JSON.stringify(tp, null, 1));
    temp.push(tryFile);
    const tl = await loadProject(tryFile);
    if (!tl.ok || !tl.project) {
      printIssues(tl.issues);
      throw new UsageError('the try project is invalid (see above)');
    }
    const tc = lyricClips(tl.project)[0];
    const occs = partsOf(tc)
      .filter((x) => !x.interlude)
      .sort((a, b) => a.start - b.start);
    // ---- the frames: entrance (just after it starts), hold (the middle of the first shot), exit (just before the end)
    const fps = tl.project.fps;
    const rows: Array<{ part: string; frames: Array<{ phase: Phase; frame: number }>; name: string }> = [];
    runs.forEach((r, i) => {
      const o = occs[r.occ];
      if (!o || !o.shots.length) return;
      const s0 = o.shots[0];
      const sl = o.shots[o.shots.length - 1];
      const x = info.get(r.part);
      const name = x ? (x.en ? `${x.name} / ${x.en}` : x.name) : '';
      const isTrans = r.part.startsWith('transition:');
      const isFx = r.part.startsWith('effect:');
      const tOf = (ph: Phase): number => {
        if (isTrans) {
          const nx = occs[r.occ + 1]?.shots[0];
          if (nx) return nx.start + Math.min(0.15, (sl.transitionDur ?? 0.3) / 2);
        }
        if (ph === 'enter' || isFx) return s0.start + Math.min(isFx ? 0.08 : 0.2, (s0.end - s0.start) * 0.3);
        if (ph === 'exit') return sl.end - Math.min(0.12, (sl.end - sl.start) * 0.2);
        return s0.start + (s0.end - s0.start) * 0.55;
      };
      const fr = (isTrans ? (['hold'] as Phase[]) : phases).map((ph) => ({ phase: ph, frame: Math.round(tOf(ph) * fps) }));
      rows.push({ part: r.part, frames: fr, name });
    });

    // ---- measured: how much of the frame each part covers (its hold frame against the picture)
    const covers: Record<string, number> = {};
    if (values.measure && mode === 'layer') {
      const { readRgba } = await import('../../server/matte.ts');
      const files = rows.map((_, i) => path.join(dir, `${tag}-m${i}.png`));
      temp.push(...files);
      const holdFrames = rows.map((r) => (r.frames.find((f) => f.phase === 'hold') ?? r.frames[0]).frame);
      await runJob(tl, { mode: 'frames', frames: holdFrames, files, scale: mScale, format: 'png', hash: false }, { noDaemon: values['no-daemon'] });
      const bg = await readRgba(path.join(dir, smallBg));
      for (let i = 0; i < rows.length; i++) {
        const im = await readRgba(files[i]);
        let changed = 0;
        const n = Math.min(im.px.length, bg.px.length) / 4;
        for (let k = 0; k < n; k++) {
          const a = k * 4;
          if (Math.abs(im.px[a] - bg.px[a]) + Math.abs(im.px[a + 1] - bg.px[a + 1]) + Math.abs(im.px[a + 2] - bg.px[a + 2]) > 36) changed++;
        }
        covers[rows[i].part] = changed / n;
      }
      rememberCovers(cat.engine.version, look, mode, covers);
    }
    // the labels: number, part, what it covers (measured), phase, the engine's names
    const frames: number[] = [];
    const labels: string[] = [];
    rows.forEach((r, i) => {
      for (const f of r.frames) {
        frames.push(f.frame);
        const cv = covers[r.part] !== undefined ? ` ${Math.round(covers[r.part] * 100)}%` : '';
        labels.push(`${i + 1} ${r.part}${cv}${r.frames.length > 1 ? ` ${f.phase}` : ''}  ${whyOut.has(r.part) ? `✕ not drawn at random here: ${whyOut.get(r.part)}` : r.name}`);
      }
    });

    // ---- the sheet
    const outFile = path.resolve(values.out);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    const cols = values.cols ? parseInt(values.cols, 10) : Math.min(perPart > 1 ? perPart * 2 : 6, frames.length);
    const thumbWidth = values.width ? parseInt(values.width, 10) : 320;
    const title = `lyric try — line #${line.n} "${text.slice(0, 24)}" (${formatTime(c.start + line.start)}, clip "${c.id}") — look ${look}, ${mode}, rest ${rest} — ${rows.length} parts`;
    const job: FrameJob = { mode: 'sheet', frames, scale: 1, format: 'png', hash: false, sheet: { file: outFile, thumbWidth, cols, title, labels } };
    const r = await runJob(tl, job, { noDaemon: values['no-daemon'] });
    if (!r.result) throw new Error('could not render the sheet');
    for (const e of r.pageErrors) err(`warning: ${e}`);
    // the tried parts the film's clip can never draw at random (its sets, "deny", "moods", "allow"): pinned, they show
    const clipSelAll = partSelection(J, clipProject, raw.deny, raw.moods, raw.allow);
    const notRandom = rows.map((x) => ({ part: x.part, why: whyNotRandom(J, clipProject, clipSelAll, x.part, { short: true }) })).filter((x) => x.why);
    const picks = (c.props.lyricInfo?.picks ?? []) as Array<{ severity: string; message: string }>;
    if (values.json) {
      printJson({ ok: true, file: outFile, line: { n: line.n, text, clip: c.id, time: +(c.start + line.start).toFixed(3) }, look, mode, rest, frames: phases, parts: rows.map((x) => ({ part: x.part, name: x.name, ...(covers[x.part] !== undefined ? { covers: +covers[x.part].toFixed(3) } : {}), random: notRandom.find((y) => y.part === x.part)?.why ?? true })), picks, elapsedMs: Date.now() - t0 });
    } else {
      out(`${outFile}  (${rows.length} parts on line #${line.n}, ${frames.length} frames)`);
      rows.forEach((x, i) => out(`  ${String(i + 1).padStart(3)}. ${x.part.padEnd(28)} ${x.name}${covers[x.part] !== undefined ? `  covers ${Math.round(covers[x.part] * 100)} %` : ''}`));
      if (notRandom.length)
        out(`random picks of clip "${c.id}" never draw ${notRandom.length} of these (a pin shows them anyway): ${notRandom.slice(0, 10).map((x) => `${x.part} (${x.why})`).join(', ')}${notRandom.length > 10 ? ', …' : ''}`);
      for (const pk of picks) out(`clip "${c.id}" ${pk.severity}: ${pk.message}`);
      out(`pin one: ave lyric pin ${positionals[0]} --clip ${c.id} --line ${line.n} <category>=<id>   · or give a part pool to a section ("allow" / "deny")`);
      err(`done in ${ms(Date.now() - t0)}`);
    }
    return EXIT.OK;
  } finally {
    if (values.keep) err(`kept: ${temp.join(', ')}`);
    else for (const f of temp) fs.rmSync(f, { force: true });
  }
}

/** the category names, for messages */
export const tryCategories = PART_CATEGORIES.map((c) => c.key).join(', ');
