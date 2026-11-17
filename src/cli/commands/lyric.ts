// `ave lyric show | pin | unpin | try`: the parts of lyric motion clips line by line (docs/lyric-motion.md,
// "Parts of a line"; docs/cli.md, "lyric"). `try` (./lyric-try.ts): parts tried on a line of the film.
//   show    what the engine picked for every line of a clip, shot by shot (pinned ones marked); with
//           --time: which line and shot is on screen at a time, and its parts
//   pin     write parts into the clip's "lines": given ones (layout=vcols enter=slideL …), or what the
//           lines show now (freeze a result you like, then change one thing)
//   unpin   remove pins (all of a line, or some categories)
// Files are edited through the editor's minimal-diff edit engine (src/core/edit-ops.ts): only the touched
// lines change; the result is validated before it is written.
import fs from 'node:fs';
import { loadProject } from '../../server/project-loader.ts';
import { allClips } from '../../core/resolve.ts';
import { applyEdits, type EditOp } from '../../core/edit-ops.ts';
import { CAT_KEYS, catOfField, linesOps, partOf, pinCurrent, prune, setLineShots, setPins, shownValue, unpin, type CatKey, type LineEntry, type LineParts, type PinValue, type ShotParts } from '../../core/lyric-parts.ts';
import type { RClip, RProject } from '../../core/types.ts';
import { formatTime } from '../../core/time.ts';
import { EXIT, UsageError, err, out, parse, parseFrames, printIssues, printJson, splitIssues } from '../util.ts';
import { formatIssue, type Issue } from '../../core/errors.ts';

export const usage =
  'ave lyric show <project.json> [--clip <id>] [--line <n|text>]… [--time <t>]… [--json]\n' +
  '       ave lyric pin <project.json> [--clip <id>] (--line <n|text>… | --all) [<category>=<id> …] [--shot <k>] [--only <category,…>] [--json]   (--all without --clip and values: what every lyric clip shows now)\n' +
  '       ave lyric unpin <project.json> [--clip <id>] (--line <n|text>… | --all) [--only <category,…>] [--json]   (--all without --clip: every lyric clip)\n' +
  '       ave lyric check <project.json> [--clip <id>] [--line <n>]… [--sheet <lines.png>] [--all] [--json]   (can every line be read: at its middle and before its end)\n' +
  '       ave lyric fonts <project.json> [--clip <id>] [--json]   (the font families really drawn, in how many shots; the looks and colours of the clips)\n' +
  '       ave lyric try <project.json> (--line <n|text> | --time <t>) --parts <category | category:pattern | id | @list>… [--random N] [--frames hold|all] [--rest film|plain|random] [--measure] -o <sheet.png>\n' +
  '  categories: layout enter hold exit decor treatment background camera effect transition (= the field "transitionOut")\n' +
  '  shots of a line: single=true (one shot), cuts=<n> (exactly n, no recap), starts=<s,s,…> (where shots 2, 3, … start, seconds into the line); =none removes\n' +
  '  --line 5 · --line 3,7-9 · --line "the line\'s text" (numbers as ave lyric show prints them)';

type Loaded = Awaited<ReturnType<typeof loadProject>> & { project: RProject };

async function load(file: string, json: boolean): Promise<Loaded | null> {
  const l = await loadProject(file);
  if (!l.ok || !l.project) {
    if (json) printJson({ ok: false, file: l.file, ...splitIssues(l.issues) });
    else {
      printIssues(l.issues);
      err('project is invalid (ave validate); fix it first');
    }
    return null;
  }
  return l as Loaded;
}

function lyricClips(p: RProject): RClip[] {
  return [...allClips(p)].map((x) => x.clip).filter((c) => c.type === 'lyricMotion' && !c.scope);
}

function pickClip(p: RProject, id: string | undefined): RClip {
  const all = lyricClips(p);
  if (!all.length) throw new UsageError('the project has no lyric motion clip ("type": "lyricMotion")');
  if (id === undefined) {
    if (all.length > 1) throw new UsageError(`the project has ${all.length} lyric motion clips: name one with --clip (${all.map((c) => c.id).join(', ')})`);
    return all[0];
  }
  const c = all.find((x) => x.id === id);
  if (!c) throw new UsageError(`no lyric motion clip "${id}" (${all.map((x) => x.id).join(', ')})`);
  return c;
}

const partsOf = (c: RClip): LineParts[] => (c.props.lyricInfo?.parts ?? []) as LineParts[];

