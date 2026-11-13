// The GPU path of the renderer: one WebGL2 context per page runs transition and effect shaders.
//
// Pixels move between the renderer's CPU canvases and the GPU only like this:
//   CPU canvas --texImage2D(canvas, sub-rectangle)--> texture --shader passes--> texture
//   --readPixels--> Uint8Array --putImageData--> CPU canvas
// A GPU-backed image is never drawn into a renderer canvas: with the GPU on, Chrome would move such
// a canvas to GPU rasterization and its text/gradients would come out slightly different (see
// src/web/modules.ts). A chain of effects runs on the GPU in one go: one upload, N passes (half-float
// intermediates), one read-back.
import type { ShaderPass, UniformValue } from '../../core/plugin-types.ts';
import { fragmentSource, VERTEX } from './prelude.ts';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Built-in uniform values of one shader run. */
export interface RunEnv {
  time: number;
  frame: number;
  progress: number;
  pxScale: number;
  seed: number;
  /** effects on a clip: the clip's bounds inside the region, uv (y up) x0, y0, x1, y1 */
  contentRect?: [number, number, number, number];
}

export interface EffectRun {
  /** for messages: 'effect "bloom" on clip "title"' */
  label: string;
  /** custom shader file (for messages): path shown with line numbers */
  file?: string;
  passes: ShaderPass[];
  params: any;
  uniforms: Record<string, UniformValue>;
  env: RunEnv;
  backdrop: boolean;
}

export interface TransitionRun {
  label: string;
  file?: string;
  glsl: string;
  uniforms: Record<string, UniformValue>;
  env: RunEnv;
}

export interface GpuStats {
  uploads: number;
  uploadMs: number;
  passes: number;
  passMs: number;
  readbacks: number;
  readMs: number;
  compiles: number;
  compileMs: number;
  renderer: string;
}

/** A shader error the CLI can classify ("[ave:shader:fatal:<frame>] …"). */
export class ShaderError extends Error {}

interface Uni {
  loc: WebGLUniformLocation;
  type: number;
}
interface Program {
  prog: WebGLProgram;
  uniforms: Map<string, Uni>;
  samplers: string[];
}
interface Tex {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
  half: boolean;
}

const now = () => performance.now();

function formatLog(log: string, offset: number, file: string | undefined, source: string): string {
  const lines = source.split('\n');
  return log
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => {
      // ANGLE: "ERROR: 0:12: 'foo' : undeclared identifier"
      const m = /^(ERROR|WARNING):\s*\d+:(\d+):\s*(.*)$/.exec(l.trim());
      if (!m) return `  ${l.trim()}`;
      const n = parseInt(m[2], 10) - offset;
      if (n < 1) return `  ${m[1].toLowerCase()} in the tool's prelude (line ${m[2]}): ${m[3]}`;
      const code = lines[n - 1]?.trim();
      return `  ${file ? `${file}:${n}` : `line ${n}`}: ${m[3]}${code ? `\n      ${n} | ${code}` : ''}`;
    })
    .join('\n');
}

