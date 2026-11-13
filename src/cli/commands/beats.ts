// ave beats <music>: tempo, the first downbeat, bars, sections and the strongest hits of a piece of music,
// and the "bpm" / "beatOffset" / "markers" to put into a project (src/server/beats.ts).
import path from 'node:path';
import { analyzeBeats, decodeMono } from '../../server/beats.ts';
import { EXIT, UsageError, out, parse, printJson } from '../util.ts';

export const usage = 'ave beats <audio or video file> [--json]';

const mmss = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

export async function beatsCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(argv, { json: { type: 'boolean' } }, usage);
  if (positionals.length !== 1) throw new UsageError(`expected one audio (or video) file\nusage: ${usage}`);
  const file = path.resolve(positionals[0]);
  const x = await decodeMono(file);
  if (x.length < 22050) throw new UsageError(`${file}: less than a second of sound`);
  const a = analyzeBeats(x);
  if (values.json) {
    printJson({ ok: true, file, ...a });
    return EXIT.OK;
  }
  out(`beats    ${file}  (${mmss(a.duration)})`);
  out(`tempo    ${a.bpm} BPM · beat ${(60 / a.bpm).toFixed(3)} s · bar ${((60 / a.bpm) * 4).toFixed(3)} s (4/4) · confidence ${a.confidence}${a.confidence < 0.35 ? ' (low: check by ear / on a --waveform sheet)' : ''}`);
  out(`downbeat first at ${a.beatOffset} s (beat 0) · ${a.beats.length} beats, ${a.downbeats.length} bars`);
  out('sections (where loudness and timbre change, on bar lines)');
  for (const s of a.sections) out(`  bar ${String(s.bar).padEnd(4)} ${mmss(s.start)}–${mmss(s.end)}  ${s.loudness} dB${s.bar ? `  change ${s.change}` : ''}`);
  out('accents (the strongest hits)');
  for (const c of a.accents)
    out(`  ${mmss(c.time)}  beat ${c.beat} (bar ${c.bar}, ${c.offBeat >= 0 ? '+' : ''}${c.offBeat} s from the beat)  strength ${c.strength}`);
  out('for the project:');
  out(`  "bpm": ${a.project.bpm}, "beatOffset": ${a.project.beatOffset},`);
  out(`  "markers": ${JSON.stringify(a.project.markers)}`);
  out('times then: "8b" = beat 8, "2bar" = bar 2, "@hit" = the strongest hit (ave guide fields)');
  return EXIT.OK;
}
