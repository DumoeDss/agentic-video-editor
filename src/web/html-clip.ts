// HTML clips in the page (render page and preview): each clip runs in its own same-origin iframe
// (its own document, CSS, globals, GSAP instance: clips cannot affect each other), is put at the
// clip time by its animation driver, and is rasterized into the clip's canvas. Implements the module
// contract (init / render / dispose) so the ModuleHost (./modules.ts) queues, snapshots and reports
// it like a module clip. See docs/html-clips.md.
//
// Rasterizers:
//   foreignObject  the document's <body> is cloned (images and canvases inlined as data: URIs, values
//                  of running CSS/Web Animations written into the clone), serialized into an SVG
//                  <foreignObject> together with the document's CSS (url()s and the fonts in use
//                  inlined) and drawn as an image. Works in any Chrome.
//   htmlInCanvas   Chrome's HTML-in-Canvas: the document is laid out inside the canvas (<canvas
//                  content="drawable">, or <canvas layoutsubtree> in earlier Chrome: ./html-in-canvas.ts
//                  picks by what the browser has) and painted with drawElementImage() into a CPU
//                  (willReadFrequently) canvas. Only for a project that asks for it ("browser": {"features":
//                  ["html-in-canvas"]}: Chrome is started with CanvasDrawElement); otherwise, or when the
//                  browser has no HTML-in-Canvas, foreignObject with a warning — whether Chrome happens to
//                  have it without the flag (157 does) never changes how a project is drawn.
import { reg } from '../core/hub.ts';
import { clamp01, getEasing, isEasingName } from '../core/anim.ts';
import { hash32 } from '../core/random.ts';
import { pinAnimations } from '../plugins/html-drivers/css.ts';
import { runSeekHooks } from '../plugins/html-drivers/custom.ts';
import type { HtmlDriverInstance } from '../core/plugin-types.ts';
import type { HtmlDocInfo, HtmlVarDecl } from '../core/html-doc.ts';
import type { AssetInfo, RClip, RProject } from '../core/types.ts';
import { markForHtmlInCanvas, markupLabel, type HtmlInCanvasMarkup } from './html-in-canvas.ts';

/** render() result: the picture did not change since the clip's previous frame (no new raster). */
export const UNCHANGED = Symbol('ave.html.unchanged');

/** A text of an HTML clip's document at one time: its box (document px = clip box px), color and size. */
export interface HtmlTextRun {
  /** the first characters, for messages */
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** the tallest line box (px) */
  line: number;
  /** computed font size (px) */
  size: number;
  /** the glyphs' fill color as CSS ("rgb(…)" / "rgba(…)") */
  color: string;
  /** opacity of the element and its ancestors */
  opacity: number;
  /** its opacity, place or size changes at this time (an animation running): not judged for readability */
  changing?: boolean;
}

/** Hides every glyph of a document (backgrounds, borders, images stay): the picture behind its texts. */
const HIDE_TEXT_CSS =
  '*,*::before,*::after{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;' +
  '-webkit-text-stroke-color:transparent!important;text-decoration-color:transparent!important;caret-color:transparent!important}' +
  'svg text,svg tspan,svg textPath{fill:transparent!important;stroke:transparent!important}';

export interface HtmlRenderCtx {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  boxWidth: number;
  boxHeight: number;
  time: number;
  frame: number;
  fps: number;
  duration: number;
  /** the clip's vars evaluated at this time */
  params: Record<string, any>;
  state: Record<string, any>;
  warn(msg: string): void;
  getContext(type: '2d', attrs?: Record<string, unknown>): CanvasRenderingContext2D;
  /** draw the document without its texts (`ave layout`'s readability check: the picture behind them) */
  hideText?: boolean;
}

let host: HTMLDivElement | null = null;
/** Where clip iframes live: laid out but invisible (htmlInCanvas iframes must be painted: below the page). */
function hostElement(): HTMLDivElement {
  if (host && host.isConnected) return host;
  host = document.createElement('div');
  host.id = 'ave-html-clips';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:visible;pointer-events:none;z-index:-2147483647;';
  document.body.appendChild(host);
  return host;
}

export function hasDrawElement(win: any = window): boolean {
  return typeof win.CanvasRenderingContext2D !== 'undefined' && 'drawElementImage' in win.CanvasRenderingContext2D.prototype && 'requestPaint' in win.HTMLCanvasElement.prototype;
}

