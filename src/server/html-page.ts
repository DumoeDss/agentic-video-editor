// The document an HTML clip's iframe loads (/html/<asset>/index.html): the clip's HTML with the
// clip runtime's prelude, base CSS, the project's fonts and the driver's library put first into
// <head>, and its scripts made inert (the page runs them after the fonts are loaded; see
// src/web/html-clip.ts). Relative URLs resolve against /html/<asset>/f/ = the HTML file's folder.
import fs from 'node:fs';
import { reg } from '../core/hub.ts';
import { clipDocument } from '../core/html-doc.ts';
import { vendorVersion } from './vendor.ts';
import type { AssetInfo, RProject } from '../core/types.ts';

/**
 * Runs before anything else in the clip document. Nothing in a clip may depend on the wall clock or
 * on unseeded randomness: Math.random is a seeded stream (seeded by the page before the document's
 * scripts and again before every seek), requestAnimationFrame never fires, 2D canvases rasterize on
 * the CPU, errors are collected for the page, and window.ave is the clip API.
 */
export const CLIP_PRELUDE = `(function () {
  'use strict';
  var w = window;
  var s = 0x9e3779b9 >>> 0;
  Math.random = function random() {
    s = (s + 0x6d2b79f5) >>> 0;
    var t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  w.__aveSeed = function (k) { s = k >>> 0; };
  w.__aveErrors = [];
  w.addEventListener('error', function (e) {
    w.__aveErrors.push({ message: String(e.message), file: e.filename || '', line: e.lineno || 0, col: e.colno || 0, stack: e.error && e.error.stack ? String(e.error.stack) : '' });
  });
  w.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    w.__aveErrors.push({ message: 'unhandled promise rejection: ' + (r && r.message ? r.message : String(r)), file: '', line: 0, col: 0, stack: r && r.stack ? String(r.stack) : '' });
  });
  // what the document (or a library such as GSAP: "Missing plugin?") warns about reaches the tool
  var cw = console.warn;
  console.warn = function () {
    try { (w.__aveWarnings = w.__aveWarnings || []).push('console.warn: ' + Array.prototype.map.call(arguments, String).join(' ')); } catch (e) {}
    return cw.apply(console, arguments);
  };
  w.requestAnimationFrame = function () { return 0; };
  w.cancelAnimationFrame = function () {};
  var hc = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    if (type === '2d') attrs = Object.assign({ willReadFrequently: true }, attrs || {});
    else if (type === 'webgl' || type === 'webgl2') attrs = Object.assign({ preserveDrawingBuffer: true }, attrs || {});
    return hc.call(this, type, attrs);
  };
  if (w.OffscreenCanvas) {
    var oc = OffscreenCanvas.prototype.getContext;
    OffscreenCanvas.prototype.getContext = function (type, attrs) {
      if (type === '2d') attrs = Object.assign({ willReadFrequently: true }, attrs || {});
      return oc.call(this, type, attrs);
    };
  }
  w.ave = {
    vars: {}, time: 0, frame: 0, duration: 0, fps: 30, width: 0, height: 0, clipId: '',
    __timelines: [], __seek: [],
    timeline: function (tl) { this.__timelines.push(tl); return tl; },
    onSeek: function (fn) { if (typeof fn === 'function') this.__seek.push(fn); },
    warn: function (m) { (w.__aveWarnings = w.__aveWarnings || []).push(String(m)); },
    // "1,234.50": fixed decimals, optional thousands separator, prefix / suffix
    format: function (v, o) {
      o = o || {};
      var d = o.decimals || 0;
      var s = Math.abs(Number(v) || 0).toFixed(d);
      if (o.separator) {
        var parts = s.split('.');
        parts[0] = parts[0].replace(/\\B(?=(\\d{3})+(?!\\d))/g, o.separator === true ? ',' : String(o.separator));
        s = parts.join('.');
      }
      return (o.prefix || '') + (Number(v) < 0 && Number(s.replace(/[^\\d.]/g, '')) !== 0 ? '-' : '') + s + (o.suffix || '');
    },
    // motion without a library: the tool's easings (filled in by the page), a 0..1 progress, interpolation
    //   ave.onSeek((t) => { var p = ave.progress(t, 0.2, 0.6, "easeOutCubic"); el.style.opacity = p; })
    ease: function (name, p) { return p; },
    progress: function (t, start, dur, ease) {
      var p = dur > 0 ? (t - start) / dur : t >= start ? 1 : 0;
      p = p < 0 ? 0 : p > 1 ? 1 : p;
      return this.ease(ease || 'easeOutCubic', p);
    },
    lerp: function (a, b, p) { return a + (b - a) * p; },
    // texts that must stay inside: each one's font size goes down (to at most min × it, default 0.6)
    // until its text lies inside the frame minus a margin (default 5 % of the width) — or inside the
    // content box of its "within" ancestor — and a text still too wide then wraps. Call it once after
    // the layout is set (vars applied, positions chosen); returns the smallest factor used.
    //   ave.fit('[data-ave-text]'); ave.fit('.card .label', { within: '.card' })
    fit: function (target, o) {
      o = o || {};
      var self = this;
      var els = typeof target === 'string' ? document.querySelectorAll(target) : target && target.length !== undefined ? target : target ? [target] : [];
      var least = 1;
      Array.prototype.forEach.call(els, function (el) {
        el.style.fontSize = ''; el.style.whiteSpace = ''; el.style.maxWidth = '';
        var c = o.within ? (typeof o.within === 'string' ? el.closest(o.within) : o.within) : null;
        var lo, hi;
        if (c) {
          var cr = c.getBoundingClientRect(), cs = getComputedStyle(c);
          lo = cr.left + (parseFloat(cs.paddingLeft) || 0); hi = cr.right - (parseFloat(cs.paddingRight) || 0);
        } else {
          var m = o.margin != null ? o.margin : self.width * 0.05;
          lo = m; hi = self.width - m;
        }
        var fs = parseFloat(getComputedStyle(el).fontSize) || 16, min = o.min || 0.6, k = 1, rg = document.createRange();
        var over = function () {
          rg.selectNodeContents(el);
          var r = rg.getBoundingClientRect();
          return { r: r, d: Math.max(0, lo - r.left) + Math.max(0, r.right - hi) };
        };
        for (var i = 0; i < 6; i++) {
          var x = over();
          if (x.d <= 0.5 || k <= min || x.r.width <= 0) break;
          k = Math.max(min, k * (x.r.width - x.d) / x.r.width);
          el.style.fontSize = fs * k + 'px';
        }
        var y = over();
        if (y.d > 0.5) { el.style.whiteSpace = 'normal'; el.style.maxWidth = Math.max(1, hi - Math.max(lo, y.r.left)) + 'px'; }
        if (k < least) least = k;
      });
      return least;
    },
    // a number to tween with GSAP: tl.fromTo(ave.counter(el, { decimals: 2 }), { value: 0 }, { value: 1.11 })
    counter: function (el, o) {
      var t = typeof el === 'string' ? document.querySelector(el) : el;
      var self = this;
      var c = { _v: 0 };
      Object.defineProperty(c, 'value', {
        get: function () { return c._v; },
        set: function (v) { c._v = v; if (t) t.textContent = self.format(v, o); }
      });
      return c;
    }
  };
})();`;

