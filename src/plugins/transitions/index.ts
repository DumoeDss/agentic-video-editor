// Transition registry: one line per transition file. The export name is just a label;
// the `name` field inside the file is what projects use in "transitionIn": {"type": ...}.
export { default as crossfade } from './crossfade.ts';
export { default as slide } from './slide.ts';
export { default as wipe } from './wipe.ts';
export { default as zoom } from './zoom.ts';
export { default as fadeBlack } from './fadeBlack.ts';
export { default as iris } from './iris.ts';
