// Build a zero-dependency browser ES module for the bundled JIZURA lyric-motion engine + AVE adapter:
//   node scripts/build-lyric-engine.mjs  ->  dist/lyric-engine.browser.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR_DIR = path.join(ROOT, 'vendor', 'jizura');
const SRC_DIR = path.join(VENDOR_DIR, 'src');
const OUT_DIR = path.join(ROOT, 'dist');
const OUT_FILE = path.join(OUT_DIR, 'lyric-engine.browser.mjs');
const TMP_DIR = path.join(ROOT, '.cache', 'build-lyric-engine');

const FACTORY_PARAMS = [
  'window', 'document', 'Math', 'console',
  'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource',
  'Worker', 'indexedDB', 'localStorage', 'sessionStorage',
  'navigator', 'location', 'open',
];

const UI_MARKER = /JIZURA\s+—\s+editor UI/;

if (!fs.existsSync(SRC_DIR)) {
  throw new Error(`Bundled JIZURA engine not found at ${SRC_DIR}`);
}

const version = fs.existsSync(path.join(VENDOR_DIR, 'VERSION'))
  ? fs.readFileSync(path.join(VENDOR_DIR, 'VERSION'), 'utf8').trim() || 'unknown'
  : 'unknown';

const jizuraLicense = fs.existsSync(path.join(VENDOR_DIR, 'LICENSE'))
  ? fs.readFileSync(path.join(VENDOR_DIR, 'LICENSE'), 'utf8').replace(/\r\n?/g, '\n').trim()
  : 'MIT License — Copyright (c) 2026 hakoniwa (https://github.com/852wa/JIZURA)';

const files = fs
  .readdirSync(SRC_DIR)
  .filter((f) => f.endsWith('.js') && !/(^|_)ui\.js$/.test(f))
  .sort()
  .map((f) => path.join(SRC_DIR, f))
  .filter((f) => !UI_MARKER.test(fs.readFileSync(f, 'utf8').slice(0, 400)));

if (files.length === 0) {
  throw new Error(`No JIZURA engine source files found in ${SRC_DIR}`);
}

const factoryParts = [
  `export function createEngine(${FACTORY_PARAMS.join(', ')}) {\n'use strict';\n`,
];
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8').replace(/\r\n?/g, '\n').replace(/@VERSION@/g, version);
  factoryParts.push(text.endsWith('\n') ? text : text + '\n');
}
factoryParts.push('return window.J;\n}\n');

const adapterRel = path.relative(TMP_DIR, path.join(ROOT, 'src', 'web', 'lyric-adapter.ts')).replace(/\\/g, '/');

