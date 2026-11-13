// A hyperframes registry item -> an ave HTML clip document (pure text work; no DOM, no network).
//
// What is checked first (analyzeItem): the features ave cannot run, each refused with the reason
// (Lottie, three.js, WebGL, WebGPU, <video>/<audio>, other CDN libraries, sub-composition files, the
// runtime's text layout and data bridges, files hosted outside the registry, remote resources).
//
// What the conversion does (convertItem):
//   - full compositions (a root with data-composition-id): kept as they are; Google Fonts links and the
//     GSAP CDN script are taken out (ave serves its own GSAP; fonts come from the project, from files
//     mapped at import, or the machine); a <template> wrapper is unwrapped
//   - snippets (markup + CSS + script, no timeline of their own): put on a stage that centers them;
//     their "Timeline integration" comment becomes the clip's timeline (starting at the var
//     "startTime"); a snippet without markup (a text splitter) gets a text element (vars "text",
//     "textColor")
//   - the item's variables (registry-item.json "variables" and data-composition-variables) become the
//     clip's vars (data-ave-vars): string -> text, enum -> text with options, color, number, boolean,
//     image; window.__hyperframes.getVariables() returns their values (see the hyperframes driver)
//   - captions written as a TRANSCRIPT array of { text, start, end } get the var "transcript" (one word
//     per line: "start end word"), and their DURATION follows the clip's length
//   - <meta name="ave-runtime" content="hyperframes"> selects the hyperframes driver; a comment at the
//     top names the source, its license and what was changed
import { googleFontFamilies, gsapCdnScript, isRemoteUrl, scanHtmlDoc } from '../core/html-doc.ts';
import type { HfFile, HfSource, HfVariable } from './registry.ts';

export type HfCategory = 'caption' | 'title' | 'transition' | 'chart' | 'other';

export interface HfAnalysis {
  supported: boolean;
  /** why it cannot be used (each a full sentence: "it … , because …") */
  reasons: string[];
  category: HfCategory;
  /** the item's HTML file that is converted */
  composition: HfFile;
  kind: 'composition' | 'snippet';
  notes: string[];
}

export interface HfVarDecl {
  type: 'text' | 'color' | 'number' | 'image' | 'bool';
  default: string | number | boolean;
  label?: string;
  description?: string;
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
  multiline?: boolean;
  animatable?: boolean;
}

export interface HfConverted {
  html: string;
  /** the composition's own size (null: it fills whatever box the clip has) */
  size: [number, number] | null;
  /** seconds */
  duration: number;
  vars: Record<string, HfVarDecl>;
  /** font families the document names (Google Fonts and CSS) that it does not declare itself */
  families: string[];
  /** fonts the document asked from Google Fonts */
  googleFonts: string[];
  gsapFromCdn?: string;
  notes: string[];
  /** the snippet's timeline recipe (from its comment), if any */
  recipe?: string;
}

const TEXTS = /\.(html?|js|mjs|css|json|svg)$/i;
const text = (f: HfFile) => f.bytes.toString('utf8');

/** The category shown in the library: from the item's tags and name. */
export function categoryOf(tags: string[] = [], name = ''): HfCategory {
  const t = new Set(tags.map((x) => x.toLowerCase()));
  const has = (...xs: string[]) => xs.some((x) => t.has(x));
  if (has('captions', 'caption-style', 'karaoke', 'subtitles', 'subtitle') || /caption|karaoke|subtitle/.test(name)) return 'caption';
  if (has('transition', 'wipe') || /transition|wipe/.test(name)) return 'transition';
  if (has('data', 'chart', 'graph', 'stats', 'bar-chart') || /chart|graph/.test(name)) return 'chart';
  if (has('title-card', 'typography', 'lower-third', 'text', 'headline', 'letters', 'kinetic-type', 'title') || /title|letters|text|headline|lower-third/.test(name)) return 'title';
  return 'other';
}

/** The HTML file to convert: the item's composition / snippet file. */
function compositionFile(src: HfSource): HfFile {
  const html = src.files.filter((f) => /\.html?$/i.test(f.path));
  const f = html.find((x) => x.type === 'hyperframes:composition') ?? html.find((x) => x.type === 'hyperframes:snippet') ?? html[0];
  if (!f) throw new Error(`the item "${src.item.name}" has no HTML file`);
  return f;
}

