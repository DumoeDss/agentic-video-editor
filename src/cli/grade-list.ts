// `ave list grade`: grade layer types with their parameters, the input color spaces and the hue
// angles of common colors (the convention of qualifiers, hue curves and the scopes).
import { reg } from '../core/hub.ts';
import { COLOR_SPACES } from '../core/grade/spaces.ts';
import { hueTable, SKIN_LINE } from '../core/grade/hue.ts';
import type { GradeParamMeta } from '../core/grade/types.ts';
import { gradeEffects } from '../plugins/grade-layers/effect.ts';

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
  ];
  return { layers, colorSpaces, hueAngles, notes };
}
