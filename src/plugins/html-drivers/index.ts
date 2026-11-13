// HTML clip animation drivers: one line per driver file. "auto" tries them in this order (detect()).
// GSAP is replaceable: remove the gsap line (and the gsap package) or run with AVE_GSAP=off — clips
// that use GSAP then fail validation with a clear message; everything else is unaffected.
export { default as gsap } from './gsap.ts';
export { default as css } from './css.ts';
export { default as custom } from './custom.ts';
// compositions converted by `ave import hyperframes` (they say so: <meta name="ave-runtime" content="hyperframes">)
export { default as hyperframes } from './hyperframes.ts';
