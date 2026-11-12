import { didYouMean } from './strings.ts';

export interface EntryBase {
  name: string;
  description: string;
}

/**
 * A named collection of plugins (transitions, effects, ...).
 * Built from a module namespace: every export of the plugin folder's index.ts is either
 * one entry or an array of entries.
 */
export class Registry<T extends EntryBase> {
  readonly kind: string;
  private readonly map = new Map<string, T>();

  constructor(kind: string, modules: Record<string, unknown>) {
    this.kind = kind;
    for (const [exportName, value] of Object.entries(modules)) {
      const list = (Array.isArray(value) ? value : [value]) as T[];
      for (const e of list) {
        if (!e || typeof e !== 'object' || typeof e.name !== 'string' || typeof e.description !== 'string') {
          throw new Error(`${kind} registry: export "${exportName}" is not a valid ${kind} entry (needs name + description)`);
        }
        if (this.map.has(e.name)) throw new Error(`${kind} registry: duplicate name "${e.name}" (export "${exportName}")`);
        this.map.set(e.name, e);
      }
    }
  }

  has(name: string): boolean {
    return this.map.has(name);
  }

  get(name: string): T | undefined {
    return this.map.get(name);
  }

  require(name: string): T {
    const e = this.map.get(name);
    if (!e) throw new Error(`unknown ${this.kind} "${name}"${didYouMean(name, this.names())}. Registered: ${this.names().join(', ')}`);
    return e;
  }

  names(): string[] {
    return [...this.map.keys()];
  }

  list(): T[] {
    return [...this.map.values()];
  }
}
