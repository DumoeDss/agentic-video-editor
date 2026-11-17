// The parts of lyric motion clips, line by line ("lines" of a lyricMotion clip; docs/lyric-motion.md,
// "Parts of a line"). The engine (the user's local JIZURA, not part of ave) builds every shot of a lyric
// line from one part of each category — layout, entrance, hold, exit, 0–3 decorations, text treatment,
// background, camera, screen effect, and the transition that joins it to the next shot — picked at random
// from the seed. A clip's "lines" pins some of them for some lines.
//
// Shared by the loader (src/server/lyric-pins.ts works out what to give the engine), the page
// (src/web/lyric-adapter.ts applies ave's part of it), the CLI (`ave lyric`) and the editor. Pure: no
// Node or DOM APIs; `J` is the engine instance, passed in.

export type CatKey = 'layout' | 'enter' | 'hold' | 'exit' | 'decor' | 'treatment' | 'background' | 'camera' | 'effect' | 'transition';

export interface PartCategory {
  /** ave's name: the category in `ave list lyric-parts`, the field of a line entry ("transition" → "transitionOut") */
  key: CatKey;
  /** the engine's group key (J.registry(group)) */
  group: string;
  en: string;
  zh: string;
  ja: string;
}

export const PART_CATEGORIES: readonly PartCategory[] = [
  { key: 'layout', group: 'layout', en: 'layout', zh: '版式', ja: 'レイアウト' },
  { key: 'enter', group: 'enter', en: 'entrance', zh: '入场', ja: '登場' },
  { key: 'hold', group: 'hold', en: 'hold', zh: '保持', ja: '保持' },
  { key: 'exit', group: 'exit', en: 'exit', zh: '退场', ja: '退場' },
  { key: 'decor', group: 'decor', en: 'decoration', zh: '装饰', ja: '装飾' },
  { key: 'treatment', group: 'treat', en: 'text treatment', zh: '文字加工', ja: '文字の加工' },
  { key: 'background', group: 'bg', en: 'background', zh: '背景', ja: '背景' },
  { key: 'camera', group: 'cam', en: 'camera', zh: '镜头', ja: 'カメラ' },
  { key: 'effect', group: 'fx', en: 'screen effect', zh: '画面效果', ja: '画面効果' },
  { key: 'transition', group: 'trans', en: 'transition', zh: '衔接', ja: 'カット間のつなぎ' },
];
export const CAT_KEYS = PART_CATEGORIES.map((c) => c.key);
export const catOf = (k: string): PartCategory | undefined => PART_CATEGORIES.find((c) => c.key === k);
export const catOfGroup = (g: string): PartCategory | undefined => PART_CATEGORIES.find((c) => c.group === g);

/** the field of a line entry for a category */
export const fieldOf = (k: CatKey): keyof PinSet => (k === 'transition' ? 'transitionOut' : k);
export const catOfField = (f: string): CatKey | undefined => (f === 'transitionOut' ? 'transition' : f === 'transition' ? undefined : (CAT_KEYS as string[]).includes(f) ? (f as CatKey) : undefined);
export const PIN_FIELDS = PART_CATEGORIES.map((c) => fieldOf(c.key));

/** the part sets ("sets" switches of the clip; the old name was "parts") and their names */
export const PART_SETS = ['base', 'extra', 'extra2', 'wa', 'typo', 'kinetic', 'horror'] as const;
/**
 * ave's default: every part set on, so random picks may use all of the engine's parts (the engine's own editor
 * leaves 追加分, 追加分2 and ホラー off — a choice of its editor, not a technical one). A clip's "sets" switch some off.
 */
export const SETS_ON: Readonly<Record<Exclude<PartSet, 'base'>, boolean>> = { extra: true, extra2: true, wa: true, typo: true, kinetic: true, horror: true };
export type PartSet = (typeof PART_SETS)[number];
export const SET_NAMES: Record<PartSet, { en: string; zh: string; ja: string }> = {
  base: { en: 'base', zh: '基础', ja: '基本' },
  extra: { en: 'extra', zh: '追加', ja: '追加分' },
  extra2: { en: 'extra 2', zh: '追加2', ja: '追加分2' },
  wa: { en: 'Japanese motifs', zh: '和风', ja: '和風' },
  typo: { en: 'typographic', zh: '文字PV', ja: '文字PV系' },
  kinetic: { en: 'kinetic', zh: 'キネティック', ja: 'キネティック' },
  horror: { en: 'horror', zh: 'ホラー', ja: 'ホラー' },
};

