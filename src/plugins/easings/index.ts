// Easing registry. One export line per plugin file (a file may export one entry or an array).
// "cubic-bezier(x1,y1,x2,y2)" strings are always accepted in addition to these names.
export { default as standard } from './standard.ts';
export { default as spring } from './spring.ts';
