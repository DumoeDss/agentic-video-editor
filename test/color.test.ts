// Color grading (docs/color.md): color spaces (vendor anchor values, round trips), the primary
// layer's math (CPU reference), stack order, the hue convention, schema and validation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base, check } from './helpers.ts';
import { reg } from '../src/core/hub.ts';
import { AP1_TO_REC709, CCT_GREY, COLOR_SPACES, REC709_TO_AP1, TRANSFERS, fromDisplayCpu, idtCpu, odtCpu, resolveInputSpace, softTone } from '../src/core/grade/spaces.ts';
import { apply, mul, type V3 } from '../src/core/grade/matrix.ts';
import { whiteBalanceMatrix } from '../src/core/grade/whitebalance.ts';
import { primaryCpu, type PrimaryParams } from '../src/plugins/grade-layers/primary.ts';
import { gradeCpu } from '../src/core/grade/reference.ts';
import { chroma, hueTable, SKIN_LINE } from '../src/core/grade/hue.ts';

const close = (a: number, b: number, eps: number, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} vs ${b} (±${eps})`);
const close3 = (a: readonly number[], b: readonly number[], eps: number, msg = '') => a.forEach((x, i) => close(x, b[i], eps, `${msg}[${i}]`));

const NEUTRAL: PrimaryParams = { lift: [0, 0, 0, 0], gamma: [0, 0, 0, 0], gain: [1, 1, 1, 1], offset: [0, 0, 0, 0], temperature: 0, tint: 0, contrast: 1, pivot: 0.4136, saturation: 1, shadows: 0, highlights: 0, whites: 0, blacks: 0, midtoneDetail: 0 };
const P = (o: Partial<PrimaryParams>): PrimaryParams => ({ ...NEUTRAL, ...o });

test('transfer functions hit the anchor values of their specifications (18 % grey) and invert exactly', () => {
  // published code values for 18 % grey (normalized code values of the signal)
  close(TRANSFERS.acescct.enc(0.18), 0.4135884, 1e-6, 'ACEScct');
  close(TRANSFERS.slog3.enc(0.18), 420 / 1023, 1e-9, 'S-Log3');
  close(TRANSFERS.logc3.enc(0.18), 0.391007, 2e-6, 'LogC3 EI800');
  close(TRANSFERS.logc4.enc(0.18), 0.278396, 5e-5, 'LogC4');
  close(TRANSFERS.vlog.enc(0.18), 0.423311, 2e-6, 'V-Log');
  close(TRANSFERS.clog3.enc(0.18), 0.343389, 5e-5, 'Canon Log 3');
  close(TRANSFERS.flog2.enc(0.18), 0.391007, 1e-3, 'F-Log2');
  close(TRANSFERS.applelog.enc(0.18), 0.488271, 5e-5, 'Apple Log');
  for (const [name, tf] of Object.entries(TRANSFERS)) {
    for (const x of [0, 0.001, 0.01, 0.05, 0.18, 0.5, 1, 4, 16]) {
      if (name === 'applelog' && x === 0) continue; // the toe is flat below its zero point
      // (published curves meet only to ~1e-6 at their break points, e.g. V-Log at 0.01)
      close(tf.dec(tf.enc(x)), x, Math.max(1e-9, x * 1e-5), `${name} round trip at ${x}`);
    }
  }
});

test('Rec.709 input → working → output is the identity (rec709 material passes unchanged)', () => {
  const s = resolveInputSpace(undefined);
  assert.deepEqual(s, { id: 'rec709', legal: false, toneMap: 'none' });
  close3(mul(REC709_TO_AP1, AP1_TO_REC709), [1, 0, 0, 0, 1, 0, 0, 0, 1], 1e-12, 'matrices');
  for (let k = 0; k <= 255; k += 5) {
    for (const v of [[k / 255, k / 255, k / 255], [k / 255, 1 - k / 255, 0.3]] as V3[]) {
      close3(odtCpu(idtCpu(s, v)), v, 1e-6, `rec709 ${v}`); // (a 0 channel comes back as ±3e-7: 1e-16 in linear light through the 1/2.4 power)
    }
  }
  // white of Rec.709 is the white of the working space (Bradford D65 → ACES white): equal RGB stays neutral
  const w = apply(REC709_TO_AP1, [1, 1, 1]);
  close3(w, [1, 1, 1], 1e-9, 'white');
});

test('camera log inputs: legal-range mapping, gamut to AP1, and the soft roll-off', () => {
  const s = resolveInputSpace('slog3-sgamut3cine');
  assert.equal(s.legal, true);
  assert.equal(s.toneMap, 'soft');
  // a full-range decoded value v whose legal-range code value is 420/1023 is 18 % grey
  const v = (420 - 64) / 876;
  const off = resolveInputSpace({ space: 'slog3-sgamut3cine', toneMap: 'none' });
  const lin = TRANSFERS.acescct.dec(idtCpu(off, [v, v, v])[0]);
  close(lin, 0.18, 1e-6, 'grey through S-Log3 IDT');
  // the roll-off: 18 % grey lands where a Rec.709 camera puts it, highlights approach but never pass white
  close(odtCpu(idtCpu(s, [v, v, v]))[0], 1.099 * Math.pow(0.18, 0.45) - 0.099, 1e-6, 'soft grey');
  assert.ok(softTone(16) < 1 && softTone(16) > 0.99 && softTone(1) < 1);
  for (const id of Object.keys(COLOR_SPACES)) assert.ok(idtCpu(resolveInputSpace(id), [0.4, 0.4, 0.4]).every(Number.isFinite), id);
});

test('primary: neutral is the identity; offset is exposure in stops; gain keeps black; lift keeps white', () => {
  const x = idtCpu(resolveInputSpace('rec709'), [0.2, 0.5, 0.8]);
  close3(primaryCpu(NEUTRAL, x), x, 0, 'neutral');
  // +1 stop of offset doubles linear light
  const grey = idtCpu(resolveInputSpace('rec709'), [0.5, 0.5, 0.5]);
  const up = primaryCpu(P({ offset: [0, 0, 0, 1] }), grey);
  close(TRANSFERS.acescct.dec(up[0]) / TRANSFERS.acescct.dec(grey[0]), 2, 1e-9, 'offset +1 stop');
  // gain: black stays black, white is multiplied (in the normalized log range)
  const black = idtCpu(resolveInputSpace('rec709'), [0, 0, 0]);
  close3(primaryCpu(P({ gain: [1, 1, 1, 1.2] }), black), black, 1e-12, 'gain at black');
  const white = idtCpu(resolveInputSpace('rec709'), [1, 1, 1]);
  close3(primaryCpu(P({ lift: [0, 0, 0, 0.1] }), white), white, 1e-12, 'lift at white');
  // calibrated on the Rec.709 output: gain g puts display white at g, lift l puts display black at l
  close(odtCpu(primaryCpu(P({ gain: [1, 1, 1, 1.05] }), white))[0], 1.05, 1e-9, 'gain 1.05 → white 1.05');
  // per channel: the channels are the working space's (AP1), so red is warmer, not exactly ×1.1 of Rec.709 red
  const warmW = odtCpu(primaryCpu(P({ gain: [1.1, 1, 1, 0.9] }), white));
  assert.ok(warmW[0] > warmW[1] && warmW[1] > warmW[2] - 0.02 && warmW[1] < 0.95, `per channel × master ${warmW}`);
  close(odtCpu(primaryCpu(P({ lift: [0, 0, 0, 0.05] }), black))[1], 0.05, 1e-9, 'lift 0.05 → black 0.05');
  assert.ok(odtCpu(primaryCpu(P({ lift: [0, 0, 0, -0.05] }), idtCpu(resolveInputSpace('rec709'), [0.05, 0.05, 0.05])))[0] < 0.03, 'negative lift crushes');
  // gamma: + brightens the midtones, keeps black and white
  assert.ok(odtCpu(primaryCpu(P({ gamma: [0, 0, 0, 0.1] }), grey))[0] > 0.5);
  close3(primaryCpu(P({ gamma: [0, 0, 0, 0.1] }), white), white, 1e-12, 'gamma at white');
  // contrast pivots at the pivot
  const piv = [CCT_GREY, CCT_GREY, CCT_GREY] as V3;
  close3(primaryCpu(P({ contrast: 1.5, pivot: CCT_GREY }), piv), piv, 1e-12, 'pivot');
  // an S-curve: black and white stay, dark tones get darker but never crushed to black
  close3(primaryCpu(P({ contrast: 2 }), black), black, 1e-12, 'contrast keeps black');
  close3(primaryCpu(P({ contrast: 2 }), white), white, 1e-12, 'contrast keeps white');
  const dark11 = idtCpu(resolveInputSpace('rec709'), [0.11, 0.11, 0.11]);
  const d2 = odtCpu(primaryCpu(P({ contrast: 1.3 }), dark11))[0];
  assert.ok(d2 < 0.11 && d2 > 0.05, `contrast 1.3 on 11 %: ${d2}`);
  // saturation 0 → equal channels
  const g0 = primaryCpu(P({ saturation: 0 }), x);
  close(g0[0], g0[1], 1e-12, 'sat 0');
  close(g0[1], g0[2], 1e-12, 'sat 0');
});

test('primary: temperature warms, tint goes magenta, both are the identity at 0; shadows/highlights act in their bands', () => {
  const ident = whiteBalanceMatrix(0, 0);
  close3(ident, [1, 0, 0, 0, 1, 0, 0, 0, 1], 1e-12, 'wb identity');
  const grey = idtCpu(resolveInputSpace('rec709'), [0.5, 0.5, 0.5]);
  const warm = odtCpu(primaryCpu(P({ temperature: 20 }), grey));
  assert.ok(warm[0] > warm[1] && warm[1] > warm[2], `warm ${warm}`);
  const mag = odtCpu(primaryCpu(P({ tint: 20 }), grey));
  assert.ok(mag[1] < mag[0] && mag[1] < mag[2], `magenta ${mag}`);
  const dark = idtCpu(resolveInputSpace('rec709'), [0.2, 0.2, 0.2]);
  const bright = idtCpu(resolveInputSpace('rec709'), [0.85, 0.85, 0.85]);
  const sh = (v: V3, o: Partial<PrimaryParams>) => odtCpu(primaryCpu(P(o), v))[0] - odtCpu(v)[0];
  assert.ok(sh(dark, { shadows: 0.5 }) > 0.01 && Math.abs(sh(bright, { shadows: 0.5 })) < 0.005, 'shadows');
  assert.ok(sh(bright, { highlights: -0.5 }) < -0.02 && Math.abs(sh(dark, { highlights: -0.5 })) < 0.002, 'highlights');
  // luminance-driven: hue is kept (equal log offsets = equal linear ratios)
  const c = idtCpu(resolveInputSpace('rec709'), [0.3, 0.2, 0.1]);
  const o = primaryCpu(P({ shadows: 0.5 }), c);
  const l0 = c.map((v) => TRANSFERS.acescct.dec(v));
  const l1 = o.map((v) => TRANSFERS.acescct.dec(v));
  close(l1[0] / l1[1], l0[0] / l0[1], 1e-9, 'hue kept');
});

test('stack order matters and opacity mixes in the working space', () => {
  const s = resolveInputSpace('rec709');
  const a = { type: 'primary', ...P({ gain: [1, 1, 1, 1.3] }) };
  const b = { type: 'primary', ...P({ contrast: 1.5 }) };
  const v: V3 = [0.6, 0.5, 0.4];
  const ab = gradeCpu([a, b], s, v)!;
  const ba = gradeCpu([b, a], s, v)!;
  assert.ok(Math.abs(ab.out[0] - ba.out[0]) > 0.01, 'gain→contrast ≠ contrast→gain');
  close3(ab.out, odtCpu(primaryCpu(b as any, primaryCpu(a as any, idtCpu(s, v)))), 1e-12, 'composition');
  const half = gradeCpu([{ ...a, opacity: 0.5 }], s, v)!;
  const full = gradeCpu([a], s, v)!;
  close3(half.stages[0].working, idtCpu(s, v).map((x, i) => (x + full.stages[0].working[i]) / 2), 1e-12, 'opacity mix');
  assert.equal(gradeCpu([{ ...a, enabled: false }], s, v)!.stages.length, 0, 'disabled layer skipped');
  close3(fromDisplayCpu(odtCpu([0.3, 0.4, 0.5])), [0.3, 0.4, 0.5], 1e-12, 'display bridge');
});

test('hue convention = vectorscope angle (Rec.709 Cb/Cr); the table is ordered and the skin line is 123°', () => {
  close(chroma(1, 0, 0).hue, 102.9, 0.1, 'red');
  close(chroma(1, 1, 0).hue, 174.8, 0.1, 'yellow');
  close(chroma(0, 0, 1).hue, 354.8, 0.1, 'blue');
  const t = hueTable();
  assert.ok(t.length >= 8 && t.every((r, i) => i === 0 || r.hue >= t[i - 1].hue));
  const skin = t.find((r) => r.name.startsWith('skin'))!;
  assert.ok(Math.abs(skin.hue - SKIN_LINE) < 15, `skin ${skin.hue}`);
});

test('scopes: luma percentiles, clipping, band casts, hue peaks and skin tones of a known picture', async () => {
  const { computeScopes } = await import('../src/core/scopes.ts');
  const W = 100;
  const H = 10;
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      // left half mid gray, 30 % a skin tone, 20 % pure red (clipped red channel)
      const c = x < 50 ? [128, 128, 128] : x < 80 ? [224, 172, 144] : [255, 0, 0];
      px.set([...c, 255], (y * W + x) * 4);
    }
  const s = computeScopes(px, W, H).summary;
  close(s.luma.p25, 50.2, 0.3, 'gray luma');
  assert.equal(s.clipped.r, 20, 'red clipped on 20 %');
  assert.match(s.balance.shadows.cast, /^red /, 'the red bar is in the shadows band (Y′ 21 %)');
  assert.ok(s.skin.share >= 29 && s.skin.share <= 31, `skin share ${s.skin.share}`);
  assert.ok(Math.abs(s.skin.offset! - 3.3) < 1, `skin offset ${s.skin.offset}`);
  assert.ok(s.huePeaks.some((p) => Math.abs(p.hue - 105) <= 5), `peaks ${JSON.stringify(s.huePeaks)}`);
  const region = computeScopes(px, W, H, { region: [0, 0, 50, 10] }).summary;
  assert.equal(region.saturation.mean, 0);
  assert.equal(region.balance.midtones.cast, 'neutral');
});

test('grade schema: layers validate with defaults, unknown types/fields have did-you-mean, effect layers wrap GPU color effects', () => {
  assert.ok(reg().gradeLayers.has('primary') && reg().gradeLayers.has('effect'));
  const ok = check(base([{ id: 'v', type: 'video', src: 'video.mp4', start: 0, duration: 2, colorSpace: 'slog3-sgamut3cine', grade: [{ type: 'primary', gain: [1.02, 1, 0.98, 1] }, { type: 'effect', effect: 'look', look: 'warmFilm', amount: 0.3, opacity: 0.5 }] }]));
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.project!.gpu, true);
  const g = ok.project!.tracks[0].clips[0].props.grade;
  assert.deepEqual(g[0].lift, [0, 0, 0, 0], 'defaults filled in');
  assert.equal(g[1].look, 'warmFilm');
  const bad = check(base([{ type: 'color', color: '#333', start: 0, duration: 1, grade: [{ type: 'primery' }, { type: 'primary', gian: [1, 1, 1, 1] }, { type: 'effect', effect: 'bloom' }, { type: 'primary', gain: [1, 1, 1] }] }]));
  const m = bad.errors.map((e) => `${e.path}: ${e.message}`).join('\n');
  assert.match(m, /grade\[0\]\.type: unknown grade layer type "primery" \(did you mean "primary"\?\)/);
  assert.match(m, /grade\[1\]\.gian: unknown field "gian" \(did you mean "gain"\?\)/);
  assert.match(m, /grade\[2\]\.effect: "effect" must be a GPU color effect, got "bloom"/);
  assert.match(m, /grade\[3\]\.gain: .*\[R, G, B, master\]/);
  const cs = check(base([{ type: 'video', src: 'video.mp4', start: 0, duration: 1, colorSpace: 'slog3' }]));
  assert.match(cs.errors[0].message, /unknown color space "slog3".*did you mean "slog3-sgamut3"/);
  // keyframed wheels and adjustment layers with only a grade
  const kf = check(base([{ type: 'adjustment', start: 0, duration: 2, grade: [{ type: 'primary', gain: [{ t: 0, v: [1, 1, 1, 1] }, { t: 'end', v: [1, 1, 1, 1.2] }] }] }]));
  assert.deepEqual(kf.errors, []);
  assert.deepEqual(kf.project!.tracks[0].clips[0].props.grade[0].gain.kf.map((k: any) => k.t), [0, 2]);
  const none = check(base([{ id: 'adj', type: 'adjustment', start: 0, duration: 1 }]));
  assert.match(`${none.errors[0].path}: ${none.errors[0].message}`, /filters: required field is missing/);
  // projects without grades are untouched: no GPU
  assert.equal('gpu' in check(base([{ type: 'color', color: '#333', start: 0, duration: 1 }])).project!, false);
});
