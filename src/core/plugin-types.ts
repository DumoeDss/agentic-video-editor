// Interfaces implemented by plugins (one file per plugin under src/plugins/<kind>/).
// See docs/extending.md for a walkthrough.
import type { z } from 'zod';
import type { EntryBase } from './registry.ts';
import type { Box, MediaNeed, RClip, RProject } from './types.ts';

export type Ctx2D = CanvasRenderingContext2D;

/** Access to decoded media for the frame being drawn (filled before drawing). */
export interface MediaAccess {
  /** decoded still image for an image asset, or null if not loaded */
  image(asset: string): CanvasImageSource | null;
  /** the video frame of `asset` displayed at source time `time` (seconds), or null */
  videoFrame(clip: RClip, asset: string, time: number): CanvasImageSource | null;
  /** the picture a module clip rendered for clip-local time `local`, or null */
  moduleFrame?(clip: RClip, local: number): CanvasImageSource | null;
}

export interface DrawEnv {
  project: RProject;
  /** output pixels per project pixel (root render scale) */
  scale: number;
  frame: number;
  /** project time in seconds */
  time: number;
  media: MediaAccess;
  /** a 2D context used only for text measurement (never drawn to the output) */
  measure: Ctx2D;
  /**
   * Render frame `local` of a "comp" clip's nested project at `scale` (device px per nested px);
   * returns its canvas (nested canvas size × scale).
   */
  comp?(clip: RClip, local: number, scale: number): HTMLCanvasElement | null;
  /** inside a group: the group's box (children's default position is its center) */
  parentBox?: Box;
}

// ---------------------------------------------------------------- easings
export interface EasingDef extends EntryBase {
  /** maps linear progress 0..1 to eased progress (may overshoot for back/elastic) */
  fn: (t: number) => number;
}

// ---------------------------------------------------------------- transitions
export interface TransitionArgs {
  /** output layer: already cleared, identity transform, device pixels */
  ctx: Ctx2D;
  /** fully rendered outgoing clip (A) and incoming clip (B), same size as ctx.canvas */
  from: HTMLCanvasElement;
  to: HTMLCanvasElement;
  /** eased progress 0..1 (0 = only A, 1 = only B) */
  progress: number;
  /** validated params with defaults (animatable params already evaluated) */
  params: any;
  /** output size in device pixels */
  width: number;
  height: number;
  /** device pixels per project pixel; multiply lengths given in project px by this */
  scale: number;
  frame: number;
}

// ---------------------------------------------------------------- GPU shaders (docs/shaders.md)
/** A uniform value: number (float/int/bool), [x, y(, z(, w))] (vecN). */
export type UniformValue = number | boolean | number[];

export interface ShaderPass {
  /**
   * GLSL ES 3.00 code (no #version, no main): defines `vec4 transition(vec2 uv)` (transitions) or
   * `vec4 effect(vec2 uv)` (effects) plus helpers and `uniform` params. See src/render/gpu/prelude.ts.
   */
  glsl: string;
  /** output size relative to the region (default 1). The last pass of an effect is always full size. */
  scale?: number | ((params: any) => number);
  /** later passes of the same effect can sample this pass's output as `pass_<name>` */
  name?: string;
}

export interface GpuShader {
  /** transitions: exactly one pass; effects: one or more (e.g. threshold → blur H → blur V → combine) */
  passes: ShaderPass[];
  /**
   * Uniform values from the evaluated params. Default: every param is set on the uniform of the same
   * name (numbers, vectors, booleans, colors as vec3/vec4 straight RGB 0..1, enums as their index).
   */
  uniforms?(params: any, env: { width: number; height: number; scale: number }): Record<string, UniformValue>;
}

/** Library grouping (editor's effect library, `ave list`). */
export type TransitionCategory = 'basic' | 'dissolve' | 'wipe' | 'push' | 'zoom' | 'blur' | 'glitch' | 'film' | 'page' | 'distort' | 'camera' | 'custom';
export type EffectCategory = 'basic' | 'color' | 'light' | 'blur' | 'film' | 'stylize' | 'distort' | 'lens' | 'motion' | 'custom';

