// CSS animations and Web Animations: every animation of the clip's document is paused and put at the
// clip time (its own time = clip time: animations count from the clip start, delays included).
// Always active for every HTML clip (whatever the driver): otherwise CSS animations would run on
// the wall clock. Choose it as the driver for documents without GSAP.
import type { HtmlDriverDef } from '../../core/plugin-types.ts';

export function pinAnimations(doc: any, t: number): void {
  for (const a of doc.getAnimations()) {
    a.pause();
    a.currentTime = t * 1000;
  }
}

const cssDriver: HtmlDriverDef = {
  name: 'css',
  description: 'CSS animations and Web Animations (element.animate) are paused and put at the clip time (default for documents without GSAP); always active',
  detect: (info) => info.usesCssAnimation,
  attach(win) {
    return {
      seek(t) {
        pinAnimations(win.document, t);
      },
      duration() {
        let d = 0;
        for (const a of win.document.getAnimations()) {
          const end = a.effect?.getComputedTiming?.().endTime;
          if (typeof end === 'number' && Number.isFinite(end)) d = Math.max(d, end / 1000);
          else return undefined;
        }
        return d || undefined;
      },
    };
  },
};

export default cssDriver;
