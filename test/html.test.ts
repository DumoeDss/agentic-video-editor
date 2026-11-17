// Round 8: HTML clips (document scanning, validation, drivers) and the module infrastructure (8B).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base, check, fakeHtml } from './helpers.ts';
import { clipDocument, gsapCdnScript, scanHtmlDoc } from '../src/core/html-doc.ts';
import { reg } from '../src/core/hub.ts';
import { browserArgs, mergeFeatureFlags } from '../src/server/browser.ts';
import { vendorFile, vendorStatus, vendorVersion } from '../src/server/vendor.ts';
import { seekGsap } from '../src/plugins/html-drivers/gsap.ts';
import { sampleFrames } from '../src/cli/commands/check.ts';
import { hasSequentialClips } from '../src/cli/commands/render.ts';

const GSAP_DOC = `<!doctype html>
<html><head>
<script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;700&family=Noto+Sans+JP&display=swap">
<style>
  @font-face { font-family: 'Own Face'; src: url(fonts/own.woff2); }
  h1 { font-family: 'Poppins', "Own Face", sans-serif; background: url(img/bg.png); }
  .r { background: url("https://example.com/remote.png"); }
</style>
<script type="application/json" data-ave-vars>
{ "title": { "type": "text", "default": "Hello" },
  "accent": { "type": "color", "default": "#ff0000" },
  "value": { "type": "number", "default": 5, "min": 0, "max": 10 },
  "logo": { "type": "image", "default": "logo.png" } }
</script>
</head><body>
<h1 data-ave-text="title">x</h1>
<img src="img/a.png"><img src="https://cdn.example.org/b.png">
<script>
  const tl = gsap.timeline({ paused: true });
  tl.to('h1', { x: 100, repeatRefresh: true, duration: 1 });
  requestAnimationFrame(() => {});
</script>
</body></html>`;

test('scanHtmlDoc: vars, scripts with lines, CDN GSAP, remote refs, fonts, warnings', () => {
  const info = scanHtmlDoc(GSAP_DOC);
  assert.deepEqual(
    info.vars.map((v) => [v.name, v.type, v.default, v.animatable]),
    [
      ['title', 'text', 'Hello', false],
      ['accent', 'color', '#ff0000', false],
      ['value', 'number', 5, true],
      ['logo', 'image', 'logo.png', false],
    ],
  );
  assert.equal(info.vars[2].min, 0);
  assert.equal(info.provided.length, 1);
  assert.equal(info.provided[0].name, 'gsap');
  assert.equal(info.provided[0].version, '3.14.2');
  assert.ok(info.usesGsap);
  assert.equal(info.scripts.length, 1);
  assert.equal(info.scripts[0].line, 19, 'inline script: its line 1 is the line of the <script> tag');
  assert.deepEqual(info.fontLinks[0].families, ['Poppins', 'Noto Sans JP']);
  assert.deepEqual(info.families, ['Poppins'], 'own @font-face families are not "missing" families');
  assert.deepEqual(info.ownFamilies, ['Own Face']);
  const remote = info.refs.filter((r) => r.remote).map((r) => r.url);
  assert.deepEqual(remote.sort(), ['https://cdn.example.org/b.png', 'https://example.com/remote.png']);
  assert.ok(info.refs.some((r) => !r.remote && r.url === 'img/a.png' && r.what === '<img src>'));
  assert.ok(info.refs.some((r) => !r.remote && r.url === 'fonts/own.woff2'));
  const w = info.warnings.map((x) => `${x.line}: ${x.message.slice(0, 30)}`);
  assert.ok(w.some((x) => x.startsWith('21: repeatRefresh')), w.join(' | '));
  assert.ok(w.some((x) => x.startsWith('22: requestAnimationFrame')), w.join(' | '));
});

