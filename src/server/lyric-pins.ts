// Pinned parts of lyric lines ("lines" of a lyricMotion clip; docs/lyric-motion.md, "Parts of a line"):
// what the loader gives the engine for them, worked out with the engine itself (in Node, with the plan
// of the clip; the page computes the same plan: test/lyric-parts.test.ts checks that).
//
// The engine's own per-line override (project.overrides[line]) has two kinds of entries:
//   - line level ("layout", "enter", …, "decor" as a list, "seed"): replaces the random pick, but the
//     line's random stream and the "recently used" memory move on differently, so other parts of the line
//     and of LATER lines change too (measured: tens of lines in a song);
//   - per shot ("cutTech[k]": layout, enter, hold, exit, one decoration, treat, bg, cam, trans): applied on
//     top of the random draw with its own random stream; the draw and the memory stay as if nothing had
//     been changed, so nothing else moves. Its parameters are drawn anew even for the same part.
// ave uses the per-shot entries, and only where the pinned part differs from what the engine draws anyway
// (so a pin of what is shown changes nothing). Exceptions, done by ave on the plan (applyPlanPatch): a
// second / third decoration and the screen effect (the engine has no per-shot override for them). A
// line's own seed and shot count use the engine's line-level "seed" / "cuts" / "single" / "cutTime": the lines
// after it are then locked to what they show without it (the engine's lock; ave gives back the shot starts and
// the delay between characters, which the lock does not keep), and the join into the line stays. With "repeats":
// "same", a line sung again is locked to what its first time showed without pins, the pins put on top (a lock
// steers what the engine draws after it). So a pin changes its line and the times it is sung again, nothing else.
import { CAT_KEYS, PART_CATEGORIES, applyPlanPatch, catOf, edgeAccent, entryText, fieldOf, lineKey, nextJoin, partsOfPlan, pinnedOf, shotsOf, type CatKey, type LineEntry, type LineParts, type PlanPatch } from '../core/lyric-parts.ts';
import { levenshtein } from '../core/strings.ts';
import { fmtStamp } from '../core/lyrics.ts';

export interface PinIssue {
  /** path below the clip, e.g. ["lines", 2, "enter"] */
  path: Array<string | number>;
  severity: 'error' | 'warning' | 'note';
  message: string;
}

export interface Resolved {
  /** project.overrides for the engine (null: none) */
  overrides: Record<string, any> | null;
  /** ave's part, applied to the plan in the page too (null: none) */
  patch: PlanPatch | null;
  /** the final plan (patched) */
  plan: any;
  /** what the lines show without the pins of this clip (its locks, shot counts and "lineLook" included): what a later
   * clip with "repeats": "same" locks a line sung again to, the pins then put on top (= plan when nothing is pinned) */
  first: any;
  /** what the lines show with none of the clip's pins (only when they give a line its own seed or shot count): what a
   * later clip locks the lines it does not show to (so such a pin does not move that clip's lines) */
  plain?: any;
  parts: LineParts[];
  issues: PinIssue[];
}

const NONE_OK: Partial<Record<CatKey, string>> = { effect: 'none', transition: 'none' };

/** The engine's registry of a category. */
const regOf = (J: any, k: CatKey): Record<string, any> => J.registry(catOf(k)!.group) ?? {};

/** "slideL" (スライド左) — an id with the engine's name */
export const named = (J: any, k: CatKey, id: string) => {
  const d = regOf(J, k)[id];
  return d?.name && d.name !== id ? `"${id}" (${d.name})` : `"${id}"`;
};

/** The closest ids of a category (case-insensitive edit distance; prefix / substring count as close). */
export function closest(J: any, k: CatKey, id: string, n = 3): string[] {
  const lo = id.toLowerCase();
  const ids = Object.keys(regOf(J, k)).filter((x) => !regOf(J, k)[x].special);
  return ids
    .map((x) => {
      const xl = x.toLowerCase();
      let d = levenshtein(lo, xl);
      if (xl.startsWith(lo) || lo.startsWith(xl)) d = Math.min(d, 1 + Math.abs(xl.length - lo.length) * 0.1);
      else if (xl.includes(lo) || lo.includes(xl)) d = Math.min(d, 2 + Math.abs(xl.length - lo.length) * 0.1);
      return { x, d };
    })
    .sort((a, b) => a.d - b.d || a.x.localeCompare(b.x))
    .slice(0, n)
    .map((c) => c.x);
}

/** Problems of a part id for category k: an error message, or null. */
export function idProblem(J: any, k: CatKey, id: string): string | null {
  if (NONE_OK[k] === id) return null;
  const reg = regOf(J, k);
  const c = catOf(k)!;
  if (reg[id]?.special) return `${named(J, k, id)} is the engine's own ${id === 'title' ? 'title card' : id} ${c.en}; it cannot be pinned`;
  if (reg[id]) return null;
  // in another category?
  for (const o of PART_CATEGORIES) {
    if (o.key === k) continue;
    if (regOf(J, o.key)[id] && !regOf(J, o.key)[id].special) return `${named(J, o.key, id)} is a ${o.en}, not a ${c.en}: put it in "${fieldOf(o.key)}"`;
  }
  const near = closest(J, k, id);
  return `unknown ${c.en} "${id}"${near.length ? `; closest: ${near.map((x) => named(J, k, x)).join(', ')}` : ''}${NONE_OK[k] ? `, or "none"` : ''} — ave list lyric-parts ${k} --search ${JSON.stringify(id.slice(0, 4))}`;
}