/** Pinned parts (of a line, or of one shot of it). Ids are the engine's (`ave list lyric-parts`). */
export interface PinSet {
  layout?: string;
  enter?: string;
  hold?: string;
  exit?: string;
  /** 0–3 decorations; [] = none (a single id is read as a list of one) */
  decor?: string | string[];
  treatment?: string;
  background?: string;
  camera?: string;
  /** the screen effect at the start of each shot; "none" = no effect from the library there */
  effect?: string;
  /** the transition into the next line (line level) or into the next shot (in "shots"); "none" = a plain cut */
  transitionOut?: string;
}

export interface LineEntry extends PinSet {
  /** the line's text (markup and time stamps do not matter; spaces and letter case neither) */
  text: string;
  /** which one when the text is sung more than once: 1, 2, … (time order) or "all" */
  nth?: number | 'all';
  /** the line's own variation (0 = the clip's arrangement) */
  seed?: number;
  /** one shot for the whole line */
  single?: boolean;
  /** exactly this many shots */
  cuts?: number;
  /** where shots 2, 3, … start (seconds from the line's start) */
  starts?: number[];
  /** per shot of the line (1st, 2nd, …): wins over the line's values; null / {} = as the line */
  shots?: Array<PinSet | null>;
}

/** What one shot of a line shows. */
export interface ShotParts {
  /** 0-based shot index in the line */
  k: number;
  /** clip time (s) */
  start: number;
  end: number;
  text: string;
  layout: string;
  enter: string;
  hold: string;
  exit: string;
  decor: string[];
  treatment: string;
  background: string;
  camera: string;
  /** the library screen effect at the start of the shot, or "none" */
  effect: string;
  /** how the next shot (this line's or the next line's) takes over: a transition id, "none", "morph" (unify), or null when they do not touch */
  transitionOut: string | null;
  /** seconds the transition / morph into the next shot lasts (from the next shot's start; it shows both shots), or null */
  transitionDur: number | null;
  /** categories pinned for this shot */
  pinned: CatKey[];
  /** the engine's recap shot: the whole line again after its parts */
  recap?: boolean;
  /** seconds its entrance and its exit take (the words are whole in between) */
  inDur?: number;
  outDur?: number;
}

export interface LineParts {
  /** 1-based line number in the engine's order (time order, one per time the line is sung; what `ave lyric` shows as #n) */
  n: number;
  /** the engine's line index (n - 1) */
  line: number;
  text: string;
  interlude: boolean;
  /** which occurrence of this text (1-based) and how many there are */
  nth: number;
  count: number;
  /** clip time (s) */
  start: number;
  end: number;
  /** the index of the "lines" entry that pins this line, or null */
  entry: number | null;
  /** "repeats": "same": the clip whose pins of this line's first time it shows too (they are pinned there) */
  from?: string;
  seed: number | null;
  shots: ShotParts[];
}

/** ave's own part of the pins (the engine has no per-shot override for these): applied to the engine's plan. */
export interface PlanPatch {
  /** a second and third decoration of a shot (the engine's per-shot override holds one) */
  decor?: Array<{ line: number; k: number; ids: string[]; seed: number }>;
  /** the screen effect at the start of a shot (the engine has no override for screen effects) */
  effect?: Array<{ line: number; k: number; id: string }>;
  /** the colour schemes the cuts may use ("schemes" of the clip): each cut's scheme is mapped into this list */
  schemes?: number[];
  /** the lines the clip shows ("range" of the clip): the other lines' cuts and screen events are left out */
  keep?: { lines: number[]; title: boolean };
  /** the delay between characters a shot's entrance has without the pins (a line locked to what it shows without them
   * keeps its parts, parameters, colours and accents; this one the engine draws anew) */
  stagger?: Array<{ line: number; k: number; v: number }>;
}

const EPS = 1e-6;

/** The shots of engine line `li`: its cuts with lyric text, in time order (the planner's cut index k). */
export function shotsOf(plan: any, li: number): any[] {
  return Array.from(plan.cuts as ArrayLike<any>).filter((c) => c.line === li && c.utext != null && !c.ave_outOfRange);
}

/** Is `fx` a screen effect of the engine's library (picked by its planner), not a built-in accent? */
const libraryFx = (J: any, type: string) => !!(J.FXE?.[type] && !J.FXE[type].builtin);

