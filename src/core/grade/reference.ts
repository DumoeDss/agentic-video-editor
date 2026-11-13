// CPU reference of a grade stack for one color (point operations only): what the GPU must compute.
// Used by the tests (GPU vs CPU), `ave color sample --cpu` and LUT export checks.
import { reg } from '../hub.ts';
import type { V3 } from './matrix.ts';
import { fromDisplayCpu, idtCpu, odtCpu, type InputSpace } from './spaces.ts';
import type { GradeEnv } from './types.ts';

export interface CpuStage {
  layer: number;
  type: string;
  name?: string;
  /** working space (ACEScct) after the layer */
  working: V3;
  /** display value (Rec.709 gamma 2.4, not clipped) after the layer */
  display: V3;
}

/**
 * Run evaluated, enabled layers on one input color (straight, 0..1, in the clip's input space).
 * Layers without a CPU reference (effect layers, spatial parts) make it return null.
 */
export function gradeCpu(layers: Array<Record<string, any>>, input: InputSpace, v: V3, env: GradeEnv = { width: 1, height: 1, frame: 0, local: 0 }): { stages: CpuStage[]; working0: V3; out: V3 } | null {
  let x = idtCpu(input, v);
  const working0 = x;
  const stages: CpuStage[] = [];
  for (const [i, l] of layers.entries()) {
    if (l.enabled === false) continue;
    const def = reg().gradeLayers.get(l.type);
    if (!def?.cpu) return null;
    const a = Math.max(0, Math.min(1, l.opacity ?? 1));
    const xin: V3 = def.domain === 'display' ? odtCpu(x) : x;
    const y0 = def.cpu(l, xin, env);
    const y = def.domain === 'display' ? fromDisplayCpu(y0) : y0;
    x = [x[0] + (y[0] - x[0]) * a, x[1] + (y[1] - x[1]) * a, x[2] + (y[2] - x[2]) * a];
    stages.push({ layer: i, type: l.type, name: l.name, working: x, display: odtCpu(x) });
  }
  return { stages, working0, out: odtCpu(x) };
}