/** "追加分2 (extra2)" … — the engine's part sets by their own names and their switches */
export const SET_LABEL: Record<string, string> = { extra: '追加分 (extra)', extra2: '追加分2 (extra2)', wa: '和風 (wa)', typo: '文字PV系 (typo)', kinetic: 'キネティック (kinetic)', horror: 'ホラー (horror)' };

/** The part sets ("sets" switches of the clip) a part belongs to that are off in this project, or [] */
export function closedSets(J: any, project: any, k: CatKey, id: string): string[] {
  const d = regOf(J, k)[id];
  if (!d || !J.randomOk || J.randomOk(project, catOf(k)!.group, id)) return [];
  const sets: string[] = [];
  if (d.extra && project.extra !== true) sets.push('extra');
  if (d.wa && project.wa === false) sets.push('wa');
  if (d.set && J.setOn && !J.setOn(project, d.set)) sets.push(d.set);
  if (d.x2 && J.setOn && !J.setOn(project, 'extra2') && !sets.includes('extra2')) sets.push('extra2');
  return sets;
}

/** Fields of a cut that belong to each category (what changes when it is pinned). */
const FIELDS: Record<CatKey, string[]> = {
  layout: ['layout', 'params'],
  enter: ['enter', 'inDur'],
  hold: ['hold'],
  exit: ['exit', 'outDur'],
  decor: ['decor'],
  treatment: ['treat', 'treatP'],
  background: ['bg', 'bgP'],
  camera: ['cam', 'camP'],
  effect: [],
  transition: ['trans', 'transP', 'transDur', 'morph'],
};
const CUT_FIELDS = ['line', 'start', 'end', 'layout', 'enter', 'exit', 'hold', 'treat', 'bg', 'cam', 'trans', 'decor', 'scheme', 'seed', 'inDur', 'outDur', 'params', 'treatP', 'bgP', 'camP', 'transP', 'transDur', 'morph', 'kime', 'stagger', 'text'];
const sig = (c: any, f: string) => (f === 'start' || f === 'end' ? (+c[f]).toFixed(6) : JSON.stringify(f === 'decor' ? c.decor : c[f] ?? null));

/**
 * Work out the pins of a clip. `project`: the engine project (defaults merged, lyrics included);
 * `offset`: lyric time − clip time. Issues carry paths below the clip.
 */
/**
 * What a line showed the first time it was sung, by its text: the engine's lock of the line (what it shows without
 * pins: a lock changes what the engine remembers for the lines after it, so a pin in it would move them) and the
 * pins of that first time, put on top in the later clip (`entry`, without the line's own seed and shot count —
 * the lock holds those; `from`: the clip). `plain`: the lock without the clip's pins of a line's own seed or shot count
 * (of this line or one before it), for a later clip that does not show the line.
 */
export type FirstTimes = Map<string, { snap: any[]; seed: number; line: number; entry?: LineEntry; from?: string; plain?: { snap: any[]; seed: number } }>;

/** The pins of an entry a later time of the line takes over ("repeats": "same"): its parts, not its seed or shots. */
export function carriedPins(e: LineEntry): LineEntry {
  const { nth: _n, seed: _s, single: _1, cuts: _c, starts: _t, ...rest } = e;
  return rest;
}

/** What each line of a plan shows, for "repeats": "same" in a later clip (J.lineSnapshot: the engine's lock). */
export function firstTimesOf(J: any, plan: any, lines: Iterable<number>): FirstTimes {
  const out: FirstTimes = new Map();
  const ls = Array.from(plan.lines as ArrayLike<any>);
  for (const li of lines) {
    const l = ls[li];
    if (!l || l.interlude) continue;
    const key = String(l.text ?? '').trim();
    if (!key || out.has(key)) continue;
    const snap = J.lineSnapshot(plan, li);
    if (snap) out.set(key, { snap, seed: l.seed, line: li });
  }
  return out;
}

