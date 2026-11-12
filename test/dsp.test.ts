// Mixing DSP: EQ response, compressor gain reduction, ducking, balance law.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyCompressor, applyEq, duckGain, eqResponseDb, panGains } from '../src/core/dsp.ts';

const RATE = 48000;
function sine(freq: number, seconds: number, peakDb: number): Float32Array {
  const n = Math.round(seconds * RATE);
  const a = Math.pow(10, peakDb / 20);
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) out[i * 2] = out[i * 2 + 1] = a * Math.sin((2 * Math.PI * freq * i) / RATE);
  return out;
}
const peakDb = (b: Float32Array, from = 0, to = b.length / 2) => {
  let p = 0;
  for (let i = from; i < to; i++) p = Math.max(p, Math.abs(b[i * 2]));
  return 20 * Math.log10(p);
};

test('EQ: response curve and processed level agree (low-pass, peak, shelf)', () => {
  const lp = [{ type: 'lowpass' as const, freq: 1000 }];
  assert.ok(Math.abs(eqResponseDb(lp, 100)) < 0.1);
  assert.ok(eqResponseDb(lp, 10000) < -30);
  const s = sine(5000, 0.5, -6);
  applyEq(s, lp, RATE);
  assert.ok(Math.abs(peakDb(s, RATE * 0.25) - (-6 + eqResponseDb(lp, 5000))) < 0.3, `5 kHz through 1 kHz LP: ${peakDb(s, RATE * 0.25)}`);
  const pk = [{ type: 'peak' as const, freq: 1000, gain: 6, q: 1 }];
  assert.ok(Math.abs(eqResponseDb(pk, 1000) - 6) < 0.05);
  const t = sine(1000, 0.5, -12);
  applyEq(t, pk, RATE);
  assert.ok(Math.abs(peakDb(t, RATE * 0.25) - -6) < 0.2);
  const hs = [{ type: 'highshelf' as const, freq: 4000, gain: -9 }];
  assert.ok(Math.abs(eqResponseDb(hs, 16000) - -9) < 0.6 && Math.abs(eqResponseDb(hs, 200)) < 0.3);
  // bypassed bands do nothing
  assert.equal(eqResponseDb([{ type: 'peak', freq: 1000, gain: 12, bypass: true }], 1000), 0);
});

test('compressor: steady-state reduction is (level - threshold) × (1 - 1/ratio); makeup gain adds', () => {
  const s = sine(200, 1, -6);
  const gr = applyCompressor(s, { threshold: -18, ratio: 4, knee: 0, attack: 1, release: 50 }, RATE);
  assert.ok(Math.abs(gr - 9) < 0.6, `max reduction ${gr}`); // a peak detector with release rides a sine slightly below its peak
  assert.ok(Math.abs(peakDb(s, RATE * 0.5) - -15) < 0.7, `output ${peakDb(s, RATE * 0.5)}`);
  const quiet = sine(200, 0.5, -30);
  assert.equal(applyCompressor(quiet, { threshold: -18, ratio: 4, knee: 0, makeup: 3 }, RATE), 0);
  assert.ok(Math.abs(peakDb(quiet) - -27) < 0.05, 'makeup +3 dB');
  assert.equal(applyCompressor(sine(200, 0.1, 0), { bypass: true }, RATE), 0);
});

test('ducking: gain goes to the amount while the key sounds and comes back after', () => {
  const n = 3 * RATE;
  const key = new Float32Array(n * 2);
  for (let i = RATE; i < 2 * RATE; i++) key[i * 2] = key[i * 2 + 1] = 0.3 * Math.sin((2 * Math.PI * 300 * i) / RATE);
  const g = duckGain(key, { under: 'voice', amount: -12, attack: 0.05, release: 0.3 }, RATE);
  const db = (i: number) => 20 * Math.log10(g[i]);
  assert.ok(Math.abs(db(Math.round(0.9 * RATE))) < 0.01, 'before the key: 0 dB');
  assert.ok(Math.abs(db(Math.round(1.5 * RATE)) - -12) < 0.1, `during: ${db(1.5 * RATE)}`);
  assert.ok(db(Math.round(2.6 * RATE)) > -0.2, `0.6 s after: ${db(2.6 * RATE)}`);
});

test('balance law: unity in the middle, never boosts, one side fades out', () => {
  assert.deepEqual(panGains(0), [1, 1]);
  const [l, r] = panGains(1);
  assert.ok(l < 1e-9 && r === 1);
  const [l2, r2] = panGains(-0.5);
  assert.ok(l2 === 1 && Math.abs(r2 - Math.SQRT1_2) < 1e-9);
});
