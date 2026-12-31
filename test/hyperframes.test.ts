// Round 8C: hyperframes components -> HTML-clip presets (registry rules, analysis, conversion, the
// hyperframes driver). The documents here are small stand-ins written for these tests (no registry
// content is part of the repository).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { base, check, fakeHtml } from './helpers.ts';
import { scanHtmlDoc } from '../src/core/html-doc.ts';
import { allowedUrl, localItem, registryBase, registryUrl, type HfSource } from '../src/hyperframes/registry.ts';
import { analyzeItem, captionTranscript, categoryOf, convertItem, declaredVariables, timelineRecipe, varDecl } from '../src/hyperframes/convert.ts';
import { libraryRoot, listPresets, usePreset, writePreset } from '../src/hyperframes/preset.ts';
import { readToolConfig } from '../src/server/config.ts';
import { HF_SETUP } from '../src/plugins/html-drivers/hyperframes.ts';
import { TMP_DIR } from '../src/server/paths.ts';

const file = (p: string, s: string, type = 'hyperframes:composition') => {
  const bytes = Buffer.from(s);
  return { path: p, type, bytes, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), from: p };
};
const source = (name: string, html: string, extra: Partial<HfSource['item']> = {}, files: HfSource['files'] = []): HfSource => ({
  item: { name, type: 'hyperframes:block', title: name, description: 'test', files: [{ path: `${name}.html`, type: 'hyperframes:composition' }], ...extra },
  files: [file(`${name}.html`, html), ...files],
  skipped: [],
  origin: `test:${name}`,
});

const CAPTIONS = `<!doctype html>
<html><head>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link href="https://fonts.googleapis.com/css2?family=Poppins:wght@700&display=swap" rel="stylesheet" />
<script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>
<style>html, body { width: 1920px; height: 1080px; font-family: "Poppins", Arial, sans-serif; }</style>
</head><body>
<div id="cap" data-composition-id="cap" data-start="0" data-duration="6" data-width="1920" data-height="1080"><div id="stage"></div></div>
<script>
  var DURATION = 6;
  var TRANSCRIPT = [
    { text: "Hello", start: 0.0, end: 0.4 },
    { text: 'world.', start: 0.4, end: 0.9 }, // a comment
  ];
  window.__timelines = window.__timelines || {};
  var tl = gsap.timeline({ paused: true });
  TRANSCRIPT.forEach(function (w, i) { var e = document.createElement('span'); e.textContent = w.text; document.getElementById('stage').appendChild(e); tl.set(e, { opacity: 1 }, w.start); });
  window.__timelines["cap"] = tl;
</script>
</body></html>`;

const SNIPPET = `<!--
  Splitter - a text splitter.
  Add class="my-split" to a plain text element. Drive the timeline integration
  from a paused GSAP timeline so renders remain deterministic.
-->
<style data-composition-variables='[{ "id": "unit", "type": "enum", "label": "Unit", "default": "letter", "options": [{ "value": "letter" }, { "value": "word" }] }]'>
  .my-split-char { display: inline-block; opacity: 0; }
</style>
<script>
  document.querySelectorAll(".my-split").forEach(function (el) { var t = el.textContent; el.textContent = ""; Array.from(t).forEach(function (c) { var s = document.createElement("span"); s.className = "my-split-char"; s.textContent = c; el.appendChild(s); }); });
</script>
<!--
  Timeline integration:

  tl.to(".my-split-char", { opacity: 1, duration: 0.3, stagger: 0.05 }, startTime);
-->`;

