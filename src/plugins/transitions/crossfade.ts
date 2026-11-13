// Cross-dissolve: A fades out while B fades in (linear in premultiplied color, so no dip in brightness).
import type { TransitionDef } from '../../core/plugin-types.ts';

const crossfade: TransitionDef = {
  name: 'crossfade',
  description: 'cross-dissolve between the two clips',
  params: {},
  defaultEase: 'linear',
  category: 'dissolve',
  render({ ctx, from, to, progress }) {
    ctx.globalAlpha = 1 - progress;
    ctx.drawImage(from, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = progress;
    ctx.drawImage(to, 0, 0);
  },
};

export default crossfade;