test('scanHtmlDoc: problems and refused plugins', () => {
  const info = scanHtmlDoc(`<script type="application/json" data-ave-vars>{ "a": { "type": "date" }, "b": { "type": "number", "default": "x" } }</script>
<iframe src="x.html"></iframe>
<script>ScrollTrigger.create({}); gsap.to('.a', {x: 1});</script>`);
  const p = info.problems.map((x) => x.message);
  assert.ok(p.some((m) => /var "a": unknown type "date"/.test(m)), p.join(' | '));
  assert.ok(p.some((m) => /var "b" \(number\): "default" must be a number/.test(m)), p.join(' | '));
  assert.ok(p.some((m) => /<iframe> is not supported/.test(m)), p.join(' | '));
  assert.ok(info.warnings.some((x) => /GSAP ScrollTrigger is not available/.test(x.message)));
  assert.deepEqual(info.gsapPlugins, []);
  assert.ok(scanHtmlDoc('<script type="application/json" data-ave-vars>{ nope</script>').problems[0].message.includes('not valid JSON'));
});

test('scanHtmlDoc: GSAP callbacks are found statically, with their line, the consequence and the replacement', () => {
  const info = scanHtmlDoc(`<span id="n"></span>
<script>
  const tl = ave.timeline(gsap.timeline({ paused: true }));
  tl.to(o, { v: 42, onUpdate: () => (n.textContent = o.v) }, 0.5);
  tl.call(() => n.classList.add('on'), [], 2);
  tl.call(show, [], 2);
  tl.set('#n', { textContent: 'Live' }, 2);
  tl.fromTo('#n', { textContent: 0 }, { textContent: 42, snap: { textContent: 1 } });
  tl.fromTo(ave.counter('#n', { decimals: 2 }), { value: 0 }, { value: 1.11 });
</script>`);
  const cb = info.warnings.filter((w) => /GSAP callback/.test(w.message));
  assert.deepEqual(cb.map((w) => w.line), [4], cb.map((w) => `${w.line}: ${w.message.slice(0, 40)}`).join(' | '));
  assert.match(cb[0].message, /\(the same on line 5\)$/, 'tl.set / snap / ave.counter are not callbacks; tl.call(name, …) is left to the run-time count');
  assert.match(cb[0].message, /stays at the LAST value it wrote — also on frames BEFORE its tween starts/);
  assert.match(cb[0].message, /tl\.set\(el, \{ textContent: "…" \}, t\)/);
  assert.match(cb[0].message, /snap: \{ textContent: 1 \}/);
  assert.match(cb[0].message, /ave\.counter/);
  assert.match(cb[0].message, /data-ave-counter/);
});

test('gsapCdnScript recognizes the usual CDNs', () => {
  assert.deepEqual(gsapCdnScript('https://cdn.jsdelivr.net/npm/gsap@3.12.5/dist/SplitText.min.js'), { name: 'SplitText', version: '3.12.5' });
  assert.deepEqual(gsapCdnScript('https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.2/gsap.min.js'), { name: 'gsap', version: '3.12.2' });
  assert.equal(gsapCdnScript('https://unpkg.com/lottie-web/build/player/lottie.min.js'), null);
});