export interface TransitionDef extends EntryBase {
  /** zod shape of the extra params accepted next to {type, duration, ease, align} */
  params: z.ZodRawShape;
  /** kept for existing projects but not offered in the library: the name of what replaces it */
  legacy?: string;
  /** easing applied to progress when the project does not specify one */
  defaultEase: string;
  /** canvas 2D transition (CPU; identical on every machine) */
  render?(args: TransitionArgs): void;
  /** GPU transition: a fragment shader over the two layers (params keyframed in transition-local time) */
  gpu?: GpuShader;
  /** the custom shader-file transition ("type": "shader") */
  custom?: true;
  category?: TransitionCategory;
}

// ---------------------------------------------------------------- effects / filters
export interface EffectEnv {
  /** device pixels per project pixel */
  scale: number;
  /** clip-local time (s) */
  local: number;
  frame: number;
}

export interface EffectDef extends EntryBase {
  params: z.ZodRawShape;
  /** kept for existing projects but not offered in the library: the name of what replaces it */
  legacy?: string;
  /**
   * CSS filter function(s) appended to ctx.filter, e.g. `blur(4px)`.
   * Lengths in params are project pixels: multiply by env.scale.
   */
  filter?(params: any, env: EffectEnv): string;
  /**
   * A drop shadow drawn with the canvas shadow API when the clip is composited (much faster than a
   * CSS drop-shadow filter). Lengths in device pixels: multiply by env.scale. Only one per clip is
   * used this way; further shadow effects fall back to `filter`.
   */
  shadow?(params: any, env: EffectEnv): { color: string; blur: number; offsetX: number; offsetY: number };
  /** Extra drawing over the clip content, in the clip's local box coordinates (box is clipped). */
  postDraw?(ctx: Ctx2D, params: any, box: Box, env: EffectEnv): void;
  /** How far (device px) the effect can spread pixels beyond the content; used for layer bounds. */
  spread?(params: any, env: EffectEnv): number;
  /**
   * Post-process the clip's own layer (device pixels, premultiplied RGBA) inside `rect`, after the
   * clip is drawn and before it is composited (glow, grain, RGB split, pixelate, blurs …). Declaring
   * it makes the clip drawn in isolation.
   */
  layer?(ctx: Ctx2D, rect: { x: number; y: number; w: number; h: number }, params: any, env: LayerEnv): void;
  /** Jitter of the clip transform (project px / degrees), e.g. a deterministic camera shake. */
  offset?(params: any, env: EffectEnv): { dx?: number; dy?: number; rotate?: number };
  /**
   * GPU effect: fragment shader pass(es) over the clip's own layer (like `layer`, but on the GPU;
   * consecutive GPU effects of a clip run as one chain with one upload and one read-back).
   */
  gpu?: GpuShader;
  /** the custom shader-file effect ("type": "shader") */
  custom?: true;
  category?: EffectCategory;
  /**
   * Echoes (motion trail): the clip is also drawn at earlier moments of its own timeline, fading.
   * A pure function of time like motion blur: any frame renders the same, whatever came before.
   */
  echo?(params: any): { count: number; interval: number; decay: number };
}

export interface LayerEnv extends EffectEnv {
  /** the clip's matrix (box coordinates -> device pixels) and box */
  matrix: [number, number, number, number, number, number];
  box: Box;
  /** a scratch canvas of the frame size (call release() when done) */
  scratch(): { canvas: HTMLCanvasElement; ctx: Ctx2D; release(): void };
}

// ---------------------------------------------------------------- text animations
export interface UnitStyle {
  opacity?: number;
  /** offset in project px (before clip scale) */
  dx?: number;
  dy?: number;
  /** uniform scale around the unit center */
  scale?: number;
  /** degrees, around the unit center */
  rotate?: number;
  /** blur radius in project px */
  blur?: number;
  /** false hides the unit completely */
  visible?: boolean;
  /** draw this character instead of the real one (scramble/decode effects; char units only) */
  char?: string;
}

export interface TextAnimArgs {
  /** linear progress 0..1 of the whole in/out window; for "out" it runs 1 -> 0 */
  progress: number;
  /** easing function chosen by the project (or the animation default) */
  ease: (t: number) => number;
  /** index of this unit and the number of units (chars/words/lines; 1 for "block") */
  index: number;
  count: number;
  params: any;
  phase: 'in' | 'out';
  fontSize: number;
  /** clip-local time in seconds (for effects that change on their own clock, e.g. scramble) */
  time: number;
}