/** Is there a composition root (data-composition-id) in the document? */
const isComposition = (html: string) => /<[a-z][^>]*\sdata-composition-id\s*=/i.test(html.replace(/<!--[\s\S]*?-->/g, ''));

export function analyzeItem(src: HfSource): HfAnalysis {
  const item = src.item;
  const comp = compositionFile(src);
  const html = text(comp);
  const code = src.files.filter((f) => TEXTS.test(f.path)).map(text).join('\n');
  const live = code.replace(/<!--[\s\S]*?-->/g, '');
  const tags = (item.tags ?? []).map((t) => t.toLowerCase());
  const reasons: string[] = [];
  const notes: string[] = [];
  const no = (s: string) => reasons.push(s);
  if (/\bnavigator\.gpu\b/.test(live) || tags.some((t) => t.startsWith('webgpu')))
    no('it renders with WebGPU, which the render browser does not offer (and its pictures would depend on the GPU)');
  if (/getContext\(\s*["'`](?:webgl2?|experimental-webgl)["'`]/.test(live) || tags.includes('webgl'))
    no('it draws with WebGL into a <canvas>: HTML clips render without the GPU so that every machine gives the same pixels — a WebGL scene belongs in a module clip (docs/modules.md)');
  if (/\bTHREE\.|from\s+["']three["']|three(?:@[\d.]+)?\/(?:build|examples)|three\.module\.js/.test(live))
    no('it needs three.js (3D on WebGL) from a CDN: not available offline, and WebGL is not available to HTML clips — write it as a module clip (docs/modules.md)');
  if (/lottie|bodymovin|__hfLottie/i.test(live) || tags.includes('lottie'))
    no('it plays a Lottie animation (lottie-web from a CDN, on its own clock): ave has no Lottie driver');
  if (/<video\b|<audio\b|new\s+Audio\s*\(|createElement\(\s*["'](?:video|audio)["']/i.test(live))
    no('it plays <video>/<audio>: media inside an HTML clip is not driven by the clip time — put the video on its own track under the clip');
  if (/__hfAnime|\banime\s*\(/.test(live)) no('it animates with anime.js, which ave does not provide (only GSAP and CSS animations are driven by the clip time)');
  if (/\sdata-composition-src\s*=/.test(live)) no('it includes other composition files (data-composition-src): import those as separate components and place them as clips');
  const api = [...new Set([...live.matchAll(/__hyperframes\s*\.\s*(pretext|registerFrameSource|createFilmBridge|setRuntimeData|registerRuntimeDataHandler|clearRuntimeData)\b/g)].map((m) => m[1]))];
  if (api.length) no(`it uses the hyperframes runtime's ${api.join(', ')}, which ave does not provide`);
  if (/\bdrawElementImage\b|\slayoutsubtree\b/.test(live)) no("it uses Chrome's HTML-in-Canvas API (drawElementImage) inside the composition, which an HTML clip cannot nest");
  if (/\bimport\s*(?:[^'"]*from\s*)?["']https?:\/\//.test(live) || /\bimport\(\s*["']https?:\/\//.test(live)) no('it imports JavaScript modules from the internet: clips render offline');
  // remote <script src> other than GSAP
  for (const m of html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<script\b[^>]*\ssrc\s*=\s*["']([^"']+)["']/gi)) {
    const u = m[1];
    if (!isRemoteUrl(u) || gsapCdnScript(u)) continue;
    const file = u.split(/[?#]/)[0].split('/').pop();
    let host = u;
    try {
      host = new URL(u, 'https://x/').host;
    } catch {
      /* keep */
    }
    no(`it loads ${file} from ${host}: ave provides only GSAP, and clips render offline`);
  }
  if (src.skipped.length)
    no(`${src.skipped.length} of its files ${src.skipped.length === 1 ? 'is' : 'are'} hosted outside the registry (${[...new Set(src.skipped.map((s) => s.host))].join(', ')}): run again with --allow-asset-hosts to fetch them from there (${src.skipped.slice(0, 3).map((s) => s.path).join(', ')}${src.skipped.length > 3 ? ', …' : ''})`);
  if (item.registryDependencies?.length) notes.push(`it depends on ${item.registryDependencies.join(', ')}: import those too`);
  if (item.deprecated) notes.push(`the registry marks it deprecated: ${item.deprecated}`);
  const category = categoryOf(item.tags, item.name);
  if (category === 'other') notes.push('not a caption, title, overlay transition or chart: those kinds are the ones checked so far — look at it before using it');
  return { supported: reasons.length === 0, reasons, category, composition: comp, kind: isComposition(html) ? 'composition' : 'snippet', notes };
}

// ------------------------------------------------------------------ variables
const decodeAttr = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** data-composition-variables='[…]' declarations of a document. */
export function declaredVariables(html: string): HfVariable[] {
  const out: HfVariable[] = [];
  for (const m of html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/\sdata-composition-variables\s*=\s*(?:'([^']*)'|"([^"]*)")/g)) {
    try {
      const v = JSON.parse(decodeAttr(m[1] ?? m[2] ?? ''));
      if (Array.isArray(v)) out.push(...v.filter((x) => x && typeof x === 'object' && typeof x.id === 'string'));
    } catch {
      /* not JSON: the runtime ignores it too */
    }
  }
  return out;
}

/** A hyperframes variable as an ave var declaration (null: a type ave has no var for). */
export function varDecl(v: HfVariable): HfVarDecl | null {
  const label = typeof v.label === 'string' ? v.label : undefined;
  const description = [v.description, (v as any).unit ? `(${(v as any).unit})` : ''].filter(Boolean).join(' ') || undefined;
  const meta = { ...(label ? { label } : {}), ...(description ? { description } : {}) };
  switch (v.type) {
    case 'string': {
      const d = v.default === undefined || v.default === null ? '' : String(v.default);
      return { type: 'text', default: d, ...meta, ...((v.maxLength ?? 0) > 80 || d.includes('\n') ? { multiline: true } : {}) };
    }
    case 'enum': {
      const options = (v.options ?? []).map((o) => (typeof o === 'string' ? o : String(o?.value ?? ''))).filter((o) => o !== '');
      const d = v.default === undefined ? options[0] : String(v.default);
      if (!options.length || d === undefined) return null;
      return { type: 'text', default: options.includes(d) ? d : options[0], options, ...meta };
    }
    case 'color':
      return { type: 'color', default: typeof v.default === 'string' ? v.default : '#ffffff', ...meta };
    case 'number': {
      const d = typeof v.default === 'number' ? v.default : Number(v.default ?? v.min ?? 0);
      return {
        type: 'number',
        default: Number.isFinite(d) ? d : 0,
        ...(typeof v.min === 'number' ? { min: v.min } : {}),
        ...(typeof v.max === 'number' ? { max: v.max } : {}),
        ...(typeof v.step === 'number' ? { step: v.step } : {}),
        // read once by the composition's script: keyframes would not reach it
        animatable: false,
        ...meta,
      };
    }
    case 'boolean':
      return { type: 'bool', default: v.default === true, ...meta };
    case 'image':
      return { type: 'image', default: typeof v.default === 'string' ? v.default : '', ...meta };
    default:
      return null;
  }
}

// ------------------------------------------------------------------ captions
const NUM = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)`;
const STR = String.raw`"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'`;

/** The end of a JS array literal starting at `open` (index of "["), skipping strings and comments. */
function arrayEnd(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < s.length && s[i] !== c; i++) if (s[i] === '\\') i++;
    } else if (c === '/' && s[i + 1] === '/') i = s.indexOf('\n', i) < 0 ? s.length : s.indexOf('\n', i);
    else if (c === '/' && s[i + 1] === '*') i = s.indexOf('*/', i + 2) < 0 ? s.length : s.indexOf('*/', i + 2) + 1;
    else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) return i;
  }
  return -1;
}

const unquote = (q: string) => {
  try {
    return q.startsWith("'") ? JSON.parse(`"${q.slice(1, -1).replace(/\\'/g, "'").replace(/"/g, '\\"')}"`) : JSON.parse(q);
  } catch {
    return q.slice(1, -1);
  }
};

/**
 * Captions with a literal TRANSCRIPT = [{ text, start, end }, …]: the words become the var
 * "transcript" (one per line, "start end word"); the literal stays as the fallback.
 */
export function captionTranscript(html: string): { html: string; transcript: string } | null {
  const decl = /\b(?:var|let|const)\s+TRANSCRIPT\s*=\s*\[/.exec(html);
  if (!decl) return null;
  const open = decl.index + decl[0].length - 1;
  const close = arrayEnd(html, open);
  if (close < 0) return null;
  const body = html.slice(open + 1, close);
  const entry = new RegExp(String.raw`\{\s*(?:text|word)\s*:\s*(${STR})\s*,\s*start\s*:\s*(${NUM})\s*,\s*end\s*:\s*(${NUM})\s*,?\s*\}`, 'g');
  const words: Array<{ text: string; start: number; end: number }> = [];
  let rest = body;
  for (const m of body.matchAll(entry)) {
    words.push({ text: unquote(m[1]), start: Number(m[2]), end: Number(m[3]) });
    rest = rest.replace(m[0], '');
  }
  // only a plain list of { text, start, end } (commas, spaces, comments) is taken over
  if (!words.length || rest.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').replace(/[\s,]/g, '') !== '') return null;
  const fmt = (x: number) => String(Math.round(x * 1000) / 1000);
  const transcript = words.map((w) => `${fmt(w.start)} ${fmt(w.end)} ${w.text}`).join('\n');
  let out = `${html.slice(0, open)}window.__aveTranscript(${html.slice(open, close + 1)})${html.slice(close + 1)}`;
  // the captions run for as long as the clip
  out = out.replace(new RegExp(String.raw`\b(var|let|const)\s+DURATION\s*=\s*(${NUM})\s*;`), (_, k, n) => `${k} DURATION = (window.ave && window.ave.duration) || ${n};`);
  return { html: out, transcript };
}

const TRANSCRIPT_HELPER = String.raw`window.__aveTranscript = function (fallback) {
  var v = window.ave && window.ave.vars && window.ave.vars.transcript;
  if (typeof v !== 'string' || !v.trim()) return fallback;
  var out = [];
  v.split(/\r?\n/).forEach(function (line, i) {
    var m = /^\s*([0-9]*\.?[0-9]+)\s+([0-9]*\.?[0-9]+)\s+(.+?)\s*$/.exec(line);
    if (m) out.push({ text: m[3], start: +m[1], end: +m[2] });
    else if (line.trim()) window.ave.warn('transcript line ' + (i + 1) + ' is not "start end word": ' + line);
  });
  return out.length ? out : fallback;
};`;

// ------------------------------------------------------------------ conversion
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const comment = (s: string) => s.replace(/--/g, '- -');

/** Google Fonts links / imports and the GSAP CDN script(s): taken out, noted. */
function stripRemote(html: string, found: { fonts: string[]; gsap?: string }): string {
  let out = html.replace(/<link\b[^>]*>/gi, (tag) => {
    const href = /\shref\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ?? '';
    if (/fonts\.googleapis\.com\/css/i.test(href)) {
      found.fonts.push(...googleFontFamilies(href));
      return '';
    }
    if (/fonts\.(googleapis|gstatic)\.com/i.test(href) && /preconnect|dns-prefetch/i.test(tag)) return '';
    return tag;
  });
  out = out.replace(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?[^;]*;/g, (all, u) => {
    if (!/fonts\.googleapis\.com\/css/i.test(u)) return all;
    found.fonts.push(...googleFontFamilies(u));
    return '';
  });
  out = out.replace(/<script\b[^>]*\ssrc\s*=\s*["']([^"']+)["'][^>]*>\s*<\/script\s*>/gi, (all, u) => {
    const g = isRemoteUrl(u) ? gsapCdnScript(u) : null;
    if (!g) return all;
    if (g.name === 'gsap') found.gsap = g.version ?? 'unknown';
    return `<!-- ${comment(u)}: provided by ave -->`;
  });
  return out;
}

/** The "Timeline integration:" recipe in a snippet's comments. */
export function timelineRecipe(html: string): string | undefined {
  // a line that starts with "Timeline integration:" (not the words inside a sentence)
  for (const m of html.matchAll(/<!--([\s\S]*?)-->/g)) {
    const h = /^[ \t]*timeline integration[ \t]*:/im.exec(m[1]);
    if (!h) continue;
    const code = m[1].slice(h.index + h[0].length);
    const lines = code.split('\n');
    const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)![0].length));
    const out = lines.map((l) => l.slice(Number.isFinite(indent) ? indent : 0)).join('\n').trim();
    if (out) return out;
  }
  return undefined;
}

/** A snippet without markup of its own (a text splitter): the class it expects on its element. */
function hostClass(html: string): string | null {
  const markup = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<style\b[\s\S]*?<\/style\s*>/gi, '').replace(/<script\b[\s\S]*?<\/script\s*>/gi, '');
  if (/<[a-z]/i.test(markup)) return null;
  const c = /class\s*=\s*"([\w-]+)"/.exec(html) ?? /querySelectorAll\(\s*["']\.([\w-]+)["']\s*\)/.exec(html);
  return c ? c[1] : 'ave-hf-text';
}

export interface ConvertOptions {
  /** family -> font file (relative to the converted document) */
  fonts?: Record<string, string>;
  /** "registry item x (url)" or the local path: for the notice */
  origin: string;
  license: string;
}

export function convertItem(src: HfSource, a: HfAnalysis, opts: ConvertOptions): HfConverted {
  const item = src.item;
  const notes: string[] = [];
  const found: { fonts: string[]; gsap?: string } = { fonts: [] };
  let html = stripRemote(text(a.composition), found);
  const vars: Record<string, HfVarDecl> = {};
  for (const v of [...(item.variables ?? []), ...declaredVariables(html)]) {
    if (vars[v.id] || !/^[A-Za-z_][\w-]*$/.test(v.id)) continue;
    const d = varDecl(v);
    if (d) vars[v.id] = d;
    else notes.push(`variable "${v.id}" (${v.type}) has no ave equivalent: it keeps its default`);
  }
  const headExtra: string[] = [];
  const changes = ['Google Fonts links and the GSAP CDN script removed (ave provides GSAP; fonts come from local files)'];
  // captions
  const cap = captionTranscript(html);
  if (cap) {
    html = cap.html;
    vars.transcript ??= { type: 'text', default: cap.transcript, multiline: true, label: 'Transcript', description: 'one word per line: start end word (seconds, from the clip start)' };
    headExtra.push(`<script>\n${TRANSCRIPT_HELPER}\n</script>`);
    changes.push('the TRANSCRIPT words come from the var "transcript"; DURATION follows the clip length');
  }
  let size: [number, number] | null = item.dimensions ? [item.dimensions.width, item.dimensions.height] : null;
  let duration = typeof item.duration === 'number' && item.duration > 0 ? item.duration : 0;
  let recipe: string | undefined;
  if (a.kind === 'composition') {
    // a <template> wrapper (mountable sub-compositions, scene files): its content is the document
    // (tags inside comments do not count: the comments of these files talk about <template>)
    const blank = html.replace(/<!--[\s\S]*?-->/g, (c) => ' '.repeat(c.length));
    const open = /<template\b[^>]*>/i.exec(blank);
    const close = open ? /<\/template\s*>/i.exec(blank.slice(open.index)) : null;
    if (open && close) {
      const end = open.index + close.index;
      html = html.slice(0, open.index) + html.slice(open.index + open[0].length, end) + html.slice(end + close[0].length);
    }
    const roots = [...html.replace(/<!--[\s\S]*?-->/g, (c) => ' '.repeat(c.length)).matchAll(/<[a-z][^>]*\sdata-composition-id\s*=[^>]*>/gi)].map((m) => m[0]);
    const attr = (k: string) => {
      for (const r of roots) {
        const v = Number(new RegExp(`\\s${k}\\s*=\\s*["']?([\\d.]+)`).exec(r)?.[1]);
        if (v > 0) return v;
      }
      return NaN;
    };
    if (!size && attr('data-width') > 0 && attr('data-height') > 0) size = [attr('data-width'), attr('data-height')];
    if (!duration) duration = attr('data-duration') > 0 ? attr('data-duration') : attr('data-composition-duration') > 0 ? attr('data-composition-duration') : 0;
  } else {
    recipe = timelineRecipe(html);
    const cls = hostClass(html);
    const host = cls
      ? `<h1 class="ave-hf-host ${esc(cls)}" data-ave-text="text">${esc(item.title || item.name)}</h1>\n`
      : '';
    if (cls) {
      vars.text ??= { type: 'text', default: item.title || item.name, label: 'Text' };
      vars.textColor ??= { type: 'color', default: '#ffffff', label: 'Text color' };
    }
    const timeline = recipe
      ? `<script>
/* the component's "Timeline integration" (from its comment), as the clip's timeline */
(function () {
  var tl = gsap.timeline({ paused: true });
  var startTime = Number(window.ave.vars.startTime) || 0;
${recipe.split('\n').map((l) => `  ${l}`).join('\n')}
  window.__timelines['ave-component'] = tl;
})();
</script>\n`
      : '';
    if (recipe) vars.startTime ??= { type: 'number', default: 0.2, min: 0, step: 0.05, animatable: false, label: 'Start', description: 'when its animation starts (seconds from the clip start)' };
    else notes.push('the snippet has no "Timeline integration" recipe: it only moves if its own script animates it');
    html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; }
.ave-hf-stage { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; }
.ave-hf-host { margin: 0; font: 800 120px/1.1 system-ui, "Segoe UI", sans-serif; color: var(--textColor, #ffffff); text-align: center; }
</style>
</head>
<body>
<div class="ave-hf-stage" data-composition-id="ave-component">
${host}${html.trim()}
</div>
${timeline}</body>
</html>
`;
    changes.push(`put on a centered stage${recipe ? '; its "Timeline integration" comment is the timeline' : ''}${cls ? `; a text element (class ${cls}) holds the var "text"` : ''}`);
  }
  if (!duration) duration = 4;
  // font files mapped at import
  const faces = Object.entries(opts.fonts ?? {}).map(([fam, file]) => `@font-face { font-family: "${fam.replace(/"/g, '')}"; src: url("${file}"); font-weight: 100 900; font-display: block; }`);
  if (faces.length) {
    headExtra.unshift(`<style>\n${faces.join('\n')}\n</style>`);
    changes.push(`font files mapped: ${Object.keys(opts.fonts!).join(', ')}`);
  }
  const varsJson = JSON.stringify(vars, null, 1).replace(/<\//g, '<\\/');
  const notice = `<!--
  Converted for ave from the hyperframes ${item.type.replace('hyperframes:', '')} "${comment(item.name)}"${item.title && item.title !== item.name ? ` (${comment(item.title)})` : ''}
  Source: ${comment(opts.origin)}
  License: ${comment(opts.license)} — see LICENSE.md next to this file
  Changed by ave import: ${comment(changes.join('; '))}
-->`;
  const inject = `\n<meta name="ave-runtime" content="hyperframes">\n${notice}\n<script type="application/json" data-ave-vars>\n${varsJson}\n</script>\n${headExtra.join('\n')}\n`;
  const head = /<head\b[^>]*>/i.exec(html);
  if (head) html = html.slice(0, head.index + head[0].length) + inject + html.slice(head.index + head[0].length);
  else {
    const h = /<html\b[^>]*>/i.exec(html);
    html = h ? html.slice(0, h.index + h[0].length) + `<head>${inject}</head>` + html.slice(h.index + h[0].length) : `<!doctype html><html><head>${inject}</head><body>${html}</body></html>`;
  }
  const info = scanHtmlDoc(html);
  for (const p of info.problems) notes.push(`line ${p.line}: ${p.message}`);
  const families = [...new Set([...found.fonts, ...info.families])].filter((f) => !info.ownFamilies.some((o) => o.toLowerCase() === f.toLowerCase()));
  if (found.gsap) notes.push(`asks for GSAP ${found.gsap} from a CDN: ave's own GSAP is used`);
  return { html, size, duration, vars, families, googleFonts: [...new Set(found.fonts)], gsapFromCdn: found.gsap, notes, recipe };
}

/** Remote resources still in the converted document (each a refusal reason). */
export function remoteRefs(html: string): string[] {
  const info = scanHtmlDoc(html);
  return info.refs.filter((r) => r.remote).map((r) => `line ${r.line}: ${r.what} ${r.url}`);
}