export function resolvePins(
  J: any,
  project: any,
  entriesIn: LineEntry[] | undefined,
  offset: number,
  denied?: Set<string>,
  opts: { split?: string; lineLook?: string; repeats?: string; shownBefore?: FirstTimes; first?: boolean; shows?: (plan: any) => Set<number> | null; plainOnly?: boolean } = {},
): Resolved {
  const issues: PinIssue[] = [];
  const planWith = (ov: Record<string, any> | null) => J.plan(ov ? { ...project, overrides: ov } : project, null);
  // ---- the clip's rule for how many shots a line gets: "split": "line" = one per line, or one per "/" part
  // (the engine's own per-line "single" / "cuts"; a line with "cuts" gets no recap shot)
  const splitOv: Record<string, any> = {};
  if (opts.split === 'line') {
    const parsed = Array.from(J.parseLyrics(project.lyrics).lines as ArrayLike<any>);
    parsed.forEach((ln: any, li: number) => {
      if (ln.interlude) return;
      splitOv[li] = ln.manual && ln.manual.length > 1 ? { cuts: Math.min(12, ln.manual.length) } : { single: true };
    });
  }
  const hasSplit = Object.keys(splitOv).length > 0;
  const P0 = planWith(hasSplit ? splitOv : null);
  const finish = (plan: any, overrides: Record<string, any> | null, patch: PlanPatch | null, mark?: (parts: LineParts[]) => void, first = plan, plain?: any): Resolved => {
    const parts = partsOfPlan(J, plan, offset);
    mark?.(parts);
    return { overrides, patch, plan, first, ...(plain ? { plain } : {}), parts, issues };
  };
  const sameRepeats = opts.repeats === 'same';
  if (!entriesIn?.length && opts.lineLook !== 'line' && !sameRepeats) return finish(P0, hasSplit ? JSON.parse(JSON.stringify(splitOv)) : null, null);
  const entries: LineEntry[] = entriesIn ?? [];

  // ---- which engine lines each entry pins (by text, then "nth")
  const lines = Array.from(P0.lines as ArrayLike<any>);
  // the lines this clip shows ("range"; null: all), for "repeats": "same": pins carried to a line sung again are put on
  // the lines it shows; a line it does not show, sung before, is locked below to what the earlier clip showed without
  // its seeds and shot counts of lines (`plain`)
  const shows = sameRepeats ? (opts.shows?.(P0) ?? null) : null;
  // "repeats": "same": the first time each text is sung, and the later times (the same text exactly)
  const repeatOf = new Map<number, number>();
  if (sameRepeats) {
    const first = new Map<string, number>();
    lines.forEach((l, li) => {
      const key = String(l.text ?? '').trim();
      if (l.interlude || !key) return;
      if (first.has(key)) repeatOf.set(li, first.get(key)!);
      else first.set(key, li);
    });
  }
  const at = (li: number) => `#${li + 1} at ${fmtStamp(lines[li].start).slice(1, -1)}`;
  const targetsOf: number[][] = entries.map(() => []);
  const owner = new Map<number, number>();
  entries.forEach((e, i) => {
    const want = lineKey(entryText(J, e.text));
    const hits = lines.map((l, li) => ({ l, li })).filter(({ l }) => !l.interlude && lineKey(l.text) === want).map(({ li }) => li);
    if (!hits.length) {
      const ranked = lines
        .map((l, li) => ({ li, d: levenshtein(want, lineKey(l.text)) / Math.max(1, want.length, lineKey(l.text).length) }))
        .filter((x) => !lines[x.li].interlude)
        .sort((a, b) => a.d - b.d)
        .slice(0, 3);
      issues.push({ path: ['lines', i, 'text'], severity: 'error', message: `no lyric line reads ${JSON.stringify(e.text)}${ranked.length ? `; closest: ${ranked.map((x) => `${at(x.li)} ${JSON.stringify(lines[x.li].text)}`).join(', ')}` : ''} (ave lyric show lists the lines)` });
      return;
    }
    let t: number[];
    if (e.nth === 'all') t = hits;
    else if (e.nth !== undefined) {
      if (e.nth > hits.length) {
        issues.push({ path: ['lines', i, 'nth'], severity: 'error', message: `${JSON.stringify(e.text)} is sung ${hits.length} time${hits.length > 1 ? 's' : ''} (${hits.map(at).join(', ')}): "nth" is 1${hits.length > 1 ? `–${hits.length}` : ''}${hits.length > 1 ? ' or "all"' : ''}` });
        return;
      }
      t = [hits[e.nth - 1]];
    } else if (hits.length > 1) {
      issues.push({ path: ['lines', i, 'text'], severity: 'error', message: `${JSON.stringify(e.text)} is sung ${hits.length} times (${hits.map(at).join(', ')}): add "nth": 1–${hits.length} for one of them, or "nth": "all"` });
      return;
    } else t = hits;
    for (const li of t) {
      if (owner.has(li)) {
        issues.push({ path: ['lines', i], severity: 'error', message: `line ${at(li)} ${JSON.stringify(lines[li].text)} is already pinned by lines[${owner.get(li)}]: put both into one entry` });
        continue;
      }
      owner.set(li, i);
      targetsOf[i].push(li);
    }
  });

  // ---- the part ids
  entries.forEach((e, i) => {
    const check = (where: Array<string | number>, src: any) => {
      for (const k of CAT_KEYS) {
        const f = fieldOf(k);
        const v = src?.[f];
        if (v === undefined) continue;
        const ids = k === 'decor' ? (Array.isArray(v) ? v : v === '' ? [] : [v]) : [v];
        ids.forEach((id: string, j: number) => {
          const p = [...where, f, ...(k === 'decor' && Array.isArray(v) ? [j] : [])];
          const bad = idProblem(J, k, String(id));
          if (bad) return issues.push({ path: p, severity: 'error', message: bad });
          if (denied?.has(`${k}:${id}`)) issues.push({ path: p, severity: 'note', message: `${named(J, k, String(id))} is in "deny" (or not of the clip's "moods"): pinned, it is used anyway — those only limit what the engine picks at random` });
          const closed = closedSets(J, project, k, String(id));
          if (closed.length)
            issues.push({
              path: p,
              severity: 'note',
              message: `${named(J, k, String(id))} belongs to ${closed.map((s) => SET_LABEL[s] ?? s).join(' and ')}, switched off for random picks ("sets"): a pinned part is used anyway — the switches only limit what the engine picks at random`,
            });
        });
      }
    };
    check(['lines', i], e);
    (e.shots ?? []).forEach((s, k) => check(['lines', i, 'shots', k], s));
  });
  if (issues.some((x) => x.severity === 'error')) return finish(P0, hasSplit ? JSON.parse(JSON.stringify(splitOv)) : null, null);
  // "repeats": "same": a pin of a line also holds for the later times it is sung (they show the first time), unless
  // an entry of their own pins them
  const carried = new Set<number>();
  if (sameRepeats)
    entries.forEach((e, i) => {
      for (const fi of [...targetsOf[i]])
        for (const [li, f] of repeatOf)
          if (f === fi && !owner.has(li) && (!shows || shows.has(li))) {
            owner.set(li, i);
            targetsOf[i].push(li);
            carried.add(li);
          }
    });

  // ---- the lines' own seeds and shot counts (the engine's line-level "seed", "single", "cuts", "cutTime")
  const ov: Record<string, any> = JSON.parse(JSON.stringify(splitOv));
  const ownLines = new Set<number>();
  entries.forEach((e, i) => {
    if (!e.seed && e.single === undefined && !e.cuts && !e.starts?.length) return;
    for (const li of targetsOf[i]) {
      if (carried.has(li)) continue; // its shots are the first time's (locked below)
      const o = (ov[li] ??= {});
      ownLines.add(li);
      if (e.seed) o.seed = e.seed | 0;
      if (e.single === true) (o.single = true), delete o.cuts;
      else if (e.single === false) delete o.single;
      if (e.cuts) (o.cuts = e.cuts), delete o.single;
      if (e.starts?.length) o.cutTime = Object.fromEntries(e.starts.map((d, k) => [k + 1, d]));
      if (!Object.keys(o).length) delete ov[li];
    }
  });
  const plainOf = (li: number, f: { plain?: { snap: any[]; seed: number } }) => !!f.plain && (opts.plainOnly || (shows !== null && !shows.has(li)));
  // "repeats": "same" across clips: a line an earlier clip showed is locked below to what it showed there without
  // pins, and the pins of that first time are put on top of it here like pins of this clip (so a pin changes that
  // line and the times it is sung again, never what the engine remembers for other lines) — on the lines this clip
  // shows. This clip's own pins of the line win, category by category.
  const fromBefore = new Map<number, { e: LineEntry; from: string }>();
  if (sameRepeats && opts.shownBefore && !opts.plainOnly)
    lines.forEach((l, li) => {
      const f = l.interlude || ownLines.has(li) || (shows && !shows.has(li)) ? undefined : opts.shownBefore!.get(String(l.text ?? '').trim());
      if (f?.entry) fromBefore.set(li, { e: f.entry, from: f.from ?? 'an earlier clip' });
    });
  // a line's own seed or shot count changes what the engine remembers for the lines after it (recently used parts,
  // the colour scheme) — so does a line sung again shown as a first time that had them. The lines after it are
  // locked to what they show without any pin (the engine's lock of a line: its shots, parts, parameters, colours and
  // accents), and the join into it from the line before stays: such a pin changes that line alone (and the times it
  // is sung again)
  const differs = new Set<number>(ownLines);
  if (sameRepeats && !opts.plainOnly)
    lines.forEach((l, li) => {
      if (l.interlude || ownLines.has(li)) return;
      const f = opts.shownBefore?.get(String(l.text ?? '').trim());
      if (f ? f.plain && !plainOf(li, f) : repeatOf.has(li) && differs.has(repeatOf.get(li)!)) differs.add(li);
    });
  const N = differs.size ? resolvePins(J, project, [], offset, denied, { ...opts, first: true, plainOnly: true }) : null;
  if (N) {
    const from = Math.min(...differs);
    const nl = N.plan.lines as any[];
    lines.forEach((l, li) => {
      if (li <= from || l.interlude || differs.has(li)) return;
      const snap = J.lineSnapshot(N.plan, li);
      if (!snap) return;
      // (and where its shots start: the lock weighs a recap shot by its characters, the draw by the other shots)
      const cs = shotsOf(N.plan, li);
      const cutTime = cs.length > 1 ? Object.fromEntries(cs.slice(1).map((c, k) => [k + 1, c.start - cs[0].start])) : undefined;
      ov[li] = { ...(ov[li] ?? {}), lock: true, lockedSeed: nl[li].seed, lockedCuts: snap, ...(cutTime ? { cutTime } : {}) };
    });
    // the join into the line (a transition replaces the exit of the one before): as without the pin
    for (const li of ownLines) {
      const c0 = shotsOf(N.plan, li)[0];
      if (c0 && !c0.morph) ov[li] = { ...(ov[li] ?? {}), cutTech: { 0: { trans: c0.trans ? String(c0.trans) : 'none' } } };
    }
  }
  let base = JSON.stringify(ov) !== JSON.stringify(splitOv) ? planWith(Object.keys(ov).length ? ov : null) : P0;

  // ---- "repeats": "same": a line sung again shows what it showed the first time — its shots, parts, their
  // parameters, colour scheme and accents (the engine's own lock of a line: overrides[line].lock / lockedCuts). The
  // first time is the one an earlier clip showed (shownBefore), else this plan's. A lock changes what the engine
  // remembers for the lines after it, so a first time after a locked line is read from a plan with that lock.
  if (sameRepeats) {
    const locks: Array<{ li: number; fi: number | null; key: string }> = [];
    lines.forEach((l, li) => {
      const key = String(l.text ?? '').trim();
      if (l.interlude || !key || ownLines.has(li)) return;
      if (opts.shownBefore?.has(key)) locks.push({ li, fi: null, key });
      else if (repeatOf.has(li)) locks.push({ li, fi: repeatOf.get(li)!, key });
    });
    let cur = base;
    const added: number[] = [];
    const inCur = new Set<number>();
    for (const L of locks) {
      let snap: any[] | null;
      let seed: number;
      if (L.fi === null) {
        const f = opts.shownBefore!.get(L.key)!;
        ({ snap, seed } = plainOf(L.li, f) ? f.plain! : f);
      }
      else {
        if (added.some((lj) => lj < L.fi! && !inCur.has(lj))) {
          cur = planWith(ov);
          added.forEach((x) => inCur.add(x));
        }
        snap = J.lineSnapshot(cur, L.fi);
        seed = (cur.lines as any[])[L.fi].seed;
      }
      if (!snap) continue;
      ov[L.li] = { ...(ov[L.li] ?? {}), lock: true, lockedSeed: seed, lockedCuts: snap };
      added.push(L.li);
    }
    if (added.length) base = planWith(ov);
  }

  // ---- per shot: what differs from the engine's own draw goes to the engine (cutTech) or into ave's patch
  const tech = new Map<number, Record<number, Record<string, string>>>();
  const techOf = (li: number, k: number) => {
    if (!tech.has(li)) tech.set(li, {});
    return (tech.get(li)![k] ??= {});
  };
  // ---- "lineLook": "line": the shots of a line keep its first shot's layout and background (pins still win)
  const coherent = new Set<number>();
  if (opts.lineLook === 'line')
    lines.forEach((l, li) => {
      if (l.interlude) return;
      const shots = shotsOf(base, li);
      if (shots.length < 2) return;
      const s0 = shots[0];
      shots.forEach((c, k) => {
        if (!k) return;
        if (String(c.layout) !== String(s0.layout)) techOf(li, k).layout = String(s0.layout);
        if (String(c.bg ?? 'none') !== String(s0.bg ?? 'none')) techOf(li, k).bg = String(s0.bg ?? 'none');
      });
      coherent.add(li);
    });
  // (the "lineLook" part of the per-shot overrides: kept in what a later clip locks a line sung again to)
  const coherentTech = JSON.stringify([...tech]);
  const patch: { decor: NonNullable<PlanPatch['decor']>; effect: NonNullable<PlanPatch['effect']>; stagger?: PlanPatch['stagger'] } = { decor: [], effect: [] };
  const patched = () => (patch.decor.length || patch.effect.length || patch.stagger?.length ? patch : null);
  /** pinned values per (line, shot), and where they were written (for messages); `via`: pins of an earlier clip */
  const wanted: Array<{ li: number; k: number; cat: CatKey; v: string | string[]; path: Array<string | number>; via?: string }> = [];
  const transPins: Array<{ li: number; k: number; target: any; v: string; path: Array<string | number> }> = [];
  const pinLine = (e: LineEntry, li: number, pathOf: (k: number, cat: CatKey) => Array<string | number>, skip?: (k: number, cat: CatKey, n: number) => boolean, via?: string) => {
    const shots = shotsOf(base, li);
    const tag = via ? ` (${via})` : '';
    shots.forEach((cut, k) => {
      const pins = pinnedOf(e, k, shots.length);
      for (const [cat, v] of Object.entries(pins) as Array<[CatKey, string | string[]]>) {
        if (skip?.(k, cat, shots.length)) continue;
        const path = pathOf(k, cat);
        wanted.push({ li, k, cat, v, path, via });
        if (cat === 'transition') {
          const j = nextJoin(base, cut);
          if (!j.joinable) {
            // ("none" is what it shows then; a line sung again whose first time joined the line after it: nothing to say)
            if (v !== 'none' && !via)
              issues.push({ path, severity: 'warning', message: `line ${at(li)}${shots.length > 1 ? ` shot ${k + 1}` : ''}${tag}: no transition can join it to the next shot — ${j.why}` });
            continue;
          }
          const now = j.next.trans ? String(j.next.trans) : j.next.morph ? 'morph' : 'none';
          if (now !== v) transPins.push({ li, k, target: j.next, v: String(v), path });
          continue;
        }
        if (cat === 'effect') {
          const now = edgeAccent(J, base, cut)?.type ?? 'none';
          if (now !== v) patch.effect.push({ line: li, k, id: String(v) });
          continue;
        }
        if (cat === 'decor') {
          const L = v as string[];
          const B = Array.from(cut.decor ?? [], (d: any) => String(d.id));
          if (JSON.stringify(L) === JSON.stringify(B)) continue;
          if (L.length <= 1 || base.typeset) {
            if (L[0] !== B[0] || B.length !== 1) techOf(li, k).decor = L[0] ?? 'none';
            if (L.length > 1) issues.push({ path, severity: 'warning', message: `"typeset" shows one decoration per shot: ${L.slice(1).map((x) => `"${x}"`).join(', ')} not shown${tag}` });
          } else patch.decor.push({ line: li, k, ids: L, seed: (cut.seed >>> 0) % 1e9 });
          continue;
        }
        const g = catOf(cat)!.group;
        const now = String(cat === 'treatment' ? cut.treat : cat === 'background' ? cut.bg : cat === 'camera' ? cut.cam : cut[g]);
        // an entrance or exit a join replaced reads "cut" in the plan, whatever was drawn under it: written anyway (a
        // "transitionOut": "none" pinned too brings the drawn one back — an "exit": "cut" pin must hold then)
        const joined = (cat === 'enter' && (cut.trans || cut.morph)) || (cat === 'exit' && ((j) => j.joinable && (j.next.trans || j.next.morph))(nextJoin(base, cut)));
        if (now !== v || joined) techOf(li, k)[g] = String(v);
      }
    });
  };
  // pins of a first time in an earlier clip first: this clip's own pins of the line are written over them
  for (const [li, { e, from }] of fromBefore) {
    const own = owner.has(li) ? entries[owner.get(li)!] : undefined;
    pinLine(e, li, () => ['repeats'], (k, cat, n) => own !== undefined && pinnedOf(own, k, n)[cat] !== undefined, `pinned where it is first sung, in "${from}"`);
  }
  entries.forEach((e, i) => {
    for (const li of targetsOf[i]) {
      const n = shotsOf(base, li).length;
      (e.shots ?? []).forEach((s, k) => {
        if (k >= n && s && Object.keys(s).length)
          issues.push({ path: ['lines', i, 'shots', k], severity: 'warning', message: `line ${at(li)} has ${n} shot${n > 1 ? 's' : ''} (the engine cuts a line by its length and "fx.density"): shots[${k}] is not used` });
      });
      pinLine(e, li, (k, cat) => ((e.shots?.[k] as any)?.[fieldOf(cat)] !== undefined ? ['lines', i, 'shots', k, fieldOf(cat)] : ['lines', i, fieldOf(cat)]));
    }
  });

  // transitions: the engine's per-shot "trans" belongs to the shot that takes over (target). It also changes
  // the entrance the engine remembers for later picks — given the entrance it drew, that memory stays.
  const build = (t: Iterable<[number, Record<number, Record<string, string>>]> = tech) => {
    const o: Record<string, any> = JSON.parse(JSON.stringify(ov));
    for (const [li, ks] of t) {
      const had = o[li]?.cutTech ?? {};
      const ct: Record<string, any> = { ...had };
      for (const [k, v] of Object.entries(ks)) ct[k] = { ...(had[k] ?? {}), ...v };
      o[li] = { ...(o[li] ?? {}), cutTech: JSON.parse(JSON.stringify(ct)) };
    }
    return Object.keys(o).length ? o : null;
  };
  const kOf = (cut: any) => shotsOf(base, cut.line).indexOf(cut);
  for (const t of transPins.sort((a, b) => a.target.start - b.target.start)) {
    const tl = t.target.line;
    const tk = kOf(t.target);
    const slot = techOf(tl, tk);
    slot.trans = t.v;
    if (slot.enter !== undefined || t.target.morph) continue;
    if (t.v !== 'none') {
      // the engine joined nothing here: the entrance it drew is the one shown now
      if (!t.target.trans) slot.enter = String(t.target.enter);
    } else if (t.target.trans) {
      // "none" where the engine drew a transition: the entrance under it is the one the engine drew first
      const aux = planWith(build());
      slot.enter = String(shotsOf(aux, tl)[tk]?.enter ?? t.target.enter);
      // (the aux plan had trans "none" without an entrance: what it shows there is the drawn entrance)
    }
  }
  const overrides = build();
  const fin = overrides ? planWith(overrides) : base;
  // what the lines show without this clip's pins (for a later clip with "repeats": "same"); the same plan when
  // nothing is pinned
  let first = fin;
  if (opts.first && (JSON.stringify([...tech]) !== coherentTech || patch.decor.length || patch.effect.length)) first = planWith(build(JSON.parse(coherentTech)));
  // and without the lines' own seeds and shot counts either (a later clip locks the lines it does not show to it)
  const plain = opts.first && N ? N.first : undefined;

  // ---- what else moved (the engine's own behaviour): lines without pins must stay as they were
  const pinnedLines = new Set<number>([...targetsOf.flat(), ...coherent, ...fromBefore.keys(), ...differs]);
  const allowed = new Map<any, Set<string>>();
  for (const t of transPins) {
    const c = shotsOf(fin, t.target.line)[kOf(t.target)];
    if (c) allowed.set(c, new Set(['enter', 'inDur', 'trans', 'transP', 'transDur', 'morph']));
  }
  // the lines locked to what they show without the pins: the delay between characters as there too (the engine's lock
  // keeps everything else of a line, this one it draws anew)
  if (N) {
    const st: NonNullable<PlanPatch['stagger']> = [];
    lines.forEach((l, li) => {
      if (l.interlude || differs.has(li)) return;
      const a = shotsOf(N.plan, li);
      const b = shotsOf(fin, li);
      if (a.length === b.length) b.forEach((c, k) => c.stagger !== a[k].stagger && st.push({ line: li, k, v: a[k].stagger }));
    });
    if (st.length) {
      patch.stagger = st;
      applyPlanPatch(J, fin, { stagger: st }, project);
    }
  }
  // (against the clip without any pin when a line has its own seed or shot count: the lines after it are locked)
  const ref = N ? N.plan : base;
  if (fin !== ref) {
    const moved = changedLines(ref, fin, (c) => pinnedLines.has(c.line), allowed);
    if (moved.length)
      issues.push({ path: ['lines'], severity: 'warning', message: `these pins also change line${moved.length > 1 ? 's' : ''} ${listLines(moved, lines)} (the engine's own behaviour; docs/lyric-motion.md, "What a pin changes")` });
  }
  applyPlanPatch(J, fin, patched(), project);

  // ---- is every pinned part shown? (a transition replaces the entrance and the exit around it, …)
  for (const w of wanted) {
    const cuts = shotsOf(fin, w.li);
    const c = cuts[w.k];
    if (!c) continue;
    const where = `line ${at(w.li)}${cuts.length > 1 ? ` shot ${w.k + 1}` : ''}${w.via ? ` (${w.via})` : ''}`;
    const prevOf = (cut: any) => (fin.cuts as any[])[(fin.cuts as any[]).indexOf(cut) - 1];
    const say = (m: string) => issues.push({ path: w.path, severity: 'warning', message: `${where}: ${m}` });
    if (w.cat === 'enter' && c.enter !== w.v) {
      const p = prevOf(c);
      const prevName = p && p.line === c.line ? `shot ${w.k}` : p ? `line #${p.line + 1}` : 'the line before';
      say(c.trans ? `the entrance "${w.v}" is not shown: the shot takes over from the one before with the transition "${c.trans}", which replaces it — pin "transitionOut": "none" on ${prevName} to show it` : c.morph ? `the entrance "${w.v}" is not shown: "unify" morphs the shot out of the one before` : `the engine shows "${c.enter}" instead of the entrance "${w.v}"`);
    } else if (w.cat === 'exit' && c.exit !== w.v) {
      const n = nextJoin(fin, c).next;
      say(n?.trans ? `the exit "${w.v}" is not shown: the next shot takes over with the transition "${n.trans}", which replaces it — pin "transitionOut": "none" here to show it` : n?.morph ? `the exit "${w.v}" is not shown: "unify" morphs the next shot out of this one` : `the engine shows "${c.exit}" instead of the exit "${w.v}"`);
    } else if (w.cat === 'treatment' && c.treat !== w.v) say(fin.typeset && c.decor?.length ? `the text treatment "${w.v}" is not shown: "typeset" never puts a treatment together with a decoration (pin "decor": [] to show it)` : `the engine shows "${c.treat}" instead of the text treatment "${w.v}"`);
    else if (w.cat === 'layout') {
      if (c.layout !== w.v) say(`the engine shows "${c.layout}" instead of the layout "${w.v}"`);
      else {
        const n = [...String(c.text ?? '').replace(/\s+/g, '')].length;
        const L = J.LAYOUTS[String(w.v)];
        if (L?.fits && !L.fits(n)) say(`the layout "${w.v}" is not meant for ${n} characters (the engine draws it anyway; it may not fit)`);
      }
    } else if (w.cat === 'hold' && c.hold !== w.v) say(`the engine shows "${c.hold}" instead of the hold "${w.v}"`);
    else if (w.cat === 'camera' && c.cam !== w.v) say(`the engine shows "${c.cam}" instead of the camera "${w.v}"`);
    else if (w.cat === 'background' && c.bg !== w.v) say(`the engine shows "${c.bg}" instead of the background "${w.v}"`);
    else if (w.cat === 'transition') {
      const j = nextJoin(fin, c);
      const now = j.joinable ? (j.next.trans ? String(j.next.trans) : j.next.morph ? 'morph' : 'none') : null;
      if (now !== null && now !== w.v) say(`the engine shows "${now}" instead of the transition "${w.v}"`);
    }
  }
  // a line's "transitionOut" is its join into the next line: the joins between its own shots are per shot. Said when
  // the line pins one and the engine joins its shots with a transition the shots do not pin
  entries.forEach((e, i) => {
    if (e.transitionOut === undefined) return;
    for (const li of targetsOf[i]) {
      const cuts = shotsOf(fin, li);
      const inner = cuts.slice(0, -1).flatMap((c, k) => {
        if ((e.shots?.[k] as any)?.transitionOut !== undefined) return [];
        const j = nextJoin(fin, c);
        const now = j.joinable ? (j.next.trans ? String(j.next.trans) : j.next.morph ? 'morph' : null) : null;
        return now ? [`shot ${k + 1} → ${k + 2} "${now}"`] : [];
      });
      if (inner.length)
        issues.push({
          path: ['lines', i, 'transitionOut'],
          severity: 'warning',
          message: `line ${at(li)}: "transitionOut" of a line is its join into the next line; between its own shots the engine still joins ${inner.join(', ')} — pin those per shot: "shots": [{ "transitionOut": ${JSON.stringify(e.transitionOut)} }, …] (ave lyric pin … --shot 1 transition=${e.transitionOut})`,
        });
    }
  });

  return finish(
    fin,
    overrides,
    patched(),
    (parts) => {
      for (const [li, { e, from }] of fromBefore) {
        const p = parts[li];
        p.from = from;
        for (const s of p.shots) s.pinned = Object.keys(pinnedOf(e, s.k, p.shots.length)) as CatKey[];
      }
      entries.forEach((e, i) => {
        for (const li of targetsOf[i]) {
          const p = parts[li];
          p.entry = i;
          p.seed = e.seed ?? null;
          for (const s of p.shots) s.pinned = [...new Set([...s.pinned, ...(Object.keys(pinnedOf(e, s.k, p.shots.length)) as CatKey[])])];
        }
      });
    },
    first,
    plain,
  );
}