export interface TextAnimationDef extends EntryBase {
  /** what one animated unit is */
  unit: 'block' | 'line' | 'word' | 'char';
  /** optional: the unit chosen by a parameter (overrides `unit`) */
  unitFrom?(params: any): 'block' | 'line' | 'word' | 'char';
  params: z.ZodRawShape;
  defaultDuration: number;
  defaultEase: string;
  /** optional: window length derived from params + unit count (used when the project gives no duration) */
  durationFor?(params: any, unitCount: number): number | undefined;
  apply(args: TextAnimArgs): UnitStyle;
}

// ---------------------------------------------------------------- clip types
export interface ClipTypeDef extends EntryBase {
  track: 'visual' | 'audio';
  /** full zod schema of the clip object (use helpers from src/core/schema-parts.ts) */
  schema: z.ZodType;
  /** if the clip has `src`, what kind of media it must be */
  media?: 'video' | 'image' | 'audio' | 'module' | 'comp' | 'html';
  /** box size when `size` is omitted: full canvas, required, or measured at render time (text) */
  defaultSize: 'canvas' | 'required' | 'measured';
  /** true when draw() paints with one drawing operation, so opacity/filters apply directly */
  singleDraw: boolean;
  /** clip to the (rounded) box before draw() */
  clipToBox: boolean;
  /** measured box size (project px) for defaultSize = 'measured' */
  measure?(clip: RClip, env: DrawEnv): Box;
  /** media that must be loaded before drawing this clip at local time `local` */
  needs?(clip: RClip, local: number, project: RProject): MediaNeed[];
  /** draw the clip content into its box (0,0)-(box.w,box.h); transform/opacity are already applied */
  draw(ctx: Ctx2D, clip: RClip, local: number, box: Box, env: DrawEnv): void;
  /** extra local-space margin beyond the box that draw() may paint (for layer bounds) */
  overflow?(clip: RClip, local: number, box: Box, env: DrawEnv): number;
  /** whole-clip style (extra opacity/offset/scale/rotation/blur) applied on top of the clip transform */
  blockStyle?(clip: RClip, local: number, env: DrawEnv): UnitStyle | null;
  /** adjust validated props once at resolve time (e.g. turn a shorthand into filters) */
  normalize?(props: Record<string, any>): Record<string, any>;
  /**
   * Optional: the area actually painted, in box coordinates (e.g. the glyphs of a text, without
   * line-height slack). Used by `ave layout` / `frame --boxes` for overlap checks; default = the box.
   */
  ink?(clip: RClip, env: DrawEnv): { x: number; y: number; w: number; h: number } | null;
}

// ---------------------------------------------------------------- HTML clip animation drivers
/** A driver attached to one HTML clip's document. */
export interface HtmlDriverInstance {
  /** put the document at clip time `t` (seconds); must not depend on the previous position */
  seek(t: number): void;
  /** length of the animation (seconds) when the driver knows it */
  duration?(): number | undefined;
}

export interface HtmlDriverEnv {
  /** report a determinism / usage problem (shown by `ave render`, `ave check`, the preview) */
  warn(message: string): void;
}

/**
 * An animation driver for HTML clips (src/plugins/html-drivers/). It runs in the page, on the clip's
 * iframe window, after the document's scripts ran. CSS animations / Web Animations are always pinned
 * to the clip time and ave.onSeek(fn) hooks always run, whatever the driver.
 */
export interface HtmlDriverDef extends EntryBase {
  /**
   * A library the driver loads into the clip's document before its scripts: files of a vendor folder
   * the tool serves (src/server/vendor.ts), and a setup script run right after them.
   */
  vendor?: { lib: string; files(info: import('./html-doc.ts').HtmlDocInfo): string[]; setup?: string };
  /** optional setup script injected into the clip document before its own scripts (when no vendor library is used) */
  setup?: string;
  /** "auto" picks the first driver whose detect() says the document needs it */
  detect?(info: import('./html-doc.ts').HtmlDocInfo): boolean;
  attach(win: any, env: HtmlDriverEnv): HtmlDriverInstance;
}
