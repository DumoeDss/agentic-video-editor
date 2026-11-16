// `ave lyric fonts`: the fonts the lyric engine really draws in a film — not the fonts a look declares (ave fonts
// --project), but what is on screen: every shot of every line is drawn by the engine itself in a page at two moments
// (its middle and just before it leaves; src/web/lyric-adapter.ts, fonts(): the engine's glyph log and text a part
// writes on a canvas itself). Per family: in how many shots, for the lyric's own characters or for other text
// (labels, numbers); the HUD's mono face is listed, not counted. Also the looks and the colours of the lyric clips:
// what a film's one style is made of (the storyboard check "one film" reads this).
import { loadProject } from '../../server/project-loader.ts';
import { allClips } from '../../core/resolve.ts';
import type { RClip } from '../../core/types.ts';
import { formatTime } from '../../core/time.ts';
import { probeSize } from '../../server/lyric-readability.ts';
import { familiesOf, type FamilyUse, type FontFrame } from '../../server/lyric-fonts.ts';
import { shotMoments } from './lyric-check.ts';
import { EXIT, UsageError, err, out, parse, printIssues, printJson, splitIssues } from '../util.ts';

export const usage =
  'ave lyric fonts <project.json> [--clip <id>] [--json]\n' +
  '  the font families the lyric engine really draws (every shot of every line, at its middle and before it leaves):\n' +
  '  in how many shots, for the lyric itself or for other text; the HUD\'s mono face is listed, not counted. And the\n' +
  '  looks and colours of the lyric clips.';

export interface ShotFonts {
  clip: string;
  n: number;
  /** "2/3" for the second of three shots of a line, else "" */
  shot: string;
  text: string;
  /** film time of the shot's middle */
  t: number;
  look: string;
  /** the shot's layout (the part that sets its type) */
  layout: string;
  families: FamilyUse[];
}

export interface FontsReport {
  shots: ShotFonts[];
  families: Array<{ family: string; weights: number[]; hud: boolean; shots: number; lyricShots: number; otherShots: number; where: Array<{ clip: string; n: number; shot: string; t: number }> }>;
  /** families counted for the film (HUD left out) */
  counted: number;
  /** per clip: its look and the families of its font roles (display / serif / body; the style's, after "fontRoles") */
  clips: Array<{ id: string; look: string; roles: Record<string, string[]>; pinned: boolean }>;
  looks: Array<{ look: string; shots: number; clips: string[] }>;
  colors: Array<{ accent: string | null; ghostA: string | null; ghostB: string | null; clips: string[]; shots: number }>;
}

/** The engine's colour overrides of a clip, as the triple a film keeps: accent, ghost A, ghost B (null: the look's own). */
export function colorsOf(c: RClip): { accent: string | null; ghostA: string | null; ghostB: string | null } {
  const o = c.props.params?.project?.colors ?? {};
  const on = o.accentOn !== false;
  const v = (x: unknown) => (on && typeof x === 'string' && x ? x.toUpperCase() : null);
  return { accent: v(o.accent), ghostA: v(o.ghostA), ghostB: v(o.ghostB) };
}

/** Measure the fonts of the lyric clips (a page of the session draws them). */
export async function measureFonts(l: Awaited<ReturnType<typeof loadProject>>, clips: RClip[]): Promise<FontsReport> {
  const p = l.project!;
  const plan = shotMoments(clips);
  const shots: ShotFonts[] = [];
  const clipRoles = new Map<string, Record<string, string[]>>();
  const { openSession } = await import('../session.ts');
  const session = await openSession(l, 1);
  try {
    const page = session.pages[0];
    for (const { c, lines } of plan) {
      if (!lines.length) continue;
      const params = c.props.params;
      const [w, h] = probeSize(params.project.aspect);
      const off = Number(c.props.offset ?? 0);
      const times = lines.flatMap((y) => [y.mid + off, y.end + off]);
      const url = p.assets[c.asset!].url;
      const frames: FontFrame[] = await page.evaluate(async (o: any) => (await import(o.url)).fonts({ params: o.params, times: o.times, width: o.w, height: o.h }), { url, params, times, w, h });
      if (frames[0]?.roles) clipRoles.set(c.id, frames[0].roles);
      lines.forEach((y, i) => {
        const both = [frames[2 * i], frames[2 * i + 1]];
        const by = new Map<string, FamilyUse>();
        for (const f of both)
          for (const u of familiesOf(f)) {
            const k = u.family.toLowerCase();
            const e = by.get(k);
            if (!e) by.set(k, { ...u, weights: [...u.weights] });
            else {
              for (const wt of u.weights) if (!e.weights.includes(wt)) e.weights.push(wt);
              e.lyric = Math.max(e.lyric, u.lyric);
              e.other = Math.max(e.other, u.other);
              e.hud = e.hud && u.hud;
              e.size = Math.max(e.size, u.size);
            }
          }
        shots.push({
          clip: c.id,
          n: y.x.n,
          shot: y.of > 1 ? `${y.k + 1}/${y.of}` : '',
          text: both[0].cut?.text ?? y.x.text,
          t: +(c.start + y.mid).toFixed(3),
          look: String(params.project.style ?? ''),
          layout: String(both[0].cut?.layout ?? both[1].cut?.layout ?? ''),
          families: [...by.values()].map((e) => ({ ...e, weights: e.weights.sort((a, b) => a - b) })),
        });
      });
    }
  } finally {
    await session.close();
  }
  // per family
  const fam = new Map<string, FontsReport['families'][number]>();
  for (const s of shots)
    for (const u of s.families) {
      const k = u.family.toLowerCase();
      const e = fam.get(k) ?? { family: u.family, weights: [], hud: true, shots: 0, lyricShots: 0, otherShots: 0, where: [] };
      for (const wt of u.weights) if (!e.weights.includes(wt)) e.weights.push(wt);
      e.hud = e.hud && u.hud;
      e.shots++;
      if (u.lyric) e.lyricShots++;
      if (u.other) e.otherShots++;
      e.where.push({ clip: s.clip, n: s.n, shot: s.shot, t: s.t });
      fam.set(k, e);
    }
  const families = [...fam.values()].map((e) => ({ ...e, weights: e.weights.sort((a, b) => a - b) })).sort((a, b) => Number(a.hud) - Number(b.hud) || b.shots - a.shots);
  // looks and colours, by clip (and the shots each clip has)
  const nOf = (id: string) => shots.filter((s) => s.clip === id).length;
  const looks = new Map<string, FontsReport['looks'][number]>();
  const colors = new Map<string, FontsReport['colors'][number]>();
  for (const c of clips) {
    const lk = String(c.props.params?.project?.style ?? '');
    const L = looks.get(lk) ?? { look: lk, shots: 0, clips: [] };
    L.shots += nOf(c.id);
    L.clips.push(c.id);
    looks.set(lk, L);
    const col = colorsOf(c);
    const key = JSON.stringify(col);
    const C = colors.get(key) ?? { ...col, clips: [], shots: 0 };
    C.clips.push(c.id);
    C.shots += nOf(c.id);
    colors.set(key, C);
  }
  return {
    shots,
    families,
    counted: families.filter((f) => !f.hud).length,
    clips: clips.map((c) => ({ id: c.id, look: String(c.props.params?.project?.style ?? ''), roles: clipRoles.get(c.id) ?? {}, pinned: !!c.props.params?.project?.fonts && Object.keys(c.props.params.project.fonts).length > 0 })),
    looks: [...looks.values()].sort((a, b) => b.shots - a.shots),
    colors: [...colors.values()].sort((a, b) => b.shots - a.shots),
  };
}

