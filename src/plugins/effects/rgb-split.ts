// Chromatic aberration: red and blue channels shifted in opposite directions.
import type { EffectDef } from '../../core/plugin-types.ts';
import { animNum } from '../../core/schema-parts.ts';

const rgbSplit: EffectDef = {
  name: 'rgbSplit',
  category: 'stylize',
  description: 'chromatic aberration: shifts red by `amount` px along `angle` and blue the opposite way',
  params: {
    amount: animNum('shift in pixels').default(6),
    angle: animNum('direction in degrees').default(0),
  },
  spread: (p, env) => Math.abs(p.amount) * env.scale + 2,
  layer(ctx, rect, p, env) {
    const d = p.amount * env.scale;
    const dx = Math.round(Math.cos((p.angle * Math.PI) / 180) * d);
    const dy = Math.round(Math.sin((p.angle * Math.PI) / 180) * d);
    if (!dx && !dy) return;
    const { x, y, w, h } = rect;
    const src = ctx.getImageData(x, y, w, h).data;
    const out = ctx.createImageData(w, h);
    const o = out.data;
    const at = (xx: number, yy: number) => (xx < 0 || yy < 0 || xx >= w || yy >= h ? -1 : (yy * w + xx) * 4);
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        const i = (yy * w + xx) * 4;
        const ir = at(xx - dx, yy - dy);
        const ib = at(xx + dx, yy + dy);
        const ar = ir < 0 ? 0 : src[ir + 3];
        const ag = src[i + 3];
        const ab = ib < 0 ? 0 : src[ib + 3];
        const a = Math.max(ar, ag, ab);
        if (a === 0) continue;
        // combine premultiplied channels, then un-premultiply for ImageData
        o[i] = Math.round(((ir < 0 ? 0 : src[ir]) * ar) / a);
        o[i + 1] = Math.round((src[i + 1] * ag) / a);
        o[i + 2] = Math.round(((ib < 0 ? 0 : src[ib + 2]) * ab) / a);
        o[i + 3] = a;
      }
    }
    ctx.putImageData(out, x, y);
  },
};

export default rgbSplit;
