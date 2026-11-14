// Effect/filter registry: one line per plugin file (a file may export one entry or an array).
// Projects use them as  "filters": [{"type": "blur", "radius": 8}, ...]
// Canvas 2D effects (CPU, identical on every machine):
export { default as colorAdjust } from './color-adjust.ts';
export { default as blur } from './blur.ts';
export { default as dropShadow } from './dropShadow.ts';
export { default as vignette } from './vignette.ts';
export { default as glow } from './glow.ts';
export { default as grain } from './grain.ts';
export { default as rgbSplit } from './rgb-split.ts';
export { default as shake } from './shake.ts';
export { default as pixelate } from './pixelate.ts';
export { default as motionBlurs } from './motion-blurs.ts';
export { default as motionTrail } from './motion-trail.ts';
// GPU (WebGL shader) effects, see docs/shaders.md:
export { default as colorGrade } from './gl/colorGrade.ts';
export { default as look } from './gl/look.ts';
export { default as bloom } from './gl/bloom.ts';
export { default as tiltShift } from './gl/tiltShift.ts';
export { default as filmGrain } from './gl/filmGrain.ts';
export { default as lensVignette } from './gl/lensVignette.ts';
export { default as chromaticAberration } from './gl/chromaticAberration.ts';
export { default as crt } from './gl/crt.ts';
export { default as halftone } from './gl/halftone.ts';
export { default as heatHaze } from './gl/heatHaze.ts';
export { curves, duotone, selectiveColor, splitTone } from './gl/color-tools.ts';
export { softBlur, lensBlur, spinBlur, zoomBurst } from './gl/blurs.ts';
export { anamorphicFlare, diffusion, leakOverlay, gateWeave } from './gl/light-film.ts';
export { glitch, vhs, mosaic } from './gl/digital.ts';
export { toon, neonEdges, waterRipple, lensDistortion, sharpen } from './gl/stylize-distort.ts';
export { lineBoil, gradientMap } from './gl/drawn.ts';
// a GLSL file from the project folder ("type": "shader")
export { shaderEffect } from '../custom-shader.ts';
