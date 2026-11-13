// HTML clips ("type": "html"): what an HTML document declares and references, found by scanning its
// text (no DOM, no file system: used by the loader for validation, by resolve for "vars" checks and
// by the page). Line numbers are 1-based lines of the scanned text.
//
// A document may declare parameters ("vars") in a JSON block:
//
//   <script type="application/json" data-ave-vars>
//   { "title":  { "type": "text",   "default": "Hello" },
//     "accent": { "type": "color",  "default": "#ff7ab6" },
//     "value":  { "type": "number", "default": 42, "min": 0, "max": 100 },
//     "logo":   { "type": "image",  "default": "logo.png" } }
//   </script>

export type HtmlVarType = 'text' | 'color' | 'number' | 'image' | 'bool';

export interface HtmlVarDecl {
  name: string;
  type: HtmlVarType;
  default: string | number | boolean;
  min?: number;
  max?: number;
  step?: number;
  description?: string;
  /** numbers: may be keyframed in the project (values reach the clip every frame) */
  animatable: boolean;
  /** text: edited in a multi-line box */
  multiline?: boolean;
  /** text: the only values allowed (a choice in the inspector) */
  options?: string[];
  /** a short name for the inspector */
  label?: string;
  line: number;
}

export interface HtmlScriptRef {
  /** order in the document (0-based, JSON blocks and non-JS types excluded) */
  index: number;
  /** line of the first code line (inline) or of the <script> tag (src) */
  line: number;
  /** local file (relative to the document) */
  src?: string;
  /** inline code */
  code?: string;
  module: boolean;
}

export interface HtmlResRef {
  url: string;
  line: number;
  /** what refers to it: "<img src>", "<link stylesheet>", "CSS url()", "@import" … */
  what: string;
  remote: boolean;
}

/** A library script from a CDN that the tool provides itself (it is replaced, never fetched). */
export interface HtmlProvidedScript {
  url: string;
  line: number;
  lib: 'gsap';
  /** "gsap" (core) or a plugin name ("SplitText") */
  name: string;
  version?: string;
}

export interface HtmlDocInfo {
  vars: HtmlVarDecl[];
  scripts: HtmlScriptRef[];
  refs: HtmlResRef[];
  provided: HtmlProvidedScript[];
  /** remote font stylesheets (Google Fonts …): the families they would load */
  fontLinks: Array<{ url: string; line: number; families: string[] }>;
  /** font families named in the document's CSS (generic families left out) */
  families: string[];
  /** families the document declares itself with @font-face */
  ownFamilies: string[];
  /** every font-family declaration: its named families (generic ones left out) and where it is */
  fontStacks: Array<{ families: string[]; line: number }>;
  usesGsap: boolean;
  /** GSAP plugins the document's code names (SplitText, DrawSVGPlugin …) */
  gsapPlugins: string[];
  /** the document registers a seek function (ave.onSeek / window.__seek) */
  hasSeekHook: boolean;
  /** CSS animations / transitions / Web Animations used */
  usesCssAnimation: boolean;
  warnings: Array<{ line: number; message: string }>;
  problems: Array<{ line: number; message: string }>;
  /** inline clips ("html" field): the document text itself */
  inline?: string;
  /** <meta name="ave-runtime" content="…">: the runtime the document was written for ("hyperframes": converted by ave import hyperframes) */
  runtime?: string;
}

/** GSAP plugins the tool can load into a clip (deterministic when driven by a paused timeline). */
export const GSAP_PLUGINS = [
  'CustomEase',
  'CustomBounce',
  'CustomWiggle',
  'EasePack',
  'DrawSVGPlugin',
  'MorphSVGPlugin',
  'MotionPathPlugin',
  'SplitText',
  'TextPlugin',
  'ScrambleTextPlugin',
  'Physics2DPlugin',
  'PhysicsPropsPlugin',
  'Flip',
  'CSSRulePlugin',
] as const;