test('clipDocument: injection first in <head>, scripts inert and numbered, provided CDN scripts and font links removed', () => {
  const info = scanHtmlDoc(GSAP_DOC);
  const doc = clipDocument(GSAP_DOC, info, '<!--INJECT-->');
  assert.ok(/<head><!--INJECT-->/.test(doc));
  assert.ok(!/<script[^>]*src="https:\/\/cdn\.jsdelivr/.test(doc), 'the CDN GSAP is not loaded (a comment notes it)');
  assert.ok(!doc.includes('fonts.googleapis.com'), 'the Google Fonts stylesheet is dropped');
  assert.ok(/<script type="text\/ave-script" data-ave-i="0">\n  const tl = gsap/.test(doc), doc);
  assert.ok(doc.includes('data-ave-vars'), 'the vars block stays (it is data)');
  const frag = clipDocument('<div>hi</div><script>x()</script>', scanHtmlDoc('<div>hi</div><script>x()</script>'), '<!--I-->');
  assert.equal(frag, '<!doctype html><html><head><!--I--></head><body><div>hi</div><script type="text/ave-script" data-ave-i="0">x()</script></body></html>');
  // allowRemote clips keep the font stylesheets of families they do not have
  const kept = clipDocument(GSAP_DOC, info, '', { keepFontLinks: () => true });
  assert.ok(kept.includes('fonts.googleapis.com'));
});

test('HTML clip validation: driver, vars, remote resources, font links, GSAP availability', () => {
  fakeHtml.set('t.html', GSAP_DOC);
  const ok = check(
    { ...base([{ id: 'h', type: 'html', src: 't.html', start: 0, duration: 2, allowRemote: true, vars: { title: 'Hi', value: [{ t: 0, v: 1 }, { t: 1, v: 9 }] } }]), fontMap: { Poppins: 'fonts/p.ttf', 'Noto Sans JP': 'fonts/n.ttf' } },
    { vendorVersion: () => '3.15.0' },
  );
  assert.deepEqual(ok.errors, []);
  const clip = ok.project!.tracks[0].clips[0];
  assert.equal(clip.props.driver, 'gsap', 'auto picks GSAP for a document that uses it');
  assert.ok(ok.project!.html);
  assert.ok(ok.project!.fonts.some((f) => f.family === 'Poppins'), 'fontMap entries become project fonts');
  assert.ok(ok.warnings.some((w) => /asks for gsap 3\.14\.2 from a CDN; the tool's own gsap 3\.15\.0 is used/.test(w.message)));
  assert.ok(ok.warnings.some((w) => /remote resource .* loaded because "allowRemote": true/.test(w.message)));
  assert.ok(ok.warnings.some((w) => /t\.html:21: repeatRefresh/.test(w.message)));

  const bad = check(base([{ id: 'h', type: 'html', src: 't.html', start: 0, duration: 2, vars: { titel: 'x', value: 11, accent: 'blurple', logo: 'missing.png' } }]));
  const msgs = bad.errors.map((e) => `${e.path}: ${e.message}`).join('\n');
  assert.match(msgs, /vars\.titel: t\.html declares no var "titel" \(did you mean "title"\?\)/);
  assert.match(msgs, /vars\.value: var "value" \(number, t\.html:\d+\): 11 is above its maximum 10/);
  assert.match(msgs, /vars\.accent: var "accent" \(color, t\.html:\d+\): invalid color "blurple"/);
  assert.match(msgs, /src: t\.html:\d+: <img src> https:\/\/cdn\.example\.org\/b\.png is a remote resource \(cdn\.example\.org\); HTML clips render offline/);
  assert.match(msgs, /src: t\.html:\d+: loads the font\(s\) "Poppins", "Noto Sans JP" from fonts\.googleapis\.com; clips render offline: .*"fontMap"/);

  const keyedText = check(base([{ id: 'h', type: 'html', src: 't.html', start: 0, duration: 2, allowRemote: true, vars: { accent: [{ t: 0, v: 1 }, { t: 1, v: 2 }] } }]));
  assert.ok(keyedText.errors.some((e) => /var "accent" is a color and cannot be animated/.test(e.message)));

  const off = check(base([{ id: 'h', type: 'html', src: 't.html', start: 0, duration: 2, allowRemote: true }]), { vendorStatus: (l) => (l === 'gsap' ? 'GSAP is turned off (AVE_GSAP=off)' : undefined) });
  assert.ok(off.errors.some((e) => /t\.html needs the "gsap" driver \(it uses gsap\), but GSAP is turned off \(AVE_GSAP=off\)/.test(e.message)), off.errors.map((e) => e.message).join('\n'));

  const unknown = check(base([{ id: 'h', type: 'html', src: 't.html', start: 0, duration: 2, allowRemote: true, driver: 'gasp' }]));
  assert.ok(unknown.errors.some((e) => /unknown HTML driver "gasp" \(did you mean "gsap"\?\)/.test(e.message)));

  const both = check(base([{ id: 'h', type: 'html', src: 't.html', html: '<p>x</p>', start: 0, duration: 2 }]));
  assert.ok(both.errors.some((e) => /give either "src" or "html", not both/.test(e.message)));
});

test('inline HTML clip: an asset of its own, CSS driver, project-wide browser features and network policy', () => {
  const r = check({
    ...base([{ id: 'badge', type: 'html', html: '<div class="b">LIVE</div>', css: '.b{animation:p 1s infinite}@keyframes p{to{opacity:.2}}', start: 0, duration: 2 }]),
    browser: { features: ['html-in-canvas'] },
    network: 'offline',
  });
  assert.deepEqual(r.errors, []);
  const c = r.project!.tracks[0].clips[0];
  const a = r.project!.assets[c.asset!];
  assert.equal(a.kind, 'html');
  assert.ok(a.html!.inline!.includes('<style>'));
  assert.equal(c.props.driver, 'css');
  assert.deepEqual(r.project!.browserFeatures, ['html-in-canvas']);
  assert.equal(r.project!.network, 'offline');
  const badFeature = check({ ...base([{ id: 'c', type: 'color', color: '#000', start: 0, duration: 1 }]), browser: { features: ['webgpu'] } });
  assert.ok(badFeature.errors.length > 0);
});

test('Chrome flags: features, offline, AVE_CHROME_ARGS — one merged flag per Chrome list switch', () => {
  assert.deepEqual(mergeFeatureFlags(['--a', '--enable-features=X', '--b', '--enable-features=Y,X', '--disable-features=Z']), ['--a', '--enable-features=X,Y', '--b', '--disable-features=Z']);
  const prev = process.env.AVE_CHROME_ARGS;
  process.env.AVE_CHROME_ARGS = '--disable-features=Foo "--lang=de DE"';
  try {
    const args = browserArgs(false, { features: ['html-in-canvas'], offline: true });
    assert.equal(args.filter((a) => a.startsWith('--disable-features=')).length, 1);
    assert.ok(args.includes('--disable-features=CalculateNativeWinOcclusion,Translate,Foo'), args.join(' '));
    assert.ok(args.includes('--enable-blink-features=CanvasDrawElement'));
    assert.ok(args.includes('--lang=de DE'));
    assert.ok(args.some((a) => a.startsWith('--host-resolver-rules=MAP * ~NOTFOUND')));
  } finally {
    if (prev === undefined) delete process.env.AVE_CHROME_ARGS;
    else process.env.AVE_CHROME_ARGS = prev;
  }
  // a project without features: exactly the flags of before
  assert.ok(!browserArgs(false).some((a) => /blink-features|host-resolver/.test(a)));
});

test('HTML-in-Canvas markup by what the browser has: <canvas content="drawable"> + a "drawable" child where the canvas has a "content" property (Chrome 157), else <canvas layoutsubtree>', async () => {
  const { markForHtmlInCanvas, markupLabel } = await import('../src/web/html-in-canvas.ts');
  const el = (win: any) => {
    const attrs: Record<string, string> = {};
    return { attrs, ownerDocument: { defaultView: win }, setAttribute: (k: string, v: string) => (attrs[k] = v) };
  };
  const newer = { HTMLCanvasElement: { prototype: { content: '' } } };
  let c = el(newer);
  let child = el(newer);
  assert.equal(markForHtmlInCanvas(c as any, child as any), 'content');
  assert.deepEqual([c.attrs, child.attrs], [{ content: 'drawable' }, { drawable: '' }]);
  const older = { HTMLCanvasElement: { prototype: {} } };
  c = el(older);
  child = el(older);
  assert.equal(markForHtmlInCanvas(c as any, child as any), 'layoutsubtree');
  assert.deepEqual([c.attrs, child.attrs], [{ layoutsubtree: '' }, {}]);
  assert.equal(markupLabel('content'), '<canvas content="drawable">');
});

test('GSAP can be switched off or be missing: clear status, nothing served', () => {
  assert.equal(vendorStatus('gsap'), undefined);
  assert.match(vendorVersion('gsap') ?? '', /^3\./);
  assert.ok(vendorFile('gsap', 'gsap.min.js'));
  assert.equal(vendorFile('gsap', '../package.json'), null);
  process.env.AVE_GSAP = 'off';
  try {
    assert.match(vendorStatus('gsap')!, /turned off \(AVE_GSAP=off\)/);
    assert.equal(vendorFile('gsap', 'gsap.min.js'), null);
  } finally {
    delete process.env.AVE_GSAP;
  }
  process.env.AVE_GSAP_DIR = 'E:/nonexistent-gsap-dir';
  try {
    assert.match(vendorStatus('gsap')!, /not installed/);
  } finally {
    delete process.env.AVE_GSAP_DIR;
  }
});

test('GSAP seek protocol: rewind without callbacks, then forward with them (t = 0 -> 1e-6)', () => {
  const calls: Array<[number, boolean]> = [];
  const tl = { totalTime: (t: number, suppress = false) => calls.push([t, suppress]) };
  seekGsap(tl, 1.5);
  seekGsap(tl, 0);
  seekGsap(tl, -1);
  assert.deepEqual(calls, [[0, true], [1.5, false], [0, true], [1e-6, false], [0, true]]);
  const d = reg().htmlDrivers;
  assert.deepEqual(d.names().sort(), ['css', 'custom', 'gsap', 'hyperframes']);
  assert.equal(d.get('gsap')!.vendor!.lib, 'gsap');
  // GSAP and the plugins the document uses — by class name or by property (drawSVG, morphSVG …)
  const files = d.get('gsap')!.vendor!.files(scanHtmlDoc('<script>gsap.to(".a", { drawSVG: "0%" }); SplitText.create(".t"); gsap.to(".b", { y: 9, ease: "bounce({strength: 0.6})" })</script>'));
  assert.equal(files[0], 'gsap.min.js');
  for (const f of ['DrawSVGPlugin.min.js', 'SplitText.min.js', 'CustomEase.min.js', 'CustomBounce.min.js']) assert.ok(files.includes(f), f);
  assert.ok(files.indexOf('CustomEase.min.js') < files.indexOf('CustomBounce.min.js'), 'CustomEase loads before the eases that need it');
  assert.ok(!files.some((f) => /ScrollTrigger|Draggable|MorphSVG|Physics/.test(f)), files.join(' '));
});

test('legacy library items name a non-legacy replacement', () => {
  for (const r of [reg().transitions, reg().effects] as const)
    for (const d of r.list() as Array<{ name: string; legacy?: string }>) {
      if (!d.legacy) continue;
      const repl = (r.get(d.legacy) as { legacy?: string } | undefined) ?? undefined;
      assert.ok(repl, `${d.name} -> ${d.legacy} exists`);
      assert.ok(!repl.legacy, `${d.legacy} is not legacy itself`);
    }
  const shown = reg().transitions.list().filter((d) => !d.legacy && !d.custom).length;
  assert.ok(shown >= 40, `${shown} transitions in the library`);
});

test('ave check samples the film and every code clip boundary; sequential clips are detected', () => {
  fakeHtml.set('s.html', '<p>static</p>');
  const r = check(base([{ id: 'h', type: 'html', src: 's.html', start: 2, duration: 1, sequential: true }, { id: 'c', type: 'color', color: '#000', start: 0, duration: 5 }]));
  assert.deepEqual(r.errors, []);
  const f = sampleFrames(r.project!, 4);
  for (const x of [0, 50, 99, 149, 60, 61, 75, 89]) assert.ok(f.includes(x), `${x} in ${f}`);
  assert.ok(hasSequentialClips(r.project!));
  const plain = check(base([{ id: 'c', type: 'color', color: '#000', start: 0, duration: 5 }]));
  assert.ok(!hasSequentialClips(plain.project!));
});

test('HTML clips: a font stack that nothing here provides is a warning (installed fonts, project fonts / fontMap, @font-face)', () => {
  const doc = `<style>
  @font-face { font-family: "Own Face"; src: url(own.woff2); }
  .a { font-family: "Brand Sans", sans-serif; }
  .b { font-family: "Helvetica Neue", Arial, sans-serif; }
  .c { font-family: system-ui, sans-serif; }
  .d { font-family: "Mapped One"; }
  .e { font-family: "Own Face", serif; }
  .f { font-family: "Brand Sans"; }
</style><p class="a">x</p>`;
  fakeHtml.set('fonts.html', doc);
  const info = scanHtmlDoc(doc);
  assert.deepEqual(info.fontStacks.map((s) => [s.families, s.line]), [[['Brand Sans'], 3], [['Helvetica Neue', 'Arial'], 4], [['Mapped One'], 6], [['Brand Sans'], 8]], 'stacks of the own @font-face families are left out');
  const installed = (f: string) => f.toLowerCase() === 'arial';
  const proj = { ...base([{ id: 'h', type: 'html', src: 'fonts.html', start: 0, duration: 1 }]), fontMap: { 'Mapped One': 'fonts/m.ttf' } };
  const r = check(proj, { fontInstalled: installed });
  assert.deepEqual(r.errors, []);
  const w = r.warnings.filter((x) => /not installed/.test(x.message));
  assert.equal(w.length, 1, JSON.stringify(r.warnings));
  assert.match(w[0].message, /fonts\.html: font "Brand Sans" \(line 3\) not installed on this machine and not in the project: drawn with a fallback font; .*"fontMap": \{"Brand Sans": "fonts\/…ttf"\}/);
  // the page (no installed-font lookup) does not check; with the family installed nothing is said
  assert.ok(!check(proj).warnings.some((x) => /not installed/.test(x.message)));
  assert.ok(!check(proj, { fontInstalled: () => true }).warnings.some((x) => /not installed/.test(x.message)));
});

test('module bundles: kept on disk for the next command until one of their input files changes', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { bundleModule, cachedBundle } = await import('../src/server/modules.ts');
  const { TMP_DIR } = await import('../src/server/paths.ts');
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'mod-')));
  const f = path.join(dir, 'm.mjs');
  fs.writeFileSync(path.join(dir, 'dep.mjs'), 'export const k = 1;');
  fs.writeFileSync(f, "import { k } from './dep.mjs';\nexport function render() { return k; }\n");
  const b = await bundleModule(f);
  assert.deepEqual(b.exports, ['render']);
  assert.equal(cachedBundle(f)?.version, b.version, 'on disk after the first build');
  fs.writeFileSync(path.join(dir, 'dep.mjs'), 'export const k = 22;');
  assert.equal(cachedBundle(f), null, 'an imported file changed: rebuilt');
  assert.notEqual((await bundleModule(f)).version, b.version);
});

