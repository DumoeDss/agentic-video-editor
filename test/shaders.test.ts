// Round 7A: GPU transitions/effects (schema, params, custom shader files, adjustment layers).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base, check, fakeShaders } from './helpers.ts';
import { reg } from '../src/core/hub.ts';
import { parseShaderFile, checkValue } from '../src/core/shader-source.ts';
import { autoUniforms, customUniforms } from '../src/render/gpu/uniforms.ts';
import { fragmentSource } from '../src/render/gpu/prelude.ts';
import { needsGpu } from '../src/server/browser.ts';
import { paramMeta } from '../src/core/param-meta.ts';
import { evalAnim } from '../src/core/anim.ts';

const two = (tin: unknown) =>
  base([
    { id: 'a', type: 'color', color: '#f00', start: 0, duration: 3 },
    { id: 'b', type: 'color', color: '#00f', start: 3, duration: 3, transitionIn: tin },
  ]);

test('custom shader files: params from annotated uniforms; built-in uniforms dropped (line count kept)', () => {
  const src = [
    'uniform float progress; // gl-transitions style re-declaration',
    'uniform float amount; // = 0.5 [0, 1] how strong',
    'uniform vec2 center; // = vec2(0.5, 0.5) the center',
    'uniform vec3 tint;   // = "#ffcc88"',
    'uniform bool flip;',
    'uniform sampler2D extra;',
    'vec4 transition(vec2 uv) { return mix(getFromColor(uv), getToColor(uv), progress * amount); }',
  ].join('\n');
  const info = parseShaderFile(src);
  assert.equal(info.entry, 'transition');
  assert.equal(info.source.split('\n').length, 7);
  assert.equal(info.source.split('\n')[0], '');
  assert.deepEqual(
    info.params.map((p) => [p.name, p.type, p.default, p.min, p.max, p.description, p.line]),
    [
      ['amount', 'float', 0.5, 0, 1, 'how strong', 2],
      ['center', 'vec2', [0.5, 0.5], undefined, undefined, 'the center', 3],
      ['tint', 'vec3', '#ffcc88', undefined, undefined, undefined, 4],
      ['flip', 'bool', undefined, undefined, undefined, undefined, 5],
    ],
  );
  assert.match(info.problems[0].message, /uniform "extra" has type sampler2D/);
  assert.equal(info.problems[0].line, 6);
  assert.equal(parseShaderFile('vec4 effect(vec2 uv) { return getBackdrop(uv); }').entry, 'effect');
  assert.equal(parseShaderFile('vec4 effect(vec2 uv) { return getBackdrop(uv); }').backdrop, true);
  assert.equal(parseShaderFile('// vec4 effect(vec2 uv)\nvoid f() {}').entry, null);
  assert.equal(checkValue(info.params[0], 2), '2 is outside [0, 1]');
  assert.match(checkValue(info.params[1], [1]) ?? '', /expected \[x, y\]/);
  assert.equal(checkValue(info.params[2], '#123'), null);
});

test('GPU transitions validate like the others: params with defaults, ranges and enums are checked', () => {
  const ok = check(two({ type: 'softWipe', duration: 1, angle: 45 }));
  assert.deepEqual(ok.errors, []);
  const t = ok.project!.tracks[0].clips[1].transitionIn!;
  assert.equal(t.params.angle, 45);
  assert.equal(t.params.softness, 160, 'default filled in');
  assert.equal(t.ease, 'easeInOutCubic');
  assert.equal(ok.project!.gpu, true);
  assert.equal(needsGpu(ok.project), true);
  const bad = check(two({ type: 'push', duration: 1, direction: 'sideways', blur: 9 }));
  const msgs = bad.errors.map((e) => `${e.path}: ${e.message}`).join('\n');
  assert.match(msgs, /transitionIn\.direction/);
  assert.match(msgs, /transitionIn\.blur.*(<=|2)/);
  const unknown = check(two({ type: 'softWpe', duration: 1 }));
  assert.match(unknown.errors[0].message, /unknown transition type "softWpe".*did you mean "softWipe"/);
  // a project without GPU features stays as it was: no "gpu" field, no WebGL browser
  const plain = check(two({ type: 'crossfade', duration: 1 }));
  assert.equal('gpu' in plain.project!, false);
  assert.equal(needsGpu(plain.project), false);
});

