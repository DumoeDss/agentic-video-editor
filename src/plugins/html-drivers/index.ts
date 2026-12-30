// HTML clip animation drivers: one line per driver file. "auto" tries them in this order (detect()).
// Proprietary GSAP has been removed from this MIT open-source distribution; use CSS animations,
// Web Animations, custom ave.onSeek() hooks, or HyperFrames compositions.
export { default as css } from './css.ts';
export { default as custom } from './custom.ts';
// compositions converted by `ave import hyperframes` (they say so: <meta name="ave-runtime" content="hyperframes">)
export { default as hyperframes } from './hyperframes.ts';
