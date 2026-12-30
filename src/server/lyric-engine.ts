// Lyric motion clips ("type": "lyricMotion") are drawn by a text-motion engine that is NOT part of this
// tool: the user's local copy of JIZURA (MIT License, see THIRD_PARTY_NOTICES.md). This file
//   - finds that copy (AVE_LYRIC_ENGINE, "lyricEngine" in ave.config.json, or a "JIZURA" folder next
//     to the tool) and checks that it has the expected layout,
//   - turns its classic scripts (files that add members to a global `J`) into ONE factory function in a
//     generated module, so every clip gets its own isolated engine instance: `window`, `document`,
//     `Math` and the network/storage APIs the engine could reach are parameters the adapter supplies
//     (src/web/lyric-adapter.ts), nothing is patched on the page's globals,
//   - evaluates the same factory in Node (with a stub canvas) to read the engine's static data for
//     validation: style names, the font catalogue, the lyric parser and line timing.
// The engine's files are only read, never modified or copied into the repository.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { CACHE_DIR, TOOL_ROOT, cacheSubdir } from './paths.ts';
import { bundleModule, type ModuleBundle } from './modules.ts';
import { CONFIG_ENV, configFile, readToolConfig, type ToolConfig } from './config.ts';

export const ENGINE_ENV = 'AVE_LYRIC_ENGINE';
export const ENGINE_NAME = 'JIZURA';

// tool configuration (machine-local): src/server/config.ts
export { readToolConfig, configFile, type ToolConfig };

// ------------------------------------------------------------------ locating the engine
export interface Engine {
  /** the engine's repository root (the folder that holds src/) */
  root: string;
  srcDir: string;
  /** engine source files in build order (sorted, like the engine's own build), its editor UI left out */
  files: string[];
  /** contents of the engine's VERSION file */
  version: string;
  /** changes whenever an engine file changes */
  sig: string;
  /** how it was found, for messages */
  via: string;
}

/** bump when the generated module changes shape */
const GENERATOR = 4;

const REQUIRED = ['01_util.js', '02_fonts.js', '03_text.js', '08_planner.js', '09_render.js'];
/** the engine's own editor UI (not used: the clip renders frames, the editor is ave's) */
const UI_MARKER = /JIZURA\s+—\s+editor UI/;

function engineAt(dir: string): string | null {
  const cands = [path.join(dir, 'src'), dir];
  for (const c of cands) if (REQUIRED.every((f) => fs.existsSync(path.join(c, f)))) return c;
  return null;
}

export function howToPoint(): string {
  return (
    `set the environment variable ${ENGINE_ENV}=<folder>, or put "lyricEngine": "<folder>" into ${path.relative(process.cwd(), configFile()) || configFile()} ` +
    `(a JSON file in the tool folder; ${CONFIG_ENV} names another one). The folder is a local copy of ${ENGINE_NAME} (where it is published: THIRD_PARTY_NOTICES.md) and must contain src/${REQUIRED.join(', src/')}`
  );
}

const located = new Map<string, Engine>();