test('GPU transition params are keyframed in transition-local time ("end" = the end of the window)', () => {
  const r = check(two({ type: 'softWipe', duration: 1.2, angle: [{ t: 0, v: 0 }, { t: 'end', v: 90 }] }));
  assert.deepEqual(r.errors, []);
  const t = r.project!.tracks[0].clips[1].transitionIn!;
  assert.deepEqual((t.params.angle as any).kf.map((k: any) => k.t), [0, 1.2]);
  assert.equal(evalAnim(t.params.angle as any, 0.6), 45);
});

test('GPU effects on clips, groups and adjustment layers; the adjustment layer needs filters', () => {
  const r = check(
    base([
      { id: 'bg', type: 'color', color: '#335', start: 0, duration: 4, filters: [{ type: 'bloom', threshold: 0.5 }] },
      { id: 'g', type: 'group', start: 0, duration: 4, filters: [{ type: 'filmGrain' }], clips: [{ type: 'color', color: '#fff', size: [100, 100] }] },
      { id: 'adj', type: 'adjustment', start: 1, duration: 2, opacity: 0.5, filters: [{ type: 'look', look: 'noir' }, { type: 'blur', radius: 4 }] },
    ]),
  );
  assert.deepEqual(r.errors, []);
  assert.equal(r.project!.gpu, true);
  const adj = r.project!.tracks[0].clips[2];
  assert.equal(adj.props.filters[0].look, 'noir');
  assert.equal(adj.props.filters[0].amount, 0.6, 'restrained default');
  const missing = check(base([{ id: 'adj', type: 'adjustment', start: 0, duration: 1 }]));
  assert.match(`${missing.errors[0].path}: ${missing.errors[0].message}`, /filters: required field is missing/);
  assert.match(check(base([{ type: 'adjustment', start: 0, duration: 1, filters: [{ type: 'look', look: 'sepiaish' }] }])).errors[0].message, /tealOrange/);
});

test('custom shader files in the project: entry point, unknown params, types and ranges are errors at the param', () => {
  fakeShaders.set('fx/wave.glsl', 'uniform float amp; // = 10 [0, 50] px\nuniform vec3 tint; // = "#ffffff"\nvec4 transition(vec2 uv) { return getToColor(uv); }');
  fakeShaders.set('fx/tint.glsl', 'uniform float amount; // = 1 [0, 1]\nvec4 effect(vec2 uv) { return getColor(uv) * amount; }');
  const ok = check(two({ type: 'shader', src: 'fx/wave.glsl', duration: 1, params: { amp: [{ t: 0, v: 0 }, { t: 'end', v: 40 }], tint: '#ff0000' } }));
  assert.deepEqual(ok.errors, []);
  const tr = ok.project!.tracks[0].clips[1].transitionIn!;
  assert.equal(tr.params.asset, 'fxwaveglsl');
  assert.deepEqual(((tr.params.params as any).amp as any).kf.map((k: any) => k.t), [0, 1]);
  assert.equal(ok.project!.assets.fxwaveglsl.kind, 'shader');
  const bad = check(two({ type: 'shader', src: 'fx/wave.glsl', duration: 1, params: { ampp: 3, tint: [1, 2] } }));
  const m = bad.errors.map((e) => `${e.path}: ${e.message}`).join('\n');
  assert.match(m, /params\.ampp: "fx\/wave\.glsl" has no parameter "ampp" \(did you mean "amp"\?\); its parameters \(uniforms\): amp, tint/);
  assert.match(m, /params\.tint: tint \(uniform vec3 in "fx\/wave\.glsl" line 2\): expected \[x, y, z\]/);
  const range = check(two({ type: 'shader', src: 'fx/wave.glsl', duration: 1, params: { amp: 80 } }));
  assert.match(range.errors[0].message, /80 is outside \[0, 50\]/);
  // an effect file used as a transition (and the other way round)
  const wrong = check(two({ type: 'shader', src: 'fx/tint.glsl', duration: 1 }));
  assert.match(wrong.errors[0].message, /defines vec4 effect\(vec2 uv\); "transitionIn" needs a file that defines vec4 transition\(vec2 uv\)/);
  const fx = check(base([{ type: 'color', color: '#fff', start: 0, duration: 1, filters: [{ type: 'shader', src: 'fx/tint.glsl', params: { amount: 0.5 } }] }]));
  assert.deepEqual(fx.errors, []);
  assert.equal(fx.project!.gpu, true);
  const missing = check(base([{ type: 'color', color: '#fff', start: 0, duration: 1, filters: [{ type: 'shader', src: 'fx/missing.glsl' }] }]));
  assert.match(missing.errors[0].path, /filters\[0\]\.src/);
});

