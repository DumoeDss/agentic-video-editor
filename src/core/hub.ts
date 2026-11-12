// Late-bound access to the plugin registries.
//
// Plugins import schema helpers from core, and core builds schemas from the registries.
// To avoid an import cycle, registries are installed here by src/core/registries.ts and
// looked up lazily (only at parse/render time, never at module-evaluation time).
import type { Registries } from './registries.ts';

let current: Registries | null = null;

export function setRegistries(r: Registries): void {
  current = r;
}

export function reg(): Registries {
  if (!current) throw new Error('internal: registries not initialized (import src/core/registries.ts first)');
  return current;
}