const kebab = (p: string) => (p.startsWith('--') ? p : p.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()).replace(/^css-/, ''));
const unquote = (f: string) => f.trim().replace(/^["']|["']$/g, '');

function cdata(s: string): string {
  return `<![CDATA[${s.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;
}

function xmlAttr(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/\n/g, '&#10;');
}

async function blobToDataUri(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
}

/** A value of a declared var as CSS (custom property --name). */
function cssValue(d: HtmlVarDecl | undefined, v: unknown, url?: string): string {
  if (url !== undefined) return `url("${url.replace(/"/g, '\\"')}")`;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (d?.type === 'color') return String(v);
  return JSON.stringify(String(v ?? ''));
}

export class HtmlClipInstance {
  private iframe!: HTMLIFrameElement;
  private win: any;
  private doc!: Document;
  private drivers: HtmlDriverInstance[] = [];
  private seedBase = 0;
  private decls = new Map<string, HtmlVarDecl>();
  private varUrls: Record<string, string> = {};
  private lastVars = '';
  private lastSvg = '';
  private lastSize = '';
  private css: { key: string; text: string } | null = null;
  private dataUris = new Map<string, Promise<string>>();
  private warned = new Set<string>();
  private hic: { canvas: HTMLCanvasElement; root: HTMLElement; markup: HtmlInCanvasMarkup } | null = null;
  readonly info: HtmlDocInfo;
  stats = { initMs: 0, loadMs: 0, fontsMs: 0, scriptsMs: 0, frames: 0, rasters: 0, unchanged: 0, seekMs: 0, cloneMs: 0, cssMs: 0, decodeMs: 0, drawMs: 0 };

  private asset: AssetInfo;
  private clip: RClip;
  private project: RProject;

  constructor(asset: AssetInfo, clip: RClip, project: RProject) {
    this.asset = asset;
    this.clip = clip;
    this.project = project;
    this.info = asset.html!;
  }

  private label(): string {
    return this.clip.props.src !== undefined ? String(this.clip.props.src) : `"html" of clip "${this.clip.id}"`;
  }

  /** "file:line:col" for a location in one of the document's scripts. */
  private mapLocation(url: string, line: number, col: number): string {
    const m = /ave-html\/[^/]*\/script(\d+)\.js/.exec(url);
    if (m) {
      const s = this.info.scripts[Number(m[1])];
      if (s) return `${this.label()}:${s.line + line - 1}:${col}`;
    }
    const f = /\/html\/[0-9a-z]+\/f\/([^?#:]+)/.exec(url);
    if (f) return `${decodeURIComponent(f[1])}:${line}:${col}`;
    return `${url}:${line}:${col}`;
  }

  /** "file:line:col: TypeError: message" + the mapped stack of an error thrown by the document's code. */
  private describe(e: unknown): string {
    const err = e as Error;
    const msg = `${err?.name && err.name !== 'Error' ? `${err.name}: ` : ''}${err?.message ?? err}`;
    if (!err?.stack) return msg;
    const lines = this.mapStack(String(err.stack)).split('\n').slice(1, 6);
    const at = lines.map((l) => /(\S+\.html?:\d+:\d+|\S+\.m?js:\d+:\d+)/.exec(l)?.[1]).find((x) => x && !/^https?:/.test(x));
    return `${at ? `${at}: ` : ''}${msg}\n${lines.join('\n')}`;
  }

  private mapStack(stack: string): string {
    return stack
      .split('\n')
      .filter((l) => !/\/vendor\/|\/bundle\/(render|preview)(\.[0-9a-f]+)?\.js/.test(l))
      .map((l) => l.replace(/((?:https?:\/\/[^\s)]+)|ave-html\/[^\s):]+):(\d+):(\d+)/g, (_a, u: string, ln: string, cn: string) => this.mapLocation(u, Number(ln), Number(cn))))
      .join('\n');
  }

  /** Throw the first error the document reported since `from` (script errors, rejected promises). */
  private checkErrors(from: number, phase: string): void {
    const errs: any[] = this.win.__aveErrors ?? [];
    if (errs.length <= from) return;
    const e = errs[from];
    const where = e.file ? this.mapLocation(e.file, e.line, e.col) : '';
    const stack = e.stack ? this.mapStack(e.stack).split('\n').slice(1, 6).join('\n') : '';
    throw new Error(`${phase}: ${where ? `${where}: ` : ''}${e.message}${stack ? `\n${stack}` : ''}`);
  }

  private warn(ctx: { warn(m: string): void }, msg: string): void {
    if (this.warned.has(msg)) return;
    this.warned.add(msg);
    ctx.warn(msg);
  }

  async init(ctx: HtmlRenderCtx): Promise<void> {
    const t0 = performance.now();
    try {
      await this.initInner(ctx);
    } finally {
      this.stats.initMs = performance.now() - t0;
    }
  }

  private async initInner(ctx: HtmlRenderCtx): Promise<void> {
    const info = this.info;
    const p = this.clip.props;
    const W = Math.max(1, Math.round(ctx.boxWidth));
    const H = Math.max(1, Math.round(ctx.boxHeight));
    const driver = String(p.driver ?? 'css');
    const enabled = !!this.project.browserFeatures?.includes('html-in-canvas');
    const wantHic = p.raster === 'htmlInCanvas' || (p.raster !== 'foreignObject' && enabled);
    // the project's own switch decides, not the browser: Chrome 157 has HTML-in-Canvas without the flag, earlier ones
    // do not — a project without the switch is drawn the same way in both
    const canHic = wantHic && enabled && hasDrawElement();
    if (wantHic && !canHic)
      this.warn(
        ctx,
        enabled
          ? `HTML-in-Canvas is not available in this browser (Chrome's CanvasDrawElement: drawElementImage); drawing with foreignObject instead`
          : `HTML-in-Canvas is not enabled for this project (add "browser": {"features": ["html-in-canvas"]}); drawing with foreignObject instead`,
      );
    this.iframe = document.createElement('iframe');
    this.iframe.tabIndex = -1;
    this.iframe.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;border:0;margin:0;padding:0;background:transparent;${canHic ? '' : 'visibility:hidden;'}`;
    const url = `${this.asset.url}${this.asset.url.includes('?') ? '&' : '?'}driver=${encodeURIComponent(driver)}${p.allowRemote ? '&remote=1' : ''}`;
    const tl0 = performance.now();
    await new Promise<void>((resolve, reject) => {
      this.iframe.onload = () => resolve();
      this.iframe.onerror = () => reject(new Error(`could not load ${url}`));
      this.iframe.src = url;
      hostElement().appendChild(this.iframe);
    });
    this.stats.loadMs = performance.now() - tl0;
    this.win = this.iframe.contentWindow;
    this.doc = this.win.document;
    if (typeof this.win.__aveSeed !== 'function') throw new Error(`the clip document did not load (${url}): ${String(this.doc.body?.textContent ?? '').slice(0, 300)}`);
    this.seedBase = hash32('html', this.clip.id, String(p.seed ?? ''));
    const ave = this.win.ave;
    Object.assign(ave, { duration: this.clip.duration, fps: ctx.fps, width: W, height: H, clipId: this.clip.id });
    // ave.ease(name, p): the tool's easings (ave list easings), the same curves as keyframes use
    ave.ease = (name: string, p: number) => getEasing(isEasingName(name) ? name : 'linear')(clamp01(p));
    for (const d of info.vars) this.decls.set(d.name, d);
    // image vars given in the project are project media; defaults are files next to the document
    for (const [k, id] of Object.entries((p.varAssets ?? {}) as Record<string, string>)) {
      const a = this.project.assets[id];
      if (a) this.varUrls[k] = new URL(a.url, location.href).href;
    }
    this.applyVars(ctx.params, true);
    if (canHic) this.wrapForHtmlInCanvas(W, H);

    // fonts first: the document's scripts may measure text (SplitText, fitting)
    const tf0 = performance.now();
    await this.loadFonts();
    this.stats.fontsMs = performance.now() - tf0;
    const ts0 = performance.now();

    // the document's scripts, in order (inert until now)
    const errorsBefore = () => (this.win.__aveErrors ?? []).length;
    this.win.__aveSeed(this.seedBase);
    const imp = new this.win.Function('u', 'return import(u)');
    for (const el of [...this.doc.querySelectorAll('script[type="text/ave-script"]')] as HTMLScriptElement[]) {
      const i = Number(el.dataset.aveI);
      const isModule = el.hasAttribute('data-ave-module');
      const from = errorsBefore();
      const src = el.dataset.aveSrc;
      const where = src !== undefined ? src : `${this.label()} script #${i + 1} (line ${info.scripts[i]?.line ?? '?'})`;
      try {
        if (src !== undefined) {
          const abs = new URL(src, this.doc.baseURI).href;
          if (isModule) await imp(abs);
          else
            await new Promise<void>((resolve) => {
              const s = this.doc.createElement('script');
              s.onload = () => resolve();
              s.onerror = () => {
                this.win.__aveErrors.push({ message: `could not load ${src}`, file: '', line: 0, col: 0, stack: '' });
                resolve();
              };
              s.src = abs;
              el.replaceWith(s);
            });
        } else {
          const code = `${el.textContent ?? ''}\n//# sourceURL=ave-html/${encodeURIComponent(this.clip.id)}/script${i}.js`;
          if (isModule) {
            const u = this.win.URL.createObjectURL(new this.win.Blob([code], { type: 'text/javascript' }));
            try {
              await imp(u);
            } finally {
              this.win.URL.revokeObjectURL(u);
            }
          } else {
            const s = this.doc.createElement('script');
            s.textContent = code;
            el.replaceWith(s);
          }
        }
      } catch (e) {
        throw new Error(`script ${where}: ${this.describe(e)}`);
      }
      this.checkErrors(from, `script ${where}`);
    }
    // the document's scripts ran after the document finished loading: replay the events they may wait for
    const from = errorsBefore();
    this.doc.dispatchEvent(new this.win.Event('DOMContentLoaded', { bubbles: true }));
    this.win.dispatchEvent(new this.win.Event('load'));
    this.checkErrors(from, 'DOMContentLoaded / load handlers');
    this.stats.scriptsMs = performance.now() - ts0;
    await this.loadFonts();

    // drivers: the chosen one (GSAP …), then CSS / Web Animations pinning and ave.onSeek hooks (always)
    const env = { warn: (m: string) => this.warn(ctx, m) };
    const drivers = reg().htmlDrivers;
    const def = drivers.get(driver);
    if (def && driver !== 'css' && driver !== 'custom') this.drivers.push(def.attach(this.win, env));
    this.drivers.push(drivers.get('css')?.attach(this.win, env) ?? { seek: (t: number) => pinAnimations(this.doc, t) });
    this.drivers.push(driver === 'custom' && drivers.get('custom') ? drivers.get('custom')!.attach(this.win, env) : { seek: (t: number) => runSeekHooks(this.win, t) });
    // warm-up: GSAP initializes a tween (function-based values, random staggers, SplitText …) on its
    // FIRST render. Play the library driver's timelines to the clip end and back once, now, with the
    // clip's seed: every tween is initialized in time order, the same way whatever frame is rendered
    // first later. (CSS animations and the document's own seek functions need no warm-up: an error
    // there is reported at the frame where it happens.)
    if (def?.vendor) {
      const fromW = errorsBefore();
      this.win.__aveSeed(this.seedBase ^ 0x5bd1e995);
      try {
        this.drivers[0].seek(this.clip.duration);
        this.drivers[0].seek(0);
      } catch (e) {
        throw new Error(`warm-up (the timeline is played to the clip end once before the first frame): ${this.describe(e)}`);
      }
      this.checkErrors(fromW, 'warm-up (the timeline is played to the clip end once before the first frame)');
    }
    this.setupCounters(ctx);
    this.forwardWarnings(ctx);
    for (const fam of info.families) if (!this.fontAvailable(fam)) this.warn(ctx, `font "${fam}" is not available (not in the project's "fonts" / "fontMap" and not installed): that text is drawn with a fallback font`);
    const d = this.drivers.map((x) => x.duration?.()).filter((x): x is number => typeof x === 'number');
    if (d.length && Math.max(...d) > this.clip.duration + 0.5 / ctx.fps)
      this.warn(ctx, `its animation is ${Math.max(...d).toFixed(2)}s long but the clip only ${this.clip.duration.toFixed(2)}s: the end is cut off`);
  }

  /** <span data-ave-counter="42" data-ave-decimals="2" …>: numbers counting to a value, set every frame */
  private counters: Array<{ el: HTMLElement; to: string; from: string; start: number; duration: number; ease: (t: number) => number; decimals?: number; separator?: string | true; prefix: string; suffix: string }> = [];

  private setupCounters(ctx: { warn(m: string): void }): void {
    for (const el of this.doc.querySelectorAll('[data-ave-counter]') as any as Iterable<HTMLElement>) {
      const a = (k: string) => el.getAttribute(`data-ave-${k}`);
      const ease = a('ease') ?? 'easeOutCubic';
      if (!isEasingName(ease)) this.warn(ctx, `data-ave-ease="${ease}" is not an easing of the tool (ave list easings); using easeOutCubic`);
      const sep = a('separator');
      const dec = a('decimals');
      this.counters.push({
        el,
        to: a('counter') ?? '0',
        from: a('from') ?? '0',
        start: parseFloat(a('start') ?? '0') || 0,
        duration: Math.max(0, parseFloat(a('duration') ?? '1')),
        ease: getEasing(isEasingName(ease) ? ease : 'easeOutCubic'),
        decimals: dec !== null ? Math.max(0, Math.min(10, parseInt(dec, 10) || 0)) : undefined,
        separator: sep === null ? undefined : sep === '' || sep === 'true' ? true : sep,
        prefix: a('prefix') ?? '',
        suffix: a('suffix') ?? '',
      });
    }
  }

  /** A counter's end value: a number, or the name of a number var. */
  private counterValue(s: string, ctx: { warn(m: string): void }): number {
    const n = Number(s);
    if (s.trim() !== '' && Number.isFinite(n)) return n;
    const v = Number(this.win.ave.vars[s]);
    if (!Number.isFinite(v)) {
      this.warn(ctx, `data-ave-counter="${s}": not a number and not a number var`);
      return 0;
    }
    return v;
  }

  private updateCounters(t: number, ctx: { warn(m: string): void }): void {
    for (const c of this.counters) {
      const to = this.counterValue(c.to, ctx);
      const from = this.counterValue(c.from, ctx);
      const p = c.duration > 0 ? clamp01((t - c.start) / c.duration) : t >= c.start ? 1 : 0;
      const decimals = c.decimals ?? (c.to.includes('.') ? c.to.split('.')[1].length : 0);
      c.el.textContent = this.win.ave.format(from + (to - from) * c.ease(p), { decimals, separator: c.separator, prefix: c.prefix, suffix: c.suffix });
    }
  }

  private warnSeen = 0;
  /** ave.warn() / console.warn() of the document since the last call -> the warning channel (once each). */
  private forwardWarnings(ctx: { warn(m: string): void }): void {
    const list: string[] = this.win.__aveWarnings ?? [];
    for (; this.warnSeen < list.length; this.warnSeen++) {
      const m = list[this.warnSeen];
      this.warn(ctx, m.startsWith('console.warn: ') ? m : `ave.warn: ${m}`);
    }
  }

  /** Load the fonts the document names (its CSS) before anything is measured; wait for pending loads. */
  private async loadFonts(): Promise<void> {
    const named = new Set([...this.info.families, ...this.info.ownFamilies].map((f) => f.toLowerCase()));
    const loads: Promise<unknown>[] = [];
    for (const f of this.doc.fonts as any as Iterable<FontFace>) if (f.status === 'unloaded' && named.has(unquote(f.family).toLowerCase())) loads.push(f.load().catch(() => {}));
    await Promise.all(loads);
    if (this.doc.fonts.status !== 'loaded') await this.doc.fonts.ready;
  }

  private fontAvailable(family: string): boolean {
    for (const f of this.doc.fonts as any as Iterable<FontFace>) if (unquote(f.family).toLowerCase() === family.toLowerCase() && f.status === 'loaded') return true;
    const c = this.doc.createElement('canvas').getContext('2d')!;
    const probe = 'mmmmmmmmmmlli WW 永字八法 あア';
    for (const generic of ['monospace', 'serif']) {
      c.font = `72px ${generic}`;
      const base = c.measureText(probe).width;
      c.font = `72px "${family.replace(/"/g, '')}", ${generic}`;
      if (Math.abs(c.measureText(probe).width - base) > 0.01) return true;
    }
    return false;
  }

  /** CSS custom properties --name on <html>, ave.vars, and data-ave-text / data-ave-src bindings. */
  private applyVars(values: Record<string, unknown>, first: boolean): void {
    const all: Record<string, unknown> = {};
    for (const d of this.decls.values()) all[d.name] = d.default;
    for (const [k, v] of Object.entries(values ?? {})) if (this.decls.has(k)) all[k] = v;
    const key = JSON.stringify(all);
    if (!first && key === this.lastVars) return;
    this.lastVars = key;
    const ave = this.win.ave;
    ave.vars = { ...all };
    const root = this.doc.documentElement as HTMLElement;
    for (const [k, v] of Object.entries(all)) {
      const d = this.decls.get(k);
      const url = d?.type === 'image' ? (this.varUrls[k] ?? (v ? new URL(String(v), this.doc.baseURI).href : '')) : undefined;
      if (d?.type === 'image') ave.vars[k] = url;
      root.style.setProperty(`--${k}`, cssValue(d, v, url));
    }
    if (!first) return; // text bindings are set once, before the scripts run (they may split / measure the text)
    for (const el of this.doc.querySelectorAll('[data-ave-text]') as any as Iterable<HTMLElement>) {
      const k = el.dataset.aveText!;
      if (k in all) el.textContent = String(all[k]);
    }
    for (const el of this.doc.querySelectorAll('[data-ave-src]') as any as Iterable<Element>) {
      const k = (el as HTMLElement).dataset.aveSrc!;
      const u = ave.vars[k];
      if (typeof u === 'string' && u) el.setAttribute(el.tagName.toLowerCase() === 'image' ? 'href' : 'src', u);
    }
  }

  /** htmlInCanvas: the body's content goes into the canvas (drawElementImage draws a child of the canvas). */
  private wrapForHtmlInCanvas(W: number, H: number): void {
    const canvas = this.doc.createElement('canvas');
    canvas.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;display:block;`;
    const root = this.doc.createElement('div');
    root.id = 'ave-hic-root';
    root.style.cssText = `position:relative;width:${W}px;height:${H}px;overflow:hidden;`;
    const markup = markForHtmlInCanvas(canvas, root);
    const body = this.doc.body;
    while (body.firstChild) root.appendChild(body.firstChild);
    canvas.appendChild(root);
    body.appendChild(canvas);
    this.hic = { canvas, root, markup };
  }

  async render(ctx: HtmlRenderCtx): Promise<typeof UNCHANGED | undefined> {
    const t0 = performance.now();
    this.stats.frames++;
    await this.seek(ctx);
    this.stats.seekMs += performance.now() - t0;
    this.setTextHidden(!!ctx.hideText);
    return this.hic ? this.rasterHic(ctx) : this.rasterForeignObject(ctx);
  }

  /** The texts of the document at `ctx.time` (seeked as for a frame), largest first. */
  async textRuns(ctx: HtmlRenderCtx): Promise<HtmlTextRun[]> {
    await this.seek(ctx);
    const win = this.win;
    const doc = this.doc;
    const byEl = new Map<Element, { rects: DOMRect[]; text: string }>();
    const walker = doc.createTreeWalker(doc.body, 4 /* NodeFilter.SHOW_TEXT */);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
      const el = n.parentElement;
      if (!t || !el || /^(script|style|template|noscript|title)$/i.test(el.tagName)) continue;
      const range = doc.createRange();
      range.selectNodeContents(n);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
      if (!rects.length) continue;
      const e = byEl.get(el) ?? { rects: [], text: '' };
      e.rects.push(...rects);
      e.text = (e.text + ' ' + t).trim();
      byEl.set(el, e);
    }
    const out: HtmlTextRun[] = [];
    for (const [el, e] of byEl) {
      const cs = win.getComputedStyle(el);
      if (cs.visibility !== 'visible') continue;
      let opacity = 1;
      for (let a: Element | null = el; a && a !== doc.documentElement; a = a.parentElement) opacity *= parseFloat(win.getComputedStyle(a).opacity || '1');
      const svg = el instanceof win.SVGElement;
      const fill = svg ? cs.fill : cs.webkitTextFillColor || cs.color;
      const color = /^rgba?\(/.test(fill) ? fill : cs.color;
      const alpha = /^rgba\([^)]*,\s*([\d.]+)\)$/.exec(color);
      if (alpha && parseFloat(alpha[1]) < 0.05) continue;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      let line = 0;
      for (const r of e.rects) {
        x0 = Math.min(x0, r.left);
        y0 = Math.min(y0, r.top);
        x1 = Math.max(x1, r.right);
        y1 = Math.max(y1, r.bottom);
        line = Math.max(line, r.height);
      }
      out.push({ text: e.text.slice(0, 40), x: x0, y: y0, w: x1 - x0, h: y1 - y0, line, size: parseFloat(cs.fontSize) || line, color, opacity });
    }
    return out.sort((a, b) => b.size - a.size);
  }

  private hideStyle: HTMLStyleElement | null = null;
  /** Hide (or show again) every glyph of the document. */
  private setTextHidden(on: boolean): void {
    if (on === !!this.hideStyle) return;
    if (on) {
      this.hideStyle = this.doc.createElement('style');
      this.hideStyle.textContent = HIDE_TEXT_CSS;
      (this.doc.head ?? this.doc.documentElement).appendChild(this.hideStyle);
    } else {
      this.hideStyle!.remove();
      this.hideStyle = null;
    }
  }

  /** Vars, counters and the drivers at `ctx.time`; the work a seek handed over; the fonts it needs. */
  private async seek(ctx: HtmlRenderCtx): Promise<void> {
    this.applyVars(ctx.params, false);
    const ave = this.win.ave;
    ave.time = ctx.time;
    ave.frame = ctx.frame;
    // randomness used while seeking (callbacks, ScrambleText …) depends on the frame only
    this.win.__aveSeed(hash32(this.seedBase, Math.round(ctx.time * 1e6)));
    const from = (this.win.__aveErrors ?? []).length;
    // declarative counters first: the document's own seek functions may read them
    this.updateCounters(ctx.time, ctx);
    try {
      for (const d of this.drivers) d.seek(ctx.time);
    } catch (e) {
      throw new Error(`seek: ${this.describe(e)}`);
    }
    this.checkErrors(from, 'seek');
    this.forwardWarnings(ctx);
    // work a seek handed over (hyperframes "hf-seek" waitUntil): done before the picture is taken
    const pending: Array<Promise<unknown>> | undefined = this.win.__avePending;
    if (pending?.length) {
      try {
        await Promise.all(pending.splice(0));
      } catch (e) {
        throw new Error(`seek (a promise given to waitUntil): ${this.describe(e)}`);
      }
    }
    // text that appears at this time may need a font that is not loaded yet
    if (this.doc.fonts.status !== 'loaded') await this.doc.fonts.ready;
  }

  private async rasterHic(ctx: HtmlRenderCtx): Promise<undefined> {
    const { canvas, root } = this.hic!;
    const cw = ctx.width;
    const ch = ctx.height;
    if (canvas.width !== cw) canvas.width = cw;
    if (canvas.height !== ch) canvas.height = ch;
    const t0 = performance.now();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('HTML-in-Canvas: no "paint" event within 5 s')), 5000);
      (canvas as any).onpaint = () => {
        clearTimeout(timer);
        try {
          const g = canvas.getContext('2d', { willReadFrequently: true, alpha: true, colorSpace: 'srgb' }) as any;
          g.setTransform(1, 0, 0, 1, 0, 0);
          g.clearRect(0, 0, cw, ch);
          g.drawElementImage(root, 0, 0, cw, ch);
          resolve();
        } catch (e) {
          reject(new Error(`HTML-in-Canvas (${markupLabel(this.hic!.markup)}): ${(e as Error).message}`));
        }
      };
      (canvas as any).requestPaint();
    });
    const g = ctx.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'copy';
    g.drawImage(canvas, 0, 0);
    g.globalCompositeOperation = 'source-over';
    this.stats.rasters++;
    this.stats.drawMs += performance.now() - t0;
    return undefined;
  }

  private dataUri(url: string): Promise<string> {
    let p = this.dataUris.get(url);
    if (!p) {
      p = fetch(url)
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then(blobToDataUri)
        .catch(() => url);
      this.dataUris.set(url, p);
    }
    return p;
  }

  /** url(...) in CSS text -> data: URIs (relative to `base`). */
  private async inlineUrls(css: string, base: string): Promise<string> {
    const re = /url\(\s*(["']?)([^"')]*?)\1\s*\)/g;
    const found = new Map<string, string>();
    let m: RegExpExecArray | null;
    while ((m = re.exec(css))) {
      const raw = m[2].trim();
      if (!raw || /^(data:|#)/i.test(raw)) continue;
      let abs: string;
      try {
        abs = new URL(raw, base).href;
      } catch {
        continue;
      }
      if (new URL(abs).origin !== location.origin) continue; // remote (allowRemote): an SVG image cannot load it
      found.set(raw, abs);
    }
    if (!found.size) return css;
    const uris = new Map<string, string>();
    await Promise.all([...found].map(async ([raw, abs]) => uris.set(raw, await this.dataUri(abs))));
    return css.replace(re, (all, _q, raw: string) => (uris.has(raw.trim()) ? `url("${uris.get(raw.trim())}")` : all));
  }

  /** The document's CSS for the SVG copy: url()s inlined, @font-face only for faces in use. */
  private async snapshotCss(): Promise<string> {
    const doc = this.doc;
    const loaded = [...(doc.fonts as any as Iterable<FontFace>)].filter((f) => f.status === 'loaded');
    const faceKey = (fam: string, w: string, s: string) => `${unquote(fam).toLowerCase()}|${w || 'normal'}|${s || 'normal'}`;
    const loadedKeys = new Set(loaded.map((f) => faceKey(f.family, f.weight, f.style)));
    const loadedFams = new Set(loaded.map((f) => unquote(f.family).toLowerCase()));
    let count = 0;
    for (const sh of doc.styleSheets as any as Iterable<CSSStyleSheet>) {
      try {
        count += sh.cssRules.length;
      } catch {
        /* cross-origin */
      }
    }
    const key = `${[...loadedKeys].sort().join(',')}#${doc.styleSheets.length}#${count}`;
    if (this.css?.key === key) return this.css.text;
    const t0 = performance.now();
    const walk = async (rules: CSSRuleList, base: string): Promise<string> => {
      let out = '';
      for (const r of rules as any as Iterable<CSSRule>) {
        if (r instanceof this.win.CSSImportRule) {
          const ir = r as CSSImportRule;
          try {
            if (ir.styleSheet) out += await walk(ir.styleSheet.cssRules, ir.href ? new URL(ir.href, base).href : base);
          } catch {
            /* cross-origin */
          }
        } else if (r instanceof this.win.CSSFontFaceRule) {
          const st = (r as CSSFontFaceRule).style;
          const fam = st.getPropertyValue('font-family');
          // faces in use only (an unused CJK font would add megabytes to every frame)
          if (!loadedKeys.has(faceKey(fam, st.getPropertyValue('font-weight'), st.getPropertyValue('font-style'))) && !loadedFams.has(unquote(fam).toLowerCase())) continue;
          out += (await this.inlineUrls(r.cssText, base)) + '\n';
        } else if (r instanceof this.win.CSSMediaRule) {
          out += `@media ${(r as CSSMediaRule).conditionText}{${await walk((r as CSSMediaRule).cssRules, base)}}\n`;
        } else if (r instanceof this.win.CSSSupportsRule) {
          out += `@supports ${(r as CSSSupportsRule).conditionText}{${await walk((r as CSSSupportsRule).cssRules, base)}}\n`;
        } else out += (await this.inlineUrls(r.cssText, base)) + '\n';
      }
      return out;
    };
    let text = '';
    for (const sh of doc.styleSheets as any as Iterable<CSSStyleSheet>) {
      try {
        text += await walk(sh.cssRules, sh.href ?? doc.baseURI);
      } catch {
        /* cross-origin sheet (allowRemote): left out */
      }
    }
    // the copy is a still: its CSS animations are replaced by the values written into the clone
    text += '\n*,*::before,*::after{animation:none!important;transition:none!important}';
    this.css = { key, text };
    this.stats.cssMs += performance.now() - t0;
    return text;
  }

  /**
   * The part of the box (CSS px) that the document paints: the union of its elements' boxes, widened by
   * their shadows, filter blurs and outlines, plus a margin, snapped to a 32 px grid. The whole box when
   * the page has a background, uses SVG/url() filters, or the content covers most of the box anyway.
   */
  private contentRegion(W: number, H: number): { x: number; y: number; w: number; h: number; full: boolean } {
    const full = { x: 0, y: 0, w: W, h: H, full: true };
    const win = this.win;
    const doc = this.doc;
    const opaque = (c: string) => !!c && c !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(c);
    for (const el of [doc.documentElement, doc.body]) {
      const cs = win.getComputedStyle(el);
      if (opaque(cs.backgroundColor) || cs.backgroundImage !== 'none') return full;
    }
    const lengths = (s: string) => (s.match(/-?[\d.]+px/g) ?? []).map((x) => Math.abs(parseFloat(x)));
    const shadow = (s: string) => {
      if (!s || s === 'none') return 0;
      let m = 0;
      for (const one of s.split(/,(?![^(]*\))/)) {
        const n = lengths(one);
        m = Math.max(m, (n[0] ?? 0) + (n[1] ?? 0) + 2 * (n[2] ?? 0) + (n[3] ?? 0));
      }
      return m;
    };
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const el of doc.body.querySelectorAll('*') as any as Iterable<Element>) {
      const tag = el.localName;
      if (tag === 'script' || tag === 'style' || tag === 'template') continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 && r.height <= 0) continue;
      const cs = win.getComputedStyle(el);
      if (cs.display === 'none') continue;
      let m = Math.max(shadow(cs.boxShadow), shadow(cs.textShadow));
      if (cs.filter && cs.filter !== 'none') {
        if (/url\(/.test(cs.filter)) return full;
        for (const b of cs.filter.matchAll(/blur\(([\d.]+)px\)/g)) m += 3 * parseFloat(b[1]);
        for (const d of cs.filter.matchAll(/drop-shadow\(([^)]*\))?[^)]*\)/g)) m += shadow(d[0]);
      }
      if (el.hasAttribute('filter') || el.localName === 'filter') return full;
      if (cs.outlineStyle !== 'none') m = Math.max(m, parseFloat(cs.outlineWidth) + Math.abs(parseFloat(cs.outlineOffset) || 0));
      x0 = Math.min(x0, r.left - m);
      y0 = Math.min(y0, r.top - m);
      x1 = Math.max(x1, r.right + m);
      y1 = Math.max(y1, r.bottom + m);
    }
    if (!Number.isFinite(x0)) return { x: 0, y: 0, w: 32, h: 32, full: false }; // nothing painted
    const PAD = 32;
    const G = 32;
    const rx0 = Math.max(0, Math.floor((x0 - PAD) / G) * G);
    const ry0 = Math.max(0, Math.floor((y0 - PAD) / G) * G);
    const rx1 = Math.min(W, Math.ceil((x1 + PAD) / G) * G);
    const ry1 = Math.min(H, Math.ceil((y1 + PAD) / G) * G);
    if (rx1 <= rx0 || ry1 <= ry0) return { x: 0, y: 0, w: 32, h: 32, full: false };
    if ((rx1 - rx0) * (ry1 - ry0) > 0.6 * W * H) return full;
    return { x: rx0, y: ry0, w: rx1 - rx0, h: ry1 - ry0, full: false };
  }

  private async rasterForeignObject(ctx: HtmlRenderCtx): Promise<typeof UNCHANGED | undefined> {
    const doc = this.doc;
    const W = Math.max(1, Math.round(ctx.boxWidth));
    const H = Math.max(1, Math.round(ctx.boxHeight));
    let t0 = performance.now();
    const css = await this.snapshotCss();
    const body = doc.body;
    const clone = body.cloneNode(true) as HTMLElement;
    const orig: Element[] = [body, ...(body.querySelectorAll('*') as any as Iterable<Element>)];
    const copy: Element[] = [clone, ...(clone.querySelectorAll('*') as any as Iterable<Element>)];
    const index = new Map<Element, number>();
    orig.forEach((e, i) => index.set(e, i));
    // running CSS animations / Web Animations: their current values become inline styles of the copy
    for (const a of doc.getAnimations() as any as Iterable<Animation>) {
      const eff = a.effect as KeyframeEffect | null;
      const target = eff?.target as Element | null;
      if (!eff || !target) continue;
      if (eff.pseudoElement) {
        this.warn(ctx, `an animation of ${eff.pseudoElement} is not shown (foreignObject draws pseudo-elements without their animations); animate an element instead`);
        continue;
      }
      const i = index.get(target);
      if (i === undefined) continue;
      const cs = this.win.getComputedStyle(target);
      const st = (copy[i] as HTMLElement).style;
      for (const kf of eff.getKeyframes())
        for (const prop of Object.keys(kf)) {
          if (prop === 'offset' || prop === 'easing' || prop === 'composite' || prop === 'computedOffset') continue;
          const k = kebab(prop);
          st.setProperty(k, cs.getPropertyValue(k));
        }
    }
    const waits: Promise<void>[] = [];
    for (let i = 0; i < orig.length; i++) {
      const o = orig[i];
      const c = copy[i];
      const tag = o.localName;
      if (tag === 'script' || tag === 'noscript') {
        c.remove();
        continue;
      }
      if (tag === 'img') {
        const src = (o as HTMLImageElement).currentSrc || (o as HTMLImageElement).src;
        c.removeAttribute('srcset');
        c.removeAttribute('loading');
        if (src && !src.startsWith('data:')) waits.push(this.dataUri(src).then((u) => c.setAttribute('src', u)));
      } else if (tag === 'canvas' && o !== this.hic?.canvas) {
        // canvas content is not part of the markup: a picture of it stands in
        const img = doc.createElement('img');
        for (const at of c.getAttributeNames()) if (at !== 'width' && at !== 'height') img.setAttribute(at, c.getAttribute(at)!);
        const oc = o as HTMLCanvasElement;
        try {
          img.setAttribute('src', oc.toDataURL('image/png'));
        } catch {
          /* tainted */
        }
        const r = oc.getBoundingClientRect();
        if (!img.style.width) img.style.width = `${r.width || oc.width}px`;
        if (!img.style.height) img.style.height = `${r.height || oc.height}px`;
        c.replaceWith(img);
      } else if (tag === 'image' || tag === 'feimage') {
        for (const at of ['href', 'xlink:href']) {
          const v = o.getAttribute(at);
          if (v && !v.startsWith('data:') && !v.startsWith('#')) waits.push(this.dataUri(new URL(v, doc.baseURI).href).then((u) => c.setAttribute(at, u)));
        }
      } else if (tag === 'video') {
        c.replaceWith(doc.createElement('span'));
      }
    }
    await Promise.all(waits);
    // comments may contain "--" (not well-formed XML): the copy does not need them
    const tw = doc.createTreeWalker(clone, NodeFilter.SHOW_COMMENT);
    const comments: Node[] = [];
    for (let n = tw.nextNode(); n; n = tw.nextNode()) comments.push(n);
    for (const n of comments) n.parentNode?.removeChild(n);
    const html = doc.documentElement;
    let attrs = '';
    for (const at of html.getAttributeNames()) if (at !== 'xmlns') attrs += ` ${at}="${xmlAttr(html.getAttribute(at) ?? '')}"`;
    const bodyXml = new XMLSerializer().serializeToString(clone);
    // only the part of the box the content covers is drawn (a card or a lower third: a fraction of the frame)
    const reg = this.contentRegion(W, H);
    const svg =
      // in the SVG image the root element is <svg>: "rem" counts from its font size, so it gets the document's
      `<svg xmlns="http://www.w3.org/2000/svg" width="${reg.w}" height="${reg.h}" viewBox="${reg.x} ${reg.y} ${reg.w} ${reg.h}" style="font-size:${xmlAttr(this.win.getComputedStyle(html).fontSize)}">` +
      `<foreignObject x="0" y="0" width="${W}" height="${H}">` +
      `<html xmlns="http://www.w3.org/1999/xhtml"${attrs}><head><style>${cdata(css)}</style></head>${bodyXml}</html>` +
      `</foreignObject></svg>`;
    this.stats.cloneMs += performance.now() - t0;
    const size = `${ctx.width}x${ctx.height}`;
    if (svg === this.lastSvg && size === this.lastSize) {
      this.stats.unchanged++;
      return UNCHANGED;
    }
    t0 = performance.now();
    // a data: URL (a blob: URL SVG with <foreignObject> taints the canvas: its pixels could not be read)
    const img = new Image();
    img.decoding = 'sync';
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    try {
      await img.decode();
    } catch {
      throw new Error(`the document could not be drawn (its SVG/foreignObject copy failed to decode: markup that is not well-formed XML?)`);
    }
    this.stats.decodeMs += performance.now() - t0;
    t0 = performance.now();
    // the picture is the region (in canvas pixels); the clip draws it at its place in the box
    const pw = Math.max(1, Math.round((reg.w * ctx.width) / W));
    const ph = Math.max(1, Math.round((reg.h * ctx.height) / H));
    const canvas = ctx.canvas;
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    const g = ctx.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, pw, ph);
    g.drawImage(img, 0, 0, pw, ph);
    (canvas as any).__aveRegion = reg.full ? null : { x: reg.x / W, y: reg.y / H, w: reg.w / W, h: reg.h / H };
    this.stats.drawMs += performance.now() - t0;
    this.stats.rasters++;
    this.lastSvg = svg;
    this.lastSize = size;
    return undefined;
  }

  dispose(): void {
    try {
      this.iframe?.remove();
    } catch {
      /* ignore */
    }
  }
}

/** The module-contract object for an HTML clip (used by the ModuleHost instead of importing a module). */
export function htmlClipModule(asset: AssetInfo, clip: RClip, project: RProject) {
  return {
    async init(ctx: HtmlRenderCtx) {
      const inst = new HtmlClipInstance(asset, clip, project);
      ctx.state.__html = inst;
      await inst.init(ctx);
    },
    render(ctx: HtmlRenderCtx) {
      return (ctx.state.__html as HtmlClipInstance).render(ctx);
    },
    dispose(ctx: HtmlRenderCtx) {
      (ctx.state.__html as HtmlClipInstance | undefined)?.dispose();
    },
  };
}
