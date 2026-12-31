import fs from 'node:fs';
import path from 'node:path';
import { loadProject } from '../../server/project-loader.ts';
import { projectOrMedia } from '../../server/media-project.ts';
import { analyzeAudio, waveColumns, wavFromFloat, SAMPLE_RATE, type AudioReport } from '../../server/audio.ts';
import { formatTime, fmtSec } from '../../core/time.ts';
import { allClips } from '../../core/resolve.ts';
import { analyzeSpectrogram, spectrogramSummary, type SpectrogramEvent, type SpectrogramSummary } from '../../core/spectrogram.ts';
import { drawSpectrogramPng } from '../../render/spectrogram-draw.ts';
import { runJob } from '../frame-job.ts';
import { EXIT, UsageError, err, ms, out, parse, parseBoundary, printIssues, printJson, splitIssues } from '../util.ts';
import type { WaveLane } from '../../render/wave-draw.ts';

export const usage = 'ave audio <project.json | media file> [--from t] [--to t] [--wav out.wav] [--waveform out.png] [--spectrogram out.png] [--width px] [--json]   (a song or a rendered mp4: measured as it is, to its end)';

const BARS = '▁▂▃▄▅▆▇█';

/** Where effects sit against the music (the guide gives the same numbers: test/guide.test.ts). */
export const SFX_LEVELS = 'emphasis ≈ 0 LU, accent -3 … -6 LU';

/** One character per window: ▁ = -50 LUFS or less … █ = -5 LUFS or more, space = silence. */
export function spark(values: Array<number | null>): string {
  return values
    .map((v) => {
      if (v === null || v < -70) return ' ';
      const k = Math.round(((Math.max(-50, Math.min(-5, v)) + 50) / 45) * 7);
      return BARS[k];
    })
    .join('');
}

const f1 = (v: number | null, unit: string) => (v === null ? `-inf ${unit}` : `${v > 0 ? '+' : ''}${v.toFixed(1)} ${unit}`);

/** "|0s       |5s       |10s" aligned with the sparkline columns. */
function ruler(count: number, step: number, start: number): string {
  const per = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s / step >= 8) ?? 600;
  const every = Math.max(1, Math.round(per / step));
  const chars = new Array<string>(count).fill(' ');
  for (let i = 0; i < count; i += every) {
    const label = `|${fmtSec(start + i * step)}s`;
    if (i + label.length > count) break;
    for (let k = 0; k < label.length; k++) chars[i + k] = label[k];
  }
  return chars.join('');
}

