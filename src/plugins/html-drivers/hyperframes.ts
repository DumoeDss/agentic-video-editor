// hyperframes driver: plays compositions converted from the hyperframes registry by
// `ave import hyperframes` (docs/hyperframes.md). The converted document says so with
// <meta name="ave-runtime" content="hyperframes">; other documents never get this driver.
//
// What the hyperframes runtime gives a composition, and how this driver provides it:
//   - GSAP (the tool's own copy, like the gsap driver) with the runtime's extra eases: "hold",
//     "spring(b)", "wiggle(n, easeOut|easeInOut|anticipate|uniform[, amplitude])" and
//     "custom(M0,0 C x1,y1 x2,y2 1,1)" (same curves; written for this tool)
//   - window.__timelines = { compositionId: timeline }: the root composition's timeline follows the
//     clip time; a nested composition's timeline runs from its host's data-start, for data-duration
//   - window.__hyperframes: getVariables() (= the clip's vars), getDeclaredVariableSources(),
//     assetUrl(path), fitTextFontSize(text, options)
//   - elements with data-start / data-duration are hidden outside their time window
//     (visibility: hidden !important), like the runtime does
//   - the "hf-seek" event on window every frame, { detail: { time, waitUntil(promise) } }: the
//     picture is taken after the promises given to waitUntil have settled
// Not provided (the importer refuses compositions that need them): Lottie, three.js / WebGL / WebGPU,
// <video>/<audio>, sub-composition files, the runtime's text layout (pretext) and data bridges.
import type { HtmlDriverDef } from '../../core/plugin-types.ts';

function seekTimeline(a: any, t: number): void {
  a.totalTime(0, true);
  if (t >= 0) a.totalTime(t > 0 ? t : 1e-6, false);
}

/** Runs in the clip document after GSAP is loaded, before the document's scripts. */
export const HF_SETUP = String.raw`(function () {
  var w = window;
  var g = w.gsap;
  w.__timelines = w.__timelines || {};
  var fin = function (t) { return typeof t === 'number' && isFinite(t); };
  var hold = function (t) { return t >= 1 ? 1 : 0; };
  var spring = function (b) {
    b = Math.max(0, Math.min(1, b));
    var r = 12 - 6 * b, om = 2 * Math.PI * (1 + 1.5 * b), n = 1 - Math.exp(-r) * Math.cos(om);
    return function (t) {
      if (!fin(t)) return t;
      if (t <= 0) return 0;
      if (t >= 1) return 1;
      return (1 - Math.exp(-r * t) * Math.cos(om * t)) / n;
    };
  };
  var wiggle = function (count, type, amp) {
    var a = amp != null ? amp : type === 'easeInOut' ? 0.08 : type === 'uniform' ? 0.14 : type === 'anticipate' ? 0.12 : 0.16;
    return function (t) {
      if (!fin(t)) return t;
      if (t <= 0) return 0;
      if (t >= 1) return 1;
      var i = type === 'easeInOut' ? a * Math.sin(Math.PI * t) : type === 'uniform' ? a : a * (1 - t);
      return t + (type === 'anticipate' ? -1 : 1) * i * Math.sin(2 * Math.PI * count * t);
    };
  };
  var bezier = function (x1, y1, x2, y2) {
    var B = function (s, p1, p2) { var q = 1 - s; return 3 * q * q * s * p1 + 3 * q * s * s * p2 + s * s * s; };
    return function (t) {
      if (!fin(t)) return t;
      if (t <= 0) return 0;
      if (t >= 1) return 1;
      var lo = 0, hi = 1;
      for (var k = 0; k < 24; k++) { var m = (lo + hi) / 2; if (B(m, x1, x2) < t) lo = m; else hi = m; }
      return B((lo + hi) / 2, y1, y2);
    };
  };
  var N = '([+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?)';
  var reSpring = /^spring\(\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*\)$/;
  var reWiggle = new RegExp('^wiggle\\(\\s*(\\d+)\\s*,\\s*(easeOut|easeInOut|anticipate|uniform)\\s*(?:,\\s*' + N + '\\s*)?\\)$');
  var rePath = new RegExp('^\\s*M\\s*0\\s*,\\s*0\\s+C\\s*' + N + '\\s*,\\s*' + N + '\\s+' + N + '\\s*,\\s*' + N + '\\s+1\\s*,\\s*1\\s*$', 'i');
  var cache = {};
  var parse = function (s) {
    if (typeof s !== 'string') return null;
    var x = s.trim();
    if (Object.prototype.hasOwnProperty.call(cache, x)) return cache[x];
    var f = null, m;
    if (x === 'hold') f = hold;
    else if ((m = reSpring.exec(x))) f = isFinite(+m[1]) ? spring(+m[1]) : null;
    else if ((m = reWiggle.exec(x))) {
      var amp = m[3] === undefined ? null : +m[3];
      f = +m[1] >= 1 && (amp === null || (amp >= 0 && amp <= 1)) ? wiggle(+m[1], m[2], amp) : null;
    } else if (x.indexOf('custom(') === 0 && x.charAt(x.length - 1) === ')' && (m = rePath.exec(x.slice(7, -1)))) {
      var p = [+m[1], +m[2], +m[3], +m[4]];
      f = Math.min(p[0], p[2]) >= 0 && Math.max(p[0], p[2]) <= 1 ? bezier(p[0], p[1], p[2], p[3]) : null;
    }
    cache[x] = f;
    return f;
  };
  if (g && !g.__aveHfEases) {
    var orig = g.parseEase;
    g.parseEase = function (e) { return parse(e) || orig.apply(this, arguments); };
    // "spring(0.4)" inside a tween: GSAP looks up "spring" and calls its config(0.4)
    if (typeof g.registerEase === 'function') {
      g.registerEase('hold', hold);
      ['spring', 'wiggle', 'custom'].forEach(function (n) {
        var e = function (t) { return t; };
        e.config = function () { return parse(n + '(' + Array.prototype.join.call(arguments, ',') + ')') || e; };
        g.registerEase(n, e);
      });
    }
    g.__aveHfEases = true;
  }
  var vars = function () {
    var v = (w.ave && w.ave.vars) || {};
    var o = {};
    for (var k in v) o[k] = v[k];
    return o;
  };
  w.__hyperframes = {
    getVariables: vars,
    getDeclaredVariableSources: function () {
      return Array.prototype.map.call(document.querySelectorAll('[data-composition-variables]'), function (e) { return e.getAttribute('data-composition-variables') || ''; });
    },
    assetUrl: function (p) { return new URL(p, document.baseURI).href; },
    // the largest font size (base, base - step, … min) at which the text fits on one line of maxWidth
    fitTextFontSize: function (text, opt) {
      var o = { maxWidth: 1600, baseFontSize: 78, minFontSize: 42, fontWeight: 900, fontFamily: 'Outfit', step: 2 };
      for (var k in opt || {}) o[k] = opt[k];
      var c = document.createElement('canvas').getContext('2d');
      for (var s = o.baseFontSize; s >= o.minFontSize; s = Math.max(o.minFontSize, s - o.step)) {
        c.font = o.fontWeight + ' ' + s + 'px ' + o.fontFamily;
        if (c.measureText(String(text)).width <= o.maxWidth) return { fontSize: s, fits: true };
        if (s === o.minFontSize) break;
      }
      return { fontSize: o.minFontSize, fits: false };
    }
  };
})();`;

