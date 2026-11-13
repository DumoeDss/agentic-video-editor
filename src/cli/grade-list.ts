// `ave list grade`: grade layer types with their parameters, the input color spaces and the hue
// angles of common colors (the convention of qualifiers, hue curves and the scopes).
import { reg } from '../core/hub.ts';
import { COLOR_SPACES } from '../core/grade/spaces.ts';
import { hueTable, SKIN_LINE } from '../core/grade/hue.ts';
import type { GradeParamMeta } from '../core/grade/types.ts';
import { gradeEffects } from '../plugins/grade-layers/effect.ts';

/** every layer can be limited to a part of the picture: its key = qualifier × windows */
const KEY_NOTES = [
  'keys (any layer): the layer acts where qualifier × windows says, mixed with its opacity',
  "  qualifier  the colors of the layer's INPUT (what the layers before it made), in the numbers ave scope / ave color sample print",
  '    hue       {center: angle (table above), width: degrees fully selected (30), soft: degrees of soft edge on each side (15)}; grays are left out',
  '    sat       {low, high, soft}: saturation, 1 = the 100 % circle of the vectorscope; no high = no upper bound',
  "    lum       {low, high, soft}: luma Y' 0..1",
  '    denoise px: blur the colors before keying (noisy footage) · blur px: blur the key · cleanBlack / cleanWhite 0..0.9: levels of the key · invert',
  '    ave color sample … --suggest-qualifier prints one for an area of the frame',
  "  windows    project px in the graded object's own box (they follow its position and scale); every number animatable",
  '    {"type": "ellipse", "center": [x, y], "radius": r | [rx, ry], "rotation": deg}',
  '    {"type": "rect", "rect": [x, y, w, h], "radius": corner, "rotation": deg}',
  '    {"type": "path", "points": [[x, y], …] (3..64), "smooth": true}',
  '    {"type": "gradient", "from": [x, y] (selected), "to": [x, y] (not selected from here on)}',
  '    common: "feather" px (soft edge centred on the outline), "invert", "subtract" (cut out of the others), "enabled"; several windows = their union',
  "  ave frame … --matte <clip>:<layer> shows a layer's key (white = acts fully); --highlight shows what it selects in color",
];

function describe(m: GradeParamMeta): string {
  const range = m.min !== undefined ? ` ${m.min}..${m.max}` : '';
  const typical = m.ui && (m.ui[0] !== m.min || m.ui[1] !== m.max) ? ` (typical ${m.ui[0]}..${m.ui[1]})` : '';
  const t =
    m.kind === 'wheel'
      ? `[R, G, B, master]${range} each`
      : m.kind === 'number'
        ? `number${range}`
        : m.kind === 'curve'
          ? 'points'
          : m.kind === 'enum' && m.options
            ? m.options.map((o) => JSON.stringify(o)).join(' | ')
            : m.kind;
  const dflt = m.default === undefined ? (m.kind === 'string' ? ' (required)' : ' (optional)') : ` = ${JSON.stringify(m.default)}`;
  return `${t}${m.unit ? ` ${m.unit}` : ''}${typical}${dflt}${m.animatable ? ' (animatable)' : ''} — ${m.description}`;
}

export function gradeListing() {
  const layers = reg()
    .gradeLayers.list()
    .map((d) => ({
      name: d.name,
      description: d.description,
      params: {
        ...Object.fromEntries(
          Object.entries(d.meta).map(([k, m]) => [k, d.name === 'effect' && k === 'effect' ? `one of ${gradeEffects().map((e) => e.name).join(', ')} — then that effect's parameters (ave list effects)` : describe(m)]),
        ),
        name: 'string (optional) — shown in the layer stack',
        enabled: 'boolean = true — false keeps the layer in the file but skips it',
        opacity: 'number 0..1 = 1 (animatable) — how much of the layer is applied',
        qualifier: "object (optional) — act only on some colors of the layer's input: {hue, sat, lum, denoise, blur, cleanBlack, cleanWhite, invert} (see keys below)",
        windows: "array (optional) — act only inside shapes in the object's box: ellipse / rect / path / gradient (see keys below)",
      },
    }));
  const colorSpaces = Object.entries(COLOR_SPACES).map(([id, d]) => ({ id, description: d.description, camera: d.camera }));
  const hueAngles = [...hueTable(), { name: 'skin tone line', color: '', hue: SKIN_LINE }].sort((a, b) => a.hue - b.hue);
  const notes = [
    'colorSpace (on video / image / comp clips): an id, or {"space": id, "range": "legal"|"full", "toneMap": "soft"|"none"}',
    ...colorSpaces.map((c) => `  ${c.id.padEnd(20)} ${c.description}${c.camera ? ' (legal range, soft roll-off by default)' : ''}`),
    '',
    'hue angles (Rec.709 Y′CbCr chroma angle = the vectorscope; used by qualifiers, hue curves, ave scope, ave color sample):',
    ...hueAngles.map((h) => `  ${String(h.hue).padStart(3)}°  ${h.name}${h.color ? ` (${h.color})` : ''}`),
    '',
    ...KEY_NOTES,
  ];
  return { layers, colorSpaces, hueAngles, notes };
}
