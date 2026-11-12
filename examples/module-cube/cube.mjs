// Minimal module clip: a rotating, lit cube in plain WebGL2 (no dependencies).
// Contract: docs/modules.md. Everything depends only on ctx.time / ctx.params, never on clocks.

const VS = `#version 300 es
in vec3 pos;
in vec3 nrm;
uniform mat4 mvp;
uniform mat4 model;
out vec3 vN;
void main() {
  vN = mat3(model) * nrm;
  gl_Position = mvp * vec4(pos, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
in vec3 vN;
uniform vec3 color;
out vec4 o;
void main() {
  float l = max(dot(normalize(vN), normalize(vec3(0.4, 0.7, 0.6))), 0.0);
  o = vec4(color * (0.22 + 0.78 * l), 1.0);
}`;

// 6 faces × 4 vertices: position xyz + normal xyz
const FACES = [
  [[0, 0, 1], [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]],
  [[0, 0, -1], [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]]],
  [[1, 0, 0], [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]]],
  [[-1, 0, 0], [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]]],
  [[0, 1, 0], [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]]],
  [[0, -1, 0], [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]]],
];

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}

// column-major 4×4 matrices
const mul = (a, b) => {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
const perspective = (fovDeg, aspect, near, far) => {
  const f = 1 / Math.tan((fovDeg * Math.PI) / 360);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
};
const translate = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
const rotY = (a) => new Float32Array([Math.cos(a), 0, -Math.sin(a), 0, 0, 1, 0, 0, Math.sin(a), 0, Math.cos(a), 0, 0, 0, 0, 1]);
const rotX = (a) => new Float32Array([1, 0, 0, 0, 0, Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1]);

function hexColor(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? '');
  return m ? [1, 2, 3].map((i) => parseInt(m[i], 16) / 255) : [0.3, 0.8, 0.95];
}

export async function init(ctx) {
  const gl = ctx.getContext('webgl2');
  if (!gl) throw new Error('WebGL2 is not available');
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  const data = [];
  const idx = [];
  FACES.forEach(([n, quad], f) => {
    for (const p of quad) data.push(...p, ...n);
    idx.push(f * 4, f * 4 + 1, f * 4 + 2, f * 4, f * 4 + 2, f * 4 + 3);
  });
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
  const pos = gl.getAttribLocation(prog, 'pos');
  const nrm = gl.getAttribLocation(prog, 'nrm');
  gl.enableVertexAttribArray(pos);
  gl.vertexAttribPointer(pos, 3, gl.FLOAT, false, 24, 0);
  gl.enableVertexAttribArray(nrm);
  gl.vertexAttribPointer(nrm, 3, gl.FLOAT, false, 24, 12);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
  return { gl, prog, vao };
}

export function render(ctx) {
  const { gl, prog, vao } = ctx.state;
  gl.viewport(0, 0, ctx.width, ctx.height);
  gl.clearColor(0, 0, 0, 0); // transparent: the clip is composited over the layers below
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.useProgram(prog);
  gl.bindVertexArray(vao);
  // "spin" may be a number or keyframed in the project: ctx.params has its value at this time
  const a = ((ctx.params.spin ?? ctx.time * 90) * Math.PI) / 180;
  const model = mul(rotY(a), rotX(a * 0.6 + 0.4));
  const mvp = mul(perspective(35, ctx.width / ctx.height, 0.1, 100), mul(translate(0, 0, -8), model));
  gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'mvp'), false, mvp);
  gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'model'), false, model);
  gl.uniform3fv(gl.getUniformLocation(prog, 'color'), hexColor(ctx.params.color));
  gl.drawElements(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0);
}
