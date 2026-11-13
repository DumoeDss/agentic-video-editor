// Built-in grade presets (docs/color.md, "Presets"): restrained starting points, each an ordinary
// "grade" layer stack (primary and curves layers) that is copied into a clip and edited from there.
// Values are moderate on purpose: they were looked at on dark live-action-like footage and on
// saturated graphics (scripts/grade-presets-sheet.ts) and should not break either.
//
// More presets: JSON files { "name", "description", "category"?, "grade": [...] } in a project's
// grades/ folder or in $AVE_GRADE_DIR (src/server/grade-presets.ts).

export interface GradePreset {
  /** file name / id: what `ave color preset apply --preset <id>` takes */
  id: string;
  name: string;
  description: string;
  /** library category: correction, look, monochrome */
  category: string;
  grade: Array<Record<string, unknown>>;
}

export const GRADE_PRESET_CATEGORIES = ['correction', 'look', 'monochrome'] as const;

export const GRADE_PRESETS: GradePreset[] = [
  {
    id: 'clean-balance',
    name: 'Clean balance',
    description: 'a gentle clean-up: slightly deeper blacks, a touch of contrast, highlights held back',
    category: 'correction',
    grade: [{ type: 'primary', name: 'clean balance', lift: [0, 0, 0, -0.004], contrast: 1.05, highlights: -0.15, saturation: 1.04 }],
  },
  {
    id: 'vivid',
    name: 'Vivid',
    description: 'richer color without clipping the colors that are already strong',
    category: 'correction',
    grade: [
      { type: 'primary', name: 'vivid', saturation: 1.22, contrast: 1.04 },
      { type: 'curves', name: 'protect strong colors', satSat: [[0, 1], [0.55, 1], [1, 0.82]] },
    ],
  },
  {
    id: 'cool-contrast',
    name: 'Cool contrast',
    description: 'cool and crisp: bluer balance, firmer contrast, a little less saturation',
    category: 'look',
    grade: [
      { type: 'primary', name: 'cool contrast', temperature: -12, tint: -2, contrast: 1.14, saturation: 0.92, gamma: [0, 0, 0.01, 0] },
      { type: 'curves', name: 'firm S', luma: [[0, 0.005], [0.22, 0.2], [0.78, 0.81], [1, 1]] },
    ],
  },
  {
    id: 'warm-soft',
    name: 'Warm and soft',
    description: 'warm, low contrast, gentle saturation, slightly milky blacks',
    category: 'look',
    grade: [{ type: 'primary', name: 'warm soft', temperature: 12, contrast: 0.94, saturation: 0.8, lift: [0, 0, 0, 0.012], highlights: -0.2 }],
  },
  {
    id: 'golden-hour',
    name: 'Golden hour',
    description: 'late-afternoon warmth: golden highlights, warm skin, soft shadows',
    category: 'look',
    grade: [{ type: 'primary', name: 'golden hour', temperature: 20, tint: 3, gain: [1.03, 1, 0.94, 1], saturation: 1.08, highlights: -0.12 }],
  },
  {
    id: 'teal-orange',
    name: 'Teal and orange',
    description: 'cool shadows, warm highlights and skin; restrained',
    category: 'look',
    grade: [
      { type: 'primary', name: 'split', lift: [-0.008, 0, 0.012, 0], gain: [1.035, 1, 0.95, 1], saturation: 1.04 },
      { type: 'curves', name: 'calm greens', hueSat: [[200, 1], [235, 0.85], [270, 1]] },
    ],
  },
  {
    id: 'film-print',
    name: 'Film print',
    description: 'a print-like curve: lifted toe, rolled-off highlights, cool shadows, warm highlights',
    category: 'look',
    grade: [
      { type: 'curves', name: 'print curve', luma: [[0, 0.03], [0.2, 0.17], [0.5, 0.5], [0.85, 0.86], [1, 0.95]], blue: [[0, 0.03], [0.5, 0.5], [1, 0.96]] },
      { type: 'primary', name: 'print color', saturation: 0.9, gain: [1.02, 1, 0.97, 1] },
    ],
  },
  {
    id: 'faded-matte',
    name: 'Faded matte',
    description: 'lifted, matte blacks and softer color',
    category: 'look',
    grade: [
      { type: 'curves', name: 'matte', luma: [[0, 0.07], [0.5, 0.5], [1, 0.96]] },
      { type: 'primary', name: 'soft color', saturation: 0.85 },
    ],
  },
  {
    id: 'bleach-bypass',
    name: 'Bleach bypass',
    description: 'silvery, low saturation, high contrast',
    category: 'look',
    grade: [{ type: 'primary', name: 'bleach bypass', saturation: 0.45, contrast: 1.22, highlights: -0.1 }],
  },
  {
    id: 'day-for-night',
    name: 'Day for night',
    description: 'a daylight shot made to read as night: darker, blue, less saturated, highlights pulled down',
    category: 'look',
    grade: [
      { type: 'primary', name: 'night', gain: [1, 1, 1, 0.6], temperature: -28, saturation: 0.55, contrast: 1.05 },
      { type: 'curves', name: 'moonlight', luma: [[0, 0.012], [0.5, 0.42], [1, 0.74]] },
    ],
  },
  {
    id: 'black-white',
    name: 'Black and white',
    description: 'neutral black and white with a gentle S-curve',
    category: 'monochrome',
    grade: [
      { type: 'primary', name: 'monochrome', saturation: 0, contrast: 1.08 },
      { type: 'curves', name: 'gentle S', luma: [[0, 0], [0.25, 0.23], [0.75, 0.77], [1, 1]] },
    ],
  },
  {
    id: 'noir',
    name: 'Noir',
    description: 'hard black and white: deep blacks, bright highlights',
    category: 'monochrome',
    grade: [
      { type: 'primary', name: 'noir', saturation: 0, contrast: 1.3, blacks: -0.15 },
      { type: 'curves', name: 'hard S', luma: [[0, 0], [0.3, 0.22], [0.7, 0.8], [1, 1]] },
    ],
  },
];
