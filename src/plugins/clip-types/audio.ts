// Audio clip (lives on audio tracks). Mixed by src/server/audio.ts, not drawn.
import { z } from 'zod';
import type { ClipTypeDef } from '../../core/plugin-types.ts';
import { anim, clipBase, obj } from '../../core/schema-parts.ts';

const audio: ClipTypeDef = {
  name: 'audio',
  description: 'an audio file (or the audio of a video file) on an audio track; volume is animatable (use keyframes to duck)',
  track: 'audio',
  media: 'audio',
  defaultSize: 'canvas',
  singleDraw: true,
  clipToBox: false,
  schema: obj({
    ...clipBase(),
    type: z.literal('audio'),
    src: z.string().min(1),
    in: z.number().min(0).optional(),
    speed: z.number().min(0.25).max(4).optional(),
    volume: anim(z.number().min(0), 'a volume multiplier (1 = original)').optional(),
    fadeIn: z.number().min(0).optional(),
    fadeOut: z.number().min(0).optional(),
  }),
  draw() {},
};

export default audio;