const isAnim = (x: any) => !!x && typeof x.totalTime === 'function' && typeof x.totalDuration === 'function';
const num = (e: Element | null | undefined, a: string): number | undefined => {
  const v = e ? parseFloat(e.getAttribute(a) ?? '') : NaN;
  return Number.isFinite(v) ? v : undefined;
};

const hyperframesDriver: HtmlDriverDef = {
  name: 'hyperframes',
  description:
    'compositions converted from the hyperframes registry (ave import hyperframes): hyperframes eases, window.__timelines (nested compositions from their data-start), window.__hyperframes (getVariables = the clip vars), data-start/data-duration visibility, the "hf-seek" event',
  setup: HF_SETUP,
  detect: (info) => info.runtime === 'hyperframes',
  attach(win, _env) {
    const doc = win.document;
    const hosts = [...doc.querySelectorAll('[data-composition-id]')] as Element[];
    const root = hosts.find((h) => !h.parentElement?.closest('[data-composition-id]')) ?? null;
    const rootId = root?.getAttribute('data-composition-id') ?? null;
    const rootTimelines: any[] = [];
    const nested: Array<{ tl: any; start: number; dur: number }> = [];
    for (const [id, tl] of Object.entries((win.__timelines ?? {}) as Record<string, unknown>)) {
      if (!isAnim(tl)) continue;
      if (typeof (tl as any).pause === 'function') (tl as any).pause();
      const h = hosts.find((x) => x.getAttribute('data-composition-id') === id);
      if (!h || h === root || id === rootId) {
        rootTimelines.push(tl);
      } else {
        nested.push({ tl, start: num(h, 'data-start') ?? 0, dur: num(h, 'data-duration') ?? Infinity });
      }
    }
    if (Array.isArray(win.ave?.__timelines)) {
      for (const tl of win.ave.__timelines) {
        if (isAnim(tl) && !rootTimelines.includes(tl)) {
          if (typeof tl.pause === 'function') tl.pause();
          rootTimelines.push(tl);
        }
      }
    }
    const timed = ([...doc.querySelectorAll('[data-start],[data-duration]')] as HTMLElement[]).filter((e) => e !== root);
    const pending: Array<Promise<unknown>> = (win.__avePending ??= []);
    return {
      seek(t) {
        for (const tl of rootTimelines) seekTimeline(tl, t);
        for (const n of nested) seekTimeline(n.tl, Math.max(0, Math.min(t, n.start + n.dur) - n.start));
        for (const e of timed) {
          const s = num(e, 'data-start') ?? 0;
          const d = num(e, 'data-duration') ?? Infinity;
          if (t < s || t >= s + d) e.style.setProperty('visibility', 'hidden', 'important');
          else if (e.style.getPropertyPriority('visibility') === 'important') e.style.removeProperty('visibility');
        }
        let open = true;
        const detail = {
          time: t,
          waitUntil(p: unknown) {
            if (!open) throw new Error('hf-seek waitUntil() must be called synchronously from the event listener');
            pending.push(Promise.resolve(p));
          },
        };
        try {
          win.dispatchEvent(new win.CustomEvent('hf-seek', { detail }));
        } finally {
          open = false;
        }
      },
      duration() {
        const d = rootTimelines.length ? Math.max(0, ...rootTimelines.map((tl) => tl.totalDuration())) : 0;
        return d > 0 && d < 1e6 ? d : num(root, 'data-duration');
      },
    };
  },
};

export default hyperframesDriver;
