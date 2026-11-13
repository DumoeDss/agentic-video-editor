// Turn a GPU transition / effect of the project into a shader run for the GPU host.
import type { EffectDef, TransitionDef, UniformValue } from '../../core/plugin-types.ts';
import { hash32 } from '../../core/random.ts';
import type { RProject } from '../../core/types.ts';
import { gpu, ShaderError, type EffectRun, type GpuHost, type RunEnv, type TransitionRun } from './host.ts';
import { autoUniforms, customUniforms } from './uniforms.ts';

const usesBackdrop = (glsl: string) => /\b(backdrop|getBackdrop)\b/.test(glsl);

export function isGpuEffect(e: EffectDef | undefined): boolean {
  return !!e && (!!e.gpu || !!e.custom);
}

export function isGpuTransition(t: TransitionDef | undefined): boolean {
  return !!t && (!!t.gpu || !!t.custom);
}

/** Stable per-clip, per-effect seed (0..65535). */
export function fxSeed(key: string, index: number): number {
  return hash32(key, index) & 0xffff;
}

export function effectRun(
  def: EffectDef,
  params: any,
  project: RProject,
  where: string,
  size: { width: number; height: number; scale: number },
  env: RunEnv,
): EffectRun {
  if (def.custom) {
    const a = project.assets[params.asset];
    const info = a?.shader;
    if (!info) throw new ShaderError(`custom shader "${params.src}" (${where}) was not loaded`);
    return {
      label: `custom shader effect "${params.src}" (${where})`,
      file: params.src,
      passes: [{ glsl: info.source }],
      params,
      uniforms: customUniforms(info.params, params.params ?? {}),
      env,
      backdrop: info.backdrop,
    };
  }
  const g = def.gpu!;
  const uniforms: Record<string, UniformValue> = { ...autoUniforms(def.params, params), ...(g.uniforms ? g.uniforms(params, size) : {}) };
  return { label: `effect "${def.name}" (${where})`, passes: g.passes, params, uniforms, env, backdrop: g.passes.some((p) => usesBackdrop(p.glsl)) };
}

export function transitionRun(def: TransitionDef, params: any, project: RProject, where: string, size: { width: number; height: number; scale: number }, env: RunEnv): TransitionRun {
  if (def.custom) {
    const a = project.assets[params.asset];
    const info = a?.shader;
    if (!info) throw new ShaderError(`custom shader "${params.src}" (${where}) was not loaded`);
    return { label: `custom shader transition "${params.src}" (${where})`, file: params.src, glsl: info.source, uniforms: customUniforms(info.params, params.params ?? {}), env };
  }
  const g = def.gpu!;
  return { label: `transition "${def.name}" (${where})`, glsl: g.passes[0].glsl, uniforms: { ...autoUniforms(def.params, params), ...(g.uniforms ? g.uniforms(params, size) : {}) }, env };
}

/**
 * Run GPU work for `frame`. Shader errors become "[ave:shader:fatal:<frame>]" (the CLI reports them
 * as they are); a lost WebGL context "[ave:webgl:retry:<frame>]" (the frames are rendered again).
 */
export function withGpu<T>(frame: number, fn: (g: GpuHost) => T): T {
  let g: GpuHost;
  try {
    g = gpu();
    const res = fn(g);
    if (g.gl.isContextLost()) throw new Error(`[ave:webgl:retry:${frame}] the WebGL context of GPU transitions/effects was lost while drawing frame ${frame} (GPU out of memory or driver reset); it is re-created and the frame drawn again`);
    return res;
  } catch (e) {
    if (e instanceof ShaderError) {
      const err = new Error(`[ave:shader:fatal:${frame}] ${e.message}`);
      err.stack = err.message;
      throw err;
    }
    throw e;
  }
}
