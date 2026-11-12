// Effect/filter registry: one line per plugin file (a file may export one entry or an array).
// Projects use them as  "filters": [{"type": "blur", "radius": 8}, ...]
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
