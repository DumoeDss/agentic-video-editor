// "crop" as fractions, as a source rectangle, as an aspect + center (+ zoom); the warnings when "fit"
// changes the window again; a crop pan counts as movement for motion blur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base, check } from './helpers.ts';
import { checkCrop, cropAt, cropMoves } from '../src/core/crop.ts';

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;
const kf = (...pairs: Array<[number, unknown]>) => ({ kf: pairs.map(([t, v]) => ({ t, v, ease: 'linear' })) });

test('crop forms: fractions, a source rectangle, an aspect with a center (kept inside) and a zoom', () => {
  // fractions, as before
  assert.deepEqual(cropAt({ left: 0.1, right: 0.2 }, 0, 1920, 1080, 500, 500), { l: 0.1, t: 0, r: 0.2, b: 0 });
  // [x, y, w, h] in source pixels
  const r = cropAt({ rect: [480, 108, 960, 540] }, 0, 1920, 1080, 960, 540);
  assert.ok(near(r.l, 0.25) && near(r.t, 0.1) && near(r.r, 0.25) && near(r.b, 0.4), JSON.stringify(r));
  // a 9:16 window of a 16:9 source: full height, 0.316 of the width, centered at x = 0.3
  const v = cropAt({ aspect: '9:16', center: [0.3, 0.5] }, 0, 1920, 1080, 1080, 1920);
  const ww = 1 - v.l - v.r;
  assert.ok(near(ww * 1920, 1080 * (9 / 16), 1e-6) && near(v.t, 0) && near(v.b, 0) && near(v.l + ww / 2, 0.3), JSON.stringify(v));
  // "box" (the default) = the clip box's aspect; a center too far left is kept inside the source
  const b = cropAt({ center: [0, 0.5] }, 0, 1920, 1080, 1000, 620);
  assert.ok(near(b.l, 0) && near(((1 - b.l - b.r) * 1920) / 1080, 1000 / 620, 1e-9), JSON.stringify(b));
  // zoom 2: half as wide and high, around the center
  const z = cropAt({ aspect: 'box', zoom: 2 }, 0, 1920, 1080, 1920, 1080);
  assert.ok(near(z.l, 0.25) && near(z.r, 0.25) && near(z.t, 0.25) && near(z.b, 0.25), JSON.stringify(z));
  // animated: a pan of the center moves the window; a still crop does not
  const pan = { aspect: 'box', center: kf([0, [0.3, 0.5]], [2, [0.7, 0.5]]) };
  assert.ok(cropMoves(pan, 0.9, 0.95, 1920, 1080, 1080, 1920));
  assert.ok(!cropMoves({ left: 0.2 }, 0.9, 0.95, 1920, 1080, 1080, 1920));
  assert.ok(cropMoves({ rect: kf([0, [0, 0, 600, 600]], [1, [400, 0, 600, 600]]) }, 0.4, 0.5, 1920, 1080, 600, 600));
});

test('crop checks: a window "cover" cuts again (or "fill" stretches), mixed forms, a rectangle past the source', () => {
  // the box's aspect: nothing to say
  assert.deepEqual(checkCrop({ aspect: 'box', center: [0.4, 0.5] }, 3, 1920, 1080, 1000, 620, undefined), []);
  assert.deepEqual(checkCrop({ rect: [0, 0, 1000, 620] }, 3, 1920, 1080, 1000, 620, 'cover'), []);
  // a square window in a 1000×620 box: cover cuts 38 % of its height
  const sq = checkCrop({ rect: [100, 50, 600, 600] }, 3, 1920, 1080, 1000, 620, undefined);
  assert.equal(sq.length, 1);
  assert.match(sq[0].message, /600×600 source px \(1\.00:1\) but the box is 1000×620 \(1\.61:1\): "fit": "cover" crops it again and cuts 38% of its height/);
  // small differences (a 6 % cut) are fine; contain shows bars, which is what it is for
  assert.deepEqual(checkCrop({ top: 0.1, bottom: 0.1 }, 3, 1080, 1920, 420, 560, 'cover'), []);
  assert.deepEqual(checkCrop({ rect: [100, 50, 600, 600] }, 3, 1920, 1080, 1000, 620, 'contain'), []);
  assert.match(checkCrop({ rect: [100, 50, 600, 600] }, 3, 1920, 1080, 1000, 620, 'fill')[0].message, /"fit": "fill" stretches it by 61%/);
  // animated: the worst moment is named
  const anim = checkCrop({ left: kf([0, 0], [3, 0.4]), right: 0.1 }, 6, 1280, 720, 240, 240, undefined);
  assert.match(anim[0].message, /1152×720 source px \(1\.60:1\) at 0s/);
  // mixed forms are errors; a rectangle past the source is a warning
  assert.equal(checkCrop({ rect: [0, 0, 10, 10], left: 0.1 }, 1, 100, 100, 10, 10, undefined)[0].severity, 'error');
  assert.equal(checkCrop({ aspect: '1:1', top: 0.1 }, 1, 100, 100, 10, 10, undefined)[0].severity, 'error');
  assert.match(checkCrop({ rect: [1500, 0, 600, 600] }, 1, 1920, 1080, 600, 600, undefined)[0].message, /runs past the source \(1920×1080\)/);
});

test('crop in a project: the schema takes the new forms, validate warns once per written clip (not per repeat copy)', () => {
  const ok = check(base([{ id: 'v', type: 'video', src: 'a.mp4', start: 0, duration: 2, size: [608, 1080], crop: { aspect: '9:16', center: [{ t: 0, v: [0.3, 0.5] }, { t: 'end', v: [0.7, 0.5] }] } }]));
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.warnings, []);
  const bad = check(base([{ id: 'v', type: 'video', src: 'a.mp4', start: 0, duration: 2, crop: { aspect: 'tall' } }]));
  assert.match(bad.errors.map((e) => e.message).join('\n'), /expected "box", "w:h" \(e\.g\. "9:16"\) or a number/);
  const rep = check(
    base([{ id: 't-{n}', type: 'video', src: 'a.mp4', start: 0, duration: 2, size: [500, 500], crop: { rect: [0, 0, 1280, 360] }, repeat: { count: 4, stagger: 0.1 } }]),
  );
  const w = rep.warnings.filter((x) => /crop window/.test(x.message));
  assert.equal(w.length, 1, JSON.stringify(rep.warnings));
  assert.equal(w[0].path, 'tracks[0].clips[0].crop');
});
