import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { analyzeSpectrogram, spectrogramSummary } from '../src/core/spectrogram.ts';
import { drawSpectrogramPng } from '../src/render/spectrogram-draw.ts';
import { audioCmd } from '../src/cli/commands/audio.ts';
import { wavFromFloat, SAMPLE_RATE } from '../src/server/audio.ts';
import { TMP_DIR } from '../src/server/paths.ts';

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function makeStereo(seconds: number, rate = SAMPLE_RATE): Float32Array {
  return new Float32Array(Math.round(seconds * rate) * 2);
}

function addBurst(
  buf: Float32Array,
  startSec: number,
  durSec: number,
  freq: number,
  ampL: number,
  ampR = ampL,
  rate = SAMPLE_RATE,
): void {
  const s = Math.max(0, Math.round(startSec * rate));
  const len = Math.round(durSec * rate);
  const total = buf.length >> 1;
  for (let i = 0; i < len && s + i < total; i++) {
    const env = i < 64 ? i / 64 : i > len - 128 ? Math.max(0, (len - i) / 128) : 1;
    const v = Math.sin((2 * Math.PI * freq * i) / rate) * env;
    buf[(s + i) * 2] += v * ampL;
    buf[(s + i) * 2 + 1] += v * ampR;
  }
}

test('spectrogram: 20 Hz-20 kHz log-frequency STFT accurately localizes tonal peaks', () => {
  const buf = makeStereo(1.0);
  // 1000 Hz in first half, 8000 Hz in second half
  addBurst(buf, 0.05, 0.4, 1000, 0.5);
  addBurst(buf, 0.55, 0.4, 8000, 0.5);

  const spec = analyzeSpectrogram(buf, { sampleRate: SAMPLE_RATE, freqBins: 128, minFreq: 20, maxFreq: 20000 });
  assert.equal(spec.freqBins, 128);
  assert.ok(spec.timeFrames > 20);
  assert.ok(Math.abs(spec.freqs[0] - 20) < 0.1);
  assert.ok(Math.abs(spec.freqs[spec.freqBins - 1] - 20000) < 1);

  const peakFreqAt = (targetSec: number): number => {
    let bestT = 0;
    let bestDt = Infinity;
    for (let t = 0; t < spec.timeFrames; t++) {
      const dt = Math.abs(spec.times[t] - targetSec);
      if (dt < bestDt) {
        bestDt = dt;
        bestT = t;
      }
    }
    let bestB = 0;
    let bestDb = -Infinity;
    for (let b = 0; b < spec.freqBins; b++) {
      const db = spec.powerDb[bestT * spec.freqBins + b];
      if (db > bestDb) {
        bestDb = db;
        bestB = b;
      }
    }
    return spec.freqs[bestB];
  };

  const f1 = peakFreqAt(0.25);
  const f2 = peakFreqAt(0.75);
  assert.ok(Math.abs(f1 - 1000) / 1000 < 0.08, `expected ~1000 Hz, got ${f1}`);
  assert.ok(Math.abs(f2 - 8000) / 8000 < 0.08, `expected ~8000 Hz, got ${f2}`);
});

test('spectrogram: detects onset spikes, missing onsets, clipping, silence, and stereo pan', () => {
  const buf = makeStereo(3.0);
  // Burst at 0.4s (hard left, moderate), burst at 1.2s (hard right, clipping), silence 1.6-2.2s, burst at 2.3s (center)
  addBurst(buf, 0.4, 0.25, 440, 0.5, 0.0);
  addBurst(buf, 1.2, 0.25, 1200, 0.0, 1.2); // clips R > 1.0
  addBurst(buf, 2.3, 0.25, 660, 0.4, 0.4);

  const spec = analyzeSpectrogram(buf, {
    sampleRate: SAMPLE_RATE,
    events: [
      { time: 0.4, label: 'hit1', kind: 'clip' },
      { time: 0.9, label: 'missing_cue', kind: 'marker' },
      { time: 1.2, label: 'hit2', kind: 'clip' },
      { time: 2.3, label: 'hit3', kind: 'clip' },
    ],
  });

  // Onsets found near 0.4, 1.2, 2.3
  assert.ok(spec.onsets.some((o) => Math.abs(o.time - 0.4) < 0.06), JSON.stringify(spec.onsets));
  assert.ok(spec.onsets.some((o) => Math.abs(o.time - 1.2) < 0.06), JSON.stringify(spec.onsets));
  assert.ok(spec.onsets.some((o) => Math.abs(o.time - 2.3) < 0.06), JSON.stringify(spec.onsets));

  // Missing onset detects ONLY 'missing_cue' at 0.9s
  assert.equal(spec.missingOnsets.length, 1, JSON.stringify(spec.missingOnsets));
  assert.equal(spec.missingOnsets[0].label, 'missing_cue');

  // Clipping interval found around 1.2s
  assert.ok(spec.clippingIntervals.length >= 1, JSON.stringify(spec.clippingIntervals));
  assert.ok(spec.clippingIntervals[0].start >= 1.15 && spec.clippingIntervals[0].end <= 1.5);

  // Silent interval found around 1.5-2.25s
  assert.ok(spec.silentIntervals.some((s) => s.start <= 1.6 && s.end >= 2.2 && s.duration >= 0.5), JSON.stringify(spec.silentIntervals));

  // Stereo pan swings from -1 (left) at 0.5s to +1 (right) at 1.3s
  assert.ok(spec.pan.min < -0.8, `pan min ${spec.pan.min}`);
  assert.ok(spec.pan.max > 0.8, `pan max ${spec.pan.max}`);
});