/** the numbers a clip shows, as runs ("15–22", "3, 5–7") */
function runsOf(nums: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < nums.length; i++) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    out.push(j > i ? `${nums[i]}–${nums[j]}` : String(nums[i]));
    i = j;
  }
  return out.join(', ');
}

/**
 * --line values: numbers as `ave lyric show` prints them (#n: the line of the song, also in a clip that shows
 * only some lines with "range"), ranges, or a line's text → engine line indices
 */
function selectLines(parts: LineParts[], specs: string[]): number[] {
  const out = new Set<number>();
  const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  const byNumber = new Map(parts.map((p) => [p.line + 1, p]));
  for (const spec of specs) {
    if (/^\s*\d+(\s*-\s*\d+)?(\s*,\s*\d+(\s*-\s*\d+)?)*\s*$/.test(spec)) {
      for (const part of spec.split(',')) {
        const [a, b] = part.split('-').map((x) => parseInt(x, 10));
        for (let n = a; n <= (b ?? a); n++) {
          const p = byNumber.get(n);
          if (!p) throw new UsageError(`--line ${n}: the clip shows lines ${runsOf(parts.map((x) => x.line + 1))} (ave lyric show)`);
          if (p.interlude) throw new UsageError(`--line ${n} is an interlude (no lyric text, nothing to pin)`);
          out.add(p.line);
        }
      }
      continue;
    }
    const hits = parts.filter((p) => !p.interlude && norm(p.text) === norm(spec.replace(/^\[[\d:.]+\]/, '').replace(/[*/]|!$/g, '')));
    if (!hits.length) throw new UsageError(`--line ${JSON.stringify(spec)}: no lyric line reads that (ave lyric show lists them)`);
    for (const h of hits) out.add(h.line);
  }
  return [...out].sort((x, y) => x - y);
}

const catList = (s: string | undefined): CatKey[] | undefined => {
  if (!s) return undefined;
  return s.split(',').map((x) => {
    const k = x.trim();
    const c = (CAT_KEYS as string[]).includes(k) ? (k as CatKey) : catOfField(k);
    if (!c) throw new UsageError(`--only "${k}": the categories are ${CAT_KEYS.join(', ')}`);
    return c;
  });
};

// ------------------------------------------------------------------ show
const fmt = (t: number) => formatTime(Math.max(0, t));
function shotLine(s: ShotParts, n: number): string {
  const v = (k: CatKey) => `${shownValue(s, k) || (k === 'decor' ? '-' : '?')}${s.pinned.includes(k) ? '*' : ''}`;
  const tr = s.transitionOut === null ? '' : `  → ${s.transitionOut}${s.pinned.includes('transition') ? '*' : ''}`;
  return `    shot ${s.k + 1}/${n}${s.recap ? ' (recap: the whole line again)' : ''}  ${fmt(s.start)}–${fmt(s.end)}  layout ${v('layout')} · enter ${v('enter')} · hold ${v('hold')} · exit ${v('exit')} · decor ${v('decor')} · treatment ${v('treatment')} · background ${v('background')} · camera ${v('camera')} · effect ${v('effect')}${tr}`;
}

