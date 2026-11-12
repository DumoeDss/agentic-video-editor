// A deliberately heavy module clip for the acceptance test (no dependencies): full-size 4x MSAA
// half-float scene target, a 6-level half-float bloom chain, eight 2048² textures and 900 instanced
// cubes, every frame a pure function of ctx.time. params.loseContextAt = clip frame at which the WebGL
// context is lost once (params.loseAlways: at every frame from then on) — for the context-loss tests.

const VS = `#version 300 es
in vec3 pos; in vec3 nrm;
uniform mat4 vp; uniform float t;
out vec3 vN; out vec2 vUv; flat out int vI;
mat3 rotY(float a){ float c=cos(a), s=sin(a); return mat3(c,0.,-s, 0.,1.,0., s,0.,c); }
mat3 rotX(float a){ float c=cos(a), s=sin(a); return mat3(1.,0.,0., 0.,c,s, 0.,-s,c); }
void main(){
  int i = gl_InstanceID; float fi = float(i);
  vec3 cell = vec3(mod(fi, 30.0) - 14.5, floor(fi / 30.0) - 14.5, 0.0);
  float ph = fi * 0.37 + t * 0.8;
  mat3 r = rotY(ph) * rotX(ph * 0.7);
  vec3 p = r * pos * 0.32 + vec3(cell.x * 0.9, cell.y * 0.9, sin(ph) * 1.5);
  vN = r * nrm; vUv = pos.xy * 0.5 + 0.5; vI = i;
  gl_Position = vp * vec4(p, 1.0);
}`;
const FS = `#version 300 es
precision highp float; precision highp sampler2D;
in vec3 vN; in vec2 vUv; flat in int vI;
uniform sampler2D tex[8];
out vec4 o;
void main(){
  vec4 c;
  int k = vI % 8;
  if (k == 0) c = texture(tex[0], vUv); else if (k == 1) c = texture(tex[1], vUv); else if (k == 2) c = texture(tex[2], vUv); else if (k == 3) c = texture(tex[3], vUv);
  else if (k == 4) c = texture(tex[4], vUv); else if (k == 5) c = texture(tex[5], vUv); else if (k == 6) c = texture(tex[6], vUv); else c = texture(tex[7], vUv);
  float l = max(dot(normalize(vN), normalize(vec3(0.4, 0.7, 0.6))), 0.0);
  o = vec4(c.rgb * (0.25 + 1.6 * l), 1.0);
}`;
const QUAD_VS = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
const DOWN_FS = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D src; uniform vec2 px; out vec4 o;
void main(){ vec3 c = texture(src, uv + px * vec2(-1,-1)).rgb + texture(src, uv + px * vec2(1,-1)).rgb + texture(src, uv + px * vec2(-1,1)).rgb + texture(src, uv + px * vec2(1,1)).rgb;
  o = vec4(max(c * 0.25 - 0.6, 0.0), 1.0); }`;
const OUT_FS = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D scene; uniform sampler2D bloom[6]; out vec4 o;
void main(){ vec3 c = texture(scene, uv).rgb;
  c += 0.5 * (texture(bloom[0], uv).rgb + texture(bloom[1], uv).rgb + texture(bloom[2], uv).rgb + texture(bloom[3], uv).rgb + texture(bloom[4], uv).rgb + texture(bloom[5], uv).rgb);
  c = c / (1.0 + c); o = vec4(pow(c, vec3(1.0 / 2.2)), 1.0); }`;

function compile(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  return p;
}
function tex2d(gl, w, h, internal, format, type, data = null) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}
function persp(fov, a, n, f) {
  const t = 1 / Math.tan((fov * Math.PI) / 360);
  return [t / a, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0];
}

