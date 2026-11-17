// `ave lyric check`: can every lyric line be read? Each line is looked at twice — halfway through its sung time
// and just before it ends — by the lyric engine itself in a page (src/web/lyric-adapter.ts, readability(): every
// glyph it draws, where, how big, how opaque, and how much of each glyph box changes when the words are left out).
// Named, line by line, with the time and the shot's parts: characters not drawn (yet / any more), faint, covered
// by something opaque or broken into pieces, outside the frame, out of reading order, other characters drawn
// instead, too small, faint repeated copies of the line. --sheet: one frame per line (its middle), labelled.
import path from 'node:path';
import { loadProject } from '../../server/project-loader.ts';
import { allClips } from '../../core/resolve.ts';
import type { LineParts } from '../../core/lyric-parts.ts';
import type { RClip } from '../../core/types.ts';
import { formatTime } from '../../core/time.ts';
import { blocking, judgeFrame, probeSize, type Problem, type ProbeFrame } from '../../server/lyric-readability.ts';
import { runJob, type FrameJob } from '../frame-job.ts';
import { EXIT, UsageError, err, out, parse, printIssues, printJson, splitIssues } from '../util.ts';

export const usage =
  'ave lyric check <project.json> [--clip <id>] [--line <n>]… [--sheet <lines.png> [--width 320] [--cols 6]] [--all] [--json]\n' +
  '  every lyric line at the middle of its sung time and just before it ends: are all its characters drawn, opaque,\n' +
  '  uncovered, in the frame, in reading order, big enough? Lines that do not read are listed with the shot\'s parts\n' +
  '  (--all: every line). A line cut in shots ("/") is checked shot by shot. --sheet: one frame per shot (its middle), labelled.';

interface Check {
  clip: string;
  n: number;
  /** "2/3" for the second of three shots of a line, else "" */
  shot: string;
  text: string;
  /** film time of the two moments */
  times: [number, number];
  parts: { layout: string; enter: string; exit: string; hold: string } | null;
  mid: Problem[];
  end: Problem[];
  /** not problems: copies of the words around the one that reads */
  notes: string[];
}

/**
 * Call a probe of the lyric engine module in a page (readability, fonts): the module the page imports, the method,
 * its answer. A module without that method is named with what it has — it was built from another version's entry
 * (src/server/lyric-engine.ts names entries by their content since, so that two versions never share one).
 */
export async function lyricProbe<T>(page: import('playwright-core').Page, url: string, method: 'readability' | 'fonts', opts: Record<string, unknown>): Promise<T> {
  const r = (await page.evaluate(
    async (o: any) => {
      const m = await import(o.url);
      if (typeof m[o.method] !== 'function') return { missing: Object.keys(m) };
      return { value: await m[o.method](o.opts) };
    },
    { url, method, opts },
  )) as { missing?: string[]; value?: T };
  if (r.missing)
    throw new Error(
      `the lyric engine module the page loaded (${url}) has no "${method}" — it has ${r.missing.join(', ')}: it was built from the entry of another ave version. ` +
        'Is an older ave still running on the same cache (an editor, ave preview, left open from before an update)? Close it and run this again',
    );
  return r.value as T;
}

export interface ShotMoment {
  x: LineParts;
  k: number;
  of: number;
  /** clip time: the middle of the shot (after its entrance), the last moment before its exit starts */
  mid: number;
  end: number;
}

/**
 * The two moments of every shot of every line of the clips (clip time; a line cut with "/" has a shot per part):
 * its middle (after its entrance), and the last moment before its exit starts. `only`: line numbers.
 */
export function shotMoments(clips: RClip[], only: Set<number> | null = null): Array<{ c: RClip; lines: ShotMoment[] }> {
  return clips.map((c) => {
    const parts = ((c.props.lyricInfo?.parts ?? []) as LineParts[]).filter((x) => !x.interlude && x.shots.length && (!only || only.has(x.n)));
    return {
      c,
      lines: parts.flatMap((x) =>
        x.shots.map((sh, k) => {
          const mid = Math.min(sh.end - 0.05, Math.max((sh.start + sh.end) / 2, sh.start + (sh.inDur ?? 0) + 0.05));
          const end = Math.max(mid, sh.end - (sh.outDur ?? 0) - 0.05);
          return { x, k, of: x.shots.length, mid, end };
        }),
      ),
    };
  });
}