function printReport(r: AudioReport, file: string): void {
  const m = r.master;
  out(`audio    ${file}  ${formatTime(r.from)}–${formatTime(r.to)}  (${r.sources} source clip(s))`);
  out(
    `master   ${m.loudnessTarget !== null ? `normalize to ${m.loudnessTarget} LUFS (gain ${m.gainDb > 0 ? '+' : ''}${m.gainDb.toFixed(1)} dB), ` : 'no loudness target, '}` +
      `${m.limiter ? `limiter ceiling ${m.ceilingDb} ${m.ceilingKind}` : 'no limiter (hard clip)'}` +
      `${m.limiterMaxReductionDb > 0 ? ` — reduced up to ${m.limiterMaxReductionDb.toFixed(1)} dB at ${m.limiterAt?.toFixed(2)}s, ${m.limitedSeconds.toFixed(2)}s limited` : ' — not engaged'}`,
  );
  out(`input    ${f1(r.input.integrated, 'LUFS')} integrated · sample peak ${f1(r.input.samplePeakDb, 'dBFS')}${r.input.samplePeakAt !== null ? ` at ${r.input.samplePeakAt.toFixed(2)}s` : ''}${r.input.oversBeforeLimiter ? ` · ${r.input.oversBeforeLimiter} samples above 0 dBFS` : ''}`);
  const o = r.output;
  out(
    `output   ${f1(o.integrated, 'LUFS')} integrated · LRA ${o.loudnessRange.toFixed(1)} LU · max momentary ${f1(o.momentaryMax, 'LUFS')} · max short-term ${f1(o.shortTermMax, 'LUFS')}`,
  );
  out(`         true peak ${f1(o.truePeakDb, 'dBTP')}${o.truePeakAt !== null ? ` at ${o.truePeakAt.toFixed(2)}s` : ''} · sample peak ${f1(o.samplePeakDb, 'dBFS')}`);
  const lv = r.levels;
  out(`\nlevels   loudness per ${lv.step}s window (▁ ≤ -50 … █ ≥ -5 LUFS, blank = silence); tracks are before the master stage`);
  const w = Math.max(8, ...Object.keys(lv.tracks).map((k) => k.length + 2));
  out(`${''.padEnd(w)} ${ruler(lv.mix.length, lv.step, lv.start)}`);
  out(`${'mix'.padEnd(w)} ${spark(lv.mix)}`);
  for (const [id, vals] of Object.entries(lv.tracks)) out(`${id.padEnd(w)} ${spark(vals)}`);
  out('\ntracks');
  for (const t of r.tracks) {
    out(`  ${t.id.padEnd(w)} ${f1(t.integrated, 'LUFS').padEnd(12)} max short-term ${f1(t.shortTermMax, 'LUFS').padEnd(12)} max momentary ${f1(t.momentaryMax, 'LUFS').padEnd(12)} peak ${f1(t.samplePeakDb, 'dBFS')}`);
    // the track's mixer chain, and how hard it worked (levels above are after it)
    if (t.processing?.length) out(`  ${''.padEnd(w)} ${t.processing.join(' → ')}`);
  }
  out('clips');
  const iw = Math.max(10, ...r.clips.map((c) => c.id.length + 2));
  for (const c of r.clips)
    out(`  ${c.id.padEnd(iw)} ${c.track.padEnd(10)} ${`${fmtSec(c.start)}–${fmtSec(c.end)}s`.padEnd(16)} ${f1(c.integrated, 'LUFS').padEnd(12)} peak ${f1(c.samplePeakDb, 'dBFS')}`);
  const vs = r.clips.filter((c) => c.against);
  if (vs.length) {
    out(`clips against the rest of the mix (the clip's loudest 0.4 s vs all other tracks at that moment; ${SFX_LEVELS})`);
    for (const c of vs) {
      const a = c.against!;
      const rel = a.relative === null ? (a.rest === null ? 'alone (nothing else sounds there)' : 'silent') : `${a.relative > 0 ? '+' : ''}${a.relative.toFixed(1)} LU`;
      out(
        `  ${c.id.padEnd(iw)} ${c.track.padEnd(10)} at ${`${fmtSec(a.at)}s`.padEnd(9)} ${f1(a.momentary, 'LUFS').padEnd(12)} vs ${f1(a.rest, 'LUFS').padEnd(12)} ${rel.padEnd(10)}` +
          (a.restShortTerm !== null ? ` (rest over 3 s: ${f1(a.restShortTerm, 'LUFS')})` : ''),
      );
    }
  }
}

