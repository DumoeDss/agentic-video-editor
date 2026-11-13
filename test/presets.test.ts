// Round 10B: the presets that come with ave — title components (HTML clips) and text animations.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { base, check, fakeHtml } from './helpers.ts';
import { scanHtmlDoc } from '../src/core/html-doc.ts';
import { TITLE_PRESETS, TITLES_DIR } from '../src/presets/titles.ts';
import { TEXT_ANIMATIONS } from '../src/presets/text-animations.ts';
import { builtinPresets } from '../src/hyperframes/preset.ts';

test('title components: one folder each, valid, no GSAP, no web fonts, no network, parameters declared', () => {
  assert.ok(TITLE_PRESETS.length >= 20, `${TITLE_PRESETS.length} title components`);
  assert.equal(new Set(TITLE_PRESETS.map((p) => p.id)).size, TITLE_PRESETS.length, 'ids are unique');
  for (const p of TITLE_PRESETS) {
    const file = path.join(TITLES_DIR, p.id, 'clip.html');
    assert.ok(fs.existsSync(file), file);
    const info = scanHtmlDoc(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(info.problems, [], `${p.id}: ${JSON.stringify(info.problems)}`);
    assert.deepEqual(info.warnings, [], `${p.id}: ${JSON.stringify(info.warnings)}`);
    assert.equal(info.usesGsap, false, `${p.id} must not need GSAP (it ships with the tool)`);
    assert.equal(info.hasSeekHook, true, `${p.id}: moves with ave.onSeek`);
    assert.deepEqual(info.refs.filter((r) => r.remote), [], `${p.id}: nothing from the network`);
    assert.deepEqual(info.families, [], `${p.id}: only generic font families (system-ui …): ${info.families}`);
    assert.deepEqual(info.fontLinks, []);
    const names = info.vars.map((v) => v.name);
    assert.ok(names.some((n) => /color/i.test(n)), `${p.id}: a color var`);
    assert.ok(info.vars.every((v) => v.label), `${p.id}: every var has a label for the inspector`);
    // one overall size for every component, and texts kept inside (ave.fit)
    const sc = info.vars.find((v) => v.name === 'scale');
    assert.ok(sc && sc.type === 'number' && (sc.default as number) >= 1 && (sc.default as number) <= 1.25 && sc.min === 0.5 && sc.max === 2, `${p.id}: a "scale" var 0.5–2, default 1–1.25`);
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /\* 10 \* S \+ 'px'/, `${p.id}: the root size follows "scale"`);
    assert.match(text, /A\.fit\('\[data-ave-text\]/, `${p.id}: keeps its texts inside (ave.fit)`);
    assert.ok(p.duration > 0 && p.description && p.title);
  }
  const listed = builtinPresets();
  assert.equal(listed.length, TITLE_PRESETS.length);
  assert.ok(listed.every((x) => x.where === 'builtin' && x.meta.driver === 'custom' && x.meta.vars.length));
});

test('title components validate as clips with their vars', () => {
  for (const p of TITLE_PRESETS) {
    fakeHtml.set(`${p.id}.html`, fs.readFileSync(path.join(TITLES_DIR, p.id, 'clip.html'), 'utf8'));
    const r = check(base([{ id: 'c', type: 'html', src: `${p.id}.html`, start: 0, duration: p.duration }]));
    assert.deepEqual(r.errors, [], `${p.id}: ${r.errors.map((e) => e.message).join(' | ')}`);
    assert.equal(r.project!.tracks[0].clips[0].props.driver, 'custom', `${p.id}: the custom driver (no GSAP)`);
  }
});

test('text animations: each one is valid on a text clip and writes only text-clip fields', () => {
  assert.ok(TEXT_ANIMATIONS.length >= 15);
  assert.equal(new Set(TEXT_ANIMATIONS.map((a) => a.id)).size, TEXT_ANIMATIONS.length);
  for (const a of TEXT_ANIMATIONS) {
    const r = check(base([{ id: 't', type: 'text', text: '文字 Text', start: 0, duration: 2.4, ...a.patch }]));
    assert.deepEqual(r.errors, [], `${a.id}: ${r.errors.map((e) => e.message).join(' | ')}`);
    const keys = Object.keys(a.patch);
    assert.ok(keys.every((k) => ['animIn', 'animOut', 'highlight', 'underline', 'strike'].includes(k)), `${a.id}: ${keys}`);
    assert.ok(a.category === 'in' ? keys.includes('animIn') : a.category === 'out' ? keys.includes('animOut') : !keys.some((k) => k.startsWith('anim')), a.id);
  }
});

