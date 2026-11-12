// Standard easing curves (Penner). Each entry maps linear progress 0..1 to eased progress.
import type { EasingDef } from '../../core/plugin-types.ts';

const PI = Math.PI;
const c1 = 1.70158;
const c2 = c1 * 1.525;
const c3 = c1 + 1;
const c4 = (2 * PI) / 3;
const c5 = (2 * PI) / 4.5;

function bounceOut(x: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
  if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
  return n1 * (x -= 2.625 / d1) * x + 0.984375;
}

const e = (name: string, description: string, fn: (t: number) => number): EasingDef => ({ name, description, fn });

const easings: EasingDef[] = [
  e('linear', 'constant speed', (t) => t),
  e('hold', 'no interpolation: keep the previous value until the key is reached', (t) => (t < 1 ? 0 : 1)),
  // generic names = cubic
  e('easeIn', 'accelerate (cubic)', (t) => t * t * t),
  e('easeOut', 'decelerate (cubic)', (t) => 1 - Math.pow(1 - t, 3)),
  e('easeInOut', 'accelerate then decelerate (cubic)', (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)),
  e('easeInSine', 'gentle accelerate', (t) => 1 - Math.cos((t * PI) / 2)),
  e('easeOutSine', 'gentle decelerate', (t) => Math.sin((t * PI) / 2)),
  e('easeInOutSine', 'gentle accelerate/decelerate', (t) => -(Math.cos(PI * t) - 1) / 2),
  e('easeInQuad', 'quadratic accelerate', (t) => t * t),
  e('easeOutQuad', 'quadratic decelerate', (t) => 1 - (1 - t) * (1 - t)),
  e('easeInOutQuad', 'quadratic in/out', (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)),
  e('easeInCubic', 'cubic accelerate', (t) => t * t * t),
  e('easeOutCubic', 'cubic decelerate', (t) => 1 - Math.pow(1 - t, 3)),
  e('easeInOutCubic', 'cubic in/out', (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)),
  e('easeInQuart', 'quartic accelerate', (t) => t * t * t * t),
  e('easeOutQuart', 'quartic decelerate', (t) => 1 - Math.pow(1 - t, 4)),
  e('easeInOutQuart', 'quartic in/out', (t) => (t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2)),
  e('easeInQuint', 'quintic accelerate', (t) => t * t * t * t * t),
  e('easeOutQuint', 'quintic decelerate', (t) => 1 - Math.pow(1 - t, 5)),
  e('easeInOutQuint', 'quintic in/out', (t) => (t < 0.5 ? 16 * t * t * t * t * t : 1 - Math.pow(-2 * t + 2, 5) / 2)),
  e('easeInExpo', 'exponential accelerate', (t) => (t === 0 ? 0 : Math.pow(2, 10 * t - 10))),
  e('easeOutExpo', 'exponential decelerate (snappy)', (t) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t))),
  e('easeInOutExpo', 'exponential in/out', (t) =>
    t === 0 ? 0 : t === 1 ? 1 : t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2,
  ),
  e('easeInCirc', 'circular accelerate', (t) => 1 - Math.sqrt(1 - Math.pow(t, 2))),
  e('easeOutCirc', 'circular decelerate', (t) => Math.sqrt(1 - Math.pow(t - 1, 2))),
  e('easeInOutCirc', 'circular in/out', (t) =>
    t < 0.5 ? (1 - Math.sqrt(1 - Math.pow(2 * t, 2))) / 2 : (Math.sqrt(1 - Math.pow(-2 * t + 2, 2)) + 1) / 2,
  ),
  e('easeInBack', 'pull back, then accelerate (undershoots)', (t) => c3 * t * t * t - c1 * t * t),
  e('easeOutBack', 'overshoot then settle', (t) => 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2)),
  e('easeInOutBack', 'undershoot at start, overshoot at end', (t) =>
    t < 0.5
      ? (Math.pow(2 * t, 2) * ((c2 + 1) * 2 * t - c2)) / 2
      : (Math.pow(2 * t - 2, 2) * ((c2 + 1) * (t * 2 - 2) + c2) + 2) / 2,
  ),
  e('easeInElastic', 'elastic wind-up', (t) =>
    t === 0 ? 0 : t === 1 ? 1 : -Math.pow(2, 10 * t - 10) * Math.sin((t * 10 - 10.75) * c4),
  ),
  e('easeOutElastic', 'elastic spring settle', (t) =>
    t === 0 ? 0 : t === 1 ? 1 : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1,
  ),
  e('easeInOutElastic', 'elastic in/out', (t) =>
    t === 0
      ? 0
      : t === 1
        ? 1
        : t < 0.5
          ? -(Math.pow(2, 20 * t - 10) * Math.sin((20 * t - 11.125) * c5)) / 2
          : (Math.pow(2, -20 * t + 10) * Math.sin((20 * t - 11.125) * c5)) / 2 + 1,
  ),
  e('easeOutBounce', 'bounce at the end', bounceOut),
  e('easeInBounce', 'bounce at the start', (t) => 1 - bounceOut(1 - t)),
  e('easeInOutBounce', 'bounce in/out', (t) => (t < 0.5 ? (1 - bounceOut(1 - 2 * t)) / 2 : (1 + bounceOut(2 * t - 1)) / 2)),
];

export default easings;
