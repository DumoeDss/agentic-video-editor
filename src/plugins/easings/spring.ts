// A damped-spring easing (overshoots slightly, settles at 1). Deterministic closed form.
import type { EasingDef } from '../../core/plugin-types.ts';

const spring: EasingDef = {
  name: 'spring',
  description: 'damped spring: quick overshoot (~8%) then settles',
  fn: (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    const zeta = 0.62;
    const omega = 12;
    const wd = omega * Math.sqrt(1 - zeta * zeta);
    const v = 1 - Math.exp(-zeta * omega * t) * (Math.cos(wd * t) + ((zeta * omega) / wd) * Math.sin(wd * t));
    // normalize so that f(1) == 1 exactly
    const end = 1 - Math.exp(-zeta * omega) * (Math.cos(wd) + ((zeta * omega) / wd) * Math.sin(wd));
    return v / end;
  },
};

export default spring;
