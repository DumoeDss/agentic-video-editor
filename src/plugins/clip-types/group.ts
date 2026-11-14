// Group (scene): a container of clips whose times are relative to the group's start. The group has
// its own transform / opacity / fades / filters / blend and can take part in transitions as a whole.
// Children are validated and resolved by src/core/validate.ts and src/core/resolve.ts; the renderer
// draws them (src/render/renderer.ts, drawGroup).
import { z } from 'zod';
import type { ClipTypeDef } from '../../core/plugin-types.ts';
import { animNum, obj, visualBase } from '../../core/schema-parts.ts';

const base = visualBase();

const group: ClipTypeDef = {
  name: 'group',
  description:
    'a scene: `clips` inside use times relative to the group start (start defaults to 0; "end": "end"/"end-0.5" = relative to the group end; ' +
    'no duration = until the group ends). The group moves/scales/fades/filters as one layer and can transition as a whole ' +
    '(animating its position/scale = a camera move). `clip: true` cuts the children to the group box (`radius` = rounded corners). ' +
    '`sequence: true` places children back to back. Box = `size` (default: the canvas), so children use canvas coordinates. ' +
    '`timeRemap` (animatable seconds) = the content time shown at each moment (freeze, rewind, slow motion); `drawRate` = the content changes N times a second (12 = on twos)',
  track: 'visual',
  defaultSize: 'canvas',
  singleDraw: false,
  clipToBox: false,
  schema: obj({
    ...base,
    type: z.literal('group'),
    /** children start one after another (start = end of the previous child unless given) */
    sequence: z.boolean().optional(),
    /** cut the children to the group box (with `radius` rounded corners) */
    clip: z.boolean().optional(),
    /** the children's time (s, from the group start) at each moment of the group: a freeze, a rewind, slow motion */
    timeRemap: animNum('seconds of the group content', 0).optional(),
    /** the children change only this many times a second (12 = on twos: a hand-drawn cadence); the group's own movement stays smooth */
    drawRate: z.number().positive().max(120).optional(),
    clips: z.array(z.unknown()),
  }),
  draw() {
    /* drawn by the renderer (children) */
  },
};

export default group;