test('uniform values: enums by index, colors as straight RGBA, positions flipped to y-up', () => {
  const push = reg().transitions.get('push')!;
  assert.deepEqual(autoUniforms(push.params, { type: 'push', direction: 'up', blur: 0.5 }), { direction: 2, blur: 0.5 });
  const circle = reg().transitions.get('circleReveal')!;
  assert.deepEqual(autoUniforms(circle.params, { center: [0.25, 0.2], mode: 'close' }), { center: [0.25, 0.8], mode: 1 });
  const leak = reg().transitions.get('lightLeak')!;
  assert.deepEqual(autoUniforms(leak.params, { color: '#ff0000' }), { color: [1, 0, 0, 1] });
  const info = parseShaderFile('uniform vec3 tint; // = "#00ff00"\nuniform float a; // = 2\nvec4 effect(vec2 uv) { return getColor(uv); }');
  assert.deepEqual(customUniforms(info.params, {}), { tint: [0, 1, 0], a: 2 });
});

test('effects can be switched off ("enabled": false) and the motion trail asks for the earlier moments it draws', async () => {
  const r = check(base([{ id: 's', type: 'shape', size: [100, 100], start: 0, duration: 2, filters: [{ type: 'bloom', enabled: false }, { type: 'motionTrail', count: 3, interval: 0.1 }] }]));
  assert.deepEqual(r.errors, []);
  assert.equal(r.project!.tracks[0].clips[0].props.filters[0].enabled, false);
  assert.match(check(base([{ type: 'shape', size: [9, 9], start: 0, duration: 1, filters: [{ type: 'bloom', enabled: 'no' }] }])).errors[0].message, /boolean/);
  // a video with a trail needs its frames at local − k × interval (from any start: no history)
  const { frameNeeds } = await import('../src/core/timeline.ts');
  const v = check(base([{ id: 'v', type: 'video', src: 'video.mp4', start: 0, duration: 4, filters: [{ type: 'motionTrail', count: 3, interval: 0.1 }] }]));
  const needs = frameNeeds(v.project!, 30).filter((n) => n.kind === 'video').map((n) => +(n as any).time.toFixed(3));
  assert.deepEqual(needs.sort(), [0.7, 0.8, 0.9, 1].sort());
  const off = check(base([{ id: 'v', type: 'video', src: 'video.mp4', start: 0, duration: 4, filters: [{ type: 'motionTrail', enabled: false }] }]));
  assert.equal(frameNeeds(off.project!, 30).length, 1);
});

test('every GPU transition/effect has a description, a category, params with metadata, and GLSL with its entry point', () => {
  const ts = reg().transitions.list().filter((t) => t.gpu);
  const fs = reg().effects.list().filter((e) => e.gpu);
  assert.ok(ts.length >= 40 && fs.length >= 30, `${ts.length} transitions, ${fs.length} effects`);
  for (const t of ts) {
    assert.ok(t.category && t.description.length > 20, t.name);
    assert.equal(t.gpu!.passes.length, 1, t.name);
    assert.match(t.gpu!.passes[0].glsl, /vec4\s+transition\s*\(\s*vec2/, t.name);
    for (const [k, s] of Object.entries(t.params)) assert.ok(paramMeta(s), `${t.name}.${k} has no metadata`);
  }
  for (const e of fs) {
    assert.ok(e.category && e.description.length > 20, e.name);
    for (const p of e.gpu!.passes) assert.match(p.glsl, /vec4\s+effect\s*\(\s*vec2/, e.name);
    for (const [k, s] of Object.entries(e.params)) assert.ok(paramMeta(s), `${e.name}.${k} has no metadata`);
  }
  // the prelude reports author lines: line 1 of the shader is offset + 1 of the full source
  const src = fragmentSource('effect', 'vec4 effect(vec2 uv) { return getColor(uv); }');
  assert.equal(src.text.split('\n')[src.offset], 'vec4 effect(vec2 uv) { return getColor(uv); }');
});