export class GpuHost {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext;
  private half: boolean;
  private programs = new Map<string, Program>();
  private free: Tex[] = [];
  private vao: WebGLVertexArrayObject;
  private readBuf = new Uint8Array(0);
  private vs: WebGLShader;
  lost = false;
  stats: GpuStats;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1;
    this.canvas.height = 1;
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
    });
    const gl = this.canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: false, depth: false, stencil: false });
    if (!gl) throw new ShaderError('WebGL2 is not available in this browser: GPU transitions/effects cannot run (try AVE_GPU=software)');
    this.gl = gl;
    this.half = !!gl.getExtension('EXT_color_buffer_float');
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    this.stats = { uploads: 0, uploadMs: 0, passes: 0, passMs: 0, readbacks: 0, readMs: 0, compiles: 0, compileMs: 0, renderer: String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) };
    this.vs = this.shader(gl.VERTEX_SHADER, VERTEX, 'vertex', 0, undefined, VERTEX);
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
  }

  // ------------------------------------------------------------------ programs
  private shader(type: number, text: string, label: string, offset: number, file: string | undefined, authorSource: string): WebGLShader {
    const gl = this.gl;
    const s = gl.createShader(type)!;
    gl.shaderSource(s, text);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      const log = gl.getShaderInfoLog(s) ?? '';
      gl.deleteShader(s);
      throw new ShaderError(`${label}: the shader does not compile:\n${formatLog(log, offset, file, authorSource)}`);
    }
    return s;
  }

  private program(kind: 'transition' | 'effect', glsl: string, passNames: string[], label: string, file?: string): Program {
    const key = `${kind}|${passNames.join(',')}|${glsl}`;
    let p = this.programs.get(key);
    if (p) return p;
    const t0 = now();
    const gl = this.gl;
    const src = fragmentSource(kind, glsl, passNames);
    const fs = this.shader(gl.FRAGMENT_SHADER, src.text, label, src.offset, file, glsl);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, this.vs);
    gl.attachShader(prog, fs);
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new ShaderError(`${label}: the shader does not link:\n${formatLog(gl.getProgramInfoLog(prog) ?? '', src.offset, file, glsl)}`);
    }
    const uniforms = new Map<string, Uni>();
    const samplers: string[] = [];
    const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(prog, i)!;
      const name = info.name.replace(/\[0\]$/, '');
      uniforms.set(name, { loc: gl.getUniformLocation(prog, info.name)!, type: info.type });
      if (info.type === gl.SAMPLER_2D) samplers.push(name);
    }
    p = { prog, uniforms, samplers };
    this.programs.set(key, p);
    this.stats.compiles++;
    this.stats.compileMs += now() - t0;
    return p;
  }

  /** Compile (and cache) a shader without running it; throws ShaderError with file:line messages. */
  check(kind: 'transition' | 'effect', passes: ShaderPass[], label: string, file?: string): void {
    const names: string[] = [];
    for (const ps of passes) {
      this.program(kind, ps.glsl, [...names], label, file);
      if (ps.name) names.push(ps.name);
    }
  }

  // ------------------------------------------------------------------ textures
  private texture(w: number, h: number, half: boolean): Tex {
    const i = this.free.findIndex((t) => t.w === w && t.h === h && t.half === half);
    if (i >= 0) return this.free.splice(i, 1)[0];
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (half) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo, w, h, half };
  }

  private release(t: Tex): void {
    this.free.push(t);
    // keep the pool small: at 1080p a half-float texture is 16 MB
    while (this.free.length > 12) {
      const old = this.free.shift()!;
      this.gl.deleteTexture(old.tex);
      this.gl.deleteFramebuffer(old.fbo);
    }
  }

  /** Upload a rectangle of a CPU canvas (premultiplied on upload). */
  private upload(src: HTMLCanvasElement, r: Rect): Tex {
    const t0 = now();
    const gl = this.gl;
    const t = this.texture(r.w, r.h, false);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    {
      // WebGL2: a sub-rectangle of a canvas source via UNPACK_SKIP_PIXELS / UNPACK_SKIP_ROWS; the
      // texture's storage already exists (pool), so only the pixels are sent
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, r.x);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, r.y);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, r.w, r.h, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    }
    this.stats.uploads++;
    this.stats.uploadMs += now() - t0;
    return t;
  }

  /** Read the (final, 8-bit straight-alpha) texture back into `out` at (x, y). */
  private readback(t: Tex, out: CanvasRenderingContext2D, x: number, y: number): void {
    const t0 = now();
    const gl = this.gl;
    const n = t.w * t.h * 4;
    if (this.readBuf.length < n) this.readBuf = new Uint8Array(n);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.UNSIGNED_BYTE, this.readBuf, 0);
    const img = new ImageData(new Uint8ClampedArray(this.readBuf.buffer, 0, n), t.w, t.h);
    out.putImageData(img, x, y);
    this.stats.readbacks++;
    this.stats.readMs += now() - t0;
  }

  // ------------------------------------------------------------------ drawing
  private setUniforms(p: Program, values: Record<string, UniformValue>): void {
    const gl = this.gl;
    for (const [name, u] of p.uniforms) {
      const v = values[name];
      if (v === undefined) continue;
      const a = Array.isArray(v) ? v : [typeof v === 'boolean' ? (v ? 1 : 0) : v];
      switch (u.type) {
        case gl.FLOAT:
          gl.uniform1f(u.loc, a[0] ?? 0);
          break;
        case gl.FLOAT_VEC2:
          gl.uniform2f(u.loc, a[0] ?? 0, a[1] ?? 0);
          break;
        case gl.FLOAT_VEC3:
          gl.uniform3f(u.loc, a[0] ?? 0, a[1] ?? 0, a[2] ?? 0);
          break;
        case gl.FLOAT_VEC4:
          gl.uniform4f(u.loc, a[0] ?? 0, a[1] ?? 0, a[2] ?? 0, a[3] ?? 1);
          break;
        case gl.INT:
        case gl.BOOL:
          gl.uniform1i(u.loc, Math.round(a[0] ?? 0));
          break;
        case gl.INT_VEC2:
          gl.uniform2i(u.loc, Math.round(a[0] ?? 0), Math.round(a[1] ?? 0));
          break;
        default:
          break;
      }
    }
  }

  private draw(p: Program, target: Tex, textures: Record<string, Tex>, uniforms: Record<string, UniformValue>): void {
    const t0 = now();
    const gl = this.gl;
    gl.useProgram(p.prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, target.w, target.h);
    let unit = 0;
    for (const s of p.samplers) {
      const t = textures[s];
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t ? t.tex : null);
      gl.uniform1i(p.uniforms.get(s)!.loc, unit);
      unit++;
    }
    this.setUniforms(p, uniforms);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.stats.passes++;
    this.stats.passMs += now() - t0;
  }

  private builtins(w: number, h: number, env: RunEnv, final: boolean): Record<string, UniformValue> {
    return {
      resolution: [w, h],
      ratio: w / h,
      time: env.time,
      frame: env.frame,
      progress: env.progress,
      pxScale: env.pxScale,
      seed: env.seed,
      contentRect: env.contentRect ?? [0, 0, 1, 1],
      aveFinal: final ? 1 : 0,
    };
  }

  /**
   * Run a chain of effects over `layer` inside `rect`, in place. `backdrop`: the canvas below the
   * layer (uploaded only if an effect samples it).
   */
  effects(layer: CanvasRenderingContext2D, rect: Rect, chain: EffectRun[], backdrop?: HTMLCanvasElement): void {
    if (!chain.length || rect.w < 1 || rect.h < 1) return;
    let cur = this.upload(layer.canvas, rect);
    let back: Tex | null = null;
    const live = new Set<Tex>([cur]);
    try {
      for (let ei = 0; ei < chain.length; ei++) {
        const run = chain[ei];
        if (run.backdrop && !back && backdrop) {
          back = this.upload(backdrop, rect);
          live.add(back);
        }
        const named: Record<string, Tex> = {};
        const names: string[] = [];
        let prev = cur;
        for (let pi = 0; pi < run.passes.length; pi++) {
          const ps = run.passes[pi];
          const last = pi === run.passes.length - 1;
          const finalOut = last && ei === chain.length - 1;
          const sc = last ? 1 : Math.max(0.05, Math.min(1, typeof ps.scale === 'function' ? ps.scale(run.params) : (ps.scale ?? 1)));
          const w = Math.max(1, Math.round(rect.w * sc));
          const h = Math.max(1, Math.round(rect.h * sc));
          const prog = this.program('effect', ps.glsl, names, run.label, run.file);
          const out = this.texture(w, h, finalOut ? false : this.half);
          live.add(out);
          const tex: Record<string, Tex> = { image: cur, prev };
          for (const [k, v] of Object.entries(named)) tex[`pass_${k}`] = v;
          if (back) tex.backdrop = back;
          this.draw(prog, out, tex, {
            ...this.builtins(w, h, run.env, finalOut),
            imageSize: [cur.w, cur.h],
            prevSize: [prev.w, prev.h],
            ...run.uniforms,
          });
          // a pass output nobody refers to any more goes back to the pool
          if (prev !== cur && !Object.values(named).includes(prev)) {
            live.delete(prev);
            this.release(prev);
          }
          if (ps.name) {
            named[ps.name] = out;
            names.push(ps.name);
          }
          prev = out;
        }
        // the effect's input and its named passes are done
        for (const t of [cur, ...Object.values(named)]) {
          if (t !== prev && live.has(t)) {
            live.delete(t);
            this.release(t);
          }
        }
        cur = prev;
      }
      this.readback(cur, layer, rect.x, rect.y);
    } finally {
      for (const t of live) this.release(t);
    }
  }

  /** Draw a transition of two full-size layers into `out` (same size). */
  transition(out: CanvasRenderingContext2D, from: HTMLCanvasElement, to: HTMLCanvasElement, run: TransitionRun): void {
    const W = out.canvas.width;
    const H = out.canvas.height;
    const full = { x: 0, y: 0, w: W, h: H };
    const a = this.upload(from, full);
    const b = this.upload(to, full);
    const o = this.texture(W, H, false);
    try {
      const prog = this.program('transition', run.glsl, [], run.label, run.file);
      this.draw(prog, o, { aveFrom: a, aveTo: b }, { ...this.builtins(W, H, run.env, true), ...run.uniforms });
      this.readback(o, out, 0, 0);
    } finally {
      this.release(a);
      this.release(b);
      this.release(o);
    }
  }

  dispose(): void {
    try {
      this.gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      /* ignore */
    }
  }
}

let host: GpuHost | null = null;

/** The page's GPU host (created on first use; re-created once after a lost context). */
export function gpu(): GpuHost {
  if (host && (host.lost || host.gl.isContextLost())) {
    console.error('[ave] the WebGL context of GPU transitions/effects was lost; re-creating it');
    host = null;
  }
  host ??= new GpuHost();
  return host;
}

/** Statistics of the page's GPU host (null when no GPU feature ran). */
export function gpuStats(): GpuStats | null {
  return host ? { ...host.stats } : null;
}
