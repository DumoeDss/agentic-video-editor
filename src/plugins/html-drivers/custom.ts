// Custom: the document positions itself. It registers a function that gets the clip time:
//   ave.onSeek((t, vars) => { … })      or      window.__seek = (t) => { … }
// The function must only depend on t (and the vars): it is called for frames in any order.
// ave.onSeek hooks run for every HTML clip (after the driver); this driver loads no library.
import type { HtmlDriverDef } from '../../core/plugin-types.ts';

export function runSeekHooks(win: any, t: number): void {
  const fns: any[] = Array.isArray(win.ave?.__seek) ? win.ave.__seek : [];
  for (const fn of fns) fn(t, win.ave.vars);
  if (typeof win.__seek === 'function') win.__seek(t);
}

const customDriver: HtmlDriverDef = {
  name: 'custom',
  description: 'the document positions itself: ave.onSeek((t, vars) => …) or window.__seek = (t) => … is called with the clip time every frame (no library loaded)',
  detect: (info) => info.hasSeekHook,
  attach(win, env) {
    const has = (Array.isArray(win.ave?.__seek) && win.ave.__seek.length > 0) || typeof win.__seek === 'function';
    if (!has) env.warn('driver "custom": the document registers no seek function (ave.onSeek(fn) or window.__seek = fn); it will not move');
    return {
      seek(t) {
        runSeekHooks(win, t);
      },
    };
  },
};

export default customDriver;
