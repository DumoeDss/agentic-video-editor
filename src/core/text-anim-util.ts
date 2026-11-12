// Helpers for text animation plugins.
import { clamp01 } from './anim.ts';

/**
 * Staggered per-unit progress. The whole window (progress 0..1) is shared by `count` units;
 * unit i starts at i * step and lasts `1 - spread` of the window, so the last unit ends at 1.
 * spread = 0 -> all units animate together; spread -> 1 -> strictly one after another.
 */
export function stagger(progress: number, index: number, count: number, spread: number): number {
  if (count <= 1) return clamp01(progress);
  const s = Math.max(0, Math.min(0.98, spread));
  const len = 1 - s;
  const step = s / (count - 1);
  return clamp01((progress - index * step) / len);
}

export { clamp01 };