test('spectrogram: autocorrelation detects periodic loop period and ticks', () => {
  const buf = makeStereo(4.0);
  const period = 0.6; // 100 BPM
  for (let t = 0.2; t < 3.8; t += period) {
    addBurst(buf, t, 0.08, 300, 0.5);
    addBurst(buf, t, 0.05, 1800, 0.3);
  }
  const spec = analyzeSpectrogram(buf, { sampleRate: SAMPLE_RATE });
  assert.ok(spec.loopPeriods.length >= 1, JSON.stringify(spec.loopPeriods));
  const best = spec.loopPeriods[0];
  assert.ok(Math.abs(best.periodSec - period) < 0.04, `expected ~${period}s, got ${best.periodSec}s`);
  assert.ok(best.confidence >= 0.5, `confidence ${best.confidence}`);
  assert.ok(best.ticks.length >= 5, `ticks ${best.ticks.length}`);
});

test('spectrogram-draw & ave audio --spectrogram: writes valid PNG and summary in --json', async () => {
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'spec-cli-')));
  try {
    const buf = makeStereo(2.0);
    addBurst(buf, 0.1, 0.2, 500, 0.5, 0.1); // left-biased
    addBurst(buf, 0.9, 0.2, 2000, 0.5, 0.1);
    const wavPath = path.join(dir, 'track.wav');
    fs.writeFileSync(wavPath, wavFromFloat(buf));
    const projPath = path.join(dir, 'p.json');
    fs.writeFileSync(
      projPath,
      JSON.stringify({
        schemaVersion: 1,
        canvas: { width: 320, height: 180, fps: 30 },
        markers: { hit: 0.1, missing: 1.5 },
        tracks: [{ id: 'a1', type: 'audio', clips: [{ id: 'c1', type: 'audio', src: 'track.wav', start: 0, duration: 2 }] }],
      }),
    );

    // Direct draw test
    const directSpec = analyzeSpectrogram(buf, {
      sampleRate: SAMPLE_RATE,
      events: [{ time: 1.5, label: 'missing', kind: 'marker' }],
    });
    const pngBuf = drawSpectrogramPng(directSpec, { width: 600, height: 200 });
    assert.deepEqual(pngBuf.subarray(0, 8), PNG_SIG);
    const summary = spectrogramSummary(directSpec);
    assert.equal(summary.pan.bias, 'left');

    // CLI integration via ave.mjs subprocess (clean stdout capture, real CLI dispatch)
    const outPng = path.join(dir, 'spec.png');
    const cli = spawnSync(process.execPath, ['ave.mjs', 'audio', projPath, '--spectrogram', outPng, '--width', '640', '--json'], {
      cwd: path.resolve(import.meta.dirname, '..'),
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(cli.status, 0, cli.stderr || cli.stdout);
    assert.ok(fs.existsSync(outPng), 'spectrogram PNG should exist');
    const diskPng = fs.readFileSync(outPng);
    assert.deepEqual(diskPng.subarray(0, 8), PNG_SIG);

    // Verify ffprobe recognizes the generated PNG
    const pr = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', outPng], {
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(pr.status, 0, pr.stderr);
    const [w, h] = pr.stdout.trim().split(',').map(Number);
    assert.ok(w > 640 && h > 300, `unexpected PNG dimensions ${w}x${h}`);

    const parsed = JSON.parse(cli.stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.files.spectrogram, outPng);
    assert.ok(parsed.spectrogram, 'JSON should contain spectrogram summary');
    assert.equal(parsed.spectrogram.pan.bias, 'left');
    assert.ok(parsed.spectrogram.missingOnsets.some((m: any) => m.label === 'missing'), JSON.stringify(parsed.spectrogram.missingOnsets));
    // Verify direct audioCmd export is callable
    assert.equal(typeof audioCmd, 'function');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