test('registry rules: https only (plain http only on this machine), safe paths, only the registry host', () => {
  const was = process.env.AVE_HF_REGISTRY;
  try {
    delete process.env.AVE_HF_REGISTRY;
    assert.equal(registryBase(), 'https://raw.githubusercontent.com/heygen-com/hyperframes/main/registry');
    process.env.AVE_HF_REGISTRY = 'http://example.com/registry';
    assert.throws(() => registryBase(), /must be an https:\/\/ URL/);
    process.env.AVE_HF_REGISTRY = 'http://127.0.0.1:9999/registry/';
    assert.equal(registryBase(), 'http://127.0.0.1:9999/registry');
    process.env.AVE_HF_REGISTRY = 'https://user:pw@example.com/r';
    assert.throws(() => registryBase(), /credentials/);
  } finally {
    if (was === undefined) delete process.env.AVE_HF_REGISTRY;
    else process.env.AVE_HF_REGISTRY = was;
  }
  const b = 'https://raw.githubusercontent.com/heygen-com/hyperframes/main/registry';
  assert.equal(registryUrl(b, 'components', 'x', 'assets/a b.png'), `${b}/components/x/assets/a%20b.png`);
  assert.throws(() => registryUrl(b, 'components', '..', 'x'), /unsafe/);
  assert.ok(allowedUrl(`${b}/blocks/x/x.html`, b, false));
  assert.ok(!allowedUrl('https://raw.githubusercontent.com/someone-else/repo/main/x.html', b, false), 'same host, other path: refused');
  assert.ok(!allowedUrl('https://static.example.com/a.mp4', b, false), 'a CDN-hosted file: refused without --allow-asset-hosts');
  assert.ok(allowedUrl('https://static.example.com/a.mp4', b, true));
  assert.ok(!allowedUrl('http://static.example.com/a.mp4', b, true), 'never plain http elsewhere');
});

