// Custom shader files ("type": "shader", "src": "fx/ripple.glsl"): what a file declares.
//
// A file defines `vec4 transition(vec2 uv)` (usable in "transitionIn") or `vec4 effect(vec2 uv)`
// (usable in "filters"). Its parameters are its own `uniform` declarations, annotated in a comment:
//
//   uniform float strength;  // = 0.5 [0, 1] how strong the ripple is
//   uniform vec2 center;     // = [0.5, 0.5] ripple center (uv, y up)
//   uniform vec3 tint;       // = "#ffcc88"
//
// `= value` is the default, `[min, max]` the allowed range (numbers), the rest a description. The
// gl-transitions style `// = vec2(0.5, 0.5)` is accepted too. Uniforms the tool provides itself
// (progress, ratio, resolution, time, frame …) may be declared again by the file: such declarations
// are dropped before compiling, so shaders written for gl-transitions compile unchanged.
// Pure (no fs, no GL): used by the loader, by resolve (param checks) and by the page.

export type UniformType = 'float' | 'int' | 'bool' | 'vec2' | 'vec3' | 'vec4';

export interface ShaderParamDecl {
  name: string;
  type: UniformType;
  default?: number | boolean | number[] | string;
  min?: number;
  max?: number;
  description?: string;
  /** 1-based line in the file */
  line: number;
}

export interface ShaderFileInfo {
  /** the file's text with re-declarations of built-in uniforms removed (line count unchanged) */
  source: string;
  entry: 'transition' | 'effect' | null;
  params: ShaderParamDecl[];
  /** samples the layers below (effects): `backdrop` / getBackdrop() */
  backdrop: boolean;
  /** problems found without compiling (bad annotations, sampler params …), with 1-based lines */
  problems: Array<{ line: number; message: string }>;
}

/** Uniforms every shader gets from the tool (docs/shaders.md). */
export const BUILTIN_UNIFORMS = new Set([
  'resolution',
  'ratio',
  'time',
  'frame',
  'progress',
  'pxScale',
  'seed',
  'contentRect',
  'aveFinal',
  'image',
  'prev',
  'imageSize',
  'prevSize',
  'backdrop',
  'aveFrom',
  'aveTo',
]);

const DECL_RE = /^\s*uniform\s+(?:(?:lowp|mediump|highp)\s+)?(\w+)\s+(\w+)\s*;[ \t]*(?:\/\/(.*))?$/;

function stripComments(src: string): string {
  // keep line structure: block comments become spaces, line comments are removed
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');
}

/** Parse a default value: number, true/false, [a, b…], vecN(a, b…), "#rrggbb" / "name". */
function parseValue(s: string): { value: number | boolean | number[] | string; rest: string } | null {
  let m = /^\s*(-?\d*\.?\d+(?:e[-+]?\d+)?)\s*/i.exec(s);
  if (m) return { value: parseFloat(m[1]), rest: s.slice(m[0].length) };
  m = /^\s*(true|false)\b\s*/.exec(s);
  if (m) return { value: m[1] === 'true', rest: s.slice(m[0].length) };
  m = /^\s*(?:vec[234]|ivec[234])?\s*[[(]([^\])]*)[\])]\s*/.exec(s);
  if (m) {
    const parts = m[1].split(',').map((x) => parseFloat(x.trim()));
    if (parts.length && parts.every((x) => Number.isFinite(x))) return { value: parts, rest: s.slice(m[0].length) };
    return null;
  }
  m = /^\s*"([^"]*)"\s*/.exec(s);
  if (m) return { value: m[1], rest: s.slice(m[0].length) };
  return null;
}