const entryCode = `
import { createEngine } from './engine-factory.js';
import { lyricModule } from ${JSON.stringify(adapterRel)};

export const JIZURA_VERSION = ${JSON.stringify(version)};

function stubContext(canvas) {
  const state = { font: '10px sans-serif', canvas };
  const img = (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(0, w * h * 4)) });
  return new Proxy(state, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'measureText') {
        return (s) => {
          const px = parseFloat(/(\\d+(?:\\.\\d+)?)px/.exec(String(t.font))?.[1] ?? '10');
          const w = [...String(s)].reduce((a, ch) => a + (/[\\u3000-\\u9fff\\uac00-\\ud7af\\uff00-\\uffef]/.test(ch) ? 1 : 0.55), 0) * px;
          return { width: w, actualBoundingBoxAscent: px * 0.8, actualBoundingBoxDescent: px * 0.2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: w };
        };
      }
      if (k === 'createImageData' || k === 'getImageData') return (...a) => img(a[k === 'getImageData' ? 2 : 0] | 0, a[k === 'getImageData' ? 3 : 1] | 0);
      if (k === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
      if (k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createConicGradient') return () => ({ addColorStop() {} });
      if (k === 'createPattern') return () => ({ setTransform() {} });
      if (k === 'isPointInPath' || k === 'isPointInStroke') return () => false;
      return () => {};
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
  });
}

function stubCanvas() {
  const c = { width: 300, height: 150 };
  let ctx;
  c.getContext = () => (ctx ??= stubContext(c));
  return c;
}

let _metaJ = null;
function getMetaEngine() {
  if (_metaJ) return _metaJ;
  const doc = {
    createElement: (tag) => (tag === 'canvas' ? stubCanvas() : {}),
    fonts: undefined,
    head: undefined,
    documentElement: { lang: 'ja' },
  };
  const quiet = { log() {}, warn() {}, error() {}, info() {} };
  _metaJ = createEngine({ J: undefined }, doc, Math, quiet);
  return _metaJ;
}

export function listLyricStyles() {
  const J = getMetaEngine();
  const order = (J.STYLE_ORDER ?? Object.keys(J.STYLES ?? {})).filter((k) => J.STYLES?.[k]);
  return order.map((key) => ({
    key,
    name: String(J.STYLES[key].name ?? key),
    desc: String(J.STYLES[key].desc ?? ''),
  }));
}

export function parseLyricText(lrc) {
  const J = getMetaEngine();
  return J.parseLyrics(String(lrc ?? ''));
}

export function createLyricRenderer(opts = {}) {
  const width = Math.max(2, Number(opts.width) || 1920);
  const height = Math.max(2, Number(opts.height) || 1080);
  const fps = Math.max(1, Number(opts.fps) || 30);
  const lyrics = String(opts.lyrics ?? '');
  const project = {
    W: width,
    H: height,
    fps,
    ...(opts.style ? { style: opts.style } : {}),
    ...(opts.seed != null ? { seed: opts.seed } : {}),
    ...(opts.lang ? { lang: opts.lang } : {}),
    ...(opts.project ?? {}),
  };
  const params = {
    lyrics,
    project,
    transparent: opts.transparent ?? true,
    offset: Number(opts.offset) || 0,
    glyphRes: Math.max(32, Number(opts.glyphRes) || 512),
    ...(Array.isArray(opts.beats) && opts.beats.length ? { beats: opts.beats } : {}),
    ...(opts.patch ? { patch: opts.patch } : {}),
  };

  // Compute plan duration synchronously via meta engine so duration is immediately available
  const metaJ = getMetaEngine();
  const baseProj = metaJ.defaultProject();
  const mergedProj = { ...baseProj, ...project, lyrics };
  for (const k of ['fx', 'timing', 'colors']) {
    if (project[k]) mergedProj[k] = { ...baseProj[k], ...project[k] };
  }
  const metaPlan = metaJ.plan(mergedProj, params.beats?.length ? { beats: params.beats } : null);
  const lineEnds = (metaPlan.lines ?? []).map((l) => Number(l.end) || 0);
  const cutEnds = (metaPlan.cuts ?? []).map((c) => Number(c.end) || 0);
  const duration = Number(metaPlan.dur) || Math.max(0, ...lineEnds, ...cutEnds);

  const mod = lyricModule(createEngine, { version: JIZURA_VERSION, sig: 'bundled' });
  const state = { quiet: opts.quiet ?? false };
  const warn = typeof opts.onWarn === 'function' ? opts.onWarn : (m) => console.warn('[ave/lyric-engine]', m);
  let ready = null;
  let initialized = false;
  let disposed = false;

  const ensureInit = (w, h) => {
    if (initialized) return;
    initialized = true;
    ready = mod.init({ params, width: w, height: h, state, warn });
    ready.catch(() => {});
  };

  if (typeof document !== 'undefined') {
    ensureInit(width, height);
  }

  return {
    duration,
    styles: listLyricStyles(),
    get ready() {
      return ready ?? Promise.resolve(null);
    },
    renderFrame(ctx2d, timeSec) {
      if (disposed) throw new Error('LyricRenderer has been disposed');
      if (!ctx2d) throw new Error('renderFrame requires a CanvasRenderingContext2D');
      const w = ctx2d.canvas?.width || width;
      const h = ctx2d.canvas?.height || height;
      ensureInit(w, h);
      mod.render({
        time: Number(timeSec) || 0,
        width: w,
        height: h,
        getContext: () => ctx2d,
        state,
        warn,
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mod.dispose();
    },
  };
}
`;

const banner = `/*!
 * agentic-video-editor/lyric-engine (MIT License)
 * Maintained by agentic-video-editor (AVE).
 *
 * Includes unmodified JIZURA ${version} pure engine (https://github.com/852wa/JIZURA):
 * ${jizuraLicense.split('\n').join('\n * ')}
 */`;

fs.mkdirSync(TMP_DIR, { recursive: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

try {
  fs.writeFileSync(path.join(TMP_DIR, 'engine-factory.js'), factoryParts.join(''), 'utf8');
  fs.writeFileSync(path.join(TMP_DIR, 'entry.js'), entryCode, 'utf8');

  await esbuild.build({
    entryPoints: [path.join(TMP_DIR, 'entry.js')],
    outfile: OUT_FILE,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['es2022'],
    banner: { js: banner },
    legalComments: 'inline',
  });

  const stat = fs.statSync(OUT_FILE);
  console.log(`Built ${path.relative(ROOT, OUT_FILE)} (${(stat.size / 1024).toFixed(1)} KB, JIZURA ${version}, ${files.length} engine files)`);
} finally {
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
}