async function show(argv: string[]): Promise<number> {
  const { values, positionals } = parse(argv, { clip: { type: 'string' }, line: { type: 'string', multiple: true }, time: { type: 'string', multiple: true }, json: { type: 'boolean' } }, usage);
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
  const l = await load(positionals[0], !!values.json);
  if (!l) return EXIT.INVALID;
  const p = l.project;
  if (values.time?.length) {
    // the shot on screen at each time, in every lyric clip there (or the one named)
    const frames = parseFrames(values.time, p);
    const res = frames.map((f) => {
      const t = f / p.fps;
      const hits = lyricClips(p)
        .filter((c) => (!values.clip || c.id === values.clip) && t >= c.start - 1e-9 && t < c.end - 1e-9)
        .map((c) => {
          const local = t - c.start;
          const parts = partsOf(c);
          let line: LineParts | undefined;
          let shot: ShotParts | undefined;
          for (const lp of parts)
            for (const s of lp.shots)
              if (local >= s.start - 1e-9 && local < s.end - 1e-9) {
                line = lp;
                shot = s;
              }
          // between shots: the line whose time it is (pause, interlude)
          line ??= parts.find((lp) => local >= lp.start && local < lp.end);
          return { clip: c.id, clipTime: +local.toFixed(4), line: line ? { n: line.n, text: line.text, interlude: line.interlude, start: line.start, end: line.end, shots: line.shots.length, entry: line.entry } : null, shot: shot ?? null };
        });
      return { time: +t.toFixed(4), frame: f, clips: hits };
    });
    if (values.json) {
      printJson({ ok: true, file: l.file, times: res });
      return EXIT.OK;
    }
    for (const r of res) {
      if (!r.clips.length) out(`${fmt(r.time)} (frame ${r.frame}): no lyric motion clip${values.clip ? ` "${values.clip}"` : ''} at this time`);
      for (const h of r.clips) {
        if (!h.line) {
          out(`${fmt(r.time)} (frame ${r.frame}) · clip "${h.clip}" at ${fmt(h.clipTime)}: no lyric line (before the first or after the last)`);
          continue;
        }
        out(`${fmt(r.time)} (frame ${r.frame}) · clip "${h.clip}" at ${fmt(h.clipTime)} · line #${h.line.n}${h.line.interlude ? ' (interlude)' : ` ${JSON.stringify(h.line.text)}`}${h.shot ? ` · shot ${h.shot.k + 1} of ${h.line.shots}` : ' · between shots (a pause)'}`);
        if (h.shot) out(shotLine(h.shot, h.line.shots));
      }
    }
    return EXIT.OK;
  }
  const clips = values.clip ? [pickClip(p, values.clip)] : lyricClips(p);
  if (!clips.length) throw new UsageError('the project has no lyric motion clip ("type": "lyricMotion")');
  const result = clips.map((c) => {
    const parts = partsOf(c);
    const sel = values.line?.length ? new Set(selectLines(parts, values.line)) : null;
    return { clip: c.id, start: c.start, look: c.props.look ?? 'noir', seed: c.props.seed ?? 1, engine: p.lyricEngine?.version ?? null, picks: (c.props.lyricInfo?.picks ?? []) as Array<{ severity: string; message: string }>, lines: parts.filter((x) => !sel || sel.has(x.line)) };
  });
  if (values.json) {
    printJson({ ok: true, file: l.file, clips: result });
    return EXIT.OK;
  }
  for (const r of result) {
    const all = partsOf(clips.find((c) => c.id === r.clip)!);
    out(`lyric clip "${r.clip}" (starts ${fmt(r.start)}) — look ${r.look}, seed ${r.seed}, JIZURA ${r.engine}: ${all.filter((x) => !x.interlude).length} lines, ${all.reduce((n, x) => n + x.shots.length, 0)} shots. Times are clip times; * = pinned ("lines")`);
    // what the clip names that random picks can never use (validate says the same)
    for (const pk of r.picks) out(`  ${pk.severity}: ${pk.message}`);
    for (const lp of r.lines) {
      const tag = [lp.count > 1 ? `nth ${lp.nth} of ${lp.count}` : '', lp.entry !== null ? `lines[${lp.entry}]` : '', lp.from ? `pins of its first time, in "${lp.from}"` : '', lp.seed ? `seed ${lp.seed}` : ''].filter(Boolean).join(', ');
      out(`#${lp.n}  ${fmt(lp.start)}–${fmt(lp.end)}  ${lp.interlude ? '(interlude)' : lp.text}${tag ? `  [${tag}]` : ''}`);
      for (const s of lp.shots) out(shotLine(s, lp.shots.length));
    }
  }
  return EXIT.OK;
}

// ------------------------------------------------------------------ pin / unpin
/**
 * Write the edited file (validated first). `warnings`: the lyric clips' warnings the edit brought (a pinned part the
 * engine does not show and why, a pin that also changes other lines) — ave validate says the same.
 */