export function parseShaderFile(text: string): ShaderFileInfo {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const params: ShaderParamDecl[] = [];
  const problems: ShaderFileInfo['problems'] = [];
  const out: string[] = [];
  lines.forEach((line, i) => {
    const m = DECL_RE.exec(line);
    if (!m) {
      out.push(line);
      return;
    }
    const [, type, name, comment] = m;
    if (BUILTIN_UNIFORMS.has(name)) {
      out.push(''); // provided by the tool
      return;
    }
    out.push(line.replace(/\/\/.*$/, ''));
    if (!['float', 'int', 'bool', 'vec2', 'vec3', 'vec4'].includes(type)) {
      problems.push({ line: i + 1, message: `uniform "${name}" has type ${type}; parameters can be float, int, bool, vec2, vec3 or vec4 (textures are not supported)` });
      return;
    }
    const decl: ShaderParamDecl = { name, type: type as UniformType, line: i + 1 };
    let rest = (comment ?? '').trim();
    const d = /^=\s*/.exec(rest);
    if (d) {
      const v = parseValue(rest.slice(d[0].length));
      if (!v) problems.push({ line: i + 1, message: `cannot read the default of "${name}" in "// ${comment!.trim()}" (write e.g. "// = 0.5 [0, 1] what it does")` });
      else {
        decl.default = v.value;
        rest = v.rest.trim();
      }
    }
    const r = /^\[\s*(-?\d*\.?\d+(?:e[-+]?\d+)?)\s*,\s*(-?\d*\.?\d+(?:e[-+]?\d+)?)\s*\]\s*/i.exec(rest);
    if (r) {
      decl.min = parseFloat(r[1]);
      decl.max = parseFloat(r[2]);
      rest = rest.slice(r[0].length).trim();
    }
    if (rest) decl.description = rest;
    const dv = decl.default;
    if (dv !== undefined) {
      const msg = checkValue(decl, dv);
      if (msg) problems.push({ line: i + 1, message: `default of "${name}": ${msg}` });
    }
    params.push(decl);
  });
  const code = stripComments(out.join('\n'));
  const hasT = /\bvec4\s+transition\s*\(\s*vec2\s+\w+\s*\)/.test(code);
  const hasE = /\bvec4\s+effect\s*\(\s*vec2\s+\w+\s*\)/.test(code);
  return {
    source: out.join('\n'),
    entry: hasT ? 'transition' : hasE ? 'effect' : null,
    params,
    backdrop: /\b(backdrop|getBackdrop)\b/.test(code),
    problems,
  };
}

const VEC_N: Partial<Record<UniformType, number>> = { vec2: 2, vec3: 3, vec4: 4 };

/** Is `v` a valid (static) value for the declaration? Returns a message when not. */
export function checkValue(d: ShaderParamDecl, v: unknown): string | null {
  const range = (x: number) =>
    (d.min !== undefined && x < d.min) || (d.max !== undefined && x > d.max) ? `${x} is outside [${d.min ?? '-∞'}, ${d.max ?? '∞'}]` : null;
  switch (d.type) {
    case 'float':
    case 'int':
      if (typeof v !== 'number' || !Number.isFinite(v)) return `expected a number (${d.type}), got ${JSON.stringify(v)}`;
      if (d.type === 'int' && !Number.isInteger(v)) return `expected a whole number (int), got ${v}`;
      return range(v);
    case 'bool':
      return typeof v === 'boolean' ? null : `expected true or false (bool), got ${JSON.stringify(v)}`;
    default: {
      const n = VEC_N[d.type]!;
      if ((d.type === 'vec3' || d.type === 'vec4') && typeof v === 'string') return /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v) || /^(rgb|rgba|hsl|hsla)\(/i.test(v) || /^[a-z]+$/i.test(v) ? null : `expected a color like "#ffcc88", got ${JSON.stringify(v)}`;
      if (!Array.isArray(v) || v.length !== n || !v.every((x) => typeof x === 'number' && Number.isFinite(x)))
        return `expected [${Array.from({ length: n }, (_, i) => 'xyzw'[i]).join(', ')}] (${d.type}${d.type !== 'vec2' ? ' or a color "#rrggbb"' : ''}), got ${JSON.stringify(v)}`;
      for (const x of v) {
        const r = range(x);
        if (r) return r;
      }
      return null;
    }
  }
}
