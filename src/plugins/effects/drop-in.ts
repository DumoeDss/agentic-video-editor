// What a new effect entry starts with when it is dropped from the library (editor) — also what the
// overview sheets show. GPU effects use their schema defaults (already the restrained drop-on version).
// Older 2D effects keep their schema defaults (existing projects must render the same); the ones that
// need a value to show anything, or whose default is too strong to drop on as is, get one here.
export const DROP_IN: Record<string, Record<string, unknown>> = {
  brightness: { value: 1.25 },
  contrast: { value: 1.3 },
  saturation: { value: 1.6 },
  grayscale: { value: 1 },
  sepia: { value: 0.8 },
  invert: { value: 1 },
  hueRotate: { value: 90 },
  blur: { radius: 10 },
  // the schema default (a full blurred copy added on top) doubles every bright area
  glow: { radius: 12, intensity: 0.2 },
};

/** A new effect entry: its type plus the drop-in values above. */
export function dropInEffect(type: string): Record<string, unknown> {
  return { type, ...(DROP_IN[type] ?? {}) };
}
