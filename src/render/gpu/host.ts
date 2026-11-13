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
  /** 32-bit float (color grading: src/render/grade/) */
  f32?: boolean;
}
/** A texture of the GPU host (handed to the renderer for GPU-resident frames). */
export type GpuTex = Tex;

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
  private texture(w: number, h: number, half: boolean, f32 = false): Tex {
    const i = this.free.findIndex((t) => t.w === w && t.h === h && t.half === half && !!t.f32 === f32);
    if (i >= 0) return this.free.splice(i, 1)[0];
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (f32) {
      // 32-bit float is not filterable without OES_texture_float_linear: sampled with texelFetch only
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, null);
    } else if (half) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return f32 ? { tex, fbo, w, h, half, f32 } : { tex, fbo, w, h, half };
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
        case gl.FLOAT_MAT3:
          // column-major, 9 numbers
          if (a.length === 9) gl.uniformMatrix3fv(u.loc, false, a as number[]);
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
    const input = this.upload(layer.canvas, rect);
    const back = backdrop && chain.some((r) => r.backdrop) ? this.upload(backdrop, rect) : null;
    let out: Tex | null = null;
    try {
      out = this.chainTex(input, chain, back);
      this.readback(out, layer, rect.x, rect.y);
    } finally {
      this.release(input);
      if (back) this.release(back);
      if (out) this.release(out);
    }
  }

  // ------------------------------------------------------------------ GPU-resident frames
  // The renderer keeps a frame on the GPU between GPU steps (a transition over the background, then an
  // adjustment layer …) and reads it back once. Every texture handed out here holds exactly what
  // reading it back would put into the canvas (8-bit, straight alpha), so a GPU-resident frame and the
  // same frame drawn through the canvas are identical.

  /** Upload a rectangle of a canvas (premultiplied). */
  uploadRect(src: HTMLCanvasElement, r: Rect): GpuTex {
    return this.upload(src, r);
  }

  /** A final (8-bit straight) texture as a premultiplied input for further passes. */
  premul(t: GpuTex): GpuTex {
    const prog = this.program('effect', 'vec4 effect(vec2 uv) { vec4 c = getColor(uv); return vec4(c.rgb * c.a, c.a); }', [], 'internal premultiply');
    const out = this.texture(t.w, t.h, this.half);
    this.draw(prog, out, { image: t, prev: t }, { ...this.builtins(t.w, t.h, { time: 0, frame: 0, progress: 0, pxScale: 1, seed: 0 }, false), imageSize: [t.w, t.h], prevSize: [t.w, t.h] });
    return out;
  }

  /**
   * Run a chain of effects on a premultiplied input texture; returns the final (8-bit straight)
   * texture. `mix` < 1 blends the result with the input (an adjustment layer's opacity). The input
   * and the backdrop stay owned by the caller. `floatOut`: the result stays premultiplied in a float
   * texture (half float; `f32`: every pass in 32-bit float, for effect layers of a grade).
   */
  chainTex(input: GpuTex, chain: EffectRun[], back: GpuTex | null = null, mix = 1, floatOut = false, f32 = false): GpuTex {
    if (!chain.length) throw new Error('internal: empty GPU chain');
    const rect = { w: input.w, h: input.h };
    // floatOut: the result stays premultiplied in a float texture (color grading continues on it)
    const blend = mix < 1 && !floatOut;
    let cur = input;
    const live = new Set<Tex>();
    try {
      for (let ei = 0; ei < chain.length; ei++) {
        const run = chain[ei];
        const named: Record<string, Tex> = {};
        const names: string[] = [];
        let prev = cur;
        for (let pi = 0; pi < run.passes.length; pi++) {
          const ps = run.passes[pi];
          const last = pi === run.passes.length - 1;
          const finalOut = last && ei === chain.length - 1 && !blend && !floatOut;
          const sc = last ? 1 : Math.max(0.05, Math.min(1, typeof ps.scale === 'function' ? ps.scale(run.params) : (ps.scale ?? 1)));
          const w = Math.max(1, Math.round(rect.w * sc));
          const h = Math.max(1, Math.round(rect.h * sc));
          const prog = this.program('effect', ps.glsl, names, run.label, run.file);
          // f32 (an effect layer inside a grade): 32-bit float like the rest of the grade (its color
          // effects read their own pixel, so NEAREST sampling is exact)
          const out = f32 ? this.texture(w, h, false, true) : this.texture(w, h, finalOut ? false : this.half);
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
      if (blend) {
        const prog = this.program('effect', 'uniform float aveMix;\nvec4 effect(vec2 uv) { return mix(getColor(uv), getPrev(uv), aveMix); }', [], 'internal mix');
        const out = this.texture(rect.w, rect.h, false);
        this.draw(prog, out, { image: input, prev: cur }, { ...this.builtins(rect.w, rect.h, { time: 0, frame: 0, progress: 0, pxScale: 1, seed: 0 }, true), imageSize: [rect.w, rect.h], prevSize: [rect.w, rect.h], aveMix: Math.max(0, mix) });
        live.delete(cur);
        if (cur !== input) this.release(cur);
        cur = out;
      }
      live.delete(cur);
      return cur;
    } finally {
      for (const t of live) this.release(t);
    }
  }

  /** A transition into a final (8-bit straight) texture; `under`: premultiplied color composited below. */
  transitionTex(from: HTMLCanvasElement, to: HTMLCanvasElement, run: TransitionRun, under?: [number, number, number, number]): GpuTex {
    const W = from.width;
    const H = from.height;
    const full = { x: 0, y: 0, w: W, h: H };
    const a = this.upload(from, full);
    const b = this.upload(to, full);
    const o = this.texture(W, H, false);
    try {
      const prog = this.program('transition', run.glsl, [], run.label, run.file);
      this.draw(prog, o, { aveFrom: a, aveTo: b }, { ...this.builtins(W, H, run.env, true), ...run.uniforms, aveUnder: under ?? [0, 0, 0, 0] });
      return o;
    } catch (e) {
      this.release(o);
      throw e;
    } finally {
      this.release(a);
      this.release(b);
    }
  }

  /** Read a final texture into a canvas at (x, y) (readPixels → putImageData). */
  materialize(t: GpuTex, out: CanvasRenderingContext2D, x = 0, y = 0): void {
    this.readback(t, out, x, y);
  }

  /**
   * Convert a final texture to I420 (BT.709 limited range) on the GPU and read it into `out`: exactly
   * the bytes rgbaToI420 (src/render/yuv.ts) computes from the same picture (integer math), at 1.5
   * bytes/pixel. Returns false when the size does not fit the packing (width % 8, height % 4).
   */
  readI420(t: GpuTex, out: Uint8Array): boolean {
    const W = t.w;
    const H = t.h;
    if (W % 8 || H % 4) return false;
    const t0 = now();
    const gl = this.gl;
    const prog = this.i420Program();
    const pw = W / 4;
    const ph = (H * 3) / 2;
    const o = this.texture(pw, ph, false);
    try {
      gl.useProgram(prog.prog);
      gl.bindFramebuffer(gl.FRAMEBUFFER, o.fbo);
      gl.viewport(0, 0, pw, ph);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.uniform1i(prog.uniforms.get('src')!.loc, 0);
      gl.uniform2i(prog.uniforms.get('size')!.loc, W, H);
      gl.bindVertexArray(this.vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(0, 0, pw, ph, gl.RGBA, gl.UNSIGNED_BYTE, out, 0);
    } finally {
      this.release(o);
    }
    this.stats.readbacks++;
    this.stats.readMs += now() - t0;
    return true;
  }

  private i420: Program | null = null;
  private i420Program(): Program {
    if (this.i420) return this.i420;
    // same fixed-point coefficients as src/render/yuv.ts; 4 bytes of a plane per output pixel
    const S = 65536;
    const KR = 0.2126;
    const KB = 0.0722;
    const KG = 1 - KR - KB;
    const c = {
      YR: Math.round((219 / 255) * KR * S),
      YG: Math.round((219 / 255) * KG * S),
      YB: Math.round((219 / 255) * KB * S),
      CB_R: Math.round((224 / 255) * (-KR / (2 * (1 - KB))) * S),
      CB_G: Math.round((224 / 255) * (-KG / (2 * (1 - KB))) * S),
      CB_B: Math.round((224 / 255) * 0.5 * S),
      CR_R: Math.round((224 / 255) * 0.5 * S),
      CR_G: Math.round((224 / 255) * (-KG / (2 * (1 - KR))) * S),
      CR_B: Math.round((224 / 255) * (-KB / (2 * (1 - KR))) * S),
    };
    const fs = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D src;
uniform ivec2 size;
out vec4 o;
ivec3 px(int x, int y) { return ivec3(round(texelFetch(src, ivec2(x, y), 0).rgb * 255.0)); }
int luma(int x, int y) { ivec3 p = px(x, y); return ((${c.YR} * p.r + ${c.YG} * p.g + ${c.YB} * p.b + ${S / 2}) >> 16) + 16; }
int chroma(int ux, int uy, bool v) {
  ivec3 s = px(2 * ux, 2 * uy) + px(2 * ux + 1, 2 * uy) + px(2 * ux, 2 * uy + 1) + px(2 * ux + 1, 2 * uy + 1);
  return v ? ((${c.CR_R} * s.r + ${c.CR_G} * s.g + ${c.CR_B} * s.b + ${2 * S}) >> 18) + 128
           : ((${c.CB_R} * s.r + ${c.CB_G} * s.g + ${c.CB_B} * s.b + ${2 * S}) >> 18) + 128;
}
void main() {
  ivec2 f = ivec2(gl_FragCoord.xy);
  int W = size.x, H = size.y;
  int v[4];
  if (f.y < H) {
    for (int k = 0; k < 4; k++) v[k] = luma(f.x * 4 + k, f.y);
  } else {
    bool isV = f.y >= H + H / 4;
    int base = (f.y - H - (isV ? H / 4 : 0)) * W + f.x * 4;
    int cw = W / 2;
    for (int k = 0; k < 4; k++) { int i = base + k; v[k] = chroma(i % cw, i / cw, isV); }
  }
  o = vec4(float(v[0]), float(v[1]), float(v[2]), float(v[3])) / 255.0;
}`;
    const gl = this.gl;
    const s = this.shader(gl.FRAGMENT_SHADER, fs, 'internal I420', 0, undefined, fs);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, this.vs);
    gl.attachShader(prog, s);
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.linkProgram(prog);
    this.i420 = { prog, uniforms: new Map(['src', 'size'].map((n) => [n, { loc: gl.getUniformLocation(prog, n)!, type: 0 }])), samplers: [] };
    return this.i420;
  }

  /** Return a texture handed out by this host. */
  freeTex(t: GpuTex | null | undefined): void {
    if (t) this.release(t);
  }

  // ------------------------------------------------------------------ color grading (src/render/grade/)
  /** A render target: 8-bit, half float or 32-bit float RGBA. */
  target(w: number, h: number, kind: 'u8' | 'f16' | 'f32'): GpuTex {
    return kind === 'f32' ? this.texture(w, h, false, true) : this.texture(w, h, kind === 'f16' && this.half);
  }

  /** Upload a whole image / video frame / canvas into an 8-bit texture (canvases premultiplied on upload). */
  uploadSource(src: TexImageSource, w: number, h: number): GpuTex {
    const t0 = now();
    const gl = this.gl;
    const t = this.texture(w, h, false);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, src);
    this.stats.uploads++;
    this.stats.uploadMs += now() - t0;
    return t;
  }

  /**
   * One effect-style pass (`vec4 effect(vec2 uv)` with the prelude) into `target`; samplers are bound
   * by name from `textures`. The pass writes what effect() returns, unchanged.
   */
  pass(glsl: string, label: string, target: GpuTex, textures: Record<string, GpuTex>, uniforms: Record<string, UniformValue>, env?: Partial<RunEnv>): void {
    const prog = this.program('effect', glsl, [], label);
    const e: RunEnv = { time: 0, frame: 0, progress: 0, pxScale: 1, seed: 0, ...env };
    this.draw(prog, target, textures, { ...this.builtins(target.w, target.h, e, false), imageSize: [target.w, target.h], prevSize: [target.w, target.h], ...uniforms });
  }

  /** A 32-bit float RGBA texture with these pixels (row 0 = top), e.g. test ramps of the grading engine. */
  uploadFloat(data: Float32Array, w: number, h: number): GpuTex {
    const gl = this.gl;
    const t = this.texture(w, h, false, true);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    // the data as they are: the context premultiplies uploads by default, also for arrays (the alpha
    // channel of a table is data, e.g. a fourth curve)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.FLOAT, data);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    return t;
  }

  /** Read a rectangle of a texture as floats (RGBA; row 0 = top of the picture). */
  readFloat(t: GpuTex, x: number, y: number, w: number, h: number): Float32Array {
    const gl = this.gl;
    const out = new Float32Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    if (t.f32 || t.half) gl.readPixels(x, y, w, h, gl.RGBA, gl.FLOAT, out, 0);
    else {
      const b = new Uint8Array(w * h * 4);
      gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b, 0);
      for (let i = 0; i < b.length; i++) out[i] = b[i] / 255;
    }
    return out;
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
