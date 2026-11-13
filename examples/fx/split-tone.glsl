// A custom effect file (see docs/shaders.md): split toning, warm highlights and cool shadows.
// Parameters are the uniforms below; "// = default [min, max] description".
uniform vec3 shadows;   // = "#2b5d7a" color pushed into the shadows
uniform vec3 highlights; // = "#ffb36b" color pushed into the highlights
uniform float amount;   // = 0.5 [0, 1] strength
uniform float balance;  // = 0.0 [-1, 1] more shadows (-) or more highlights (+)

vec4 effect(vec2 uv) {
  vec4 c = ave_unpremul(getColor(uv));
  float l = ave_luma(c.rgb);
  float w = smoothstep(0.0, 1.0, l + balance * 0.5);
  vec3 tone = mix(shadows, highlights, w);
  // soft-light style tint: keeps the luminance, moves the hue
  vec3 tinted = mix(c.rgb, c.rgb * (0.5 + tone), 0.9);
  tinted *= l / max(ave_luma(tinted), 1e-4);
  c.rgb = mix(c.rgb, clamp(tinted, 0.0, 1.0), amount);
  return ave_premul(c);
}