export async function lyricCheckCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(argv, { clip: { type: 'string' }, line: { type: 'string', multiple: true }, sheet: { type: 'string' }, width: { type: 'string' }, cols: { type: 'string' }, all: { type: 'boolean' }, json: { type: 'boolean' } }, usage);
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
  const p = l.project;
  const clips = [...allClips(p)].map((x) => x.clip).filter((c) => c.type === 'lyricMotion' && !c.scope && (!values.clip || c.id === values.clip));
  if (!clips.length) throw new UsageError(values.clip ? `no lyric motion clip "${values.clip}"` : 'the project has no lyric motion clip ("type": "lyricMotion")');
  const only = values.line?.length ? new Set(values.line.flatMap((x) => x.split(',')).map((x) => parseInt(x, 10))) : null;
  const plan = shotMoments(clips, only);
  const checks: Check[] = [];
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
      const frames = await lyricProbe<ProbeFrame[]>(page, url, 'readability', { params, times, width: w, height: h });
      lines.forEach((y, i) => {
        const fm = frames[2 * i];
        const fe = frames[2 * i + 1];
        const cut = fm.cut ?? fe.cut;
        checks.push({
          clip: c.id,
          n: y.x.n,
          shot: y.of > 1 ? `${y.k + 1}/${y.of}` : '',
          text: cut?.text ?? y.x.text,
          times: [+(c.start + y.mid).toFixed(3), +(c.start + y.end).toFixed(3)],
          parts: cut ? { layout: cut.layout, enter: cut.enter, exit: cut.exit, hold: cut.hold } : null,
          mid: blocking(judgeFrame(fm, w, h)),
          end: blocking(judgeFrame(fe, w, h)),
          notes: [...judgeFrame(fm, w, h), ...judgeFrame(fe, w, h)].filter((pb) => pb.kind === 'repeat').map((pb) => pb.message).slice(0, 1),
        });
      });
    }
  } finally {
    await session.close();
  }
  const bad = checks.filter((x) => x.mid.length || x.end.length);
  let sheetFile: string | undefined;
  if (values.sheet) sheetFile = await lineSheet(l, clips, plan, values.sheet, values.width, values.cols);
  if (values.json) {
    printJson({ ok: true, file: l.file, lines: checks.length, unreadable: bad.length, checks: values.all ? checks : bad, ...(sheetFile ? { sheet: sheetFile } : {}) });
    return bad.length ? EXIT.INVALID : EXIT.OK;
  }
  const fmt = (t: number) => formatTime(Math.max(0, t));
  const say = (ps: Problem[]) => (ps.length ? ps.map((x) => x.message).join('; ') : 'reads');
  for (const x of values.all ? checks : bad) {
    out(`#${x.n}${x.shot ? ` shot ${x.shot}` : ''}  "${x.text}"  (clip ${x.clip})${x.parts ? `  [layout ${x.parts.layout} · enter ${x.parts.enter} · hold ${x.parts.hold} · exit ${x.parts.exit}]` : ''}`);
    out(`    ${fmt(x.times[0])} middle: ${say(x.mid)}`);
    out(`    ${fmt(x.times[1])} before it leaves: ${say(x.end)}`);
    if (x.notes.length) out(`    note: ${x.notes[0]}`);
  }
  const notes = checks.filter((x) => x.notes.length).length;
  const lineCount = new Set(checks.map((x) => `${x.clip}#${x.n}`)).size;
  out(`${lineCount} line${lineCount === 1 ? '' : 's'} (${checks.length} shots) checked in ${clips.length} lyric clip${clips.length === 1 ? '' : 's'}: ${checks.length - bad.length} shots read at both moments${bad.length ? `, ${bad.length} do not (above)` : ''}${notes ? `; ${notes} draw faint copies of their words around them (a note: the words themselves read)` : ''}`);
  if (bad.length) out('  a line that does not read: look at it (ave frame <film> --time <t>), then pin another part on it (ave lyric pin …) or take the part out of that part of the song (deny)');
  if (sheetFile) out(sheetFile);
  if (bad.length) err(`${bad.length} shot${bad.length === 1 ? '' : 's'} of lyric lines do not read (listed above)`);
  return bad.length ? EXIT.INVALID : EXIT.OK;
}

/** One frame per line (the middle of its sung time), labelled "#n text", on one sheet. */
async function lineSheet(l: Awaited<ReturnType<typeof loadProject>>, clips: RClip[], plan: Array<{ c: RClip; lines: Array<{ x: LineParts; k: number; of: number; mid: number }> }>, file: string, width?: string, colsArg?: string): Promise<string> {
  const p = l.project!;
  const picks = plan.flatMap(({ c, lines }) => lines.map((y) => ({ frame: Math.min(p.frameCount - 1, Math.round((c.start + y.mid) * p.fps)), label: `#${y.x.n}${y.of > 1 ? `/${y.k + 1}` : ''} ${y.x.text.slice(0, 18)}` })));
  picks.sort((a, b) => a.frame - b.frame);
  if (!picks.length) throw new UsageError('no lyric line to put on a sheet');
  if (picks.length > 400) throw new UsageError(`${picks.length} lines: at most 400 on one sheet (--clip, --line)`);
  const cols = colsArg ? parseInt(colsArg, 10) : Math.min(6, picks.length);
  const thumbWidth = width ? parseInt(width, 10) : 320;
  const outFile = path.resolve(file);
  const title = `${path.basename(p.file)} — ${picks.length} lyric shots, each at its middle (${clips.map((c) => c.id).join(', ').slice(0, 80)})`;
  const job: FrameJob = { mode: 'sheet', frames: picks.map((x) => x.frame), scale: 1, format: 'png', hash: false, sheet: { file: outFile, thumbWidth, cols, title, labels: picks.map((x) => x.label) } } as FrameJob;
  const r = await runJob(l, job);
  if (!r.result) throw new Error(`could not render the sheet${r.daemonError ? `: ${r.daemonError}` : ''}`);
  return outFile;
}
