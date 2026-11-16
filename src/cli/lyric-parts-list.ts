// `ave list lyric-parts`: the parts lyric motion clips are built from, read from the user's local engine
// (docs/lyric-motion.md, "Parts of a line"). Without filters an overview (counts and how to look further),
// not 1,715 lines.
import { EXIT, UsageError, err, out, printJson } from './util.ts';
import { didYouMean } from '../core/strings.ts';
import { CAT_KEYS, PART_CATEGORIES, PART_SETS, fieldOf } from '../core/lyric-parts.ts';

export interface PartsListOptions {
  json: boolean;
  names: boolean;
  search?: string;
  set?: string;
  /** the engine's part pack (layoutsA, typo, x2entA …) */
  pack?: string;
  /** the engine's mood tags: any of them */
  mood?: string[];
  /** the engine's marks (busy, subtle, strong …): all of them */
  flag?: string[];
  /** measured coverage (ave lyric try --measure): ">=30", "<10" (percent of the frame) */
  covers?: string;
  /** a film: say for each part whether random picks of its lyric clips can use it (and why not) */
  project?: string;
  /** one lyric clip of that film */
  clip?: string;
}

export async function lyricPartsList(args: string[], o: PartsListOptions): Promise<number> {
  const { locateEngine } = await import('../server/lyric-engine.ts');
  const { partsCatalog, searchText, PART_FLAGS } = await import('../server/lyric-catalog.ts');
  const { measuredCovers, coversFilter } = await import('../server/lyric-measure.ts');
  const { engine, error } = locateEngine();
  if (!engine) {
    if (o.json) printJson({ 'lyric-parts': [], error });
    else err(`error: ${error}`);
    return EXIT.INVALID;
  }
  const cat = partsCatalog(engine);
  if (o.set !== undefined && !(PART_SETS as readonly string[]).includes(o.set)) throw new UsageError(`--set "${o.set}": the sets are ${PART_SETS.join(', ')}${didYouMean(o.set, [...PART_SETS])}`);
  const packs = [...new Set(cat.parts.map((p) => p.pack).filter((x): x is string => !!x))].sort();
  if (o.pack !== undefined && !packs.includes(o.pack)) throw new UsageError(`--pack "${o.pack}": the engine's packs are ${packs.join(', ')}${didYouMean(o.pack, packs)}`);
  const moods = [...new Set(cat.parts.flatMap((p) => p.tags))].sort();
  for (const m of o.mood ?? []) if (!moods.includes(m)) throw new UsageError(`--mood "${m}": the engine's mood tags are ${moods.join(', ')}${didYouMean(m, moods)}`);
  for (const f of o.flag ?? []) if (!PART_FLAGS[f]) throw new UsageError(`--flag "${f}": the engine's marks are ${Object.keys(PART_FLAGS).join(', ')}${didYouMean(f, Object.keys(PART_FLAGS))}`);
  const measured = measuredCovers(cat.engine.version);
  const coversOk = o.covers !== undefined ? coversFilter(o.covers) : null;
  if (o.covers !== undefined && !coversOk) throw new UsageError(`--covers "${o.covers}": write a comparison with a percentage of the frame, e.g. ">=30" or "<10"`);
  const coverOf = (p: { category: string; id: string }) => measured.get(`${p.category}:${p.id}`);
  // --project: can random picks of each lyric clip of the film use a part, and why not (its part set is off, "deny",
  // "moods", "allow" — the clip's own fields, read from the file: an invalid film can be looked into too)
  let pools: Array<{ clip: string; why: (part: string) => string | null }> | null = null;
  if (o.clip !== undefined && o.project === undefined) throw new UsageError('--clip names a lyric clip of the film given with --project');
  if (o.project !== undefined) {
    const fs = await import('node:fs');
    const { parseJsonc } = await import('../core/jsonc.ts');
    const { walkInputClips } = await import('../core/validate.ts');
    const { engineMeta } = await import('../server/lyric-engine.ts');
    const { engineProject } = await import('../server/lyric-clips.ts');
    const { partSelection, whyNotRandom } = await import('../server/lyric-select.ts');
    let input: any;
    try {
      input = parseJsonc(fs.readFileSync(o.project, 'utf8'));
    } catch (e) {
      throw new UsageError(`--project ${o.project}: ${(e as Error).message}`);
    }
    const J = engineMeta(engine).J;
    const clips = [...walkInputClips(input)].map((x) => x.clip).filter((c: any) => c.type === 'lyricMotion');
    if (!clips.length) throw new UsageError(`${o.project} has no lyric motion clip ("type": "lyricMotion")`);
    const chosen = o.clip !== undefined ? clips.filter((c: any) => c.id === o.clip) : clips;
    if (!chosen.length) throw new UsageError(`no lyric motion clip "${o.clip}" in ${o.project} (${clips.map((c: any) => c.id).join(', ')})`);
    pools = chosen.map((c: any) => {
      const proj = { ...J.defaultProject(), ...engineProject(c, input.canvas?.fps ?? 30, '16:9') };
      const sel = partSelection(J, proj, c.deny, c.moods, c.allow);
      return { clip: String(c.id ?? '?'), why: (part: string) => whyNotRandom(J, proj, sel, part, { short: true }) };
    });
  }
  /** "random: yes" / "random: no — why" (one clip), "random in 3 of 5 lyric clips (a: why …)" */
  const randomMark = (p: { category: string; id: string }) => {
    if (!pools) return '';
    const res = pools.map((x) => ({ clip: x.clip, why: x.why(`${p.category}:${p.id}`) }));
    if (pools.length === 1) return res[0].why ? `  random: no — ${res[0].why}` : '  random: yes';
    const no = res.filter((x) => x.why);
    return `  random in ${pools.length - no.length} of ${pools.length} lyric clips${no.length ? ` (${no.slice(0, 3).map((x) => `${x.clip}: ${x.why}`).join('; ')}${no.length > 3 ? '; …' : ''})` : ''}`;
  };
  // a named list for "deny" (@opaque …): its parts in this engine
  const named = args.filter((a) => a.startsWith('@'));
  if (named.length) {
    const { DENY_LISTS, ALLOW_LISTS } = await import('../core/lyric-deny-lists.ts');
    const { denyTargets, allowTargets } = await import('../server/lyric-select.ts');
    const { engineMeta } = await import('../server/lyric-engine.ts');
    const J = engineMeta(engine).J;
    const res: Record<string, unknown> = {};
    for (const n of named) {
      const isAllow = !!ALLOW_LISTS[n.slice(1)];
      const r = isAllow ? allowTargets(J, n) : denyTargets(J, n);
      if (r.error) {
        err(`error: ${r.error}`);
        return EXIT.INVALID;
      }
      const L = (isAllow ? ALLOW_LISTS : DENY_LISTS)[n.slice(1)];
      res[n] = { description: L.en, field: isAllow ? 'allow' : 'deny', parts: r.parts };
      if (!o.json) {
        out(`${n} — ${L.en} (${L.zh}): ${r.parts.length} parts in this engine, for "${isAllow ? 'allow' : 'deny'}": ["${n}"]`);
        for (const c of PART_CATEGORIES) {
          const ps = r.parts.filter((p) => p.startsWith(`${c.key}:`)).map((p) => p.slice(c.key.length + 1));
          if (ps.length) out(`  ${c.key} (${ps.length}): ${ps.join(' ')}`);
        }
      }
    }
    if (o.json) printJson({ engine: cat.engine, lists: res });
    return EXIT.OK;
  }
  // positionals: categories, or part ids
  const isCat = (a: string) => (CAT_KEYS as string[]).includes(a);
  const cats = args.filter(isCat);
  const ids = args.filter((a) => !isCat(a));
  const allIds = cat.parts.map((p) => p.id);
  const found = (id: string) => cat.parts.some((p) => p.id.toLowerCase() === id.toLowerCase());
  for (const id of ids) {
    if (found(id)) continue;
    const c = PART_CATEGORIES.find((x) => x.en === id || x.group === id || x.zh === id || x.ja === id);
    err(c ? `"${id}": the category is called "${c.key}" here (ave list lyric-parts ${c.key})` : `no lyric part or category "${id}"${didYouMean(id, [...CAT_KEYS, ...allIds])} — categories: ${CAT_KEYS.join(', ')}`);
  }
  if (ids.length && !ids.some(found)) return EXIT.INVALID;
  const q = o.search?.trim().toLowerCase();
  const parts = cat.parts.filter(
    (p) =>
      (!cats.length || cats.includes(p.category)) &&
      (!ids.length || ids.some((id) => id.toLowerCase() === p.id.toLowerCase())) &&
      (!o.set || p.set === o.set || (p.switches as string[]).includes(o.set)) &&
      (!o.pack || p.pack === o.pack) &&
      (!o.mood?.length || o.mood.some((m) => p.tags.includes(m))) &&
      (!o.flag?.length || o.flag.every((f) => (p.flags ?? []).includes(f))) &&
      (!coversOk || (coverOf(p) !== undefined && coversOk(coverOf(p)!.covers))) &&
      (!q || searchText(p).includes(q)),
  );
  const head = `local JIZURA ${cat.engine.version} engine in ${cat.engine.folder} (not part of ave)`;
  const filtered = !!(cats.length || ids.length || q || o.set || o.pack || o.mood?.length || o.flag?.length || coversOk);
  const withCovers = <T extends { category: string; id: string }>(p: T) => {
    const m = coverOf(p);
    return m ? { ...p, covers: m.covers, coversTried: m.n } : p;
  };
  if (o.json) {
    const withRandom = <T extends { category: string; id: string }>(p: T) => (pools ? { ...p, random: Object.fromEntries(pools.map((x) => [x.clip, x.why(`${p.category}:${p.id}`) ?? true])) } : p);
    printJson({ engine: cat.engine, categories: cat.categories, sets: PART_SETS, packs, flags: PART_FLAGS, measured: measured.size, 'lyric-parts': (filtered ? parts : cat.parts).map(withCovers).map(withRandom) });
    return EXIT.OK;
  }
  if (!filtered) {
    out(`lyric-parts: ${cat.parts.length.toLocaleString('en')} parts of the ${head}`);
    const sets = PART_SETS.filter((s) => s !== 'base');
    out(`  ${'category'.padEnd(11)}${'parts'.padStart(6)}${'base'.padStart(6)}${sets.map((s) => s.padStart(8)).join('')}   field of a line in "lines"`);
    for (const c of cat.categories) {
      const mine = cat.parts.filter((p) => p.category === c.key);
      const n = (s: string) => String(mine.filter((p) => (s === 'base' ? p.set === 'base' : (p.switches as string[]).includes(s))).length);
      out(`  ${c.key.padEnd(11)}${String(c.count).padStart(6)}${n('base').padStart(6)}${sets.map((s) => n(s).padStart(8)).join('')}   "${fieldOf(c.key)}"${c.key === 'decor' ? ' (0–3)' : ''} — ${c.en} · ${c.zh}`);
    }
    out('');
    out('Every part is in one set: base, extra, extra2, typo, kinetic or horror (typo / kinetic / horror parts of extra2 need both');
    out('switches; wa marks Japanese motifs in any set). ave switches every set on: random picks may use all of them. A clip turns');
    out('some off with "sets": { "horror": false } (the engine\'s own editor leaves extra, extra2 and horror off: 457 parts). A pinned');
    out('part is used whatever the switches. --project <film.json> [--clip <id>]: can random picks of its lyric clips use each part?');
    out('');
    out('  ave list lyric-parts enter                every entrance: id, names (Japanese / English / Chinese), switches, mood tags');
    out('  ave list lyric-parts --search petal       search ids, names, sets and mood tags (also: --search 花)');
    out('  ave list lyric-parts layout --set wa      one category, one set (--names: ids only)');
    out('  ave list lyric-parts slideL               one part');
    out('  ave list lyric-parts layout --pack typo   one of the engine\'s part packs (--pack lists them when wrong)');
    out('  ave list lyric-parts layout --mood pop    the engine\'s mood tags (calm editorial emotional — glitch graphic horror pop)');
    out('  ave list lyric-parts layout --flag busy   the engine\'s own marks: ' + Object.keys(PART_FLAGS).join(', '));
    out(`  ave list lyric-parts layout --covers ">=30"   measured share of the frame (ave lyric try --measure; ${measured.size} parts measured so far)`);
    out('  ave lyric try <project.json> --line 12 --parts layout --random 40 -o out/try.png   try parts on your own picture and line');
    out('  ave lyric show <project.json>             what the engine picked for each line of a clip, shot by shot');
    out('Pin parts on a line: "lines": [{ "text": "<the line>", "enter": "<id>", "layout": "<id>" }] (docs/lyric-motion.md, "Parts of a line")');
    return EXIT.OK;
  }
  if (!parts.length) {
    err(`no lyric part matches${q ? ` "${o.search}"` : ''}${o.set ? ` in set ${o.set}` : ''}${o.pack ? ` in pack ${o.pack}` : ''}${cats.length ? ` among ${cats.join(', ')}` : ''}${coversOk && !measured.size ? ' (nothing measured yet: ave lyric try … --measure)' : ''}`);
    return EXIT.INVALID;
  }
  if (o.names) {
    for (const c of PART_CATEGORIES) {
      const ps = parts.filter((p) => p.category === c.key);
      if (ps.length) out(`${c.key} (${ps.length}): ${ps.map((p) => p.id).join(' ')}`);
    }
    return EXIT.OK;
  }
  out(`lyric-parts of the ${head}:`);
  for (const c of PART_CATEGORIES) {
    const ps = parts.filter((p) => p.category === c.key);
    if (!ps.length) continue;
    const all = cat.categories.find((x) => x.key === c.key)!.count;
    out(`${c.key} — ${c.en} · ${c.zh} (${ps.length}${ps.length !== all ? ` of ${all}` : ''}; field "${fieldOf(c.key)}"):`);
    const w = Math.min(22, Math.max(...ps.map((p) => p.id.length)));
    for (const p of ps) {
      const names = [p.name, p.en, p.zh].filter(Boolean).join(' / ');
      const set = p.switches.length ? p.switches.join('+') : 'base';
      const m = coverOf(p);
      const extra = [p.pack ? `pack ${p.pack}` : '', ...(p.flags ?? []), m ? `covers ${Math.round(m.covers * 100)} %` : ''].filter(Boolean).join(', ');
      out(`  ${p.id.padEnd(w)}  ${names}  [${set}]${p.tags.length ? `  ${p.tags.join(' ')}` : ''}${extra ? `  (${extra})` : ''}${randomMark(p)}`);
    }
  }
  return EXIT.OK;
}
