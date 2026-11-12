import type { RProject } from '../core/types.ts';

/** Output size in device pixels for a render scale (even numbers, as yuv420p video needs). */
export function outputSizeFor(project: Pick<RProject, 'width' | 'height'>, scale: number): { width: number; height: number } {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return { width: even(project.width * scale), height: even(project.height * scale) };
}