test('analysis: categories, and every unsupported feature refused with its reason', () => {
  assert.equal(categoryOf(['captions', 'karaoke']), 'caption');
  assert.equal(categoryOf(['transition', 'wipe']), 'transition');
  assert.equal(categoryOf(['data']), 'chart');
  assert.equal(categoryOf(['lower-third']), 'title');
  assert.equal(categoryOf([], 'aurora'), 'other');
  const no = (html: string, extra: Partial<HfSource['item']> = {}) => analyzeItem(source('x', html, extra)).reasons.join(' | ');
  assert.equal(analyzeItem(source('ok', CAPTIONS)).supported, true);
  assert.match(no('<canvas></canvas><script>c.getContext("webgl2")</script>'), /draws with WebGL/);
  assert.match(no('<script>navigator.gpu.requestAdapter()</script>'), /WebGPU/);
  assert.match(no('<div></div>', { tags: ['webgpu-shader'] }), /WebGPU/);
  assert.match(no('<script type="module">import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.170/build/three.module.js"</script>'), /three\.js .*\| it imports JavaScript modules from the internet/);
  assert.match(no('<script src="https://cdn.jsdelivr.net/npm/lottie-web/build/player/lottie.min.js"></script>'), /Lottie animation .*\| it loads lottie\.min\.js from cdn\.jsdelivr\.net/);
  assert.match(no('<video src="a.mp4"></video>'), /plays <video>\/<audio>: media inside an HTML clip is not driven by the clip time/);
  assert.match(no('<div data-composition-src="other.html"></div>'), /includes other composition files/);
  assert.match(no('<script>window.__hyperframes.pretext.prepare("x")</script>'), /hyperframes runtime's pretext/);
  const skipped = analyzeItem({ ...source('x', CAPTIONS), skipped: [{ path: 'assets/a.mp4', url: 'https://static.example.com/a.mp4', host: 'static.example.com' }] });
  assert.match(skipped.reasons.join(' '), /hosted outside the registry \(static\.example\.com\): run again with --allow-asset-hosts/);
});

test('conversion of a composition: runtime marker, notice, Google Fonts / GSAP CDN out, captions transcript var', () => {
  const src = source('cap', CAPTIONS, { tags: ['captions'] });
  const a = analyzeItem(src);
  const c = convertItem(src, a, { origin: 'test', license: 'Apache-2.0', fonts: { Poppins: 'fonts/p.ttf' } });
  assert.equal(a.kind, 'composition');
  assert.deepEqual(c.size, [1920, 1080]);
  assert.equal(c.duration, 6);
  assert.deepEqual(c.googleFonts, ['Poppins']);
  assert.equal(c.gsapFromCdn, '3.14.2');
  assert.ok(!/fonts\.googleapis|cdn\.jsdelivr\.net\/npm\/gsap@[^"]*"><\/script>/.test(c.html.replace(/<!--[\s\S]*?-->/g, '')), 'no remote fonts / GSAP left (only in comments)');
  const info = scanHtmlDoc(c.html);
  assert.equal(info.runtime, 'hyperframes');
  assert.deepEqual(info.problems, []);
  assert.deepEqual(info.refs.filter((r) => r.remote), []);
  assert.deepEqual(info.ownFamilies, ['Poppins'], 'the mapped font is declared with @font-face');
  assert.match(c.html, /Converted for ave from the hyperframes block "cap"[\s\S]*License: Apache-2\.0/);
  // captions: the words are a var; DURATION follows the clip
  const tr = info.vars.find((v) => v.name === 'transcript')!;
  assert.equal(tr.default, '0 0.4 Hello\n0.4 0.9 world.');
  assert.equal(tr.multiline, true);
  assert.match(c.html, /var TRANSCRIPT = window\.__aveTranscript\(\[/);
  assert.match(c.html, /var DURATION = \(window\.ave && window\.ave\.duration\) \|\| 6;/);
  assert.equal(captionTranscript('var TRANSCRIPT = [{ text: "a", start: 0, end: 1, extra: true }];'), null, 'anything but plain { text, start, end } is left alone');
});

test('conversion of a snippet: centered stage, its "Timeline integration" comment as the timeline, a text element when it has no markup', () => {
  assert.equal(timelineRecipe(SNIPPET), 'tl.to(".my-split-char", { opacity: 1, duration: 0.3, stagger: 0.05 }, startTime);', 'the header line, not the words in a sentence');
  const src = source('split', SNIPPET, { type: 'hyperframes:component' });
  const a = analyzeItem(src);
  assert.equal(a.kind, 'snippet');
  const c = convertItem(src, a, { origin: 'test', license: 'Apache-2.0' });
  assert.equal(c.size, null);
  assert.equal(c.duration, 4);
  const info = scanHtmlDoc(c.html);
  assert.deepEqual(info.vars.map((v) => v.name).sort(), ['startTime', 'text', 'textColor', 'unit']);
  assert.deepEqual(info.vars.find((v) => v.name === 'unit')!.options, ['letter', 'word']);
  assert.equal(info.vars.find((v) => v.name === 'startTime')!.animatable, false);
  assert.match(c.html, /<h1 class="ave-hf-host my-split" data-ave-text="text">split<\/h1>/);
  assert.match(c.html, /var startTime = Number\(window\.ave\.vars\.startTime\) \|\| 0;\n  tl\.to\("\.my-split-char"/);
  assert.match(c.html, /window\.__timelines\['ave-component'\] = tl;/);
  assert.deepEqual(declaredVariables(SNIPPET).map((v) => v.id), ['unit']);
});

test('mountable sub-compositions: the <template> is unwrapped (not the word in a comment), data-composition-duration, var() font fallbacks', () => {
  const html = `<!doctype html>
<!-- The runtime clones only <template> contents; #root fills the host box. -->
<html data-composition-id="z" data-composition-duration="3" data-composition-variables='[{ "id": "label", "type": "string", "default": "Before" }]'>
<head><title>Z</title></head>
<body><template><div id="root" data-composition-id="z" data-duration="3"><style>.s { font-family: var(--font, "Helvetica Neue", sans-serif); }</style><div class="s">x</div>
<script>window.__timelines = window.__timelines || {}; window.__timelines["z"] = gsap.timeline({ paused: true });</script></div></template></body></html>`;
  const src = source('z', html, { type: 'hyperframes:component' });
  const c = convertItem(src, analyzeItem(src), { origin: 'test', license: 'Apache-2.0' });
  assert.ok(!/<template>\s*<div id="root"/.test(c.html) && /<body><div id="root"/.test(c.html), 'the real <template> is gone');
  assert.match(c.html, /clones only <template> contents/, 'the comment is untouched');
  assert.equal(c.duration, 3);
  assert.deepEqual(Object.keys(c.vars), ['label']);
  assert.deepEqual(c.families, ['Helvetica Neue'], 'var(--font, "Helvetica Neue", sans-serif): the fallback family, no "sans-serif)"');
});

test('variables: hyperframes types as ave vars', () => {
  assert.deepEqual(varDecl({ id: 'a', type: 'string', label: 'Title', default: 'Hi' }), { type: 'text', default: 'Hi', label: 'Title' });
  assert.deepEqual(varDecl({ id: 'b', type: 'enum', default: '2', options: [{ value: '1' }, { value: '2' }] }), { type: 'text', default: '2', options: ['1', '2'] });
  assert.deepEqual(varDecl({ id: 'c', type: 'number', default: 6, min: 3, max: 12, step: 1 }), { type: 'number', default: 6, min: 3, max: 12, step: 1, animatable: false });
  assert.deepEqual(varDecl({ id: 'd', type: 'boolean', default: true }), { type: 'bool', default: true });
  assert.deepEqual(varDecl({ id: 'e', type: 'image', default: 'assets/a.jpg' }), { type: 'image', default: 'assets/a.jpg' });
  assert.equal(varDecl({ id: 'f', type: 'date' }), null);
});

test('text vars with options: declared, checked in the project, and shown as a choice', () => {
  const doc = `<meta name="ave-runtime" content="hyperframes"><script type="application/json" data-ave-vars>{ "unit": { "type": "text", "default": "letter", "options": ["letter", "word"], "label": "Unit" } }</script><div></div><script>gsap.timeline({ paused: true })</script>`;
  const info = scanHtmlDoc(doc);
  assert.equal(info.runtime, 'hyperframes');
  assert.deepEqual(info.vars[0].options, ['letter', 'word']);
  assert.equal(info.vars[0].label, 'Unit');
  assert.match(scanHtmlDoc('<script type="application/json" data-ave-vars>{ "u": { "type": "text", "default": "x", "options": ["a"] } }</script>').problems[0].message, /default "x" is not one of its options/);
  fakeHtml.set('hf.html', doc);
  const ok = check(base([{ id: 'h', type: 'html', src: 'hf.html', start: 0, duration: 2, vars: { unit: 'word' } }]));
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.project!.tracks[0].clips[0].props.driver, 'hyperframes', 'auto picks the hyperframes driver for a converted document (not gsap)');
  const bad = check(base([{ id: 'h', type: 'html', src: 'hf.html', start: 0, duration: 2, vars: { unit: 'glyph' } }]));
  assert.match(bad.errors.map((e) => e.message).join(' '), /var "unit" \(text, hf\.html:1\): must be one of "letter", "word", got "glyph"/);
  // plain GSAP documents (not hyperframes) are rejected since GSAP is removed in MIT build
  fakeHtml.set('g.html', '<div></div><script>gsap.timeline({ paused: true })</script>');
  assert.ok(check(base([{ id: 'h', type: 'html', src: 'g.html', start: 0, duration: 2 }])).errors.some((e) => /no GSAP driver is registered/.test(e.message)));
});

test('hyperframes driver setup: the runtime eases (hold, spring, wiggle, custom) and the variables API', () => {
  const registered: Record<string, any> = {};
  const gsap = { parseEase: (e: string) => (e === 'none' ? (t: number) => t : null), registerEase: (n: string, f: any) => (registered[n] = f) };
  const win: any = { gsap, ave: { vars: { title: 'Hi', n: 3 } } };
  const document = { querySelectorAll: () => [], baseURI: 'http://x/html/a/f/', createElement: () => ({ getContext: () => ({ font: '', measureText: (s: string) => ({ width: s.length * 10 }) }) }) };
  vm.runInNewContext(HF_SETUP, { window: win, document, URL, Math, Object, Array, Number, String, RegExp, isFinite });
  const ease = (s: string) => win.gsap.parseEase(s);
  assert.equal(ease('hold')(0.999), 0);
  assert.equal(ease('hold')(1), 1);
  const sp = ease('spring(0.5)');
  assert.equal(sp(0), 0);
  assert.equal(sp(1), 1);
  assert.ok(sp(0.3) > 1, 'a spring overshoots');
  assert.equal(registered.spring.config(0.5)(0.3), sp(0.3), 'tween eases go through registerEase(…).config');
  const w = ease('wiggle(3, easeOut)');
  assert.equal(w(0.5), 0.5 + 0.16 * 0.5 * Math.sin(2 * Math.PI * 3 * 0.5));
  assert.equal(ease('wiggle(2,uniform,0.3)')(0.25), 0.25 + 0.3 * Math.sin(2 * Math.PI * 2 * 0.25));
  const cu = ease('custom(M0,0 C 0.25,0.1 0.25,1 1,1)');
  assert.ok(Math.abs(cu(0.5) - 0.8024) < 0.002, `cubic-bezier(.25,.1,.25,1) at 0.5 = ${cu(0.5)}`);
  assert.equal(registered.custom.config('M0', '0 C 0.25', '0.1 0.25', '1 1', '1')(0.5), cu(0.5), 'GSAP splits the path at commas: put back together');
  assert.equal(ease('none')(0.3), 0.3, 'other names: GSAP');
  assert.equal(ease('wiggle(0, easeOut)'), null, 'invalid: GSAP decides');
  // (objects from the other realm: compared as JSON)
  const plain = (v: unknown) => JSON.parse(JSON.stringify(v));
  assert.deepEqual(plain(win.__hyperframes.getVariables()), { title: 'Hi', n: 3 });
  assert.equal(win.__hyperframes.assetUrl('assets/a.png'), 'http://x/html/a/f/assets/a.png');
  assert.deepEqual(plain(win.__hyperframes.fitTextFontSize('abcdefghij', { maxWidth: 80, baseFontSize: 50, minFontSize: 40 })), { fontSize: 40, fits: false });
  assert.deepEqual(plain(win.__hyperframes.fitTextFontSize('abc', { maxWidth: 80, baseFontSize: 50, minFontSize: 40 })), { fontSize: 50, fits: true });
  assert.deepEqual(plain(win.__timelines), {});
});

test('presets: folder layout, license files, listing, use in a project (library copy reused or renamed)', () => {
  const tmp = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'hf-preset-')));
  const was = process.env.AVE_LIBRARY_DIR;
  try {
    process.env.AVE_LIBRARY_DIR = path.join(tmp, 'lib');
    const src = source('cap', CAPTIONS, { tags: ['captions'], license: 'Apache-2.0 AND MIT' }, [file('assets/a.txt', 'x', 'hyperframes:asset'), file('LICENSE-assets.txt', 'MIT …', 'hyperframes:asset')]);
    const a = analyzeItem(src);
    const c = convertItem(src, a, { origin: 'test', license: 'Apache-2.0 AND MIT' });
    const { dir, meta } = writePreset(path.join(tmp, 'lib', 'components'), 'cap', src, a, c, {});
    for (const f of ['component.json', 'clip.html', 'cap.html', 'assets/a.txt', 'LICENSE.md', 'Apache-2.0.txt']) assert.ok(fs.existsSync(path.join(dir, f)), f);
    assert.equal(fs.readFileSync(path.join(dir, 'cap.html'), 'utf8'), CAPTIONS, 'the original stays unmodified');
    const lic = fs.readFileSync(path.join(dir, 'LICENSE.md'), 'utf8');
    assert.match(lic, /License: Apache-2\.0 AND MIT/);
    assert.match(lic, /`LICENSE-assets\.txt`/);
    assert.match(lic, /Modified file: `clip\.html`/);
    assert.equal(meta.category, 'caption');
    assert.throws(() => writePreset(path.join(tmp, 'lib', 'components'), 'cap', src, a, c, {}), /exists already .*--force/);
    // a project uses it: copied into its components/, the same files reused, other files renamed
    const proj = path.join(tmp, 'p', 'p.json');
    fs.mkdirSync(path.dirname(proj), { recursive: true });
    fs.writeFileSync(proj, '{}');
    assert.deepEqual(listPresets(proj).filter((x) => x.where !== 'builtin').map((x) => `${x.where}:${x.id}`), ['library:cap']);
    const u1 = usePreset(proj, 'cap', 'library');
    assert.deepEqual([u1.src, u1.copied], ['components/cap/clip.html', true]);
    assert.deepEqual([usePreset(proj, 'cap', 'library').src, usePreset(proj, 'cap', 'library').copied], ['components/cap/clip.html', false]);
    fs.writeFileSync(path.join(tmp, 'p', 'components', 'cap', 'clip.html'), 'changed in the project');
    const u3 = usePreset(proj, 'cap', 'library');
    assert.equal(u3.src, 'components/cap-2/clip.html');
    assert.deepEqual(listPresets(proj).filter((x) => x.where !== 'builtin').map((x) => `${x.where}:${x.id}`).sort(), ['library:cap', 'project:cap', 'project:cap-2']);
  } finally {
    if (was === undefined) delete process.env.AVE_LIBRARY_DIR;
    else process.env.AVE_LIBRARY_DIR = was;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('local sources: an .html file with the files it refers to; a folder with registry-item.json', () => {
  const tmp = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'hf-local-')));
  try {
    fs.mkdirSync(path.join(tmp, 'assets'));
    fs.writeFileSync(path.join(tmp, 'assets', 'logo.png'), 'png');
    fs.writeFileSync(path.join(tmp, 'card.html'), '<div data-composition-id="card"><img src="assets/logo.png"><img src="https://x.example/r.png"></div>');
    const s = localItem(path.join(tmp, 'card.html'));
    assert.equal(s.item.name, 'card');
    assert.equal(s.item.type, 'hyperframes:block');
    assert.deepEqual(s.files.map((f) => f.path), ['card.html', 'assets/logo.png']);
    fs.writeFileSync(path.join(tmp, 'registry-item.json'), JSON.stringify({ name: 'card', type: 'hyperframes:block', title: 'Card', description: 'd', files: [{ path: 'card.html', type: 'hyperframes:composition' }, { path: 'big.mp4', type: 'hyperframes:asset', url: 'https://cdn.example/big.mp4' }] }));
    const f = localItem(tmp);
    assert.deepEqual(f.files.map((x) => x.path), ['card.html']);
    assert.deepEqual(f.skipped, [{ path: 'big.mp4', url: 'https://cdn.example/big.mp4', host: 'cdn.example' }]);
    fs.writeFileSync(path.join(tmp, 'registry-item.json'), JSON.stringify({ name: 'card', type: 'hyperframes:block', files: [{ path: '../x.html', type: 'hyperframes:composition' }] }));
    assert.throws(() => localItem(tmp), /unsafe file path/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('library folder: AVE_LIBRARY_DIR, else "libraryDir" in ave.config.json (relative to the file), else library/', () => {
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'cfg-')));
  const cf = path.join(dir, 'ave.config.json');
  fs.writeFileSync(cf, '{ // machine-local\n "libraryDir": "my-lib", "colour": 1 }');
  const keep = { cfg: process.env.AVE_CONFIG, lib: process.env.AVE_LIBRARY_DIR };
  try {
    process.env.AVE_CONFIG = cf;
    delete process.env.AVE_LIBRARY_DIR;
    assert.equal(libraryRoot(), path.join(dir, 'my-lib'));
    assert.match(readToolConfig().problems.join(), /unknown setting "colour" \(known: lyricEngine, libraryDir, fonts, plugins\)/);
    process.env.AVE_LIBRARY_DIR = path.join(dir, 'env-lib');
    assert.equal(libraryRoot(), path.join(dir, 'env-lib'), 'the environment variable wins');
    fs.writeFileSync(cf, '{ "libraryDir": 3 }');
    delete process.env.AVE_LIBRARY_DIR;
    assert.match(readToolConfig().problems[0], /"libraryDir" must be a folder path/);
    assert.ok(libraryRoot().endsWith('library'), 'a wrong value: the default');
  } finally {
    for (const [k, v] of [['AVE_CONFIG', keep.cfg], ['AVE_LIBRARY_DIR', keep.lib]] as const) if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  }
});