/** The library screen-effect accent at the start of a cut (the engine draws at most one there), or null. */
export function edgeAccent(J: any, plan: any, cut: any): any | null {
  const owner: WeakMap<object, any> | undefined = plan.evOwner;
  for (const e of plan.events as any[]) {
    if (e.t > cut.start + EPS) break;
    if (!libraryFx(J, e.type)) continue;
    if (owner ? owner.get(e) === cut : e.t >= cut.start - 0.3) return e;
  }
  return null;
}

/** The cut that takes over from `cut` (the next one in the plan), and whether a transition can join them. */
export function nextJoin(plan: any, cut: any): { next: any | null; joinable: boolean; why: string } {
  const cuts = plan.cuts as any[];
  const i = cuts.indexOf(cut);
  const next = i >= 0 && i + 1 < cuts.length ? cuts[i + 1] : null;
  if (!next) return { next: null, joinable: false, why: 'it is the last shot of the lyrics' };
  if (next.layout === 'interlude' || next.utext == null) return { next, joinable: false, why: `a pause follows (${(next.end - next.start).toFixed(1)} s without lyrics)` };
  if (next.ave_outOfRange) return { next: null, joinable: false, why: 'the next line is not in this clip ("range")' };
  if (Math.abs(cut.end - next.start) >= 0.06) return { next, joinable: false, why: `the next shot starts ${(next.start - cut.end).toFixed(2)} s later` };
  if (next.end - next.start <= 0.5) return { next, joinable: false, why: 'the next shot is shorter than 0.5 s' };
  return { next, joinable: true, why: '' };
}

/** What `cut` shows as its outgoing transition (see ShotParts.transitionOut). */
export function transitionOutOf(plan: any, cut: any): string | null {
  const j = nextJoin(plan, cut);
  if (!j.joinable) return null;
  return j.next.trans ? String(j.next.trans) : j.next.morph ? 'morph' : 'none';
}

/** How long the next shot's transition / morph out of `cut` lasts (s), or null. */
export function joinDur(plan: any, cut: any): number | null {
  const j = nextJoin(plan, cut);
  if (!j.joinable) return null;
  if (j.next.trans) return +j.next.transDur || null;
  if (j.next.morph) return +j.next.morph.dur || null;
  return null;
}

/** A decoration's drawing parameters for a decoration the engine did not pick: the engine's own preview plan gives them. */
function decorParamsOf(J: any, project: any, id: string, seed: number): any | null {
  try {
    const p = J.previewPlan?.(project, 'decor', id);
    const d = p?.cuts?.[0]?.decor?.[0];
    return d && d.id === id ? { ...d, seed: 1 + (seed % 999999999) } : null;
  } catch {
    return null;
  }
}

/**
 * ave's part of the pins, on the engine's plan (in place): extra decorations, screen effects at shot starts.
 * The same in Node and in the page (pure function of the plan and the patch).
 */