/** Lines (sorted, unique) with a cut that differs between plans a and b, among cuts not `skip`ped. */
function changedLines(a: any, b: any, skip: (c: any) => boolean, allowed?: Map<any, Set<string>>): number[] {
  const out = new Set<number>();
  // line by line (a line with another shot count leaves the others comparable)
  const byLine = (cs: any[]) => {
    const m = new Map<number, any[]>();
    for (const c of cs) (m.get(c.line) ?? m.set(c.line, []).get(c.line)!).push(c);
    return m;
  };
  const A = byLine(a.cuts as any[]);
  const B = byLine(b.cuts as any[]);
  for (const li of new Set([...A.keys(), ...B.keys()])) {
    const x = A.get(li) ?? [];
    const y = B.get(li) ?? [];
    if (x.some(skip) || y.some(skip)) continue;
    if (x.length !== y.length) {
      out.add(li);
      continue;
    }
    y.forEach((c, i) => {
      const ok = allowed?.get(c);
      if (CUT_FIELDS.some((f) => !ok?.has(f) && sig(x[i], f) !== sig(c, f))) out.add(li);
    });
  }
  // screen events of lines without pins
  const ev = (p: any) => {
    const o = new Map<number, string[]>();
    for (const e of p.events as any[]) {
      const cut = p.evOwner?.get(e);
      const li = cut ? cut.line : -1;
      if (li < 0 || skip(cut)) continue;
      if (!o.has(li)) o.set(li, []);
      // (times to the millisecond: a locked line keeps its accents to 0.1 ms)
      o.get(li)!.push(`${e.t.toFixed(3)}:${e.type}:${(+e.amp).toFixed(5)}:${(+e.dur).toFixed(5)}`);
    }
    return o;
  };
  const ea = ev(a);
  const eb = ev(b);
  for (const li of new Set([...ea.keys(), ...eb.keys()])) if (JSON.stringify(ea.get(li) ?? []) !== JSON.stringify(eb.get(li) ?? [])) out.add(li);
  return [...out].filter((x) => x >= 0).sort((x, y) => x - y);
}

function listLines(ls: number[], lines: any[]): string {
  const s = ls.slice(0, 8).map((li) => `#${li + 1} ${JSON.stringify(String(lines[li]?.text ?? '').slice(0, 14))}`);
  return s.join(', ') + (ls.length > 8 ? `, … (${ls.length} in all)` : '');
}

// (fields of a category, for callers that compare plans)
export { FIELDS as CATEGORY_FIELDS };
