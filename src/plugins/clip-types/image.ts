// Still image clip (png/jpg/webp/gif first frame/svg).
import { z } from 'zod';
import type { ClipTypeDef } from '../../core/plugin-types.ts';
import { mediaFields, obj, visualBase } from '../../core/schema-parts.ts';
import { drawMedia } from '../../render/draw-utils.ts';

const image: ClipTypeDef = {
  name: 'image',
  description: 'a still image (png, jpg, webp, svg, …)',
  track: 'visual',
  media: 'image',
  defaultSize: 'canvas',
  singleDraw: true,
  clipToBox: false,
  schema: obj({ ...visualBase(), ...mediaFields(), type: z.literal('image') }),
  needs(clip) {
    return [{ kind: 'image', asset: clip.asset! }];
  },
  draw(ctx, clip, local, box, env) {
    const asset = env.project.assets[clip.asset!];
    const img = env.media.image(clip.asset!);
    if (!img || !asset?.width || !asset.height) return;
    drawMedia(ctx, img, asset.width, asset.height, clip.props, local, box);
  },
};

export default image;