export function applyPlanPatch(J: any, plan: any, patch: PlanPatch | null | undefined, project: any): any {
  if (!patch) return plan;
  for (const d of patch.decor ?? []) {
    const cut = shotsOf(plan, d.line)[d.k];
    if (!cut) continue;
    // a decoration the engine drew keeps its parameters; another one gets the engine's preview parameters
    const have = new Map<string, any>((cut.decor ?? []).map((x: any) => [x.id, x]));
    const list = d.ids.map((id, i) => have.get(id) ?? decorParamsOf(J, project, id, d.seed + i)).filter(Boolean);
    cut.decor = list;
    if (cut.companion) cut.companion.decor = list;
  }
  if (patch.effect?.length) {
    const owner: WeakMap<object, any> | undefined = plan.evOwner;
    for (const f of patch.effect) {
      const cut = shotsOf(plan, f.line)[f.k];
      if (!cut) continue;
      const old = edgeAccent(J, plan, cut);
      // the strength the engine gave the accent it drew there (relative to that effect's own), else the effect's own
      const rel = old ? old.amp / (J.FXE[old.type]?.amp || 1) : 1;
      if (old) plan.events.splice(plan.events.indexOf(old), 1);
      const D = J.FXE?.[f.id];
      if (f.id !== 'none' && D) {
        const e = { t: cut.start - (D.pre ? D.pre / 24 : 0), type: f.id, amp: (D.amp || 1) * rel, dur: (D.dur || 4) / 24 };
        plan.events.push(e);
        owner?.set(e, cut);
      }
    }
    plan.events.sort((a: any, b: any) => a.t - b.t);
  }
  for (const s of patch.stagger ?? []) {
    const cut = shotsOf(plan, s.line)[s.k];
    if (!cut) continue;
    cut.stagger = s.v;
    if (cut.companion) cut.companion.stagger = s.v;
  }
  if (patch.schemes?.length) {
    // the schemes the clip may use: every cut's scheme mapped into the list (the same picks, other colours)
    const ok = patch.schemes;
    for (const c of plan.cuts as any[]) {
      c.scheme = ok[(c.scheme | 0) % ok.length];
      if (c.companion) c.companion.scheme = c.scheme;
    }
  }
  if (patch.keep) {
    // only the lines in the clip's range, their cuts as the whole lyrics planned them. A cut of another line
    // stays in its place with no length (never on screen; the cut numbers the engine shows, "CUT 07", and its
    // look-up of the cut before stay as in the whole plan); its screen events go.
    const lines = new Set(patch.keep.lines);
    const owner: WeakMap<object, any> | undefined = plan.evOwner;
    const isKept = (c: any) => (c.line < 0 ? patch.keep!.title : lines.has(c.line));
    const kept = new Set((plan.cuts as any[]).filter(isKept));
    const spans = [...kept].map((c) => [c.start, c.end] as const);
    plan.events = (plan.events as any[]).filter((e) => {
      const c = owner?.get(e);
      if (c) return kept.has(c);
      return spans.some(([a, b]) => e.t >= a - 0.3 && e.t < b);
    });
    plan.cuts = (plan.cuts as any[]).map((c) => (kept.has(c) ? c : Object.assign(Object.create(Object.getPrototypeOf(c)), c, { end: c.start, dur: 0, companion: undefined, ave_outOfRange: true })));
  }
  return plan;
}

const norm = (s: string) => String(s ?? '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();

/** The text a line entry stands for, as the engine shows it (markup, time stamps, a final "!" removed). */
export function entryText(J: any, text: string): string {
  try {
    const l = J.parseLyrics(String(text)).lines.find((x: any) => !x.interlude);
    return l ? String(l.text) : String(text);
  } catch {
    return String(text);
  }
}

/** Comparable form of a line's text (spaces, width and letter case do not matter). */
export const lineKey = norm;

/** Every line of a plan with what each of its shots shows. `offset`: lyric time − clip time. */
export function partsOfPlan(J: any, plan: any, offset: number): LineParts[] {
  const lines = Array.from(plan.lines as ArrayLike<any>);
  const count = new Map<string, number>();
  for (const l of lines) if (!l.interlude) count.set(norm(l.text), (count.get(norm(l.text)) ?? 0) + 1);
  const seen = new Map<string, number>();
  return lines.map((l: any, li: number) => {
    const key = norm(l.text);
    const nth = l.interlude ? 0 : (seen.get(key) ?? 0) + 1;
    if (!l.interlude) seen.set(key, nth);
    const shots: ShotParts[] = shotsOf(plan, li).map((c, k) => {
      const fx = edgeAccent(J, plan, c);
      return {
        k,
        start: c.start - offset,
        end: c.end - offset,
        text: String(c.utext ?? c.text ?? ''),
        layout: String(c.layout),
        enter: String(c.enter),
        hold: String(c.hold),
        exit: String(c.exit),
        decor: Array.from(c.decor ?? [], (d: any) => String(d.id)),
        treatment: String(c.treat ?? 'none'),
        background: String(c.bg ?? 'none'),
        camera: String(c.cam ?? 'push'),
        effect: fx ? String(fx.type) : 'none',
        transitionOut: transitionOutOf(plan, c),
        transitionDur: joinDur(plan, c),
        // how long its entrance and its exit take (s): the words are whole between them
        inDur: +(+c.inDur || 0).toFixed(3),
        outDur: +(+c.outDur || 0).toFixed(3),
        pinned: [],
        ...(c.recap ? { recap: true } : {}),
      };
    });
    return { n: li + 1, line: li, text: String(l.text ?? ''), interlude: !!l.interlude, nth, count: l.interlude ? 0 : count.get(key)!, start: l.start - offset, end: l.end - offset, entry: null, seed: null, shots };
  });
}

/** The value a shot shows for a category (decor: ids joined by ","). */
export function shownValue(s: ShotParts, k: CatKey): string {
  if (k === 'decor') return s.decor.join(',');
  if (k === 'transition') return s.transitionOut ?? '';
  return String((s as any)[k] ?? '');
}

// ------------------------------------------------------------------ editing the "lines" of a clip
/** A pin value of a category as written in an entry (decor: a list). */
export type PinValue = string | string[];

/** a decoration pin as a list: one id, a list, or "" / [] (no decoration) */
const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v !== '' ? [v] : []);
const clean = (o: Record<string, unknown>) => {
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return o;
};

