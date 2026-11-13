// A pixel grid with coordinates over a rendered frame (`ave frame … --grid`): lines every `step` canvas
// pixels, labelled along the top and left edges. On a media file the canvas is the media, so the labels are
// source pixels — what "crop": { "rect": [x, y, w, h] } takes. Runs in the render page.
import type { Ctx2D } from '../core/plugin-types.ts';

/** A round step giving about 12 lines across `width`. */
export function gridStep(width: number): number {
  const steps = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000];
  return steps.find((s) => width / s <= 16) ?? 2000;
}

export function drawPixelGrid(ctx: Ctx2D, step: number, scale: number, width: number, height: number): void {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  ctx.globalCompositeOperation = 'source-over';
  const line = (x0: number, y0: number, x1: number, y1: number, major: boolean) => {
    for (const [color, w] of [
      ['rgba(0,0,0,0.55)', major ? 3 : 2],
      [major ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.45)', 1],
    ] as const) {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
  };
  const px = (v: number) => Math.round(v * scale) + 0.5;
  for (let x = step, i = 1; x < width; x += step, i++) line(px(x), 0, px(x), H, i % 5 === 0);
  for (let y = step, i = 1; y < height; y += step, i++) line(0, px(y), W, px(y), i % 5 === 0);
  const fontPx = Math.max(10, Math.round(13 * Math.max(scale, 0.7)));
  ctx.font = `600 ${fontPx}px Consolas, "Cascadia Mono", monospace`;
  ctx.textBaseline = 'top';
  const label = (text: string, x: number, y: number) => {
    const w = ctx.measureText(text).width + 6;
    const lx = Math.min(Math.max(0, x), W - w);
    const ly = Math.min(Math.max(0, y), H - fontPx - 4);
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.fillRect(lx, ly, w, fontPx + 4);
    ctx.fillStyle = '#ffe66d';
    ctx.fillText(text, lx + 3, ly + 2);
  };
  // labels: every line while they fit, else every other / fifth
  const every = (n: number) => Math.max(1, Math.ceil(((String(Math.max(width, height)).length * 0.62 + 1) * fontPx) / (step * scale * n)));
  const kx = every(1);
  for (let x = step, i = 1; x < width; x += step, i++) if (i % kx === 0) label(String(x), px(x) + 2, 2);
  const ky = Math.max(1, Math.ceil((fontPx + 6) / (step * scale)));
  for (let y = step, i = 1; y < height; y += step, i++) if (i % ky === 0) label(String(y), 2, px(y) + 2);
  label(`${width}×${height} px, grid ${step}`, W, H);
  ctx.restore();
}
