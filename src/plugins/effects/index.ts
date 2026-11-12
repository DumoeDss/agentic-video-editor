// Effect/filter registry: one line per plugin file (a file may export one entry or an array).
// Projects use them as  "filters": [{"type": "blur", "radius": 8}, ...]
export { default as colorAdjust } from './color-adjust.ts';
export { default as blur } from './blur.ts';
export { default as dropShadow } from './dropShadow.ts';
export { default as vignette } from './vignette.ts';
