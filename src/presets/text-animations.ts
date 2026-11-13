// Text animation presets of the library: entrance, exit and emphasis looks for any text clip, made
// of the native text fields (animIn / animOut with the built-in text animations, highlight,
// underline, strike) — so they render the same everywhere and stay editable field by field.
// Applying one writes its fields into the clip (an entrance replaces "animIn", an exit "animOut",
// an emphasis its own field). Emphasis keyframes count from the clip start.
// Chinese names: src/i18n/fx-zh-CN.ts "textAnimation".

export interface TextAnimationPreset {
  id: string;
  category: 'in' | 'out' | 'emphasis';
  description: string;
  /** the fields written into the text clip */
  patch: Record<string, unknown>;
}

const key = (t0: number, t1: number) => [{ t: t0, v: 0 }, { t: t1, v: 1, ease: 'easeInOutCubic' }];

export const TEXT_ANIMATIONS: TextAnimationPreset[] = [
  // entrances
  { id: 'fadeRise', category: 'in', description: 'fades in while rising a little', patch: { animIn: { type: 'slideUp', duration: 0.7, distance: 36 } } },
  { id: 'blurReveal', category: 'in', description: 'comes into focus from a soft blur', patch: { animIn: { type: 'blurIn', duration: 0.8, radius: 18 } } },
  { id: 'charsRise', category: 'in', description: 'characters rise into place one after another', patch: { animIn: { type: 'chars', duration: 0.9, spread: 0.6, distance: 28 } } },
  { id: 'wordsRise', category: 'in', description: 'words appear one after another', patch: { animIn: { type: 'words', duration: 0.9, spread: 0.65, distance: 22 } } },
  { id: 'linesRise', category: 'in', description: 'lines appear one after another (for several lines)', patch: { animIn: { type: 'lines', duration: 1, spread: 0.5, distance: 40 } } },
  { id: 'typewriter', category: 'in', description: 'typed out character by character', patch: { animIn: { type: 'typewriter', cps: 16 } } },
  { id: 'decode', category: 'in', description: 'characters decode from random glyphs into the text', patch: { animIn: { type: 'scramble', duration: 1.1, spread: 0.6, reveal: true } } },
  { id: 'popIn', category: 'in', description: 'pops in with a light overshoot', patch: { animIn: { type: 'pop', duration: 0.5, from: 0.7 } } },
  { id: 'centerOut', category: 'in', description: 'characters open from the middle outwards', patch: { animIn: { type: 'custom', unit: 'char', duration: 0.9, order: 'center', spread: 0.7, from: { opacity: 0, scale: 0.6 } } } },
  { id: 'slideFromLeft', category: 'in', description: 'slides in from the left while fading in', patch: { animIn: { type: 'slide', direction: 'right', distance: 70, duration: 0.7 } } },
  // exits
  { id: 'fadeSink', category: 'out', description: 'fades out while sinking a little', patch: { animOut: { type: 'slideUp', duration: 0.5, distance: 30 } } },
  { id: 'blurAway', category: 'out', description: 'dissolves into a blur', patch: { animOut: { type: 'blurIn', duration: 0.6, radius: 18 } } },
  { id: 'charsAway', category: 'out', description: 'characters leave one after another', patch: { animOut: { type: 'chars', duration: 0.7, spread: 0.6, distance: 24 } } },
  // emphasis
  { id: 'highlightSweep', category: 'emphasis', description: 'a color band sweeps in behind the text', patch: { highlight: { color: '#2563ebd9', padding: [4, 14], radius: 6, progress: key(0.3, 1) } } },
  { id: 'underlineDraw', category: 'emphasis', description: 'an underline draws itself under the text', patch: { underline: { color: '#facc15', width: 6, offset: 10, progress: key(0.3, 0.9) } } },
  { id: 'strikeThrough', category: 'emphasis', description: 'a line strikes through the text', patch: { strike: { color: '#f43f5e', width: 6, progress: key(0.3, 0.9) } } },
];