export function init(ctx) {
  const gl = ctx.getContext('webgl2', { antialias: false, alpha: true });
  if (!gl) throw new Error('WebGL2 is not available');
  if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('EXT_color_buffer_float is not available');
  const W = ctx.width;
  const H = ctx.height;
  const s = { gl, W, H };
  s.scene = compile(gl, VS, FS);
  s.down = compile(gl, QUAD_VS, DOWN_FS);
  s.out = compile(gl, QUAD_VS, OUT_FS);
  // cube
  const v = [];
  const faces = [[[0, 0, 1], [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, -1, 1], [1, 1, 1], [-1, 1, 1]]], [[0, 0, -1], [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, -1, -1], [-1, 1, -1], [1, 1, -1]]], [[1, 0, 0], [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, -1, 1], [1, 1, -1], [1, 1, 1]]], [[-1, 0, 0], [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, -1, -1], [-1, 1, 1], [-1, 1, -1]]], [[0, 1, 0], [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, 1], [1, 1, -1], [-1, 1, -1]]], [[0, -1, 0], [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, -1], [1, -1, 1], [-1, -1, 1]]]];
  for (const [n, q] of faces) for (const p of q) v.push(...p, ...n);
  s.cube = gl.createVertexArray();
  gl.bindVertexArray(s.cube);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(gl.getAttribLocation(s.scene, 'pos'));
  gl.vertexAttribPointer(gl.getAttribLocation(s.scene, 'pos'), 3, gl.FLOAT, false, 24, 0);
  gl.enableVertexAttribArray(gl.getAttribLocation(s.scene, 'nrm'));
  gl.vertexAttribPointer(gl.getAttribLocation(s.scene, 'nrm'), 3, gl.FLOAT, false, 24, 12);
  s.quad = gl.createVertexArray();
  gl.bindVertexArray(s.quad);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  for (const prog of [s.down, s.out]) {
    const loc = gl.getAttribLocation(prog, 'p');
    if (loc >= 0) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    }
  }
  // eight 2048² textures (procedural, deterministic)
  const N = 2048;
  const data = new Uint8Array(N * N * 4);
  s.tex = [];
  for (let k = 0; k < 8; k++) {
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const i = (y * N + x) * 4;
        const c = ((x >> (4 + (k % 3))) ^ (y >> (4 + (k % 2)))) & 1;
        data[i] = c ? 40 + k * 25 : 220 - k * 20;
        data[i + 1] = (x * (k + 1)) & 255;
        data[i + 2] = (y * (8 - k)) & 255;
        data[i + 3] = 255;
      }
    s.tex.push(tex2d(gl, N, N, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, data));
  }
  // 4x MSAA half-float scene target + resolve texture
  s.msaa = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, s.msaa);
  const color = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, color);
  gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.RGBA16F, W, H);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
  const depth = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
  gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.DEPTH_COMPONENT24, W, H);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
  s.sceneTex = tex2d(gl, W, H, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT);
  s.resolve = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, s.resolve);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, s.sceneTex, 0);
  // bloom chain
  s.bloom = [];
  for (let k = 1; k <= 6; k++) {
    const w = Math.max(1, W >> k);
    const h = Math.max(1, H >> k);
    const t = tex2d(gl, w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    s.bloom.push({ t, fb, w, h });
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return s;
}

export function render(ctx) {
  const s = ctx.state;
  const { gl, W, H } = s;
  const lose = ctx.params.loseContextAt;
  if (lose !== undefined && Math.round(ctx.frame) >= lose && (ctx.params.loseAlways || !globalThis.__aveTestLost)) {
    globalThis.__aveTestLost = true;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return;
  }
  const t = ctx.time;
  // scene into the MSAA target
  gl.bindFramebuffer(gl.FRAMEBUFFER, s.msaa);
  gl.viewport(0, 0, W, H);
  gl.clearColor(0.02, 0.03, 0.06, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.useProgram(s.scene);
  const a = t * 0.3;
  const cx = Math.sin(a) * 4;
  const cz = 22 + Math.cos(a) * 3;
  // view = translate(-cx, 0, -cz), projection 40°
  const P = persp(40, W / H, 0.1, 100);
  const V = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -cx, 0, -cz, 1];
  const VP = new Float32Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) VP[c * 4 + r] = P[r] * V[c * 4] + P[4 + r] * V[c * 4 + 1] + P[8 + r] * V[c * 4 + 2] + P[12 + r] * V[c * 4 + 3];
  gl.uniformMatrix4fv(gl.getUniformLocation(s.scene, 'vp'), false, VP);
  gl.uniform1f(gl.getUniformLocation(s.scene, 't'), t);
  for (let k = 0; k < 8; k++) {
    gl.activeTexture(gl.TEXTURE0 + k);
    gl.bindTexture(gl.TEXTURE_2D, s.tex[k]);
    gl.uniform1i(gl.getUniformLocation(s.scene, `tex[${k}]`), k);
  }
  gl.bindVertexArray(s.cube);
  gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, 900);
  // resolve
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, s.msaa);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, s.resolve);
  gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  // bloom chain
  gl.disable(gl.DEPTH_TEST);
  gl.useProgram(s.down);
  gl.bindVertexArray(s.quad);
  let src = s.sceneTex;
  let sw = W;
  let sh = H;
  for (const b of s.bloom) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, b.fb);
    gl.viewport(0, 0, b.w, b.h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src);
    gl.uniform1i(gl.getUniformLocation(s.down, 'src'), 0);
    gl.uniform2f(gl.getUniformLocation(s.down, 'px'), 1 / sw, 1 / sh);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    src = b.t;
    sw = b.w;
    sh = b.h;
  }
  // composite to the canvas
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, W, H);
  gl.useProgram(s.out);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, s.sceneTex);
  gl.uniform1i(gl.getUniformLocation(s.out, 'scene'), 0);
  for (let k = 0; k < 6; k++) {
    gl.activeTexture(gl.TEXTURE1 + k);
    gl.bindTexture(gl.TEXTURE_2D, s.bloom[k].t);
    gl.uniform1i(gl.getUniformLocation(s.out, `bloom[${k}]`), 1 + k);
  }
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}
