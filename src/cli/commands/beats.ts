// ave beats <music>: tempo, the first downbeat, bars, sections and the strongest hits of a piece of music,
// and the "bpm" / "beatOffset" / "markers" to put into a project (src/server/beats.ts).
import fs from 'node:fs';
import path from 'node:path';
import { analyzeBeats, decodeMono } from '../../server/beats.ts';
import { analyzeMusic, writeClickTrack, type MusicMap } from '../../server/music-map.ts';
import { replaceValue, setValue, valueAt } from '../../core/jsonc-edit.ts';
import { parseJsonc } from '../../core/jsonc.ts';
import { conformProjectToBeats, type ConformResult } from '../../core/timeline-contract.ts';
import { TMP_DIR } from '../../server/paths.ts';
import { EXIT, UsageError, err, out, parse, printJson } from '../util.ts';

export { conformProjectToBeats, type ConformResult };

export const usage =
  'ave beats <audio or video file> [--accents <n>] [--json]\n' +
  '       ave beats <audio or video file> --map [--json] [--write <analysis.json>] [--project <project.json> [--offset s]] [--click <out.wav>]\n' +
  '       ave beats <audio or video file> --conform <project.json> [--write <out.json>] [--min-shot <sec>] [--json]';

const mmss = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

export async function beatsCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(
    argv,
    {
      json: { type: 'boolean' },
      accents: { type: 'string' },
      map: { type: 'boolean' },
      write: { type: 'string' },
      project: { type: 'string' },
      offset: { type: 'string' },
      click: { type: 'string' },
      conform: { type: 'string' },
      'min-shot': { type: 'string' },
    },
    usage,
  );
  if (positionals.length !== 1) throw new UsageError(`expected one audio (or video) file\nusage: ${usage}`);
  const file = path.resolve(positionals[0]);
  if (values.offset !== undefined && !values.project) throw new UsageError('--offset goes with --project (the film time where the song starts)');
  if (values['min-shot'] !== undefined && !values.conform) throw new UsageError('--min-shot goes with --conform');
  const offset = values.offset === undefined ? 0 : Number(values.offset);
  if (!Number.isFinite(offset)) throw new UsageError('--offset expects seconds (the film time where the song starts)');
  const minShot = values['min-shot'] === undefined ? 0 : Number(values['min-shot']);
  if (!Number.isFinite(minShot) || minShot < 0) throw new UsageError('--min-shot expects seconds >= 0');
  if (values.project && !fs.existsSync(values.project)) throw new UsageError(`--project ${values.project}: no such file`);
  if (values.conform && !fs.existsSync(values.conform)) throw new UsageError(`--conform ${values.conform}: no such file`);
  const x = await decodeMono(file);
  if (x.length < 22050) throw new UsageError(`${file}: less than a second of sound`);
  if (values.conform) {
    return conformCmd(file, x, {
      projectFile: values.conform,
      write: values.write,
      minShot,
      json: !!values.json,
    });
  }
  if (values.map || values.write || values.project || values.click) return mapCmd(file, x, { json: !!values.json, write: values.write, project: values.project, offset, click: values.click });
  const n = values.accents === undefined ? 5 : Number(values.accents);
  if (!(Number.isInteger(n) && n >= 1 && n <= 100)) throw new UsageError('--accents expects a count from 1 to 100');
  const a = analyzeBeats(x, { accents: n });
  if (values.json) {
    printJson({ ok: true, file, ...a });
    return EXIT.OK;
  }
  out(`beats    ${file}  (${mmss(a.duration)})`);
  out(`tempo    ${a.bpm} BPM · beat ${(60 / a.bpm).toFixed(3)} s · bar ${((60 / a.bpm) * 4).toFixed(3)} s (4/4) · confidence ${a.confidence}${a.confidence < 0.35 ? ' (low: check by ear / on a --waveform sheet)' : ''}`);
  out(`downbeat first at ${a.beatOffset} s (beat 0) · ${a.beats.length} beats, ${a.downbeats.length} bars`);
  out('sections (where loudness and timbre change, on bar lines)');
  for (const s of a.sections) out(`  bar ${String(s.bar).padEnd(4)} ${mmss(s.start)}–${mmss(s.end)}  ${s.loudness} dB${s.bar ? `  change ${s.change}` : ''}`);
  out(`accents (the ${a.accents.length} strongest hits, at least 1 s apart; --accents <n> for more)`);
  for (const c of a.accents)
    out(`  ${mmss(c.time)}  beat ${c.beat} (bar ${c.bar}, ${c.offBeat >= 0 ? '+' : ''}${c.offBeat} s from the beat)  strength ${c.strength}`);
  const e = a.ending;
  out('ending');
  if (e.lastHit) out(`  last strong hit  ${mmss(e.lastHit.time)}  beat ${e.lastHit.beat} (bar ${e.lastHit.bar}, ${e.lastHit.offBeat >= 0 ? '+' : ''}${e.lastHit.offBeat} s from the beat)  ${e.lastHit.level} dBFS`);
  else out('  last strong hit  none (no loud attack)');
  out(
    `  tail             holds to ${mmss(e.decay)}, ` +
      (e.quiet === null ? 'still loud at the end of the file' : `20 dB down at ${mmss(e.quiet)}, ` + (e.silence === null ? 'not silent before the file ends' : `silent from ${mmss(e.silence)}`)) +
      ` (file ends ${mmss(a.duration)})`,
  );
  out('for the project:');
  out(`  "bpm": ${a.project.bpm}, "beatOffset": ${a.project.beatOffset},`);
  out(`  "markers": ${JSON.stringify(a.project.markers)}`);
  out(`times then: "8b" = beat 8, "2bar" = bar 2, "@hit" = the strongest hit${a.project.markers.lastHit !== undefined ? ', "@lastHit" = the last one' : ''} (ave guide fields)`);
  return EXIT.OK;
}

