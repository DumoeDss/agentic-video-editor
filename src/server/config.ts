// The machine-local tool configuration: ave.config.json in the tool folder (not committed — copy
// ave.config.example.json), or the file the environment variable AVE_CONFIG names. JSON with comments;
// paths in it are relative to the file. The environment variable of a setting wins over the file.
//   "lyricEngine"  folder of the local text-motion engine for lyric motion clips (AVE_LYRIC_ENGINE)
//   "libraryDir"   this machine's component library (AVE_LIBRARY_DIR; default: library/ in the tool folder)
import fs from 'node:fs';
import path from 'node:path';
import { TOOL_ROOT } from './paths.ts';
import { parseJsonc } from '../core/jsonc.ts';

export const CONFIG_ENV = 'AVE_CONFIG';

/** the settings that are folders (resolved against the config file's folder) */
const PATH_KEYS = ['lyricEngine', 'libraryDir'] as const;
type PathKey = (typeof PATH_KEYS)[number];

export type ToolConfig = { [K in PathKey]?: string } & {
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
  for (const k of Object.keys(raw)) if (!(PATH_KEYS as readonly string[]).includes(k)) cfg.problems.push(`${file}: unknown setting "${k}" (known: ${PATH_KEYS.join(', ')})`);
  return cfg;
}
