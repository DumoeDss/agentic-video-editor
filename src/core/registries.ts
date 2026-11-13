// All plugin registries. Import this module once from every entry point (CLI, pages, tests).
import { Registry } from './registry.ts';
import { setRegistries } from './hub.ts';
import type { ClipTypeDef, EasingDef, EffectDef, HtmlDriverDef, TextAnimationDef, TransitionDef } from './plugin-types.ts';
import * as easingModules from '../plugins/easings/index.ts';
import * as transitionModules from '../plugins/transitions/index.ts';
import * as effectModules from '../plugins/effects/index.ts';
import * as textAnimationModules from '../plugins/text-animations/index.ts';
import * as clipTypeModules from '../plugins/clip-types/index.ts';
import * as htmlDriverModules from '../plugins/html-drivers/index.ts';
import * as gradeLayerModules from '../plugins/grade-layers/index.ts';
import type { GradeLayerDef } from './grade/types.ts';

export const registries = {
  easings: new Registry<EasingDef>('easing', easingModules),
  transitions: new Registry<TransitionDef>('transition', transitionModules),
  effects: new Registry<EffectDef>('effect', effectModules),
  textAnimations: new Registry<TextAnimationDef>('text animation', textAnimationModules),
  clipTypes: new Registry<ClipTypeDef>('clip type', clipTypeModules),
  htmlDrivers: new Registry<HtmlDriverDef>('HTML driver', htmlDriverModules),
  gradeLayers: new Registry<GradeLayerDef>('grade layer', gradeLayerModules),
};

export type Registries = typeof registries;

setRegistries(registries);
