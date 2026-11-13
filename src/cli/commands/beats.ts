// ave beats <music>: tempo, the first downbeat, bars, sections and the strongest hits of a piece of music,
// and the "bpm" / "beatOffset" / "markers" to put into a project (src/server/beats.ts).
import path from 'node:path';
import { analyzeBeats, decodeMono } from '../../server/beats.ts';
import { EXIT, UsageError, out, parse, printJson } from '../util.ts';

export const usage = 'ave beats <audio or video file> [--accents <n>] [--json]';

const mmss = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

export async function beatsCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(argv, { json: { type: 'boolean' }, accents: { type: 'string' } }, usage);
  if (positionals.length !== 1) throw new UsageError(`expected one audio (or video) file\nusage: ${usage}`);
  const file = path.resolve(positionals[0]);
  const x = await decodeMono(file);
  if (x.length < 22050) throw new UsageError(`${file}: less than a second of sound`);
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
