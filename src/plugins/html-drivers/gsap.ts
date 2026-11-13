// GSAP driver: the clip's GSAP timelines are put at the clip time every frame.
//
// Which animations follow the clip time:
//   1. timelines the document registers: window.__timelines = {id: tl, …} (hyperframes convention)
//      or ave.timeline(tl);
//   2. otherwise every PAUSED top-level timeline/tween (gsap.timeline({paused: true}));
//   3. otherwise (nothing paused or registered) every top-level animation, from its own start.
// Anything else stays frozen at its start (the GSAP ticker is stopped before the document runs: no
// animation advances on the wall clock), with a warning.
//
// Seeking is history-free: rewind to 0 without callbacks, then play forward to t WITH callbacks
// (at t = 0 forward to 1e-6, so a zero-length tl.set() at 0 always applies).
import type { HtmlDriverDef } from '../../core/plugin-types.ts';
import { GSAP_PLUGINS } from '../../core/html-doc.ts';

export const GSAP_SETUP = `(function () {
  var g = window.gsap;
  if (!g) return;
  // nothing may advance on the wall clock: the clip time is the only time
  g.ticker.remove(g.updateRoot);
  g.ticker.lagSmoothing(0);
  var names = ['CustomEase', 'CustomBounce', 'CustomWiggle', 'DrawSVGPlugin', 'MorphSVGPlugin', 'MotionPathPlugin', 'SplitText', 'TextPlugin', 'ScrambleTextPlugin', 'Physics2DPlugin', 'PhysicsPropsPlugin', 'Flip', 'CSSRulePlugin'];
  var ps = [];
  for (var i = 0; i < names.length; i++) if (window[names[i]]) ps.push(window[names[i]]);
  if (ps.length) g.registerPlugin.apply(g, ps);
})();`;

const isAnim = (x: any) => !!x && typeof x.totalTime === 'function' && typeof x.totalDuration === 'function';

/** Put a GSAP timeline/tween at time t (seconds) regardless of where it was before. */
export function seekGsap(a: any, t: number): void {
  a.totalTime(0, true);
  if (t >= 0) a.totalTime(t > 0 ? t : 1e-6, false);
}

const gsapDriver: HtmlDriverDef = {
  name: 'gsap',
  description:
    'GSAP (default when the document uses gsap): registered (window.__timelines / ave.timeline) or paused timelines follow the clip time; tweens outside them are frozen; Math.random is seeded; the GSAP ticker is stopped',
  vendor: {
    lib: 'gsap',
    // GSAP and the plugins the document uses (by class name or by property: drawSVG, morphSVG,
    // motionPath, text …), in dependency order; a plugin missed here shows as GSAP's "Missing plugin?" warning
    files: (info) => ['gsap.min.js', ...GSAP_PLUGINS.filter((p) => info.gsapPlugins.includes(p)).map((p) => `${p}.min.js`)],
    setup: GSAP_SETUP,
  },
  detect: (info) => info.usesGsap,
  attach(win, env) {
    const gsap = win.gsap;
    if (!gsap) throw new Error('GSAP did not load into the clip (driver "gsap")');
    const named: any[] = [];
    if (win.__timelines && typeof win.__timelines === 'object') named.push(...Object.values(win.__timelines).filter(isAnim));
    if (Array.isArray(win.ave?.__timelines)) named.push(...win.ave.__timelines.filter(isAnim));
    const top: any[] = gsap.globalTimeline.getChildren(false, true, true);
    let mine: any[];
    let how: 'registered' | 'paused' | 'all';
    if (named.length) {
      mine = [...new Set(named)];
      how = 'registered';
    } else {
      const paused = top.filter((a) => a.paused());
      if (paused.length) {
        mine = paused;
        how = 'paused';
      } else {
        mine = top;
        how = 'all';
      }
    }
    const inside = (a: any) => mine.some((m) => m === a || (m.getChildren && m.getChildren(true, true, true).includes(a)));
    const outside = top.filter((a) => !inside(a));
    if (outside.length)
      env.warn(
        `${outside.length} GSAP animation(s) are outside the clip's ${how === 'registered' ? 'registered timeline(s) (window.__timelines / ave.timeline)' : 'paused timeline(s)'} ` +
          `and stay frozen at their start: add them to the timeline (tl.to / tl.from / tl.add)`,
      );
    for (const a of mine) a.pause();
    // what cannot be made deterministic by seeking
    let callbacks = 0;
    let refresh = 0;
    const look = (a: any) => {
      const v = a.vars ?? {};
      if (v.repeatRefresh) refresh++;
      for (const k of ['onStart', 'onUpdate', 'onComplete', 'onRepeat', 'onReverseComplete']) if (typeof v[k] === 'function') callbacks++;
    };
    for (const a of mine) {
      look(a);
      if (a.getChildren) for (const c of a.getChildren(true, true, true)) look(c);
    }
    if (refresh)
      env.warn(`${refresh} GSAP animation(s) use repeatRefresh: values are re-randomized on every repeat in rendering order, so the picture depends on the frames rendered before it (not deterministic); remove repeatRefresh`);
    if (callbacks)
      env.warn(
        `${callbacks} GSAP callback(s) (onStart / onUpdate / onComplete / call()): every frame the timeline is rewound without callbacks and played forward to the frame with them, ` +
          `so a callback that changes the page must give the same result whatever it changed before (going back does not undo it); use tl.set(el, {…}) for state changes`,
      );
    // relative start of adopted top-level animations (case 3): where they sit on the global timeline
    const offset = (a: any) => (how === 'all' ? a.startTime() : 0);
    return {
      seek(t) {
        for (const a of mine) seekGsap(a, t - offset(a));
      },
      duration() {
        const d = Math.max(0, ...mine.map((a) => offset(a) + a.totalDuration()));
        return d > 1e6 ? undefined : d;
      },
    };
  },
};

export default gsapDriver;