test('module clips with "gpu": false draw on the CPU: no GPU needed, the render workers of a film without modules', async () => {
  const { markCpuModules } = await import('../src/server/project-loader.ts');
  const { hasGpuModules, needsGpu } = await import('../src/server/browser.ts');
  const clip = (id: string, src: string, extra = {}) => ({ id, type: 'module', src, start: 0, duration: 1, ...extra });
  const cpuOnly = check(base([clip('a', 'cpu.mjs', { gpu: false }), clip('b', 'cpu.mjs', { gpu: false })]));
  assert.deepEqual(cpuOnly.errors, []);
  markCpuModules(cpuOnly.project!);
  assert.ok(Object.values(cpuOnly.project!.assets).every((x) => x.kind !== 'module' || x.cpu));
  assert.ok(!hasGpuModules(cpuOnly.project!) && !needsGpu(cpuOnly.project!));
  // one clip of the same file without it: the file may use WebGL
  const mixed = check(base([clip('a', 'cpu.mjs', { gpu: false }), clip('b', 'cpu.mjs')]));
  markCpuModules(mixed.project!);
  assert.ok(hasGpuModules(mixed.project!) && needsGpu(mixed.project!));
  assert.ok(check(base([clip('a', 'cpu.mjs', { gpu: true })])).errors.length, '"gpu": true is not a choice (leave it out)');
});