export function locateEngine(cfg: ToolConfig = readToolConfig()): { engine?: Engine; error?: string } {
  const tries: Array<[string, string]> = [];
  if (process.env[ENGINE_ENV]) tries.push([path.resolve(process.env[ENGINE_ENV]!), ENGINE_ENV]);
  else if (cfg.lyricEngine) tries.push([cfg.lyricEngine, `"lyricEngine" in ${cfg.file}`]);
  else {
    tries.push([path.join(TOOL_ROOT, 'vendor', 'jizura'), 'built-in vendor/jizura']);
    tries.push([path.resolve(TOOL_ROOT, '..', ENGINE_NAME), `legacy sibling "${ENGINE_NAME}" folder`]);
  }
  let dir = tries[0][0];
  let via = tries[0][1];
  let srcDir: string | null = null;
  for (const [candDir, candVia] of tries) {
    const found = fs.existsSync(candDir) ? engineAt(candDir) : null;
    if (found) {
      dir = candDir;
      via = candVia;
      srcDir = found;
      break;
    }
  }
  if (!srcDir) {
    const why = !fs.existsSync(dir) ? 'does not exist' : `does not have the expected files (src/${REQUIRED.join(', src/')})`;
    return {
      error:
        `lyric motion clips need the ${ENGINE_NAME} text-motion engine (bundled in vendor/jizura by default); ` +
        `${dir} (${via}) ${why}. To point elsewhere, ${howToPoint()}`,
    };
  }
  const names = fs
    .readdirSync(srcDir)
    .filter((f) => f.endsWith('.js'))
    .sort();
  const files: string[] = [];
  const sigParts: string[] = [TOOL_ROOT, `generator ${GENERATOR}`];
  for (const n of names) {
    const f = path.join(srcDir, n);
    const st = fs.statSync(f);
    sigParts.push(`${n}:${st.size}:${st.mtimeMs}`);
    if (/(^|_)ui\.js$/.test(n)) continue;
    files.push(f);
  }
  const root = path.basename(srcDir) === 'src' ? path.dirname(srcDir) : srcDir;
  let version = 'unknown';
  try {
    version = fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim() || 'unknown';
  } catch {
    /* no VERSION file */
  }
  const sig = crypto.createHash('sha1').update(sigParts.join('|') + '|' + version).digest('hex').slice(0, 12);
  const cached = located.get(sig);
  if (cached) return { engine: cached };
  // the editor UI may also be recognised by its header (file names can change between versions)
  const kept = files.filter((f) => !UI_MARKER.test(fs.readFileSync(f, 'utf8').slice(0, 400)));
  const engine: Engine = { root, srcDir, files: kept, version, sig, via };
  located.set(sig, engine);
  return { engine };
}

// ------------------------------------------------------------------ the factory module
/**
 * Names the engine code sees as parameters of the factory instead of the page's globals. The adapter
 * passes its own `window` (holding only J), `document` (canvases forced onto the CPU raster path, no
 * <head> to add font links to), `Math` (seeded random) and `console` (collected warnings); the network
 * and storage APIs are passed as undefined, so the engine cannot reach outside the page.
 */