/** Plugins used through a tween property or ease name rather than their class name (drawSVG: "0%"). */
const PLUGIN_PROPS: Record<string, RegExp> = {
  DrawSVGPlugin: /\bdrawSVG\b/,
  MorphSVGPlugin: /\bmorphSVG\b/,
  MotionPathPlugin: /\bmotionPath\b/,
  TextPlugin: /\btext\s*:\s*["'`{]/,
  ScrambleTextPlugin: /\bscrambleText\b/,
  Physics2DPlugin: /\bphysics2D\b/,
  PhysicsPropsPlugin: /\bphysicsProps\b/,
  CSSRulePlugin: /\bcssRule\b/,
  EasePack: /\b(SlowMo|RoughEase|ExpoScaleEase)\b|["'`](slow|rough|expoScale)\(/,
  CustomBounce: /["'`]bounce\(|\bCustomBounce\b/,
  CustomWiggle: /["'`]wiggle\(|\bCustomWiggle\b/,
};

/** GSAP plugins that make no sense (or cannot be deterministic) in a rendered video. */
const GSAP_REFUSED: Record<string, string> = {
  ScrollTrigger: 'it animates from the page scroll position; a rendered clip has no scrolling',
  ScrollSmoother: 'it animates from the page scroll position',
  ScrollToPlugin: 'it scrolls the page',
  Draggable: 'it reacts to the mouse',
  InertiaPlugin: 'it continues a mouse/touch movement',
  Observer: 'it reacts to user input',
  GSDevTools: 'it is an interactive debugging panel',
  MotionPathHelper: 'it is an interactive editor',
};

const GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'emoji',
  'math',
  'fangsong',
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
  '-apple-system',
  'blinkmacsystemfont',
]);

export const isRemoteUrl = (u: string) => /^(https?:)?\/\//i.test(u.trim());
const ignorableUrl = (u: string) => /^(data:|blob:|#|about:|javascript:)/i.test(u.trim()) || u.trim() === '';

function lineIndex(text: string): (offset: number) => number {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return (off) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= off) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

function parseAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([^\s"'=<>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
}

/** "Poppins", 'Noto Sans JP', serif -> [Poppins, Noto Sans JP] */
export function splitFamilies(v: string): string[] {
  return v
    // var(--font, "Helvetica Neue", sans-serif): the fallback families count, the var() itself not
    .replace(/var\(\s*--[\w-]+\s*,?/g, '')
    .replace(/\)/g, '')
    .split(',')
    .map((x) => x.trim().replace(/^["']|["']$/g, '').trim())
    .filter((x) => x && !GENERIC_FAMILIES.has(x.toLowerCase()) && !/^var\(/.test(x));
}

/** Families requested by a Google Fonts stylesheet URL (css and css2 APIs). */
export function googleFontFamilies(url: string): string[] {
  const q = url.split('?')[1] ?? '';
  const out: string[] = [];
  for (const part of q.split('&')) {
    const [k, v] = part.split('=');
    if (k !== 'family' || !v) continue;
    for (const f of decodeURIComponent(v.replace(/\+/g, ' ')).split('|')) out.push(f.split(':')[0].trim());
  }
  return out.filter(Boolean);
}

const isGoogleFonts = (u: string) => /fonts\.googleapis\.com\/css/i.test(u);

/** A GSAP file on a CDN (jsDelivr, unpkg, cdnjs …): its name and version. */
export function gsapCdnScript(url: string): { name: string; version?: string } | null {
  let m = /\/gsap(?:@([\w.-]+))?\/(?:dist\/)?([A-Za-z0-9]+?)(?:\.min)?\.js(?:[?#].*)?$/i.exec(url);
  if (m) return { name: m[2] === 'gsap' || m[2] === 'all' ? 'gsap' : m[2], version: m[1] };
  m = /\/gsap\/([\d.]+)\/([A-Za-z0-9]+?)(?:\.min)?\.js(?:[?#].*)?$/i.exec(url);
  if (m) return { name: m[2] === 'gsap' || m[2] === 'all' ? 'gsap' : m[2], version: m[1] };
  return null;
}

/**
 * What a GSAP callback does to a rendered clip, and what to write instead (static warning and the
 * driver's run-time warning; docs/html-clips.md "Deterministic recipes").
 */
export const CALLBACK_ADVICE =
  'what a callback writes into the page stays at the LAST value it wrote — also on frames BEFORE its tween starts ' +
  '(every frame the timeline is rewound without callbacks and played forward to the frame; the warm-up plays it to the end once, and going back does not undo a callback). ' +
  'Instead: a switch of text or state at a time -> tl.set(el, { textContent: "…" }, t); a number counting up -> ' +
  'tl.fromTo(el, { textContent: 0 }, { textContent: 42, snap: { textContent: 1 } }), or with decimals / thousands separators ' +
  'tl.fromTo(ave.counter(el, { decimals: 2 }), { value: 0 }, { value: 1.11 }), or <span data-ave-counter="42">; ' +
  'see docs/html-clips.md, "Deterministic recipes"';

/** Things in script code that the clip runtime cannot make deterministic (with the line they are on). */
export function scanScript(code: string, firstLine: number): Pick<HtmlDocInfo, 'warnings' | 'gsapPlugins' | 'usesGsap' | 'hasSeekHook' | 'usesCssAnimation'> {
  const warnings: HtmlDocInfo['warnings'] = [];
  const at = lineIndex(code);
  const rules: Array<[RegExp, string]> = [
    [/\brequestAnimationFrame\s*\(/g, 'requestAnimationFrame never fires in a rendered clip (time comes from the timeline): animate with a paused GSAP timeline, CSS animations or ave.onSeek(t => …)'],
    [/\bset(?:Timeout|Interval)\s*\(/g, 'setTimeout/setInterval run on the wall clock: whatever they change depends on how fast frames are rendered (fine for one-off setup, never for animation)'],
    [/\bDate\.now\s*\(|\bnew\s+Date\s*\(\s*\)|\bperformance\.now\s*\(/g, 'reads the clock: anything computed from it differs from frame to frame and between runs; use the clip time (ave.time / the timeline)'],
    [/\brepeatRefresh\b/g, 'repeatRefresh re-randomizes values on every repeat in rendering order: the picture depends on which frames were rendered before (not deterministic); remove it'],
    [/\bcrypto\.(?:getRandomValues|randomUUID)\s*\(/g, 'crypto randomness is not seeded: use Math.random() (seeded per clip) instead'],
    [/\bnew\s+(?:XMLHttpRequest|WebSocket|EventSource)\b/g, 'network APIs are not available to clips (they render offline)'],
    [/\b(?:onStart|onUpdate|onComplete|onRepeat|onReverseComplete)\s*:|\.call\s*\(\s*(?:\(|function\b|async\b|[A-Za-z_$][\w$]*\s*=>)/g, `GSAP callback (onStart / onUpdate / onComplete / call()): ${CALLBACK_ADVICE}`],
  ];
  // one warning per rule, on its first line, naming the other lines
  for (const [re, msg] of rules) {
    const lines: number[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(code))) {
      const line = firstLine + at(m.index) - 1;
      if (!lines.includes(line)) lines.push(line);
    }
    if (!lines.length) continue;
    const more = lines.slice(1);
    warnings.push({ line: lines[0], message: more.length ? `${msg} (the same on line${more.length > 1 ? 's' : ''} ${more.join(', ')})` : msg });
  }
  // remote fetches are errors (reported by the loader through refs); flag them here as warnings too
  const fetchRe = /\bfetch\s*\(\s*["'`]((?:https?:)?\/\/[^"'`]+)["'`]/g;
  let fm: RegExpExecArray | null;
  while ((fm = fetchRe.exec(code))) warnings.push({ line: firstLine + at(fm.index) - 1, message: `fetches a remote URL (${fm[1]}): clips render offline, put the file next to the HTML file` });
  const plugins = [...new Set([...GSAP_PLUGINS, ...Object.keys(GSAP_REFUSED)].filter((p) => new RegExp(`\\b${p}\\b`).test(code) || PLUGIN_PROPS[p]?.test(code)))];
  // eases built on CustomEase need it loaded first
  if ((plugins.includes('CustomBounce') || plugins.includes('CustomWiggle')) && !plugins.includes('CustomEase')) plugins.push('CustomEase');
  return {
    warnings,
    gsapPlugins: plugins,
    usesGsap: /\bgsap\s*[.(]|\b__timelines\b|\bgsap\.timeline\b/.test(code),
    hasSeekHook: /\bave\.onSeek\s*\(|\bwindow\.__seek\s*=|\b__seek\s*=/.test(code),
    usesCssAnimation: /\.animate\s*\(\s*[\[{]/.test(code),
  };
}

const VAR_TYPES: HtmlVarType[] = ['text', 'color', 'number', 'image', 'bool'];

function parseVars(json: string, line: number, problems: HtmlDocInfo['problems']): HtmlVarDecl[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (e) {
    problems.push({ line, message: `the data-ave-vars block is not valid JSON: ${(e as Error).message}` });
    return [];
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    problems.push({ line, message: 'the data-ave-vars block must be a JSON object: {"name": {"type": "text", "default": "…"}, …}' });
    return [];
  }
  const out: HtmlVarDecl[] = [];
  for (const [name, d] of Object.entries(raw as Record<string, any>)) {
    if (!/^[A-Za-z_][\w-]*$/.test(name)) {
      problems.push({ line, message: `var name "${name}": use letters, digits, "_" and "-" (it becomes the CSS custom property --${name})` });
      continue;
    }
    const decl = typeof d === 'object' && d ? d : { type: typeof d === 'number' ? 'number' : typeof d === 'boolean' ? 'bool' : 'text', default: d };
    const type = decl.type as HtmlVarType;
    if (!VAR_TYPES.includes(type)) {
      problems.push({ line, message: `var "${name}": unknown type ${JSON.stringify(decl.type)}; use one of ${VAR_TYPES.join(', ')}` });
      continue;
    }
    const want = type === 'number' ? 'number' : type === 'bool' ? 'boolean' : 'string';
    let def = decl.default;
    if (def === undefined) def = type === 'number' ? (decl.min ?? 0) : type === 'bool' ? false : '';
    if (typeof def !== want) {
      problems.push({ line, message: `var "${name}" (${type}): "default" must be a ${want}, got ${JSON.stringify(def)}` });
      continue;
    }
    let options: string[] | undefined;
    if (decl.options !== undefined) {
      if (type !== 'text' || !Array.isArray(decl.options) || !decl.options.length || !decl.options.every((o: unknown) => typeof o === 'string'))
        problems.push({ line, message: `var "${name}": "options" must be a non-empty list of strings, for a text var` });
      else if (!decl.options.includes(def)) problems.push({ line, message: `var "${name}": its default ${JSON.stringify(def)} is not one of its options (${decl.options.join(', ')})` });
      else options = decl.options;
    }
    if (type === 'number') {
      for (const k of ['min', 'max', 'step'] as const)
        if (decl[k] !== undefined && typeof decl[k] !== 'number') problems.push({ line, message: `var "${name}": "${k}" must be a number` });
      if (typeof decl.min === 'number' && typeof decl.max === 'number' && decl.min > decl.max) problems.push({ line, message: `var "${name}": min ${decl.min} > max ${decl.max}` });
    }
    out.push({
      name,
      type,
      default: def,
      ...(typeof decl.min === 'number' ? { min: decl.min } : {}),
      ...(typeof decl.max === 'number' ? { max: decl.max } : {}),
      ...(typeof decl.step === 'number' ? { step: decl.step } : {}),
      ...(typeof decl.description === 'string' ? { description: decl.description } : {}),
      ...(typeof decl.label === 'string' ? { label: decl.label } : {}),
      ...(options ? { options } : {}),
      animatable: type === 'number' && decl.animatable !== false,
      ...(type === 'text' && (decl.multiline || (typeof def === 'string' && def.includes('\n'))) ? { multiline: true } : {}),
      line,
    });
  }
  return out;
}

/** Scan an HTML clip document. */
export function scanHtmlDoc(text: string): HtmlDocInfo {
  const info: HtmlDocInfo = {
    vars: [],
    scripts: [],
    refs: [],
    provided: [],
    fontLinks: [],
    families: [],
    fontStacks: [],
    ownFamilies: [],
    usesGsap: false,
    gsapPlugins: [],
    hasSeekHook: false,
    usesCssAnimation: false,
    warnings: [],
    problems: [],
  };
  // comments become blanks (same length and line breaks) so nothing inside them counts
  const src = text.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
  const lineAt = lineIndex(src);
  const families = new Set<string>();
  const own = new Set<string>();
  const stacks: Array<{ families: string[]; line: number }> = [];
  const ref = (url: string, off: number, what: string) => {
    const u = url.trim();
    if (ignorableUrl(u)) return;
    info.refs.push({ url: u, line: lineAt(off), what, remote: isRemoteUrl(u) });
  };
  const scanCss = (css: string, base: number, where: string) => {
    let m: RegExpExecArray | null;
    const imp = /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?[^;]*;/g;
    while ((m = imp.exec(css))) {
      const u = m[1];
      if (isGoogleFonts(u)) info.fontLinks.push({ url: u, line: lineAt(base + m.index), families: googleFontFamilies(u) });
      else ref(u, base + m.index, `${where} @import`);
    }
    const noImports = css.replace(imp, (s) => ' '.repeat(s.length));
    const url = /url\(\s*(["']?)([^"')]*?)\1\s*\)/g;
    while ((m = url.exec(noImports))) ref(m[2], base + m.index, `${where} url()`);
    const fam = /font-family\s*:\s*([^;}{]+)/gi;
    while ((m = fam.exec(css))) {
      const list = splitFamilies(m[1]);
      for (const f of list) families.add(f);
      if (list.length) stacks.push({ families: list, line: lineAt(base + m.index) });
    }
    const face = /@font-face\s*{([^}]*)}/gi;
    while ((m = face.exec(css))) {
      const fm = /font-family\s*:\s*([^;]+)/i.exec(m[1]);
      if (fm) for (const f of splitFamilies(fm[1])) own.add(f);
    }
    if (/@keyframes\b|\banimation(?:-name)?\s*:/i.test(css)) info.usesCssAnimation = true;
  };

  // <script>
  let m: RegExpExecArray | null;
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let index = 0;
  while ((m = scriptRe.exec(src))) {
    const attrs = parseAttrs(m[1]);
    const type = (attrs.type ?? '').toLowerCase();
    const codeOff = m.index + m[0].indexOf('>') + 1;
    if ('data-ave-vars' in attrs) {
      // the JSON block: the original text (comments were blanked only outside of it… JSON has none)
      info.vars.push(...parseVars(text.slice(codeOff, codeOff + m[2].length), lineAt(codeOff), info.problems));
      continue;
    }
    const isModule = type === 'module';
    if (type && !isModule && !/^(text|application)\/(x-)?(java|ecma)script$/.test(type)) continue; // templates, JSON data …
    if (attrs.src !== undefined) {
      const u = attrs.src.trim();
      const cdn = isRemoteUrl(u) ? gsapCdnScript(u) : null;
      if (cdn) {
        info.provided.push({ url: u, line: lineAt(m.index), lib: 'gsap', name: cdn.name, ...(cdn.version ? { version: cdn.version } : {}) });
        info.usesGsap = true;
        if (cdn.name !== 'gsap') info.gsapPlugins.push(cdn.name);
        continue;
      }
      if (isRemoteUrl(u)) {
        ref(u, m.index, '<script src>');
        continue;
      }
      if (!ignorableUrl(u)) info.scripts.push({ index: index++, line: lineAt(m.index), src: u, module: isModule });
      continue;
    }
    // inline code: a line break right after <script> belongs to the tag line
    const first = lineAt(codeOff);
    const code = text.slice(codeOff, codeOff + m[2].length);
    info.scripts.push({ index: index++, line: first, code, module: isModule });
    const s = scanScript(code, first);
    info.warnings.push(...s.warnings);
    info.usesGsap ||= s.usesGsap;
    info.hasSeekHook ||= s.hasSeekHook;
    info.usesCssAnimation ||= s.usesCssAnimation;
    info.gsapPlugins.push(...s.gsapPlugins);
  }
  // <style>
  const styleRe = /<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi;
  while ((m = styleRe.exec(src))) scanCss(m[1], m.index + m[0].indexOf('>') + 1, '<style>');
  // style="…"
  const styleAttr = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  while ((m = styleAttr.exec(src))) scanCss(m[1] ?? m[2] ?? '', m.index, 'style attribute');
  // <meta name="ave-runtime" content="hyperframes">
  const metaRe = /<meta\b([^>]*)>/gi;
  while ((m = metaRe.exec(src))) {
    const a = parseAttrs(m[1]);
    if ((a.name ?? '').toLowerCase() === 'ave-runtime' && a.content) info.runtime = a.content.trim().toLowerCase();
  }
  // <link>
  const linkRe = /<link\b([^>]*)>/gi;
  while ((m = linkRe.exec(src))) {
    const a = parseAttrs(m[1]);
    const rel = (a.rel ?? '').toLowerCase();
    const href = (a.href ?? '').trim();
    if (!href || /\b(icon|preconnect|dns-prefetch|canonical|manifest)\b/.test(rel)) continue;
    if (isGoogleFonts(href)) info.fontLinks.push({ url: href, line: lineAt(m.index), families: googleFontFamilies(href) });
    else ref(href, m.index, `<link ${rel || 'href'}>`);
  }
  // elements with sources
  const tagRe = /<(img|source|video|audio|iframe|embed|object|image|use|track|input)\b([^>]*)>/gi;
  while ((m = tagRe.exec(src))) {
    const tag = m[1].toLowerCase();
    const a = parseAttrs(m[2]);
    for (const k of ['src', 'href', 'xlink:href', 'poster', 'data']) if (a[k] !== undefined && !(tag === 'use' && a[k].startsWith('#'))) ref(a[k].replace(/#.*$/, ''), m.index, `<${tag} ${k}>`);
    if (a.srcset) for (const part of a.srcset.split(',')) ref(part.trim().split(/\s+/)[0] ?? '', m.index, `<${tag} srcset>`);
    if (tag === 'video' || tag === 'audio')
      info.warnings.push({ line: lineAt(m.index), message: `<${tag}> is not driven by the clip time (it would play on the wall clock): use a ${tag} clip on a track below/above the HTML clip instead` });
    if (tag === 'iframe' || tag === 'embed' || tag === 'object') info.problems.push({ line: lineAt(m.index), message: `<${tag}> is not supported inside an HTML clip (it cannot be rasterized)` });
  }
  for (const p of new Set(info.gsapPlugins)) if (GSAP_REFUSED[p]) info.warnings.push({ line: 1, message: `GSAP ${p} is not available in clips: ${GSAP_REFUSED[p]}` });
  info.gsapPlugins = [...new Set(info.gsapPlugins)].filter((p) => !GSAP_REFUSED[p]);
  info.families = [...families].filter((f) => !own.has(f));
  info.ownFamilies = [...own];
  // (an @font-face rule's own family is not a stack to look for)
  info.fontStacks = stacks.filter((s) => !s.families.every((f) => own.has(f)));
  const names = new Set<string>();
  for (const v of info.vars) {
    if (names.has(v.name)) info.problems.push({ line: v.line, message: `var "${v.name}" is declared twice` });
    names.add(v.name);
  }
  return info;
}

/** Merge what a local script file contains into the document's info (the loader reads the files). */
export function addScriptFile(info: HtmlDocInfo, code: string): HtmlDocInfo['warnings'] {
  const s = scanScript(code, 1);
  info.usesGsap ||= s.usesGsap;
  info.hasSeekHook ||= s.hasSeekHook;
  info.usesCssAnimation ||= s.usesCssAnimation;
  info.gsapPlugins = [...new Set([...info.gsapPlugins, ...s.gsapPlugins.filter((p) => !GSAP_REFUSED[p])])];
  return s.warnings;
}

/** Build the document of an inline clip from its "html" / "css" / "js" fields. */
export function inlineDocument(html: string, css?: string, js?: string): string {
  const style = css ? `<style>\n${css}\n</style>\n` : '';
  const script = js ? `<script>\n${js}\n</script>\n` : '';
  if (!/<html[\s>]|<body[\s>]|<!doctype/i.test(html)) return `${style}${html}\n${script}`;
  let out = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${style}</head>`) : style + html;
  out = /<\/body>/i.test(out) ? out.replace(/<\/body>/i, `${script}</body>`) : out + script;
  return out;
}

/**
 * The document as an HTML clip's iframe loads it: `inject` goes first into <head>; the document's
 * scripts become inert (<script type="text/ave-script" data-ave-i="N" …>, run by the page later, after
 * fonts are loaded, in order); CDN scripts the tool provides and font stylesheets it replaces are
 * removed (`keepRemoteFonts`: an allowRemote clip keeps the stylesheets of families it does not have).
 */
export function clipDocument(text: string, info: HtmlDocInfo, inject: string, opts: { keepFontLinks?: (url: string) => boolean } = {}): string {
  const blank = text.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
  const edits: Array<[number, number, string]> = [];
  let m: RegExpExecArray | null;
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let index = 0;
  const provided = new Set(info.provided.map((p) => p.url));
  while ((m = scriptRe.exec(blank))) {
    const attrs = parseAttrs(m[1]);
    const type = (attrs.type ?? '').toLowerCase();
    if ('data-ave-vars' in attrs) continue;
    const isModule = type === 'module';
    if (type && !isModule && !/^(text|application)\/(x-)?(java|ecma)script$/.test(type)) continue;
    const start = m.index;
    const end = m.index + m[0].length;
    if (attrs.src !== undefined) {
      const u = attrs.src.trim();
      if (provided.has(u)) {
        edits.push([start, end, `<!-- ${u.replace(/--/g, '- -')}: provided by the tool -->`]);
        continue;
      }
      if (isRemoteUrl(u) || ignorableUrl(u)) continue; // remote: refused by validation (or allowed): left as is
      edits.push([start, end, `<script type="text/ave-script" data-ave-i="${index++}" data-ave-src="${u.replace(/"/g, '&quot;')}"${isModule ? ' data-ave-module' : ''}></script>`]);
      continue;
    }
    const codeStart = m.index + m[0].indexOf('>') + 1;
    const code = text.slice(codeStart, codeStart + m[2].length);
    edits.push([start, end, `<script type="text/ave-script" data-ave-i="${index++}"${isModule ? ' data-ave-module' : ''}>${code}</script>`]);
  }
  const linkRe = /<link\b([^>]*)>/gi;
  while ((m = linkRe.exec(blank))) {
    const href = (parseAttrs(m[1]).href ?? '').trim();
    if (isGoogleFonts(href) && !opts.keepFontLinks?.(href)) edits.push([m.index, m.index + m[0].length, '']);
  }
  const imp = /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?[^;]*;/g;
  while ((m = imp.exec(blank))) if (isGoogleFonts(m[1]) && !opts.keepFontLinks?.(m[1])) edits.push([m.index, m.index + m[0].length, '']);
  edits.sort((a, b) => a[0] - b[0]);
  let out = '';
  let pos = 0;
  for (const [s, e, r] of edits) {
    if (s < pos) continue;
    out += text.slice(pos, s) + r;
    pos = e;
  }
  out += text.slice(pos);
  // where the injection goes: right after <head>, else a <head> after <html>, else wrap the fragment
  const head = /<head\b[^>]*>/i.exec(out);
  if (head) return out.slice(0, head.index + head[0].length) + inject + out.slice(head.index + head[0].length);
  const html = /<html\b[^>]*>/i.exec(out);
  if (html) return out.slice(0, html.index + html[0].length) + `<head>${inject}</head>` + out.slice(html.index + html[0].length);
  return `<!doctype html><html><head>${inject}</head><body>${out}</body></html>`;
}