export async function audioCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(
    argv,
    {
      from: { type: 'string' },
      to: { type: 'string' },
      wav: { type: 'string' },
      waveform: { type: 'string' },
      spectrogram: { type: 'string' },
      width: { type: 'string' },
      json: { type: 'boolean' },
      'no-daemon': { type: 'boolean' },
    },
    usage,
  );
  if (positionals.length !== 1) throw new UsageError(`expected one project file (or a media file)\nusage: ${usage}`);
  const t0 = Date.now();
  const src = await projectOrMedia(positionals[0]);
  const load = await loadProject(src.file);
  const shown = (f: string) => (src.media ? path.resolve(positionals[0]) : f);
  if (!load.ok || !load.project) {
    if (values.json) printJson({ ok: false, file: load.file, ...splitIssues(load.issues) });
    else {
      printIssues(load.issues);
      err('project is invalid; fix the errors above (see: ave validate)');
    }
    return EXIT.INVALID;
  }
  const p = load.project;
  const from = values.from ? parseBoundary(values.from, p, '--from') : 0;
  const to = values.to ? parseBoundary(values.to, p, '--to') : p.frameCount;
  if (to <= from) throw new UsageError('--to must be after --from');
  const width = values.width ? parseInt(values.width, 10) : 1600;
  if (!(width >= 200 && width <= 8000)) throw new UsageError('--width must be 200–8000 px');
  const a = await analyzeAudio(p, from, to);
  if (!a) {
    if (values.json) printJson({ ok: true, file: p.file, silent: true });
    else out(`${p.file}: the project has no audio (no audio clips, and no video clips with sound)`);
    return EXIT.OK;
  }
  const files: Record<string, string> = {};
  if (values.wav) {
    const f = path.resolve(values.wav);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, wavFromFloat(a.samples));
    files.wav = f;
  }
  if (values.waveform) {
    const f = path.resolve(values.waveform);
    if (!/\.png$/i.test(f)) throw new UsageError('--waveform output must be a .png file');
    const secs = (to - from) / p.fps;
    const px = (t: number) => Math.max(0, Math.min(width, ((t - from / p.fps) / secs) * width));
    // limiter activity as red bands on the mix lane
    const alerts: Array<[number, number]> = [];
    if (a.report.master.limiterMaxReductionDb > 0) {
      const n = a.samples.length >> 1;
      const cols = waveColumns(a.samples, width);
      void n;
      cols.max.forEach((v, i) => {
        if (Math.max(v, -cols.min[i]) >= Math.pow(10, a.report.master.ceilingDb / 20) * 0.98) alerts.push([i, i + 1]);
      });
    }
    const lanes: WaveLane[] = [{ label: 'mix (output)', color: '#7dd3fc', alerts, ...waveColumns(a.samples, width) }];
    for (const [id, buf] of a.tracks) {
      const spans: WaveLane['spans'] = [];
      for (const { clip, track } of allClips(p)) {
        if (track.id !== id || !clip.asset) continue;
        if (clip.end <= from / p.fps || clip.start >= to / p.fps) continue;
        if (clip.type !== 'audio' && clip.type !== 'video') continue;
        spans.push({ x0: px(clip.start), x1: px(clip.end), label: clip.id });
      }
      lanes.push({ label: id, spans, ...waveColumns(buf, width) });
    }
    const L = a.report.output;
    const r = await runJob(
      load,
      {
        mode: 'waveform',
        frames: [],
        scale: 1,
        format: 'png',
        hash: false,
        waveform: {
          file: f,
          image: {
            title: `${path.basename(shown(p.file))}  ${formatTime(from / p.fps)}–${formatTime(to / p.fps)}   ${L.integrated ?? '-inf'} LUFS · true peak ${L.truePeakDb ?? '-inf'} dBTP · LRA ${L.loudnessRange} LU`,
            width,
            laneHeight: 90,
            from: from / p.fps,
            to: to / p.fps,
            lanes,
          },
        },
      },
      { noDaemon: values['no-daemon'] },
    );
    if (r.invalid) {
      printIssues(r.invalid);
      return EXIT.INVALID;
    }
    files.waveform = f;
  }
  let spectrogram: SpectrogramSummary | undefined;
  if (values.spectrogram || values.json) {
    const fromSec = from / p.fps;
    const toSec = to / p.fps;
    const events: SpectrogramEvent[] = [];
    if (!src.media) {
      for (const { clip, track } of allClips(p)) {
        if (!clip.asset) continue;
        if (clip.type !== 'audio' && clip.type !== 'video') continue;
        if (track.muted || (track.type === 'visual' && (track.hidden || clip.props.muted))) continue;
        const asset = p.assets[clip.asset];
        if (!asset?.hasAudio) continue;
        if (clip.start >= fromSec - 1e-6 && clip.start <= toSec + 1e-6) {
          events.push({ time: clip.start, label: clip.id, kind: 'clip' });
        }
      }
      for (const [label, time] of Object.entries(p.timing?.markers ?? {})) {
        if (time >= fromSec - 1e-6 && time <= toSec + 1e-6) {
          events.push({ time, label, kind: 'marker' });
        }
      }
    }
    const spec = analyzeSpectrogram(a.samples, { sampleRate: SAMPLE_RATE, startTime: fromSec, events });
    spectrogram = spectrogramSummary(spec);
    if (values.spectrogram) {
      const f = path.resolve(values.spectrogram);
      if (!/\.png$/i.test(f)) throw new UsageError('--spectrogram output must be a .png file');
      const L = a.report.output;
      const png = drawSpectrogramPng(spec, {
        width,
        title: `${path.basename(shown(p.file))}  ${formatTime(fromSec)}-${formatTime(toSec)}   ${L.integrated ?? '-inf'} LUFS . TP ${L.truePeakDb ?? '-inf'} dBTP`,
      });
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, png);
      files.spectrogram = f;
    }
  }
  if (values.json) printJson({ ok: true, file: p.file, sampleRate: SAMPLE_RATE, ...a.report, spectrogram, files, elapsedMs: Date.now() - t0 });
  else {
    printReport(a.report, shown(p.file));
    if (spectrogram && values.spectrogram) {
      const lp = spectrogram.loopPeriods[0] ? ` · loop ${spectrogram.loopPeriods[0].periodSec}s (${spectrogram.loopPeriods[0].bpm} BPM)` : '';
      out(
        `spec     ${spectrogram.onsetCount} onset(s) · ${spectrogram.missingOnsets.length} missing onset(s) · ` +
          `${spectrogram.clippingIntervals.length} clip interval(s) · ${spectrogram.silentIntervals.length} silent interval(s) · ` +
          `pan ${spectrogram.pan.mean >= 0 ? '+' : ''}${spectrogram.pan.mean} (${spectrogram.pan.bias})${lp}`,
      );
    }
    for (const [k, f] of Object.entries(files)) out(`${k.padEnd(9)}${f}`);
    if (a.report.warnings.length) {
      err('');
      for (const w of a.report.warnings) err(`warning: audio: ${w}`);
    }
    err(`done in ${ms(Date.now() - t0)}`);
  }
  return EXIT.OK;
}