// ------------------------------------------------------------------ --map / --write / --project / --click
interface MapOpts {
  json: boolean;
  write?: string;
  project?: string;
  offset: number;
  click?: string;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** The project fields of a map: the beat map, its tempo, and markers for sections, stops, drops, the ending. */
export function projectFields(m: MusicMap, offset = 0) {
  const sh = (t: number) => r3(t + offset);
  const markers: Record<string, string | number> = {};
  m.sections.slice(1).forEach((s, i) => (markers[`section${i + 2}`] = `${s.bar}bar`));
  // the strongest drops and the deepest stops only (a dense song has many small ones: --map lists them all)
  const drops = m.impacts.filter((i) => i.kind === 'drop').sort((a, b) => b.strength - a.strength).slice(0, 4).sort((a, b) => a.time - b.time);
  drops.forEach((d, i) => (markers[`drop${i + 1}`] = Math.abs(d.beat - Math.round(d.beat)) < 0.05 && d.beat >= 0 ? `${Math.round(d.beat)}b` : sh(d.time)));
  const stops = m.stops.filter((s) => s.kind === 'stop' && s.end - s.start >= 0.2).sort((a, b) => b.depth * (b.end - b.start) - a.depth * (a.end - a.start)).slice(0, 6).sort((a, b) => a.start - b.start);
  stops.forEach((s, i) => (markers[`stop${i + 1}`] = sh(s.start)));
  const last = m.impacts.find((i) => i.kind === 'last_hit');
  if (last) markers.lastHit = sh(last.time);
  const end = m.impacts.find((i) => i.kind === 'end');
  if (end) markers.musicEnd = sh(end.time);
  return { beats: m.beats.map(sh), beatsPerBar: m.beatsPerBar, bpm: Math.round(m.tempo.bpm * 100) / 100, beatOffset: sh(m.beats[0] ?? 0), markers };
}

async function mapCmd(file: string, x: Float32Array, o: MapOpts): Promise<number> {
  const { map: m, envelope } = analyzeMusic(x);
  const written: string[] = [];
  if (o.write) {
    fs.mkdirSync(path.dirname(path.resolve(o.write)), { recursive: true });
    fs.writeFileSync(o.write, JSON.stringify({ file, ...m, envelope }));
    written.push(path.resolve(o.write));
  }
  if (o.click) {
    fs.mkdirSync(TMP_DIR, { recursive: true });
    const tmp = path.join(TMP_DIR, `clicks-${process.pid}-${Date.now()}.wav`);
    try {
      await writeClickTrack(file, m, o.click, tmp);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    written.push(path.resolve(o.click));
  }
  let projectChanged: string | undefined;
  if (o.project) {
    const pf = projectFields(m, o.offset);
    let src = fs.readFileSync(o.project, 'utf8');
    try {
      parseJsonc(src);
    } catch (e) {
      throw new UsageError(`--project ${o.project}: not a readable project file (${(e as Error).message})`);
    }
    // the beat map stays on one line (it is long): set a short list first, then its real content
    src = setValue(src, ['beats'], [0, 1]);
    src = replaceValue(src, ['beats'], pf.beats);
    src = setValue(src, ['beatsPerBar'], pf.beatsPerBar);
    src = setValue(src, ['bpm'], pf.bpm);
    src = setValue(src, ['beatOffset'], pf.beatOffset);
    const old = valueAt(src, ['markers']) as Record<string, unknown> | undefined;
    const ours = /^(section\d+|drop\d+|stop\d+|lastHit|musicEnd|hit)$/;
    const kept = Object.fromEntries(Object.entries(old && typeof old === 'object' ? old : {}).filter(([k]) => !ours.test(k)));
    src = setValue(src, ['markers'], { ...pf.markers, ...kept });
    fs.writeFileSync(o.project, src);
    projectChanged = path.resolve(o.project);
  }
  if (o.json) {
    printJson({ ok: true, file, ...m, files: written, project: projectChanged ?? null });
    return EXIT.OK;
  }
  const t = m.tempo;
  out(`beats    ${file}  (${mmss(m.duration)})`);
  out(
    t.steady
      ? `tempo    ${t.bpm} BPM, steady (${t.min}–${t.max} over the song): the beats are the fixed grid, each moved onto its attack`
      : `tempo    ${t.bpm} BPM on average, ${t.start} at the start → ${t.end} at the end (${t.min}–${t.max}, drifts ${t.drift} %): a fixed bpm would be off by up to ${m.fixedGrid.error.max} ms — use the beat map ("beats")`,
  );
  out(`beats    ${m.beats.length} beats from the first downbeat at ${m.beats[0]} s, ${m.bars.length} bars of ${m.beatsPerBar}${m.pickup.length ? ` (pickup: ${m.pickup.length} beat${m.pickup.length > 1 ? 's' : ''} before it)` : ''} · confidence ${t.confidence}${t.confidence < 0.35 ? ' (low: listen to --click)' : ''}`);
  out(`music    sound from ${mmss(m.music.start)}, last loud sound ${mmss(m.music.end)}${m.music.silence !== null ? `, silent from ${mmss(m.music.silence)}` : ''}`);
  out('sections (bar lines where the music changes; the same letter = alike; energy against the loudest section)');
  for (const s of m.sections)
    out(`  #${String(s.index).padEnd(2)} bar ${String(s.bar).padEnd(4)} ${mmss(s.start)}–${mmss(s.end)}  ${String(s.bars).padStart(3)} bars  ${s.energy.toFixed(1).padStart(5)} dB  ${s.group}${s.like ? `  (like #${s.like.join(', #')})` : ''}`);
  const stops = m.stops.filter((s) => s.kind === 'stop');
  out(`stops (the music drops out ≥ 13 dB: hold, freeze, black, a held breath)${m.stops.length > stops.length ? ` — and ${m.stops.length - stops.length} shorter gaps (--json)` : ''}`);
  for (const s of stops) out(`  ${mmss(s.start)}–${mmss(s.end)}  ${(s.end - s.start).toFixed(2)} s  ${s.depth} dB down`);
  if (!stops.length) out('  none');
  out('impacts (where something big happens: cut, flash, slam here)');
  for (const i of m.impacts.filter((i) => i.kind !== 'hit' || i.strength >= 0.6))
    out(`  ${mmss(i.time)}  ${i.kind.padEnd(11)} ${i.strength.toFixed(2)}  beat ${i.beat}${i.onDownbeat ? ' (downbeat)' : ''}`);
  if (written.length) out(`wrote    ${written.join(', ')}`);
  if (projectChanged) out(`project  ${projectChanged}: "beats" (${m.beats.length}), "beatsPerBar", "bpm", "beatOffset", "markers" (${Object.keys(projectFields(m).markers).join(', ')})${o.offset ? `, shifted by ${o.offset} s` : ''}`);
  else out(`for the project: ave beats ${path.basename(file)} --project <project.json>  (writes the beat map and the markers; "8b", "2bar", "@section2", "14.9~b" then follow the real beats)`);
  return EXIT.OK;
}

// ------------------------------------------------------------------ --conform
interface ConformCmdOpts {
  projectFile: string;
  write?: string;
  minShot: number;
  json: boolean;
}

async function conformCmd(file: string, x: Float32Array, o: ConformCmdOpts): Promise<number> {
  const projectPath = path.resolve(o.projectFile);
  let rawProject: unknown;
  try {
    rawProject = parseJsonc(fs.readFileSync(projectPath, 'utf8'));
  } catch (e) {
    throw new UsageError(`--conform ${o.projectFile}: not a readable project file (${(e as Error).message})`);
  }
  if (!rawProject || typeof rawProject !== 'object' || Array.isArray(rawProject)) {
    throw new UsageError(`--conform ${o.projectFile}: project file must be a JSON object`);
  }

  const { map: m } = analyzeMusic(x);
  const res = conformProjectToBeats(
    rawProject as Record<string, unknown>,
    {
      beats: m.beats,
      bpm: Math.round(m.tempo.bpm * 100) / 100,
      beatsPerBar: m.beatsPerBar,
      beatOffset: m.beats[0] ?? 0,
    },
    { minShot: o.minShot },
  );

  if (!res.ok || !res.project) {
    if (o.json) {
      printJson({
        ok: false,
        file,
        project: projectPath,
        written: null,
        oldBpm: res.oldBpm ?? null,
        newBpm: res.newBpm,
        beatCount: res.beatCount,
        violations: res.violations,
        warnings: res.warnings,
        changes: res.changes,
      });
    } else {
      err(`conform failed for ${projectPath} against ${file} (${res.newBpm} BPM, ${res.beatCount} beats): ${res.violations.length} violation(s) — refused to write`);
      for (const v of res.violations) err(`  error [${v.kind}] ${v.path || '(root)'}: ${v.message}`);
      for (const w of res.warnings) err(`  warning [${w.kind}] ${w.path || '(root)'}: ${w.message}`);
    }
    return EXIT.INVALID;
  }

  let written: string | null = null;
  if (o.write) {
    const outPath = path.resolve(o.write);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(res.project, null, 2) + '\n', 'utf8');
    written = outPath;
  }

  if (o.json) {
    printJson({
      ok: true,
      file,
      project: projectPath,
      written,
      oldBpm: res.oldBpm ?? null,
      newBpm: res.newBpm,
      beatCount: res.beatCount,
      violations: [],
      warnings: res.warnings,
      changes: res.changes,
    });
    return EXIT.OK;
  }

  out(`conform  ${projectPath} → ${file} (${res.newBpm} BPM, ${res.beatCount} beats)`);
  out(`remapped ${res.changes.length} clip(s)`);
  for (const ch of res.changes) {
    out(`  ${ch.clipId.padEnd(16)} ${ch.oldStart.toFixed(3)}–${ch.oldEnd.toFixed(3)}s → ${ch.newStart.toFixed(3)}–${ch.newEnd.toFixed(3)}s`);
  }
  for (const w of res.warnings) err(`warning [${w.kind}] ${w.path || '(root)'}: ${w.message}`);
  if (written) out(`wrote    ${written}`);
  else out(`dry-run  no file written (pass --write <out.json> to write the conformed project)`);
  return EXIT.OK;
}