/** CSS transitions run on the wall clock: never in a clip. The page is transparent and unscrolled. */
export const CLIP_BASE_CSS =
  'html,body{margin:0;padding:0;background:transparent;width:100%;height:100%;overflow:hidden}' +
  '*,*::before,*::after{transition:none!important;caret-color:transparent!important}';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function buildClipDocument(asset: AssetInfo, project: RProject | undefined, driverName: string, fontFamilies: Set<string> | null): string {
  const info = asset.html!;
  const text = info.inline ?? fs.readFileSync(asset.path, 'utf8');
  const driver = reg().htmlDrivers.get(driverName);
  const parts: string[] = [];
  parts.push('<meta charset="utf-8">');
  parts.push(`<base href="/html/${asset.id}/f/">`);
  parts.push(`<script id="ave-prelude">${CLIP_PRELUDE}</script>`);
  parts.push(`<style id="ave-base">${CLIP_BASE_CSS}</style>`);
  const faces = (project?.fonts ?? [])
    .map((f) => {
      const a = project!.assets[f.asset];
      if (!a) return '';
      return `@font-face{font-family:"${f.family.replace(/"/g, '')}";src:url("${a.url}");font-weight:${f.weight};font-style:${f.style};font-display:block}`;
    })
    .filter(Boolean);
  if (faces.length) parts.push(`<style id="ave-fonts">${faces.join('\n')}</style>`);
  if (driver?.vendor) {
    const v = vendorVersion(driver.vendor.lib) ?? '0';
    for (const file of driver.vendor.files(info)) parts.push(`<script src="/vendor/${esc(driver.vendor.lib)}/${esc(v)}/${esc(file)}"></script>`);
    if (driver.vendor.setup) parts.push(`<script id="ave-driver-setup">${driver.vendor.setup}</script>`);
  } else if (driver?.setup) {
    parts.push(`<script id="ave-driver-setup">${driver.setup}</script>`);
  }
  return clipDocument(text, info, parts.join('\n'), {
    // an allowRemote clip keeps the font stylesheets of families the project does not provide
    keepFontLinks: fontFamilies ? (url) => info.fontLinks.some((l) => l.url === url && l.families.some((f) => !fontFamilies.has(f.toLowerCase()))) : undefined,
  });
}
