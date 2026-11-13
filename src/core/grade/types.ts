// Grade layers (the "grade" stack of a clip, group or adjustment layer): plugin interface.
// One file per layer type under src/plugins/grade-layers/ + one line in its index.ts (docs/color.md).
import type { z } from 'zod';
import type { EntryBase } from '../registry.ts';
import type { UniformValue } from '../plugin-types.ts';
import type { V3 } from './matrix.ts';

/** How a parameter is shown by `ave list grade` and the color page. */
export interface GradeParamMeta {
  kind: 'number' | 'wheel' | 'enum' | 'bool' | 'curve' | 'string';
  description: string;
  default: unknown;
  /** validation bounds (per component for wheels) */
  min?: number;
  max?: number;
  /** typical range for sliders / the response of the controls */
  ui?: [number, number];
  unit?: string;
  options?: readonly string[];
  animatable: boolean;
}

/** What a layer's code can use at render time. */
export interface GradeEnv {
  /** size of the graded picture in pixels */
  width: number;
  height: number;
  frame: number;
  /** clip-local time (s) */
  local: number;
}

/** GLSL of one point layer inside the fused grading shader. */
export interface GradeStageGlsl {
  /** uniforms and helper functions; every name starts with the layer's prefix */
  decls: string;
  /**
   * Statements that transform `vec3 x` (in the layer's domain). Also available: `vec3 xin` (the
   * layer's input in the same domain), `ivec2 P` (pixel), `vec2 POS` (box coordinates, project px).
   */
  body: string;
}

/** A float table a stage reads with texelFetch (RGBA texels, row-major); `key` names the contents. */
export interface GradeData {
  key: string;
  width: number;
  height: number;
  /** width × height × 4 floats */
  data: Float32Array;
}

export interface GradeLayerDef extends EntryBase {
  /** zod shape of the layer's own parameters (validation; defaults filled in) */
  params: z.ZodRawShape;
  /** metadata of the parameters (list, docs, editor) */
  meta: Record<string, GradeParamMeta>;
  /** full schema of the layer object (usually layerSchema(name, params) from src/plugins/grade-layers/common.ts) */
  schema(): z.ZodType;
  /** "point": a stage of the fused shader; "effect": runs a GPU effect of the effects registry (its own passes) */
  kind: 'point' | 'effect';
  /** the domain the stage works in: "log" = ACEScct (working space), "display" = Rec.709 gamma 2.4 */
  domain?: 'log' | 'display';
  /** everything in the evaluated params that changes the generated GLSL (the rest are uniforms) */
  structure?(p: any): string;
  glsl?(p: any, pre: string): GradeStageGlsl;
  uniforms?(p: any, pre: string, env: GradeEnv): Record<string, UniformValue>;
  /** the stage needs the blurred luminance (ACEScct) of its input: bound as sampler `${pre}blur` */
  needsBlur?(p: any): boolean;
  /** float tables the stage reads (curves, LUTs): bound as sampler `${pre}${name}`, cached on the GPU by key */
  data?(p: any, env: GradeEnv): Record<string, GradeData>;
  /** a spatial part (neighbours) that a LUT cannot hold: its description, or null (ave lut export) */
  spatial?(p: any): string | null;
  /** the same parameters without the spatial part */
  withoutSpatial?(p: any): any;
  /** CPU reference of the stage (no spatial part): x in the layer's domain */
  cpu?(p: any, x: V3, env: GradeEnv): V3;
  /** true when the layer changes nothing */
  neutral?(p: any): boolean;
}
