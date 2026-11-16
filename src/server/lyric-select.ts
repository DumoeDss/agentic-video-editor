// What the engine may pick for a lyric motion clip, and which of its lines it shows (docs/lyric-motion.md,
// "Choosing what the engine picks" and "Several lyric clips in a row"):
//   deny     parts random picks must not use: ids, "category:pattern" (* = anything), named lists (@opaque …)
//   allow    random picks only from these parts, in the categories they name: ids, patterns, named lists (@readable)
//   moods    random picks only from parts the engine tags with one of these moods
//   schemes  only the colour schemes with dark text / light text, or given indices of the style
//   range    only the lines that start in the clip's own time ("clip"), a time span, or a span of lines
// deny / moods go to the engine as its own "enabled" map (what its random picks may use); schemes and
// range are ave's own step on the engine's plan (src/core/lyric-parts.ts applyPlanPatch).
import { CAT_KEYS, catOf, type CatKey, type LineParts } from '../core/lyric-parts.ts';
import { ALLOW_LISTS, DENY_LISTS } from '../core/lyric-deny-lists.ts';
import { didYouMean } from '../core/strings.ts';
import { fmtStamp } from '../core/lyrics.ts';
import { closedSets, SET_LABEL, type PinIssue } from './lyric-pins.ts';

const regOf = (J: any, k: CatKey): Record<string, any> => J.registry(catOf(k)!.group) ?? {};
const idsOf = (J: any, k: CatKey): string[] => (J.order(catOf(k)!.group) as string[]).filter((x) => regOf(J, k)[x] && !regOf(J, k)[x].special);
const glob = (p: string) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i');

/** The moods the engine tags parts with (union of its tags). */
export function moodsOf(J: any): string[] {
  const s = new Set<string>();
  for (const k of CAT_KEYS) for (const id of idsOf(J, k)) for (const t of regOf(J, k)[id].tags ?? []) s.add(String(t));
  return [...s].sort();
}

/** The parts a "deny" entry stands for ("category:id" each), or an error message. */
export function denyTargets(J: any, item: string, lists: typeof DENY_LISTS = DENY_LISTS, field = 'deny'): { parts: string[]; error?: string } {
  const out: string[] = [];
  // "<category>:@list": the list's parts of that category only (a storyboard merges "allow" category by category)
  const scoped = /^([A-Za-z]+):(@[\w-]+)$/.exec(item);
  if (scoped) {
    if (!(CAT_KEYS as string[]).includes(scoped[1])) return { parts: [], error: `"${scoped[1]}" is not a category${didYouMean(scoped[1], [...CAT_KEYS])}` };
    const r = denyTargets(J, scoped[2], lists, field);
    return r.error ? r : { parts: r.parts.filter((x) => x.startsWith(`${scoped[1]}:`)) };
  }
  if (item.startsWith('@')) {
    const L = lists[item.slice(1)];
    if (!L) {
      const other = lists === DENY_LISTS ? ALLOW_LISTS : DENY_LISTS;
      const hint = other[item.slice(1)] ? ` ("${item}" is a list for "${field === 'deny' ? 'allow' : 'deny'}")` : didYouMean(item.slice(1), Object.keys(lists));
      return { parts: [], error: `unknown list "${item}"${field === 'allow' ? ' for "allow"' : ''}${hint}; the lists: ${Object.keys(lists).map((n) => `@${n}`).join(', ')} (ave list lyric-parts @${Object.keys(lists)[0]} shows one)` };
    }
    for (const [k, ids] of Object.entries(L.ids) as Array<[CatKey, string[]]>) for (const id of ids) if (regOf(J, k)[id]) out.push(`${k}:${id}`);
    return { parts: out };
  }
  const m = /^([A-Za-z]+|\*):(.+)$/.exec(item);
  const cats: CatKey[] = m ? (m[1] === '*' ? [...CAT_KEYS] : (CAT_KEYS as string[]).includes(m[1]) ? [m[1] as CatKey] : []) : [...CAT_KEYS];
  if (m && !cats.length) return { parts: [], error: `"${m[1]}" is not a category${didYouMean(m[1], [...CAT_KEYS])}; write <category>:<id or pattern> with one of ${CAT_KEYS.join(', ')}, or *:<pattern>` };
  const pat = m ? m[2] : item;
  const re = glob(pat);
  for (const k of cats) for (const id of idsOf(J, k)) if (re.test(id)) out.push(`${k}:${id}`);
  return { parts: out };
}