export const FACTORY_PARAMS = ['window', 'document', 'Math', 'console', 'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'Worker', 'indexedDB', 'localStorage', 'sessionStorage', 'navigator', 'location', 'open'] as const;

function factorySource(e: Engine, mapDir?: string): { code: string; map: string } {
  // the engine's license travels with every copy of its code (the one condition of the MIT License)
  let license = `${ENGINE_NAME} is distributed under the MIT License (see THIRD_PARTY_NOTICES.md of ave)`;
  try {
    license = fs.readFileSync(path.join(e.root, 'LICENSE'), 'utf8').replace(/\r\n?/g, '\n').trim();
  } catch {
    /* no LICENSE file in this copy */
  }
  const head =
    `/*! ${ENGINE_NAME} ${e.version}\n${license.replace(/\*\//g, '* /')}\n*/\n` +
    `// GENERATED by ave (src/server/lyric-engine.ts) from the engine files in ${e.srcDir}; do not edit (regenerated when they change).\n` +
    `// The engine's classic scripts, unmodified and in their build order, inside one factory: every call makes a separate engine instance.\n` +
    `export function createEngine(${FACTORY_PARAMS.join(', ')}) {\n'use strict';\n`;
  const parts: string[] = [head];
  // line-only source map back to the engine's own files (errors then name e.g. 09_render.js:118)
  const sources: string[] = [];
  const lines: string[] = [];
  const headLines = head.split('\n').length - 1;
  for (let i = 0; i < headLines; i++) lines.push('');
  let prevSrc = 0;
  let prevLine = 0;
  e.files.forEach((f, si) => {
    const text = fs.readFileSync(f, 'utf8').replace(/\r\n?/g, '\n').replace(/@VERSION@/g, e.version);
    const body = text.endsWith('\n') ? text : text + '\n';
    parts.push(body);
    sources.push((mapDir ? path.relative(mapDir, f) : f).replace(/\\/g, '/'));
    const n = body.split('\n').length - 1;
    for (let l = 0; l < n; l++) {
      lines.push('A' + vlq(si - prevSrc) + vlq(l - prevLine) + 'A');
      prevSrc = si;
      prevLine = l;
    }
  });
  parts.push(`return window.J;\n}\n`);
  const map = JSON.stringify({ version: 3, sources, names: [], mappings: lines.join(';') });
  return { code: parts.join(''), map };
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function vlq(n: number): string {
  let v = n < 0 ? (-n << 1) | 1 : n << 1;
  let out = '';
  do {
    let d = v & 31;
    v >>>= 5;
    if (v) d |= 32;
    out += B64[d];
  } while (v);
  return out;
}

/** The adapter that runs inside the page (bundled together with the factory). */
export const ADAPTER = path.join(TOOL_ROOT, 'src', 'web', 'lyric-adapter.ts');

/**
 * Write the generated factory module and the clip module's entry into the cache (once per engine
 * version) and return the entry's path: it is bundled and served like a module clip's file.
 */
export function engineEntry(e: Engine): string {
  const dir = path.join(cacheSubdir('lyric-engine'), e.sig);
  const engineFile = path.join(dir, 'engine.js');
  if (!fs.existsSync(engineFile)) {
    fs.mkdirSync(dir, { recursive: true });
    const { code, map } = factorySource(e, dir);
    const tmp = `${engineFile}.${process.pid}.tmp`;
    fs.writeFileSync(path.join(dir, 'engine.js.map'), map);
    fs.writeFileSync(tmp, code + '//# sourceMappingURL=engine.js.map\n');
    fs.renameSync(tmp, engineFile);
    // keep the newest few generated versions (each ~15 MB with its bundle); the rest is rebuilt if needed
    try {
      const root = path.dirname(dir);
      const old = fs
        .readdirSync(root)
        .map((n) => ({ p: path.join(root, n), t: fs.statSync(path.join(root, n)).mtimeMs }))
        .sort((a, b) => b.t - a.t)
        .slice(4);
      for (const o of old) fs.rmSync(o.p, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  }
  const relativeAdapter = path.relative(dir, ADAPTER);
  const adapter = path.isAbsolute(relativeAdapter) || relativeAdapter.startsWith('.') ? relativeAdapter : './' + relativeAdapter;
  const want =
    `// GENERATED by ave: the lyric motion clip module = ave's adapter + the engine factory.\n` +
    `import { createEngine } from './engine.js';\n` +
    `import { lyricModule } from ${JSON.stringify(adapter.replace(/\\/g, '/'))};\n` +
    `const m = lyricModule(createEngine, ${JSON.stringify({ version: e.version, sig: e.sig })});\n` +
    `// host option (docs/modules.md): every 2D canvas on the CPU raster path, like the renderer's own\n` +
    `export const canvas2d = 'cpu';\n` +
    `export const init = (ctx) => m.init(ctx);\n` +
    `export const render = (ctx) => m.render(ctx);\n` +
    `export const dispose = (ctx) => m.dispose(ctx);\n` +
    `export const preview = (opts) => m.preview(opts);\n` +
    `export const partPreview = (opts) => m.partPreview(opts);\n` +
    `export const readability = (opts) => m.readability(opts);\n` +
    `export const fonts = (opts) => m.fonts(opts);\n`;
  // The entry is named by its content and written once (a temporary file renamed into place), never rewritten: every
  // ave process running at the same time — another version too (an editor left open from before an update, a daemon,
  // a second checkout sharing the cache) — bundles exactly the entry it generated. One shared "entry.js" rewritten by
  // whichever process loaded a project last let a page import a bundle made from another version's entry (without
  // the export the command calls: "(intermediate value).fonts is not a function"), or from a half-written file.
  const named = path.join(dir, `entry-${crypto.createHash('sha1').update(want).digest('hex').slice(0, 12)}.js`);
  if (!fs.existsSync(named)) {
    const tmp = `${named}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, want);
    try {
      fs.renameSync(tmp, named);
    } catch (e) {
      // another process renamed the same content into place first
      fs.rmSync(tmp, { force: true });
      if (!fs.existsSync(named)) throw e;
    }
  }
  return named;
}

/** Is this the entry of a lyric engine module (served through lyricBundle)? */
export function isLyricEntry(p: string): boolean {
  const root = path.join(CACHE_DIR, 'lyric-engine').toLowerCase();
  return /^entry(-[0-9a-f]+)?\.js$/.test(path.basename(p)) && path.resolve(p).toLowerCase().startsWith(root);
}

/**
 * The bundled clip module (engine + adapter, ~3.7 MB): built like any module clip, and like any module
 * clip kept in the disk cache (src/server/modules.ts), because esbuild needs ~1–1.5 s for it — every
 * `ave` command would pay that otherwise. Rebuilt when any input file changes.
 */
export async function lyricBundle(entry: string): Promise<ModuleBundle> {
  return bundleModule(path.resolve(entry));
}

// ------------------------------------------------------------------ the engine in Node (static data only)
/** A 2D context that measures roughly and draws nothing: enough for the engine's load-time code and its planner. */
function stubContext(canvas: any): any {
  const state: Record<string, unknown> = { font: '10px sans-serif', canvas };
  const img = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(0, w * h * 4)) });
  return new Proxy(state, {
    get(t, k: string) {
      if (k in t) return t[k];
      if (k === 'measureText')
        return (s: string) => {
          const px = parseFloat(/(\d+(?:\.\d+)?)px/.exec(String(t.font))?.[1] ?? '10');
          const w = [...String(s)].reduce((a, ch) => a + (/[　-鿿가-힯＀-￯]/.test(ch) ? 1 : 0.55), 0) * px;
          return { width: w, actualBoundingBoxAscent: px * 0.8, actualBoundingBoxDescent: px * 0.2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: w };
        };
      if (k === 'createImageData' || k === 'getImageData') return (...a: number[]) => img(a[k === 'getImageData' ? 2 : 0] | 0, a[k === 'getImageData' ? 3 : 1] | 0);
      if (k === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
      if (k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createConicGradient') return () => ({ addColorStop() {} });
      if (k === 'createPattern') return () => ({ setTransform() {} });
      if (k === 'isPointInPath' || k === 'isPointInStroke') return () => false;
      return () => {};
    },
    set(t, k: string, v) {
      t[k] = v;
      return true;
    },
  });
}

function stubCanvas(): any {
  const c: any = { width: 300, height: 150 };
  let ctx: any;
  c.getContext = () => (ctx ??= stubContext(c));
  return c;
}

export interface EngineMeta {
  version: string;
  /** style keys in the engine's order, with its own names and descriptions */
  styles: Array<{ key: string; name: string; desc: string }>;
  /** the live engine object (Node stub canvas): parser, timing, catalogues */
  J: any;
}

const metas = new Map<string, EngineMeta>();

const factories = new Map<string, (...a: any[]) => any>();

/** A new engine instance in Node (stub canvas): its own registries, caches and labels. */
export function newEngine(e: Engine): any {
  let factory = factories.get(e.sig);
  if (!factory) {
    const { code } = factorySource(e);
    const ctx = vm.createContext({});
    factory = vm.runInContext(`(function(){ ${code.replace(/^export function createEngine/m, 'return function createEngine')} })()`, ctx, { filename: path.join(e.srcDir, '(engine)') }) as (...a: any[]) => any;
    factories.set(e.sig, factory);
  }
  const doc = { createElement: (tag: string) => (tag === 'canvas' ? stubCanvas() : {}), fonts: undefined, head: undefined, documentElement: { lang: 'ja' } };
  const quiet = { log() {}, warn() {}, error() {}, info() {} };
  return factory({ J: undefined }, doc, Math, quiet);
}

/** The engine evaluated in Node (cached per engine version): static data and the pure parts. */
export function engineMeta(e: Engine): EngineMeta {
  const have = metas.get(e.sig);
  if (have) return have;
  const J = newEngine(e);
  const order: string[] = (J.STYLE_ORDER ?? Object.keys(J.STYLES ?? {})).filter((k: string) => J.STYLES?.[k]);
  const meta: EngineMeta = { version: e.version, styles: order.map((key) => ({ key, name: String(J.STYLES[key].name ?? key), desc: String(J.STYLES[key].desc ?? '') })), J };
  metas.set(e.sig, meta);
  return meta;
}
