// Transition registry: one line per transition file. The export name is just a label;
// the `name` field inside the file is what projects use in "transitionIn": {"type": ...}.
// Canvas 2D transitions (CPU, identical on every machine):
export { default as crossfade } from './crossfade.ts';
export { default as slide } from './slide.ts';
export { default as wipe } from './wipe.ts';
export { default as zoom } from './zoom.ts';
export { default as fadeBlack } from './fadeBlack.ts';
export { default as iris } from './iris.ts';
// GPU (WebGL shader) transitions, see docs/shaders.md:
export { default as noiseDissolve } from './gl/noiseDissolve.ts';
export { default as blurDissolve } from './gl/blurDissolve.ts';
export { default as softWipe } from './gl/softWipe.ts';
export { default as circleReveal } from './gl/circleReveal.ts';
export { default as radialWipe } from './gl/radialWipe.ts';
export { default as push } from './gl/push.ts';
export { default as crossZoom } from './gl/crossZoom.ts';
export { default as spinZoom } from './gl/spinZoom.ts';
export { default as glitchCut } from './gl/glitchCut.ts';
export { default as lightLeak } from './gl/lightLeak.ts';
export { default as filmBurn } from './gl/filmBurn.ts';
export { default as pageCurl } from './gl/pageCurl.ts';
export { default as ripple } from './gl/ripple.ts';
export { default as whipPan } from './gl/whipPan.ts';
export { default as glowFlash } from './gl/glowFlash.ts';
// a GLSL file from the project folder ("type": "shader")
export { shaderTransition } from '../custom-shader.ts';
