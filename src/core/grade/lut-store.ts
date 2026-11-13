// LUT files used by "lut" grade layers, loaded once per file version: in the page by PageMedia
// (fetched and parsed with parseCube), on the Node side by the tests and tools. Keyed by asset id.
import { parseCube, type CubeLut } from './cube.ts';

const store = new Map<string, { version: string; lut: CubeLut }>();

export const lutStore = {
  get(id: string): { version: string; lut: CubeLut } | undefined {
    return store.get(id);
  },
  set(id: string, version: string, lut: CubeLut): void {
    store.set(id, { version, lut });
  },
  /** true when this version of the asset is loaded */
  has(id: string, version: string): boolean {
    return store.get(id)?.version === version;
  },
  /** parse and keep the text of a .cube file */
  load(id: string, version: string, text: string): CubeLut {
    const lut = parseCube(text);
    store.set(id, { version, lut });
    return lut;
  },
};
