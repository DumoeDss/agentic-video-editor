// The machine-local tool configuration: ave.config.json in the tool folder (not committed — copy
// ave.config.example.json), or the file the environment variable AVE_CONFIG names. JSON with comments;
// paths in it are relative to the file. The environment variable of a setting wins over the file.
//   "lyricEngine"  folder of the local text-motion engine for lyric motion clips (AVE_LYRIC_ENGINE)
//   "libraryDir"   this machine's component library (AVE_LIBRARY_DIR; default: library/ in the tool folder)
//   "fonts"        { "download": false } — never fetch missing open fonts; { "install": false } — fetch, but do not
//                  install them for the user; { "source": "<url or folder>" } — a mirror of the Google Fonts
//                  repository layout (AVE_FONT_DOWNLOAD / AVE_FONT_INSTALL / AVE_FONT_SOURCE; docs/fonts.md)
//   "plugins"      { "dir": ".ave/plugins", "allowModelDownload": true, "entries": { "<name>": { "path": "…", "enabled": true } } }
import fs from 'node:fs';
import path from 'node:path';
import { TOOL_ROOT } from './paths.ts';
import { parseJsonc } from '../core/jsonc.ts';
import { setValue } from '../core/jsonc-edit.ts';

export const CONFIG_ENV = 'AVE_CONFIG';

/** the settings that are folders (resolved against the config file's folder) */
const PATH_KEYS = ['lyricEngine', 'libraryDir'] as const;
type PathKey = (typeof PATH_KEYS)[number];

export interface PluginConfigEntry {
  /** local folder of an installed/linked plugin (resolved relative to ave.config.json when not absolute) */
  path?: string;
  /** whether the plugin is enabled (default true) */
  enabled?: boolean;
}

export interface PluginsConfig {
  /** folder where user-installed plugins live (default: .ave/plugins in the tool folder; AVE_PLUGINS_DIR overrides) */
  dir?: string;
  /** whether on-demand external model downloads are allowed (default: true; AVE_PLUGIN_MODEL_DOWNLOAD=0 disables) */
  allowModelDownload?: boolean;
  /** registered user plugins and enable/disable overrides keyed by plugin name */
  entries?: Record<string, PluginConfigEntry>;
}

export type ToolConfig = { [K in PathKey]?: string } & {
  /** fetching and installing missing open fonts (src/server/font-store.ts) */
  fonts?: { download?: boolean; install?: boolean; source?: string };
  /** runtime external plugins (src/server/plugin-host.ts) */
  plugins?: PluginsConfig;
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
  if (raw.plugins !== undefined) {
    const p = raw.plugins;
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      cfg.problems.push(`${file}: "plugins" must be an object ({ "dir": ".ave/plugins", "allowModelDownload": true, "entries": { … } })`);
    } else {
      cfg.plugins = {};
      if (typeof p.dir === 'string') cfg.plugins.dir = path.resolve(path.dirname(file), p.dir);
      else if (p.dir !== undefined) cfg.problems.push(`${file}: "plugins.dir" must be a folder path (string)`);
      if (typeof p.allowModelDownload === 'boolean') cfg.plugins.allowModelDownload = p.allowModelDownload;
      else if (p.allowModelDownload !== undefined) cfg.problems.push(`${file}: "plugins.allowModelDownload" must be true or false`);
      if (p.entries !== undefined) {
        if (!p.entries || typeof p.entries !== 'object' || Array.isArray(p.entries)) {
          cfg.problems.push(`${file}: "plugins.entries" must be an object keyed by plugin name`);
        } else {
          cfg.plugins.entries = {};
          for (const [name, entry] of Object.entries(p.entries as Record<string, any>)) {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
              cfg.problems.push(`${file}: "plugins.entries.${name}" must be an object ({ "path"?: "…", "enabled"?: true })`);
              continue;
            }
            const parsed: PluginConfigEntry = {};
            if (typeof entry.path === 'string') parsed.path = path.resolve(path.dirname(file), entry.path);
            else if (entry.path !== undefined) cfg.problems.push(`${file}: "plugins.entries.${name}.path" must be a folder path (string)`);
            if (typeof entry.enabled === 'boolean') parsed.enabled = entry.enabled;
            else if (entry.enabled !== undefined) cfg.problems.push(`${file}: "plugins.entries.${name}.enabled" must be true or false`);
            for (const ek of Object.keys(entry)) {
              if (!['path', 'enabled'].includes(ek)) cfg.problems.push(`${file}: unknown setting "plugins.entries.${name}.${ek}" (known: path, enabled)`);
            }
            cfg.plugins.entries[name] = parsed;
          }
        }
      }
      for (const k of Object.keys(p)) {
        if (!['dir', 'allowModelDownload', 'entries'].includes(k)) {
          cfg.problems.push(`${file}: unknown setting "plugins.${k}" (known: dir, allowModelDownload, entries)`);
        }
      }
    }
  }
  for (const k of Object.keys(raw)) if (![...PATH_KEYS, 'fonts', 'plugins'].includes(k)) cfg.problems.push(`${file}: unknown setting "${k}" (known: ${[...PATH_KEYS, 'fonts', 'plugins'].join(', ')})`);
  return cfg;
}

/**
 * Update the "plugins" section of ave.config.json (creating the file if absent).
 * Preserves existing comments and unrelated settings when the file already exists.
 */
export function updatePluginsConfig(updater: (current: PluginsConfig) => PluginsConfig): string {
  const file = configFile();
  const current = readToolConfig().plugins ?? {};
  const next = updater({
    ...(current.dir !== undefined ? { dir: current.dir } : {}),
    ...(current.allowModelDownload !== undefined ? { allowModelDownload: current.allowModelDownload } : {}),
    entries: { ...(current.entries ?? {}) },
  });
  // Clean empty entries map and store clean object
  const outPlugins: Record<string, unknown> = {};
  if (next.dir !== undefined) outPlugins.dir = next.dir;
  if (next.allowModelDownload !== undefined) outPlugins.allowModelDownload = next.allowModelDownload;
  if (next.entries && Object.keys(next.entries).length > 0) outPlugins.entries = next.entries;

  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) {
    const content = JSON.stringify({ plugins: outPlugins }, null, 2) + '\n';
    fs.writeFileSync(file, content, 'utf8');
    return file;
  }
  const src = fs.readFileSync(file, 'utf8');
  const updated = setValue(src, ['plugins'], outPlugins);
  fs.writeFileSync(file, updated, 'utf8');
  return file;
}
