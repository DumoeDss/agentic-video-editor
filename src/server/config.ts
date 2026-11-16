// The machine-local tool configuration: ave.config.json in the tool folder (not committed — copy
// ave.config.example.json), or the file the environment variable AVE_CONFIG names. JSON with comments;
// paths in it are relative to the file. The environment variable of a setting wins over the file.
//   "lyricEngine"  folder of the local text-motion engine for lyric motion clips (AVE_LYRIC_ENGINE)
//   "libraryDir"   this machine's component library (AVE_LIBRARY_DIR; default: library/ in the tool folder)
//   "fonts"        { "download": false } — never fetch missing open fonts; { "install": false } — fetch, but do not
//                  install them for the user; { "source": "<url or folder>" } — a mirror of the Google Fonts
//                  repository layout (AVE_FONT_DOWNLOAD / AVE_FONT_INSTALL / AVE_FONT_SOURCE; docs/fonts.md)
import fs from 'node:fs';
import path from 'node:path';
import { TOOL_ROOT } from './paths.ts';
import { parseJsonc } from '../core/jsonc.ts';

export const CONFIG_ENV = 'AVE_CONFIG';

/** the settings that are folders (resolved against the config file's folder) */
const PATH_KEYS = ['lyricEngine', 'libraryDir'] as const;
type PathKey = (typeof PATH_KEYS)[number];

export type ToolConfig = { [K in PathKey]?: string } & {
  /** fetching and installing missing open fonts (src/server/font-store.ts) */
  fonts?: { download?: boolean; install?: boolean; source?: string };
  /** the config file read, if any */
  file?: string;
  /** problems reading it (reported as warnings by the parts that use it) */
  problems: string[];
};

/** ave.config.json in the tool folder (or the file named by AVE_CONFIG). */
export function configFile(): string {
  return process.env[CONFIG_ENV] ? path.resolve(process.env[CONFIG_ENV]!) : path.join(TOOL_ROOT, 'ave.config.json');
}

export function readToolConfig(): ToolConfig {
  const file = configFile();
  const cfg: ToolConfig = { problems: [] };
  if (!fs.existsSync(file)) {
    if (process.env[CONFIG_ENV]) cfg.problems.push(`${CONFIG_ENV} points to a missing file: ${file}`);
    return cfg;
  }
  cfg.file = file;
  let raw: any;
  try {
    raw = parseJsonc(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    cfg.problems.push(`${file}: ${(e as Error).message}`);
    return cfg;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    cfg.problems.push(`${file}: expected a JSON object`);
    return cfg;
  }
  for (const k of PATH_KEYS) {
    if (typeof raw[k] === 'string') cfg[k] = path.resolve(path.dirname(file), raw[k]);
    else if (raw[k] !== undefined) cfg.problems.push(`${file}: "${k}" must be a folder path (string)`);
  }
  if (raw.fonts !== undefined) {
    const f = raw.fonts;
    if (!f || typeof f !== 'object' || Array.isArray(f)) cfg.problems.push(`${file}: "fonts" must be an object ({ "download": false, "install": true, "source": "…" })`);
    else {
      cfg.fonts = {};
      for (const k of ['download', 'install'] as const) {
        if (typeof f[k] === 'boolean') cfg.fonts[k] = f[k];
        else if (f[k] !== undefined) cfg.problems.push(`${file}: "fonts.${k}" must be true or false`);
      }
      if (typeof f.source === 'string') cfg.fonts.source = /^https?:\/\//i.test(f.source) ? f.source : path.resolve(path.dirname(file), f.source);
      else if (f.source !== undefined) cfg.problems.push(`${file}: "fonts.source" must be a URL or a folder`);
      for (const k of Object.keys(f)) if (!['download', 'install', 'source'].includes(k)) cfg.problems.push(`${file}: unknown setting "fonts.${k}" (known: download, install, source)`);
    }
  }
  for (const k of Object.keys(raw)) if (![...PATH_KEYS, 'fonts'].includes(k)) cfg.problems.push(`${file}: unknown setting "${k}" (known: ${[...PATH_KEYS, 'fonts'].join(', ')})`);
  return cfg;
}
