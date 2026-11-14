// Beat pulses: an animatable value written as { "pulse": { … } } is turned into keyframes when the project
// is resolved — `base`, rising to `peak` on every beat (downbeat, bar, half beat, or listed time) between
// `from` and `to`, falling back to `base` over `decay` seconds. Pure: the keyframes are a function of the
// spec, the beat grid (beat map or bpm) and the clip's place on the timeline.
//
//   "scale":  { "pulse": { "on": "beats", "from": "@chorus", "to": "@chorus+8bar", "base": 1, "peak": 1.04, "decay": 0.3 } }
//   "amount": { "pulse": { "on": "downbeats", "base": 0, "peak": 12, "decay": 0.4 } }      (a GPU effect param)
//   "opacity": { "pulse": { "on": ["@drop", "@drop+4bar"], "base": 0, "peak": 0.8, "decay": 0.5 } }   (flashes)
import { gridBeatIndex, gridBeatTime, hasGrid, type BeatGrid } from './timeexpr.ts';

export interface PulseSpec {
  on: 'beats' | 'downbeats' | 'bars' | 'halfbeats' | Array<number | string>;
  from?: number | string;
  to?: number | string;
  every?: number;
  /** offset (beats) of the hits: 1 with "downbeats" = the second beat of every bar */
  shift?: number;
  base: unknown;
  peak: unknown;
  attack?: number;
  decay?: number;
  ease?: string;
}

export interface PulseEnv {
  /** absolute time (s) of the clip's start and its length */
  absStart: number;
  duration: number;
  grid: BeatGrid;
  /** absolute time of a time expression (or seconds) */
  position(v: number | string): number;
}

export class PulseError extends Error {}

/** The absolute hit times of a pulse inside [from, to). */
export function pulseHits(spec: PulseSpec, env: PulseEnv): number[] {
  const from = spec.from === undefined ? env.absStart : env.position(spec.from);
  const to = spec.to === undefined ? env.absStart + env.duration : env.position(spec.to);
  if (!(to > from)) throw new PulseError(`"to" (${to.toFixed(3)}s) must be after "from" (${from.toFixed(3)}s)`);
  const every = Math.max(1, Math.round(spec.every ?? 1));
  let hits: number[];
  if (Array.isArray(spec.on)) hits = spec.on.map((v) => env.position(v)).sort((a, b) => a - b);
  else {
    if (!hasGrid(env.grid)) throw new PulseError(`"on": "${spec.on}" needs the beat grid: set "beats" (ave beats <song> --project) or "bpm" on the project, or list the times ("on": [12.5, "@drop"])`);
    const step = spec.on === 'halfbeats' ? 0.5 : spec.on === 'beats' ? 1 : env.grid.beatsPerBar;
    const shift = spec.shift ?? 0;
    const k0 = Math.ceil((gridBeatIndex(env.grid, from) - shift) / step - 1e-9);
    const k1 = Math.floor((gridBeatIndex(env.grid, to) - shift) / step - 1e-9);
    hits = [];
    for (let k = k0; k <= k1 && hits.length < 20000; k++) hits.push(gridBeatTime(env.grid, k * step + shift));
  }
  return hits.filter((t) => t >= from - 1e-9 && t < to - 1e-9).filter((_, i) => i % every === 0);
}

/** Keyframes (clip-local times) of a pulse. */
export function expandPulse(spec: PulseSpec, env: PulseEnv): Array<{ t: number; v: unknown; ease: string }> {
  const attack = Math.max(0, spec.attack ?? 0);
  const decay = spec.decay ?? 0.25;
  if (!(decay > 0)) throw new PulseError(`"decay" must be > 0 seconds, got ${decay}`);
  const ease = spec.ease ?? 'easeOutCubic';
  const D = env.duration;
  const hits = pulseHits(spec, env)
    .map((t) => Math.round((t - env.absStart) * 1e6) / 1e6) // µs: a beat that falls on a frame shows on that frame
    .filter((t) => t > -decay && t - attack < D);
  const keys: Array<{ t: number; v: unknown; ease: string }> = [];
  const push = (t: number, v: unknown, e: string) => {
    const last = keys[keys.length - 1];
    if (last && t <= last.t + 1e-6) {
      if (Math.abs(t - last.t) <= 1e-6) {
        last.v = v;
        last.ease = e;
      }
      return;
    }
    keys.push({ t, v, ease: e });
  };
  push(Math.min(0, hits.length ? hits[0] - attack - 1e-3 : 0), spec.base, 'linear');
  hits.forEach((h, i) => {
    const next = hits[i + 1];
    if (attack > 0) push(Math.max(keys[keys.length - 1].t + 1e-4, Math.round((h - attack) * 1e6) / 1e6), spec.base, 'linear');
    push(h, spec.peak, attack > 0 ? 'easeInQuad' : 'hold');
    // back to base after `decay`, or just before the next hit rises
    let back = h + decay;
    if (next !== undefined) back = Math.min(back, next - attack - 1e-3);
    if (back > h + 1e-4) push(back, spec.base, ease);
  });
  // a single key holds its value: a pulse with no hit in the clip is just `base`
  return keys.filter((k) => k.t >= -decay && k.t <= D + decay);
}