async function write(l: Loaded, ops: EditOp[]): Promise<{ changed: number; warnings: Issue[] }> {
  const src = fs.readFileSync(l.file, 'utf8');
  const applied = applyEdits(src, ops);
  const tmp = `${l.file}.ave-check.json`;
  fs.writeFileSync(tmp, applied.text);
  let warnings: Issue[] = [];
  try {
    const check = await loadProject(tmp);
    if (!check.ok) throw new Error(`the result would be invalid: ${splitIssues(check.issues).errors.map((e) => `${e.path}: ${e.message}`).slice(0, 3).join('; ')}`);
    const had = new Set(l.issues.map((i) => `${i.path}|${i.message}`));
    warnings = splitIssues(check.issues).warnings.filter((i) => /\.(lines|repeats)(\[|\.|$)/.test(i.path) && !had.has(`${i.path}|${i.message}`));
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  fs.writeFileSync(l.file, applied.text);
  const a = src.split('\n');
  const b = applied.text.split('\n');
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return { changed: Math.max(a.length, b.length) - p - s, warnings };
}

/** The warnings an edit brought, after its line of output (what is pinned but not shown, and why). */
function sayWarnings(ws: Issue[]): void {
  if (!ws.length) return;
  out(`  not as pinned (${ws.length}):`);
  for (const w of ws.slice(0, 12)) out(`    ${formatIssue(w)}`);
  if (ws.length > 12) out(`    … and ${ws.length - 12} more (ave validate lists them)`);
}

async function pinCmd(argv: string[], remove: boolean): Promise<number> {
  const { values, positionals } = parse(argv, { clip: { type: 'string' }, line: { type: 'string', multiple: true }, all: { type: 'boolean' }, only: { type: 'string' }, shot: { type: 'string' }, json: { type: 'boolean' } }, usage);
  const [file, ...assign] = positionals;
  if (!file) throw new UsageError(`expected a project file\nusage: ${usage}`);
  if (!values.all && !values.line?.length) throw new UsageError(`say which lines: --line <n|text> (ave lyric show numbers them) or --all\nusage: ${usage}`);
  if (remove && assign.length) throw new UsageError('ave lyric unpin takes no values (--only <category,…> removes some categories)');
  // category=value pairs
  const vals: Partial<Record<CatKey, PinValue>> = {};
  const shotVals: { single?: boolean | null; cuts?: number | null; starts?: number[] | null } = {};
  for (const a of assign) {
    const m = /^([A-Za-z]+)=(.*)$/.exec(a);
    if (!m) throw new UsageError(`"${a}": write <category>=<part id>, e.g. enter=slideL (categories: ${CAT_KEYS.join(', ')}), or single=true / cuts=2 / starts=1.2`);
    if (m[1] === 'single') {
      if (!/^(true|false|none)$/.test(m[2])) throw new UsageError('single=true (one shot for the line), single=false (the engine\'s count even under "split": "line") or single=none');
      shotVals.single = m[2] === 'none' ? null : m[2] === 'true';
      continue;
    }
    if (m[1] === 'cuts') {
      const n = Number(m[2]);
      if (m[2] !== 'none' && !(Number.isInteger(n) && n >= 1 && n <= 12)) throw new UsageError('cuts=<1…12> (exactly that many shots) or cuts=none');
      shotVals.cuts = m[2] === 'none' ? null : n;
      continue;
    }
    if (m[1] === 'starts') {
      const xs = m[2] === 'none' ? null : m[2].split(',').map(Number);
      if (xs && !(xs.length && xs.every((x, i) => x >= 0 && (i === 0 || x > xs[i - 1])))) throw new UsageError('starts=<s,s,…>: where shots 2, 3, … start, seconds from the line\'s start, rising (or starts=none)');
      shotVals.starts = xs;
      continue;
    }
    const k = (CAT_KEYS as string[]).includes(m[1]) ? (m[1] as CatKey) : catOfField(m[1]);
    if (!k) throw new UsageError(`"${m[1]}" is not a category: ${CAT_KEYS.join(', ')} (ave list lyric-parts)`);
    vals[k] = k === 'decor' ? m[2].split(',').map((x) => x.trim()).filter(Boolean) : m[2];
  }
  const shot = values.shot !== undefined ? parseInt(values.shot, 10) - 1 : undefined;
  if (shot !== undefined && !(shot >= 0)) throw new UsageError('--shot is 1, 2, … (ave lyric show numbers the shots)');
  const l = await load(file, !!values.json);
  if (!l) return EXIT.INVALID;
  // --all without --clip: every lyric clip of the film. unpin: a film copied from another project, a fresh start; pin
  // (no values): what every line shows now — the whole film kept as it is while a clip's settings change ("seed",
  // "deny", "moods", "look", the engine's version)
  if (values.all && !values.clip && lyricClips(l.project).length > 1) {
    if (!remove && (assign.length || shot !== undefined)) throw new UsageError('--all without --clip pins what every lyric clip shows now; values (layout=…, cuts=…) and --shot need --clip');
    const only = catList(values.only);
    const ops: EditOp[] = [];
    const touched: string[] = [];
    for (const c of lyricClips(l.project)) {
      const before = c.props.lines as LineEntry[] | undefined;
      if (remove && !before?.length) continue;
      const parts = partsOf(c);
      const all = parts.filter((p) => !p.interlude).map((p) => p.line);
      const after = !remove ? pinCurrent(before ?? [], parts, all, only) : only ? unpin(before!, parts, all, only) : [];
      const o = linesOps(before, after, c.jsonPath) as EditOp[];
      if (o.length) {
        ops.push(...o);
        touched.push(c.id);
      }
    }
    if (!ops.length) {
      if (values.json) printJson({ ok: true, file: l.file, clips: [], changed: 0 });
      else out(`${l.file}: nothing to change (${remove ? `no lyric clip has pinned lines${only ? ` in ${only.join(', ')}` : ''}` : 'every line is pinned as it is shown'})`);
      return EXIT.OK;
    }
    const r = await write(l, ops);
    if (values.json) printJson({ ok: true, file: l.file, clips: touched, linesChanged: r.changed, warnings: r.warnings });
    else {
      out(`${l.file}: ${remove ? 'unpinned' : 'pinned what they show now:'} ${only ? only.join(', ') : remove ? 'everything' : 'every category'} — every line of ${touched.length} lyric clip${touched.length === 1 ? '' : 's'} (${touched.join(', ')}; ${r.changed} line${r.changed === 1 ? '' : 's'} of the file changed)`);
      sayWarnings(r.warnings);
    }
    return EXIT.OK;
  }
  const c = pickClip(l.project, values.clip);
  const parts = partsOf(c);
  const targets = values.all ? parts.filter((p) => !p.interlude).map((p) => p.line) : selectLines(parts, values.line!);
  const before = (c.props.lines as LineEntry[] | undefined) ?? undefined;
  const only = catList(values.only);
  let after: LineEntry[];
  let what: string;
  if (remove) {
    after = values.all && !only ? [] : unpin(before ?? [], parts, targets, only);
    what = `unpinned ${only ? only.join(', ') : 'everything'}`;
  } else if (Object.keys(vals).length || Object.keys(shotVals).length) {
    if (shot !== undefined) for (const li of targets) if (shot >= partOf(parts, li)!.shots.length) throw new UsageError(`--shot ${shot + 1}: line #${li + 1} has ${partOf(parts, li)!.shots.length} shot(s)`);
    if (shot !== undefined && Object.keys(shotVals).length) throw new UsageError('single / cuts / starts are for a whole line: leave out --shot');
    after = Object.keys(vals).length ? setPins(before ?? [], parts, targets, vals, shot) : (before ?? []);
    if (Object.keys(shotVals).length) after = setLineShots(after, parts, targets, shotVals);
    after = prune(after);
    what = `pinned ${[...Object.entries(vals).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(',') || '(none)' : v}`), ...Object.entries(shotVals).map(([k, v]) => `${k}=${v === null ? 'none' : Array.isArray(v) ? v.join(',') : v}`)].join(' ')}${shot !== undefined ? ` on shot ${shot + 1}` : ''}`;
  } else {
    if (shot !== undefined) throw new UsageError('--shot needs values (e.g. layout=vcols); without values the lines\' current parts are pinned');
    after = pinCurrent(before ?? [], parts, targets, only);
    what = `pinned what ${targets.length === 1 ? 'it shows' : 'they show'} now (${only ? only.join(', ') : 'every category'})`;
  }
  const ops = linesOps(before, after, c.jsonPath) as EditOp[];
  const lines = targets.map((li) => `#${li + 1}`).join(', ');
  if (!ops.length) {
    if (values.json) printJson({ ok: true, file: l.file, clip: c.id, lines: targets.map((x) => x + 1), changed: 0 });
    else out(`${l.file}: nothing to change (lines ${lines} of "${c.id}")`);
    return EXIT.OK;
  }
  const r = await write(l, ops);
  if (values.json) printJson({ ok: true, file: l.file, clip: c.id, lines: targets.map((x) => x + 1), entries: after, linesChanged: r.changed, warnings: r.warnings });
  else {
    out(`${l.file}: ${what} — line${targets.length > 1 ? 's' : ''} ${lines} of "${c.id}" (${r.changed} line${r.changed === 1 ? '' : 's'} of the file changed)`);
    sayWarnings(r.warnings);
    out(`  ave lyric show ${file} --clip ${c.id} --line ${targets.length === 1 ? targets[0] + 1 : lines.replace(/#/g, '').replace(/ /g, '')}`);
  }
  return EXIT.OK;
}

export async function lyricCmd(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (sub === 'show') return show(rest);
  if (sub === 'pin') return pinCmd(rest, false);
  if (sub === 'unpin') return pinCmd(rest, true);
  if (sub === 'try') return (await import('./lyric-try.ts')).lyricTryCmd(rest);
  if (sub === 'check') return (await import('./lyric-check.ts')).lyricCheckCmd(rest);
  if (sub === 'fonts') return (await import('./lyric-fonts.ts')).lyricFontsCmd(rest);
  throw new UsageError(`${sub ? `unknown "ave lyric" command "${sub}"` : 'which one?'}\nusage: ${usage}`);
}