export async function lyricFontsCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(argv, { clip: { type: 'string' }, json: { type: 'boolean' } }, usage);
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
  (await import('../../server/font-store.ts')).allowFontFetch();
  const l = await loadProject(positionals[0]);
  if (!l.ok || !l.project) {
    if (values.json) printJson({ ok: false, file: l.file, ...splitIssues(l.issues) });
    else {
      printIssues(l.issues);
      err('project is invalid (ave validate); fix it first');
    }
    return EXIT.INVALID;
  }
  const clips = [...allClips(l.project)].map((x) => x.clip).filter((c) => c.type === 'lyricMotion' && !c.scope && (!values.clip || c.id === values.clip));
  if (!clips.length) throw new UsageError(values.clip ? `no lyric motion clip "${values.clip}"` : 'the project has no lyric motion clip ("type": "lyricMotion")');
  const r = await measureFonts(l, clips);
  if (values.json) {
    printJson({ ok: true, file: l.file, ...r });
    return EXIT.OK;
  }
  const N = r.shots.length;
  const lines = new Set(r.shots.map((s) => `${s.clip}#${s.n}`)).size;
  out(`${l.file}: ${N} shot${N === 1 ? '' : 's'} of ${lines} line${lines === 1 ? '' : 's'} in ${clips.length} lyric clip${clips.length === 1 ? '' : 's'}, each drawn at its middle and before it leaves`);
  out('font families drawn (shots that show them):');
  const pct = (k: number) => `${Math.round((100 * k) / Math.max(1, N))}%`;
  const at = (w: FontsReport['families'][number]['where']) => w.slice(0, 6).map((x) => `#${x.n}${x.shot ? `/${x.shot.split('/')[0]}` : ''} ${formatTime(x.t)}`).join(', ') + (w.length > 6 ? ', …' : '');
  for (const f of r.families) {
    const head = `${f.family} ${f.weights.join('/')}${f.hud ? ' (HUD)' : ''}`;
    out(`  ${head.padEnd(34)} ${String(f.shots).padStart(4)} shots (${pct(f.shots)})  lyric ${f.lyricShots} · other text ${f.otherShots}${f.shots < N ? `  — ${at(f.where)}` : ''}`);
  }
  out(`${r.counted} famil${r.counted === 1 ? 'y' : 'ies'} (the HUD's mono face not counted)`);
  out(`looks: ${r.looks.map((x) => `${x.look} ${x.shots} shot${x.shots === 1 ? '' : 's'} (${x.clips.length} clip${x.clips.length === 1 ? '' : 's'})`).join(' · ')}`);
  const colTxt = (c: FontsReport['colors'][number]) => (c.accent || c.ghostA || c.ghostB ? `accent ${c.accent ?? '-'} · ghosts ${c.ghostA ?? '-'} ${c.ghostB ?? '-'}` : "the look's own colours (no \"colors\")");
  if (r.colors.length === 1) out(`colours: ${colTxt(r.colors[0])} in every lyric clip`);
  else {
    out(`colours: ${r.colors.length} different sets`);
    for (const c of r.colors) out(`  ${colTxt(c)}: ${c.shots} shots — ${c.clips.slice(0, 8).join(', ')}${c.clips.length > 8 ? ', …' : ''}`);
  }
  return EXIT.OK;
}