/**
 * The parts of engine line `li` (a clip with "range" lists only the lines it shows: its parts are not indexed by
 * line number).
 */
export function partOf(parts: LineParts[], li: number): LineParts | undefined {
  return parts[li]?.line === li ? parts[li] : parts.find((p) => p.line === li);
}

/** The entry key ({ text, nth }) for line `p` (nth only when its text is sung more than once). */
export function keyOf(p: LineParts): { text: string; nth?: number } {
  return p.count > 1 ? { text: p.text, nth: p.nth } : { text: p.text };
}

/**
 * New "lines" for a clip: `values` set for engine lines `targets` (line level, or shot `shot` 0-based);
 * a value of `null` removes that pin. An entry that pins several lines ("nth": "all") is edited as a whole.
 * A line without an entry gets a new one (its LineParts.entry is set to it). Entries left without any pin
 * stay (so the positions hold): prune() them before writing.
 */
export function setPins(entries: LineEntry[], parts: LineParts[], targets: number[], values: Partial<Record<CatKey, PinValue | null>>, shot?: number): LineEntry[] {
  const out: LineEntry[] = entries.map((e) => JSON.parse(JSON.stringify(e)));
  for (const li of targets) {
    const p = partOf(parts, li);
    if (!p || p.interlude) continue;
    let idx = p.entry != null && out[p.entry] ? p.entry : out.findIndex((e) => e && norm(e.text) === norm(p.text) && (e.nth === 'all' || (e.nth ?? 1) === p.nth));
    if (idx < 0) {
      out.push({ ...keyOf(p) });
      idx = out.length - 1;
      p.entry = idx;
    }
    const e = out[idx];
    for (const [k, v] of Object.entries(values) as Array<[CatKey, PinValue | null]>) {
      const f = fieldOf(k);
      if (shot === undefined) {
        // line level: also replaces what the shots said for it (except transitionOut, which is the last shot's)
        if (v === null) delete (e as any)[f];
        else (e as any)[f] = k === 'decor' ? asList(v) : v;
        if (k !== 'transition') for (const s of e.shots ?? []) if (s) delete (s as any)[f];
      } else {
        const shots = (e.shots ??= []);
        while (shots.length <= shot) shots.push({});
        const s = (shots[shot] ??= {});
        if (v === null) delete (s as any)[f];
        else (s as any)[f] = k === 'decor' ? asList(v) : v;
      }
    }
    tidy(e);
  }
  return out;
}

/** How many shots lines `targets` get: "single" / "cuts" / "starts" (null removes one). */
export function setLineShots(entries: LineEntry[], parts: LineParts[], targets: number[], values: { single?: boolean | null; cuts?: number | null; starts?: number[] | null }): LineEntry[] {
  const out: LineEntry[] = entries.map((e) => JSON.parse(JSON.stringify(e)));
  for (const li of targets) {
    const p = partOf(parts, li);
    if (!p || p.interlude) continue;
    let idx = p.entry != null && out[p.entry] ? p.entry : out.findIndex((e) => e && norm(e.text) === norm(p.text) && (e.nth === 'all' || (e.nth ?? 1) === p.nth));
    if (idx < 0) {
      out.push({ ...keyOf(p) });
      idx = out.length - 1;
      p.entry = idx;
    }
    const e = out[idx];
    for (const [k, v] of Object.entries(values)) {
      if (v === undefined) continue;
      if (v === null) delete (e as any)[k];
      else (e as any)[k] = v;
    }
    if (values.single === true) delete e.cuts;
    if (values.cuts) delete e.single;
    tidy(e);
  }
  return out;
}

/** Entries that pin nothing left out (call it last: line indices of LineParts.entry are positions before it). */
export function prune(entries: LineEntry[]): LineEntry[] {
  return entries.filter((e) => e && Object.keys(e).some((k) => k !== 'text' && k !== 'nth'));
}