export interface Selection {
  /** the engine's "enabled" map (false entries only), or null when nothing is switched off */
  enabled: Record<string, Record<string, false>> | null;
  /** "category:id" of every part switched off */
  off: Set<string>;
  /** why a part of `off` is out of random picks: in "deny", not of the "moods", not in "allow" */
  why: Map<string, string>;
  issues: PinIssue[];
}

/** The parts a named allow list (or an entry of "allow") stands for. */
export const allowTargets = (J: any, item: string) => denyTargets(J, item, ALLOW_LISTS, 'allow');

/** The plain part of each category: what the engine uses when nothing else is left (an allow list may name it). */
export const PLAIN: Partial<Record<CatKey, string>> = { layout: 'center', enter: 'cut', hold: 'still', exit: 'cut', decor: 'none', treatment: 'none', background: 'none', camera: 'push', effect: 'none', transition: 'none' };

/** Categories whose plain part, drawn for every shot when nothing is left, is a visible fallback (an error then). */
const HARD_PLAIN = new Set<CatKey>(['layout', 'enter', 'exit', 'hold', 'camera']);

const setsOn = (sets: string[]) => `"sets": { ${sets.map((s) => `"${s}": true`).join(', ')} }`;

/** Why random picks of this clip can never use a part ("category:id"), or null: its part set off, "deny", "moods", "allow". */
export function whyNotRandom(J: any, project: any, sel: Pick<Selection, 'why'>, part: string, opts: { short?: boolean } = {}): string | null {
  const [k, id] = part.split(':') as [CatKey, string];
  const closed = closedSets(J, project, k, id);
  if (closed.length) {
    const labels = closed.map((s) => SET_LABEL[s] ?? s).join(' and ');
    return opts.short ? `part set${closed.length > 1 ? 's' : ''} ${labels} off` : `its part set${closed.length > 1 ? 's' : ''} ${labels} ${closed.length > 1 ? 'are' : 'is'} off (${setsOn(closed)} switches ${closed.length > 1 ? 'them' : 'it'} on)`;
  }
  const w = sel.why.get(part) ?? null;
  // short: 'in "deny"', 'not of the moods pop, graphic', 'not in "allow"'
  return w && opts.short ? w.replace(/^it is (in "deny").*$/, '$1').replace(/^it has none of the clip's moods \(([^;]+);.*$/, 'not of the moods $1') : w;
}

/** The parts random picks may not use, from "deny", "moods" and "allow"; what "allow" names that they can never use. */
export function partSelection(J: any, project: any, deny: string[] | undefined, moods: string[] | undefined, allow?: string[]): Selection {
  const issues: PinIssue[] = [];
  const off = new Set<string>();
  const why = new Map<string, string>();
  // allow: in every category an entry names, only the named parts stay (the plain part of a category may be
  // named: "decor:none" = no decorations at random)
  const plainOnly = new Set<CatKey>();
  /** categories whose plain part "allow" names: drawing it for every shot is what was asked for */
  const plainNamed = new Set<CatKey>();
  const allowed: Array<{ i: number; item: string; parts: string[] }> = [];
  const keep = new Map<CatKey, Set<string>>();
  if (allow?.length) {
    allow.forEach((item, i) => {
      const r = allowTargets(J, item);
      const plain = /^(\w+):(\w+)$/.exec(item);
      if (plain && PLAIN[plain[1] as CatKey] === plain[2]) {
        const k = plain[1] as CatKey;
        const ids = keep.get(k) ?? keep.set(k, new Set()).get(k)!;
        // a real part ("layout:center", "camera:push") joins the pool; "decor:none" leaves the category empty on purpose
        if (idsOf(J, k).includes(plain[2])) ids.add(plain[2]);
        plainNamed.add(k);
        return;
      }
      const listName = /^(?:([A-Za-z]+):)?@([\w-]+)$/.exec(item);
      if (listName && !r.error && ALLOW_LISTS[listName[2]]) {
        const L = ALLOW_LISTS[listName[2]];
        for (const [k, ids] of Object.entries(L.ids) as Array<[CatKey, string[]]>) {
          if (listName[1] && listName[1] !== k) continue;
          keep.set(k, keep.get(k) ?? new Set());
          if (ids.includes(PLAIN[k]!)) plainOnly.add(k);
        }
      }
      if (r.error) return issues.push({ path: ['allow', i], severity: 'error', message: r.error });
      if (!r.parts.length && !listName) return issues.push({ path: ['allow', i], severity: 'warning', message: `"${item}" matches no part (ave list lyric-parts --search …)` });
      allowed.push({ i, item, parts: r.parts });
      for (const p of r.parts) {
        const [k, id] = p.split(':') as [CatKey, string];
        (keep.get(k) ?? keep.set(k, new Set()).get(k)!).add(id);
      }
    });
    for (const [k, ids] of keep) {
      if (!ids.size) plainOnly.add(k);
      for (const id of idsOf(J, k))
        if (!ids.has(id)) {
          off.add(`${k}:${id}`);
          why.set(`${k}:${id}`, 'not in "allow"');
        }
    }
  }
  (deny ?? []).forEach((item, i) => {
    const r = denyTargets(J, item);
    if (r.error) return issues.push({ path: ['deny', i], severity: 'error', message: r.error });
    if (!r.parts.length) {
      const near = CAT_KEYS.flatMap((k) => idsOf(J, k));
      return issues.push({ path: ['deny', i], severity: 'warning', message: `"${item}" matches no part${item.includes('*') ? '' : didYouMean(item.replace(/^\w+:/, ''), near)} (ave list lyric-parts --search …)` });
    }
    for (const p of r.parts) {
      if (!off.has(p) || why.get(p) === 'not in "allow"') why.set(p, `it is in "deny" (deny[${i}] ${JSON.stringify(item)})`);
      off.add(p);
    }
  });
  if (moods?.length) {
    const all = moodsOf(J);
    const bad = moods.filter((m) => !all.includes(m));
    bad.forEach((m) => issues.push({ path: ['moods', moods.indexOf(m)], severity: 'error', message: `"${m}" is not a mood the engine tags parts with${didYouMean(m, all)}; its moods: ${all.join(', ')}` }));
    if (!bad.length)
      for (const k of CAT_KEYS)
        for (const id of idsOf(J, k)) {
          const tags: string[] = regOf(J, k)[id].tags ?? [];
          // parts without mood tags (the plain cut, none) stay
          if (tags.length && !tags.some((t) => moods.includes(t))) {
            const p = `${k}:${id}`;
            if (!off.has(p) || why.get(p) === 'not in "allow"') why.set(p, `it has none of the clip's moods (${moods.join(', ')}; its own: ${tags.join(', ')})`);
            off.add(p);
          }
        }
  }
  // what "allow" names that random picks can never use here: each entry, with what keeps it out and how to let it in
  const out = (p: string) => (off.has(p) && why.get(p) !== 'not in "allow"') || !J.randomOk || !J.randomOk(project, catOf(p.split(':')[0])!.group, p.split(':')[1]);
  for (const a of allowed) {
    const lost = a.parts.filter(out);
    if (!lost.length) continue;
    const isOne = a.parts.length === 1;
    if (isOne) {
      issues.push({ path: ['allow', a.i], severity: 'warning', message: `random picks: ${JSON.stringify(a.item)} is never drawn at random here — ${whyNotRandom(J, project, { why }, lost[0])}` });
      continue;
    }
    // a pattern or a list: grouped by reason
    const groups = new Map<string, string[]>();
    for (const p of lost) {
      const [k, id] = p.split(':') as [CatKey, string];
      const closed = closedSets(J, project, k, id);
      const r = closed.length ? `part set${closed.length > 1 ? 's' : ''} ${closed.map((s) => SET_LABEL[s] ?? s).join(' and ')} off (${setsOn(closed)})` : (why.get(p) ?? '').replace(/^it is /, '').replace(/^it has /, 'with ');
      const ids = groups.get(r) ?? groups.set(r, []).get(r)!;
      ids.push(a.parts.some((x) => x !== p && x.endsWith(`:${id}`)) ? p : id);
    }
    const list = [...groups].map(([r, ids]) => `${r}: ${ids.slice(0, 12).join(', ')}${ids.length > 12 ? `, … (${ids.length})` : ''}`).join('; ');
    issues.push({ path: ['allow', a.i], severity: 'warning', message: `random picks: ${JSON.stringify(a.item)}: ${lost.length} of its ${a.parts.length} parts are never drawn at random here — ${list}` });
  }
  const enabled: Record<string, Record<string, false>> | null = off.size ? {} : null;
  for (const p of off) {
    const [k, id] = p.split(':') as [CatKey, string];
    (enabled![catOf(k)!.group] ??= {})[id] = false;
  }
  // a category with nothing left for random picks: the engine falls back to its plain part (on purpose when an
  // allow list names only the plain part) — for a layout, an entrance, an exit, a hold, a camera that is an error
  for (const k of CAT_KEYS) {
    const g = catOf(k)!.group;
    const left = idsOf(J, k).filter((id) => !off.has(`${k}:${id}`) && (!J.randomOk || J.randomOk(project, g, id)) && !(k === 'treatment' && id === 'none') && !(k === 'background' && id === 'none'));
    if (left.length || plainOnly.has(k) || plainNamed.has(k)) continue;
    const named = allowed.flatMap((a) => a.parts.filter((p) => p.startsWith(`${k}:`)));
    const whyNamed = named.slice(0, 6).map((p) => `${p.split(':')[1]} (${whyNotRandom(J, project, { why }, p) ?? '?'})`);
    const hard = HARD_PLAIN.has(k);
    issues.push({
      path: [named.length ? 'allow' : deny?.length ? 'deny' : moods?.length ? 'moods' : 'sets'],
      severity: hard ? 'error' : 'warning',
      message:
        `random picks: no ${catOf(k)!.en} is left for random picks: the engine would draw "${PLAIN[k]}" for every shot — ` +
        (named.length ? `"allow" names ${whyNamed.join(', ')}${named.length > 6 ? `, … (${named.length})` : ''}` : `"deny", "moods" and the part sets leave nothing`) +
        `. Switch the set on ("sets"), take the parts out of "deny" / "moods", or allow others${hard ? ` ("${k}:${PLAIN[k]}" in "allow" if "${PLAIN[k]}" for every shot is what you want)` : ''}`,
    });
  }
  return { enabled, off, why, issues };
}

/**
 * Shots drawn with the plain layout ("center") although random picks of this clip may not use it: none of the
 * layouts they may use takes a line that long (each layout says how many characters it takes). One warning per
 * clip, or null. (A category left with nothing at all is partSelection's error.)
 */
export function layoutFallbacks(J: any, project: any, sel: Selection, parts: LineParts[], path: Array<string | number>): PinIssue | null {
  if (!sel.off.has('layout:center')) return null;
  const pool = idsOf(J, 'layout').filter((id) => !sel.off.has(`layout:${id}`) && (!J.randomOk || J.randomOk(project, 'layout', id)));
  if (!pool.length) return null;
  const hits: Array<{ n: number; k: number; chars: number }> = [];
  for (const l of parts) {
    if (l.interlude) continue;
    l.shots.forEach((s, k) => {
      if (s.layout === 'center' && !s.pinned.includes('layout')) hits.push({ n: l.n, k, chars: [...String(s.text ?? '').replace(/\s+/g, '')].length });
    });
  }
  if (!hits.length) return null;
  // what each layout of the pool takes ("up to 12", "2–16" characters)
  const takes = (id: string) => {
    const L = J.LAYOUTS?.[id];
    if (!L?.fits) return 'any length';
    let lo = 0;
    let hi = 0;
    for (let n = 1; n <= 60; n++)
      if (L.fits(n)) {
        if (!lo) lo = n;
        hi = n;
      }
    return hi >= 60 ? (lo > 1 ? `${lo} or more` : 'any length') : lo > 1 ? `${lo}–${hi}` : `up to ${hi}`;
  };
  const desc = `${pool.slice(0, 6).map((id) => `${id}: ${takes(id)}`).join(', ')}${pool.length > 6 ? `, … (${pool.length})` : ''}`;
  const one = hits.length === 1;
  const where = hits.slice(0, 8).map((h) => `line #${h.n} (shot ${h.k + 1}${one ? '' : `, ${h.chars} characters`})`).join(', ') + (hits.length > 8 ? `, … (${hits.length})` : '');
  return {
    path,
    severity: 'warning',
    message: one
      ? `random picks: ${where} is drawn with "center": none of the layouts random picks may use here takes a line of ${hits[0].chars} characters (${desc})`
      : `random picks: ${hits.length} shots are drawn with "center" — ${where}: none of the layouts random picks may use here takes lines that long (${desc})`,
  };
}

const lum = (J: any, c: string) => (J.lum ? J.lum(c) : 0.5);

/** The colour schemes a clip may use: "dark-text", "light-text" or indices of the style's schemes. */
export function schemeSubset(J: any, project: any, spec: 'dark-text' | 'light-text' | number[] | undefined): { indices: number[] | null; issues: PinIssue[] } {
  const issues: PinIssue[] = [];
  if (spec === undefined) return { indices: null, issues };
  const st = J.resolveStyle(project);
  const list = (st.schemes as any[]).map((s, i) => ({ i, fg: lum(J, s.fg), bg: lum(J, s.bg), s }));
  const desc = list.map((x) => `${x.i}: text ${x.s.fg} on ${x.s.bg}${x.fg < x.bg ? ' (dark text)' : ' (light text)'}`).join(', ');
  let idx: number[];
  if (Array.isArray(spec)) {
    const bad = spec.filter((i) => i >= list.length);
    if (bad.length) {
      issues.push({ path: ['schemes'], severity: 'error', message: `the style "${project.style}" has ${list.length} colour scheme${list.length > 1 ? 's' : ''} (${desc}): no ${bad.join(', ')}` });
      return { indices: null, issues };
    }
    idx = [...new Set(spec)];
  } else {
    idx = list.filter((x) => (spec === 'dark-text' ? x.fg < x.bg && x.fg <= 0.45 : x.fg > x.bg && x.fg >= 0.5)).map((x) => x.i);
    if (!idx.length) {
      issues.push({ path: ['schemes'], severity: 'warning', message: `the style "${project.style}" has no colour scheme with ${spec === 'dark-text' ? 'dark' : 'light'} text (${desc}): the engine's own choice is kept — pick another "look", or give the text colour with "colors": { "fg": … }` });
      return { indices: null, issues };
    }
  }
  return { indices: idx, issues };
}

export type RangeSpec = 'clip' | { from?: number; to?: number; fromLine?: number; toLine?: number };

/**
 * Which engine lines a clip shows: those that START in its range. "clip" = while the clip is on (lyric
 * time = clip time + offset). Lines that start in the range are shown to their end; a line that ends after
 * the clip is cut there (warned, with the fix).
 */
export function rangeKeep(plan: any, spec: RangeSpec | undefined, offset: number, duration: number, frame = 0, ignore: number | null = null): { keep: { lines: number[]; title: boolean } | null; issues: PinIssue[] } {
  const issues: PinIssue[] = [];
  if (spec === undefined) return { keep: null, issues };
  const lines = Array.from(plan.lines as ArrayLike<any>);
  let inRange: (l: any, i: number) => boolean;
  let title: boolean;
  if (spec === 'clip') {
    // clips back to back: a line that starts where one clip ends and the next begins belongs to the next one.
    // Half a frame either way: a clip's start is on a whole frame and its "offset" may not be quite (3 decimals),
    // and the engine's 0.2 s lead (typeset) puts a line exactly on the boundary — it was counted in both clips
    // (the first one cut it before a frame of it was shown: a warning about nothing)
    const half = Math.max(1e-6, frame / 2);
    const a = offset;
    const b = offset + duration;
    inRange = (l) => l.start >= a - half && l.start < b - half;
    title = 0.1 >= a - 1e-6 && 0.1 < b;
  } else if (spec.fromLine !== undefined || spec.toLine !== undefined) {
    const a = spec.fromLine ?? 1;
    const b = spec.toLine ?? lines.length;
    if (a > lines.length) issues.push({ path: ['range', 'fromLine'], severity: 'warning', message: `the lyrics have ${lines.length} lines (ave lyric show numbers them): "fromLine": ${a} leaves none` });
    inRange = (_l, i) => i + 1 >= a && i + 1 <= b;
    title = a <= 1;
  } else {
    const a = spec.from ?? -Infinity;
    const b = spec.to ?? Infinity;
    inRange = (l) => l.start >= a - 1e-6 && l.start < b - 1e-6;
    title = 0.1 >= a && 0.1 < b;
  }
  // `ignore`: a line ave added that is never shown (the end of the last line, "lastLineEnd")
  const keep = lines.map((l, i) => (i !== ignore && inRange(l, i) ? i : -1)).filter((i) => i >= 0);
  if (!keep.length) issues.push({ path: ['range'], severity: 'warning', message: 'no lyric line starts in this range: the clip shows no lyrics' });
  // a line kept but running past the clip's end is cut there (by more than a frame: a clip ends on a whole frame,
  // a line where the next one starts — between two frames). What counts is the line's own shots: in a long gap
  // after a line the engine fills the pause with an "interlude" shot (the song's title, decorations) that a
  // clip ending there leaves out on purpose
  const end = offset + duration;
  const cuts = Array.from((plan.cuts ?? []) as ArrayLike<any>);
  const shownEnd = (i: number, l: any) => {
    let e = -Infinity;
    for (const c of cuts) if (c.line === (l.index ?? i) && c.layout !== 'interlude') e = Math.max(e, c.end);
    return Number.isFinite(e) ? e : l.end;
  };
  for (const i of keep) {
    const l = lines[i];
    const lineEnd = shownEnd(i, l);
    if (l.start < end - 1e-6 && lineEnd > end + Math.max(1e-3, frame)) {
      issues.push({
        path: ['range'],
        severity: 'warning',
        message: `line #${i + 1} ${JSON.stringify(String(l.text).slice(0, 16))} starts in this clip (lyric time ${fmtStamp(l.start).slice(1, -1)}) but ends ${(lineEnd - end).toFixed(2)} s after it: lengthen the clip by that, or let the next clip start where the line starts`,
      });
    }
  }
  return { keep: { lines: keep, title }, issues };
}