/** Pin what lines `targets` show now (categories `cats`, all by default): line level when every shot shows the same. */
export function pinCurrent(entries: LineEntry[], parts: LineParts[], targets: number[], cats: CatKey[] = CAT_KEYS): LineEntry[] {
  let out = entries;
  for (const li of targets) {
    const p = partOf(parts, li);
    if (!p || p.interlude || !p.shots.length) continue;
    const line: Partial<Record<CatKey, PinValue | null>> = {};
    const per: Array<Partial<Record<CatKey, PinValue | null>>> = p.shots.map(() => ({}));
    for (const k of cats) {
      if (k === 'transition') {
        // the last shot's goes on the line; joins inside the line on their shots
        p.shots.forEach((s, i) => {
          const v = s.transitionOut;
          if (v === null || v === 'morph') return;
          if (i === p.shots.length - 1) line.transition = v;
          else per[i].transition = v;
        });
        continue;
      }
      const vals = p.shots.map((s) => (k === 'decor' ? s.decor : shownValue(s, k)));
      if (vals.every((v) => JSON.stringify(v) === JSON.stringify(vals[0]))) line[k] = vals[0];
      else {
        line[k] = null;
        vals.forEach((v, i) => (per[i][k] = v));
      }
    }
    out = setPins(out, parts, [li], line);
    per.forEach((v, i) => {
      if (Object.keys(v).length) out = setPins(out, parts, [li], v, i);
    });
  }
  return prune(out);
}

/** New "lines" without pins of lines `targets` (categories `cats`, all and the line's seed by default). */
export function unpin(entries: LineEntry[], parts: LineParts[], targets: number[], cats?: CatKey[]): LineEntry[] {
  let out: LineEntry[] = entries.map((e) => JSON.parse(JSON.stringify(e)));
  for (const li of targets) {
    const idx = partOf(parts, li)?.entry;
    if (idx == null || !out[idx]) continue;
    if (!cats) {
      out[idx] = { text: out[idx].text };
      continue;
    }
    const e = out[idx];
    for (const k of cats) {
      delete (e as any)[fieldOf(k)];
      for (const s of e.shots ?? []) if (s) delete (s as any)[fieldOf(k)];
    }
    tidy(e);
  }
  return prune(out);
}

function tidy(e: LineEntry): void {
  if (e.shots) {
    e.shots = e.shots.map((s) => (s && Object.keys(s).length ? s : {}));
    while (e.shots.length && !Object.keys(e.shots[e.shots.length - 1] ?? {}).length) e.shots.pop();
    if (!e.shots.length) delete e.shots;
  }
  clean(e as any);
}

/** Edit ops (the editor's / edit-ops' shape) that turn the clip's "lines" `from` into `to`, entry by entry. */
export function linesOps(from: LineEntry[] | undefined, to: LineEntry[], base: Array<string | number>): Array<Record<string, unknown> & { op: string; path: Array<string | number> }> {
  const path = [...base, 'lines'];
  if (!to.length) return from ? [{ op: 'delete', path }] : [];
  if (!from) return [{ op: 'set', path, value: to }];
  const ops: Array<Record<string, unknown> & { op: string; path: Array<string | number> }> = [];
  const n = Math.min(from.length, to.length);
  for (let i = 0; i < n; i++) if (JSON.stringify(from[i]) !== JSON.stringify(to[i])) ops.push({ op: 'set', path: [...path, i], value: to[i] });
  for (let i = n; i < to.length; i++) ops.push({ op: 'insert', path, index: i, value: to[i] });
  for (let i = from.length - 1; i >= n; i--) ops.push({ op: 'remove', path, index: i });
  return ops;
}

/** The categories pinned for shot k of an entry (line values, shot values; transitionOut on the line = last shot). */
export function pinnedOf(e: LineEntry | undefined, k: number, nShots: number): Partial<Record<CatKey, PinValue>> {
  const o: Partial<Record<CatKey, PinValue>> = {};
  if (!e) return o;
  const s = e.shots?.[k] ?? {};
  for (const c of CAT_KEYS) {
    const f = fieldOf(c);
    const sv = (s as any)[f];
    const lv = c === 'transition' ? (k === nShots - 1 ? (e as any)[f] : undefined) : (e as any)[f];
    const v = sv !== undefined ? sv : lv;
    if (v !== undefined) o[c] = c === 'decor' ? asList(v) : String(v);
  }
  return o;
}
