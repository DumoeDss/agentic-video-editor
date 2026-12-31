// Runtime external plugin host: discovers built-in optional plugins (<repo>/plugins/) and
// user-installed plugins (.ave/plugins/ or local paths in ave.config.json), validates manifests,
// enforces path confinement and SHA-256 verified on-demand model downloads into
// .cache/models/<plugin>/<modelId>/ with explicit LICENCES.json reporting.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  PLUGIN_MANIFEST_FILE,
  checkAveVersionCompat,
  isSafePluginRelativePath,
  validatePluginManifest,
  type AveExternalPlugin,
  type ModelLicencesDocument,
  type PluginCommandContext,
  type PluginCommandResult,
  type PluginManifest,
  type PluginModelDescriptor,
  type PluginModelLicenseEntry,
} from '../core/ext-plugins.ts';
import { parseJsonc } from '../core/jsonc.ts';
import { versionInfo } from '../cli/version.ts';
import { readToolConfig, updatePluginsConfig } from './config.ts';
import { CACHE_DIR, TOOL_ROOT } from './paths.ts';

export const BUILTIN_PLUGINS_ENV = 'AVE_BUILTIN_PLUGINS_DIR';
export const USER_PLUGINS_ENV = 'AVE_PLUGINS_DIR';
export const MODELS_DIR_ENV = 'AVE_MODELS_DIR';
export const MODEL_DOWNLOAD_ENV = 'AVE_PLUGIN_MODEL_DOWNLOAD';

export interface PluginHostOptions {
  builtinDir?: string;
  userDir?: string;
  modelsDir?: string;
}

export interface DiscoveredPlugin {
  name: string;
  source: 'builtin' | 'user';
  dir: string;
  manifestPath: string;
  enabled: boolean;
  valid: boolean;
  compatible: boolean;
  manifest?: PluginManifest;
  errors: string[];
}

export interface LoadedPlugin {
  info: DiscoveredPlugin;
  manifest: PluginManifest;
  plugin: AveExternalPlugin;
  dir: string;
  modelsDir: string;
}

export interface InstallPluginOptions extends PluginHostOptions {
  /** Register the local directory in ave.config.json without copying into .ave/plugins/. */
  link?: boolean;
  /** Overwrite an already-installed user plugin of the same name. */
  force?: boolean;
}

export interface InstallPluginResult {
  name: string;
  version: string;
  dir: string;
  linked: boolean;
  configFile: string;
  manifest: PluginManifest;
}

export interface EnablePluginResult {
  name: string;
  enabled: boolean;
  source: 'builtin' | 'user';
  configFile: string;
}

export interface RemovePluginResult {
  name: string;
  removedDir: string | null;
  unregistered: boolean;
  configFile: string;
}

export interface PluginModelStatus {
  id: string;
  description: string;
  url: string;
  sha256: string;
  license: string;
  upstream?: string;
  sizeBytes?: number;
  optional: boolean;
  filename: string;
  targetDir: string;
  filePath: string;
  downloaded: boolean;
  verified: boolean;
  actualSizeBytes?: number;
  actualSha256?: string;
}

export interface ModelDownloadItemResult {
  id: string;
  status: 'downloaded' | 'cached' | 'dry-run' | 'offline-missing' | 'error';
  filePath: string;
  url: string;
  license: string;
  sha256: string;
  sizeBytes?: number;
  optional: boolean;
  upstream?: string;
  message?: string;
}

export interface DownloadModelsOptions extends PluginHostOptions {
  modelIds?: string[];
  dryRun?: boolean;
  offline?: boolean;
  includeOptional?: boolean;
  fetchFn?: typeof fetch;
}

export interface DownloadModelsResult {
  ok: boolean;
  plugin: string;
  dryRun: boolean;
  offline: boolean;
  modelsDir: string;
  licencesFile: string;
  globalLicencesFile: string;
  results: ModelDownloadItemResult[];
}

// ------------------------------------------------------------------ paths & confinement

export function builtinPluginsDir(opts?: PluginHostOptions): string {
  if (opts?.builtinDir) return path.resolve(opts.builtinDir);
  if (process.env[BUILTIN_PLUGINS_ENV]) return path.resolve(process.env[BUILTIN_PLUGINS_ENV]!);
  return path.join(TOOL_ROOT, 'plugins');
}

export function userPluginsDir(opts?: PluginHostOptions): string {
  if (opts?.userDir) return path.resolve(opts.userDir);
  if (process.env[USER_PLUGINS_ENV]) return path.resolve(process.env[USER_PLUGINS_ENV]!);
  const cfg = readToolConfig().plugins;
  return cfg?.dir ?? path.join(TOOL_ROOT, '.ave', 'plugins');
}

export function modelsCacheRoot(opts?: PluginHostOptions): string {
  if (opts?.modelsDir) return path.resolve(opts.modelsDir);
  if (process.env[MODELS_DIR_ENV]) return path.resolve(process.env[MODELS_DIR_ENV]!);
  return path.join(CACHE_DIR, 'models');
}

export function pluginModelsDir(pluginName: string, opts?: PluginHostOptions): string {
  return path.join(modelsCacheRoot(opts), pluginName);
}

export function pluginLicencesPath(pluginName?: string, opts?: PluginHostOptions): string {
  const root = modelsCacheRoot(opts);
  return pluginName ? path.join(root, pluginName, 'LICENCES.json') : path.join(root, 'LICENCES.json');
}

function normalizePathForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** True when `candidate` is equal to or strictly inside `rootDir`. */
export function isPathInside(rootDir: string, candidate: string): boolean {
  const root = normalizePathForCompare(rootDir);
  const target = normalizePathForCompare(candidate);
  if (target === root) return true;
  const sep = path.sep;
  return target.startsWith(root.endsWith(sep) ? root : root + sep);
}

function modelFileName(model: PluginModelDescriptor): string {
  if (model.filename) return model.filename;
  try {
    const parsed = new URL(model.url);
    const base = path.basename(parsed.pathname);
    if (base && isSafePluginRelativePath(base) && !/[\\/]/.test(base)) return base;
  } catch {
    /* fallback below */
  }
  return `${model.id}.bin`;
}

function modelFilePath(pluginName: string, model: PluginModelDescriptor, opts?: PluginHostOptions): string {
  return path.join(pluginModelsDir(pluginName, opts), model.id, modelFileName(model));
}

function modelDownloadAllowed(): boolean {
  const env = process.env[MODEL_DOWNLOAD_ENV];
  if (env !== undefined) {
    if (/^(0|false|off|no)$/i.test(env.trim())) return false;
    if (/^(1|true|on|yes)$/i.test(env.trim())) return true;
  }
  const cfg = readToolConfig().plugins;
  return cfg?.allowModelDownload !== false;
}

// ------------------------------------------------------------------ manifest inspection

function inspectPluginDir(dir: string, source: 'builtin' | 'user', enabled: boolean, fallbackName?: string): DiscoveredPlugin {
  const absDir = path.resolve(dir);
  const manifestPath = path.join(absDir, PLUGIN_MANIFEST_FILE);
  const defaultName = fallbackName ?? path.basename(absDir);
  const errors: string[] = [];

  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    return {
      name: defaultName,
      source,
      dir: absDir,
      manifestPath,
      enabled,
      valid: false,
      compatible: false,
      errors: [`plugin folder does not exist: ${absDir}`],
    };
  }
  if (!fs.existsSync(manifestPath)) {
    return {
      name: defaultName,
      source,
      dir: absDir,
      manifestPath,
      enabled,
      valid: false,
      compatible: false,
      errors: [`missing ${PLUGIN_MANIFEST_FILE} in ${absDir}`],
    };
  }

  let raw: unknown;
  try {
    raw = parseJsonc(fs.readFileSync(manifestPath, 'utf8'));
  } catch (e) {
    return {
      name: defaultName,
      source,
      dir: absDir,
      manifestPath,
      enabled,
      valid: false,
      compatible: false,
      errors: [`invalid JSON in ${manifestPath}: ${(e as Error).message}`],
    };
  }

  const res = validatePluginManifest(raw);
  if (!res.ok) {
    return {
      name: typeof (raw as any)?.name === 'string' && (raw as any).name ? (raw as any).name : defaultName,
      source,
      dir: absDir,
      manifestPath,
      enabled,
      valid: false,
      compatible: false,
      errors: res.errors,
    };
  }

  const manifest = res.manifest;
  const entryAbs = path.resolve(absDir, manifest.entry);
  if (!isPathInside(absDir, entryAbs)) {
    errors.push(`entry "${manifest.entry}" escapes plugin folder`);
  } else if (!fs.existsSync(entryAbs) || !fs.statSync(entryAbs).isFile()) {
    errors.push(`entry file not found: ${entryAbs}`);
  } else {
    try {
      const realRoot = fs.realpathSync(absDir);
      const realEntry = fs.realpathSync(entryAbs);
      if (!isPathInside(realRoot, realEntry)) errors.push(`entry "${manifest.entry}" resolves outside plugin folder`);
    } catch (e) {
      errors.push(`cannot resolve entry "${manifest.entry}": ${(e as Error).message}`);
    }
  }

  const compat = checkAveVersionCompat(manifest.aveVersion, versionInfo().version);
  if (!compat.compatible && compat.reason) errors.push(compat.reason);

  return {
    name: manifest.name,
    source,
    dir: absDir,
    manifestPath,
    enabled,
    valid: errors.length === 0,
    compatible: compat.compatible,
    manifest,
    errors,
  };
}

function scanPluginSubdirs(parentDir: string): string[] {
  if (!fs.existsSync(parentDir)) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(parentDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const dirs: string[] = [];
  for (const e of entries) {
    if (!e.isDirectory() && !e.isSymbolicLink()) continue;
    const full = path.join(parentDir, e.name);
    if (fs.existsSync(path.join(full, PLUGIN_MANIFEST_FILE))) dirs.push(full);
  }
  return dirs;
}

// ------------------------------------------------------------------ discovery

export function discoverPlugins(opts?: PluginHostOptions): DiscoveredPlugin[] {
  const cfgEntries = readToolConfig().plugins?.entries ?? {};
  const byName = new Map<string, DiscoveredPlugin>();

  // 1. Built-in optional plugins in <repo>/plugins/
  for (const dir of scanPluginSubdirs(builtinPluginsDir(opts))) {
    const pre = inspectPluginDir(dir, 'builtin', true);
    const cfg = cfgEntries[pre.name];
    const enabled = cfg?.enabled ?? true;
    byName.set(pre.name, { ...pre, enabled });
  }

  // 2. User-installed plugins in .ave/plugins/ (or configured plugins.dir)
  for (const dir of scanPluginSubdirs(userPluginsDir(opts))) {
    const pre = inspectPluginDir(dir, 'user', true);
    const cfg = cfgEntries[pre.name];
    const enabled = cfg?.enabled ?? true;
    byName.set(pre.name, { ...pre, enabled });
  }

  // 3. Explicit user entries registered in ave.config.json
  for (const [name, entry] of Object.entries(cfgEntries)) {
    if (entry.path) {
      const inspected = inspectPluginDir(entry.path, 'user', entry.enabled ?? true, name);
      byName.set(inspected.name, inspected);
    } else if (byName.has(name) && entry.enabled !== undefined) {
      const existing = byName.get(name)!;
      byName.set(name, { ...existing, enabled: entry.enabled });
    }
  }

  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function getPluginInfo(name: string, opts?: PluginHostOptions): DiscoveredPlugin | undefined {
  return discoverPlugins(opts).find((p) => p.name === name);
}

// ------------------------------------------------------------------ model hashing, status & download

export function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(64 * 1024);
    let n: number;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(n === buf.length ? buf : buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

export function listPluginModels(name: string, opts?: PluginHostOptions): PluginModelStatus[] {
  const info = getPluginInfo(name, opts);
  if (!info) throw new Error(`plugin "${name}" is not installed or discovered`);
  if (!info.manifest) throw new Error(`plugin "${name}" has an invalid manifest: ${info.errors.join('; ')}`);
  const models = info.manifest.models ?? [];
  return models.map((m) => {
    const targetDir = path.join(pluginModelsDir(info.name, opts), m.id);
    const filename = modelFileName(m);
    const fp = path.join(targetDir, filename);
    const downloaded = fs.existsSync(fp) && fs.statSync(fp).isFile();
    let verified = false;
    let actualSizeBytes: number | undefined;
    let actualSha256: string | undefined;
    if (downloaded) {
      actualSizeBytes = fs.statSync(fp).size;
      actualSha256 = sha256File(fp);
      verified = actualSha256.toLowerCase() === m.sha256.toLowerCase();
    }
    return {
      id: m.id,
      description: m.description,
      url: m.url,
      sha256: m.sha256,
      license: m.license,
      ...(m.upstream ? { upstream: m.upstream } : {}),
      ...(m.sizeBytes !== undefined ? { sizeBytes: m.sizeBytes } : {}),
      optional: m.optional ?? false,
      filename,
      targetDir,
      filePath: fp,
      downloaded,
      verified,
      ...(actualSizeBytes !== undefined ? { actualSizeBytes } : {}),
      ...(actualSha256 !== undefined ? { actualSha256 } : {}),
    };
  });
}

function readLicencesDoc(filePath: string): ModelLicencesDocument {
  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as ModelLicencesDocument;
      if (parsed && parsed.schemaVersion === 1 && Array.isArray(parsed.models)) return parsed;
    } catch {
      /* rebuild cleanly */
    }
  }
  return { schemaVersion: 1, updatedAt: new Date().toISOString(), models: [] };
}

function upsertLicenceEntry(filePath: string, entry: PluginModelLicenseEntry): void {
  const doc = readLicencesDoc(filePath);
  const nextModels = doc.models.filter((m) => !(m.plugin === entry.plugin && m.modelId === entry.modelId));
  nextModels.push(entry);
  nextModels.sort((a, b) => a.plugin.localeCompare(b.plugin) || a.modelId.localeCompare(b.modelId));
  const outDoc: ModelLicencesDocument = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    models: nextModels,
  };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(outDoc, null, 2) + '\n', 'utf8');
}

export async function downloadPluginModels(name: string, opts: DownloadModelsOptions = {}): Promise<DownloadModelsResult> {
  const info = getPluginInfo(name, opts);
  if (!info) throw new Error(`plugin "${name}" is not installed or discovered`);
  if (!info.manifest) throw new Error(`plugin "${name}" has an invalid manifest: ${info.errors.join('; ')}`);
  const manifest = info.manifest;
  const declared = manifest.models ?? [];
  const dryRun = Boolean(opts.dryRun);
  const offline = opts.offline !== undefined ? opts.offline : !modelDownloadAllowed();
  const includeOptional = opts.includeOptional !== false;
  const fetchFn = opts.fetchFn ?? globalThis.fetch;

  let selected: PluginModelDescriptor[];
  if (opts.modelIds && opts.modelIds.length > 0) {
    const wanted = new Set(opts.modelIds);
    for (const id of wanted) {
      if (!declared.some((m) => m.id === id)) {
        throw new Error(`plugin "${name}" has no model "${id}" (declared: ${declared.map((m) => m.id).join(', ') || 'none'})`);
      }
    }
    selected = declared.filter((m) => wanted.has(m.id));
  } else {
    selected = declared.filter((m) => includeOptional || !m.optional);
  }

  const pModelsDir = pluginModelsDir(info.name, opts);
  const pLicences = pluginLicencesPath(info.name, opts);
  const gLicences = pluginLicencesPath(undefined, opts);
  const results: ModelDownloadItemResult[] = [];
  let allOk = true;

  for (const m of selected) {
    const targetDir = path.join(pModelsDir, m.id);
    const filename = modelFileName(m);
    const fp = path.join(targetDir, filename);

    if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
      const actual = sha256File(fp);
      if (actual.toLowerCase() === m.sha256.toLowerCase()) {
        const sizeBytes = fs.statSync(fp).size;
        if (!dryRun) {
          const rec: PluginModelLicenseEntry = {
            plugin: manifest.name,
            pluginVersion: manifest.version,
            pluginLicense: manifest.license,
            modelId: m.id,
            description: m.description,
            license: m.license,
            ...(m.upstream ? { upstream: m.upstream } : {}),
            url: m.url,
            sha256: m.sha256.toLowerCase(),
            filename,
            filePath: fp,
            sizeBytes,
            optional: m.optional ?? false,
            downloadedAt: new Date().toISOString(),
          };
          upsertLicenceEntry(pLicences, rec);
          upsertLicenceEntry(gLicences, rec);
        }
        results.push({
          id: m.id,
          status: 'cached',
          filePath: fp,
          url: m.url,
          license: m.license,
          sha256: m.sha256.toLowerCase(),
          sizeBytes,
          optional: m.optional ?? false,
          ...(m.upstream ? { upstream: m.upstream } : {}),
          message: 'already cached and SHA-256 verified',
        });
        continue;
      }
    }

    if (dryRun) {
      results.push({
        id: m.id,
        status: 'dry-run',
        filePath: fp,
        url: m.url,
        license: m.license,
        sha256: m.sha256.toLowerCase(),
        ...(m.sizeBytes !== undefined ? { sizeBytes: m.sizeBytes } : {}),
        optional: m.optional ?? false,
        ...(m.upstream ? { upstream: m.upstream } : {}),
        message: offline ? 'dry-run (offline mode active — would not fetch over network)' : `dry-run: would download and verify SHA-256 into ${fp}`,
      });
      continue;
    }

    if (offline) {
      allOk = false;
      results.push({
        id: m.id,
        status: 'offline-missing',
        filePath: fp,
        url: m.url,
        license: m.license,
        sha256: m.sha256.toLowerCase(),
        ...(m.sizeBytes !== undefined ? { sizeBytes: m.sizeBytes } : {}),
        optional: m.optional ?? false,
        ...(m.upstream ? { upstream: m.upstream } : {}),
        message: `model "${m.id}" is not cached and model downloads are disabled (offline mode / ${MODEL_DOWNLOAD_ENV}=0)`,
      });
      continue;
    }

    fs.mkdirSync(targetDir, { recursive: true });
    const partPath = `${fp}.part.${process.pid}.${Date.now()}`;
    try {
      const resp = await fetchFn(m.url);
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} ${resp.statusText} fetching ${m.url}`);
      }
      const bytes = Buffer.from(await resp.arrayBuffer());
      const actualHash = crypto.createHash('sha256').update(bytes).digest('hex');
      if (actualHash.toLowerCase() !== m.sha256.toLowerCase()) {
        throw new Error(`SHA-256 mismatch for "${m.id}": expected ${m.sha256.toLowerCase()}, got ${actualHash}`);
      }
      fs.writeFileSync(partPath, bytes);
      fs.renameSync(partPath, fp);

      const rec: PluginModelLicenseEntry = {
        plugin: manifest.name,
        pluginVersion: manifest.version,
        pluginLicense: manifest.license,
        modelId: m.id,
        description: m.description,
        license: m.license,
        ...(m.upstream ? { upstream: m.upstream } : {}),
        url: m.url,
        sha256: actualHash,
        filename,
        filePath: fp,
        sizeBytes: bytes.length,
        optional: m.optional ?? false,
        downloadedAt: new Date().toISOString(),
      };
      upsertLicenceEntry(pLicences, rec);
      upsertLicenceEntry(gLicences, rec);

      results.push({
        id: m.id,
        status: 'downloaded',
        filePath: fp,
        url: m.url,
        license: m.license,
        sha256: actualHash,
        sizeBytes: bytes.length,
        optional: m.optional ?? false,
        ...(m.upstream ? { upstream: m.upstream } : {}),
        message: 'downloaded and SHA-256 verified',
      });
    } catch (e) {
      if (fs.existsSync(partPath)) {
        try {
          fs.rmSync(partPath, { force: true });
        } catch {
          /* ignore cleanup failure */
        }
      }
      allOk = false;
      results.push({
        id: m.id,
        status: 'error',
        filePath: fp,
        url: m.url,
        license: m.license,
        sha256: m.sha256.toLowerCase(),
        ...(m.sizeBytes !== undefined ? { sizeBytes: m.sizeBytes } : {}),
        optional: m.optional ?? false,
        ...(m.upstream ? { upstream: m.upstream } : {}),
        message: (e as Error).message,
      });
    }
  }

  return {
    ok: allOk,
    plugin: manifest.name,
    dryRun,
    offline,
    modelsDir: pModelsDir,
    licencesFile: pLicences,
    globalLicencesFile: gLicences,
    results,
  };
}

// ------------------------------------------------------------------ loading & execution

export async function loadPlugin(name: string, opts?: PluginHostOptions): Promise<LoadedPlugin> {
  const info = getPluginInfo(name, opts);
  if (!info) throw new Error(`plugin "${name}" not found (run "ave plugin list" to see available plugins)`);
  if (!info.enabled) throw new Error(`plugin "${name}" is disabled (run "ave plugin enable ${name}" to enable it)`);
  if (!info.valid || !info.manifest) {
    throw new Error(`plugin "${name}" failed validation: ${info.errors.join('; ')}`);
  }

  const manifest = info.manifest;
  const entryAbs = path.resolve(info.dir, manifest.entry);
  const realRoot = fs.realpathSync(info.dir);
  const realEntry = fs.realpathSync(entryAbs);
  if (!isPathInside(realRoot, realEntry)) {
    throw new Error(`plugin "${name}" entry "${manifest.entry}" resolves outside plugin directory`);
  }

  const stat = fs.statSync(realEntry);
  const url = `${pathToFileURL(realEntry).href}?m=${Math.trunc(stat.mtimeMs)}`;
  const mod = await import(url);
  const exported = (mod.default ?? mod.plugin ?? mod) as AveExternalPlugin;
  if (!exported || typeof exported !== 'object') {
    throw new Error(`plugin "${name}" entry "${manifest.entry}" must export a plugin object`);
  }

  const modelsDir = pluginModelsDir(manifest.name, opts);
  const getModelPath = (modelId: string): string | null => {
    const decl = manifest.models?.find((m) => m.id === modelId);
    if (!decl) return null;
    const fp = modelFilePath(manifest.name, decl, opts);
    if (!fs.existsSync(fp) || !fs.statSync(fp).isFile()) return null;
    return sha256File(fp).toLowerCase() === decl.sha256.toLowerCase() ? fp : null;
  };

  if (typeof exported.init === 'function') {
    await exported.init({
      pluginName: manifest.name,
      manifest,
      pluginDir: info.dir,
      cwd: process.cwd(),
      modelsDir,
      getModelPath,
    });
  }

  return { info, manifest, plugin: exported, dir: info.dir, modelsDir };
}

export async function runPluginCommand(
  pluginName: string,
  action: string,
  args: string[],
  ctxOverrides: Partial<Pick<PluginCommandContext, 'cwd' | 'out' | 'err'>> & PluginHostOptions = {},
): Promise<PluginCommandResult> {
  const loaded = await loadPlugin(pluginName, ctxOverrides);
  const { manifest, plugin, dir, modelsDir } = loaded;
  if (!manifest.capabilities.includes('commands')) {
    throw new Error(`plugin "${pluginName}" does not declare the "commands" capability`);
  }
  const handler = plugin.commands?.[action];
  if (typeof handler !== 'function') {
    const available = Object.keys(plugin.commands ?? {});
    throw new Error(
      `plugin "${pluginName}" has no command "${action}"${available.length ? ` (available: ${available.join(', ')})` : ''}`,
    );
  }

  const ctx: PluginCommandContext = {
    pluginName: manifest.name,
    manifest,
    pluginDir: dir,
    cwd: ctxOverrides.cwd ?? process.cwd(),
    modelsDir,
    out: ctxOverrides.out ?? ((line) => process.stdout.write(line + '\n')),
    err: ctxOverrides.err ?? ((line) => process.stderr.write(line + '\n')),
    getModelPath: (modelId: string) => {
      const decl = manifest.models?.find((m) => m.id === modelId);
      if (!decl) return null;
      const fp = modelFilePath(manifest.name, decl, ctxOverrides);
      if (!fs.existsSync(fp) || !fs.statSync(fp).isFile()) return null;
      return sha256File(fp).toLowerCase() === decl.sha256.toLowerCase() ? fp : null;
    },
  };

  const res = await handler(args, ctx);
  if (typeof res === 'number') return { exitCode: res };
  return res;
}

// ------------------------------------------------------------------ install / enable / remove

function copyDirSafely(srcRoot: string, currentSrc: string, currentDst: string): void {
  fs.mkdirSync(currentDst, { recursive: true });
  const realSrcRoot = fs.realpathSync(srcRoot);
  for (const entry of fs.readdirSync(currentSrc, { withFileTypes: true })) {
    if (entry.name === '.git') continue;
    const srcPath = path.join(currentSrc, entry.name);
    const dstPath = path.join(currentDst, entry.name);
    const realPath = fs.realpathSync(srcPath);
    if (!isPathInside(realSrcRoot, realPath)) {
      throw new Error(`unsafe symlink "${entry.name}" points outside plugin directory`);
    }
    const st = fs.statSync(realPath);
    if (st.isDirectory()) {
      copyDirSafely(srcRoot, srcPath, dstPath);
    } else if (st.isFile()) {
      fs.copyFileSync(realPath, dstPath);
    }
  }
}

export async function installPlugin(sourceDir: string, opts: InstallPluginOptions = {}): Promise<InstallPluginResult> {
  const absSource = path.resolve(sourceDir);
  const inspected = inspectPluginDir(absSource, 'user', true);
  if (!inspected.valid || !inspected.manifest) {
    throw new Error(`cannot install plugin from "${absSource}": ${inspected.errors.join('; ')}`);
  }
  const manifest = inspected.manifest;
  let targetDir = absSource;

  if (!opts.link) {
    const destRoot = userPluginsDir(opts);
    targetDir = path.join(destRoot, manifest.name);
    if (!isPathInside(destRoot, targetDir)) {
      throw new Error(`unsafe target plugin folder for "${manifest.name}"`);
    }
    if (fs.existsSync(targetDir)) {
      if (!opts.force) {
        throw new Error(`plugin "${manifest.name}" is already installed at ${targetDir} (pass --force to replace)`);
      }
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
    copyDirSafely(absSource, absSource, targetDir);
  }

  const cfgFile = updatePluginsConfig((cur) => {
    const entries = { ...(cur.entries ?? {}) };
    entries[manifest.name] = { path: targetDir, enabled: true };
    return { ...cur, entries };
  });

  return {
    name: manifest.name,
    version: manifest.version,
    dir: targetDir,
    linked: Boolean(opts.link),
    configFile: cfgFile,
    manifest,
  };
}

export function enablePlugin(name: string, enabled: boolean, opts?: PluginHostOptions): EnablePluginResult {
  const info = getPluginInfo(name, opts);
  if (!info) throw new Error(`plugin "${name}" not found`);

  const cfgFile = updatePluginsConfig((cur) => {
    const entries = { ...(cur.entries ?? {}) };
    const existing = entries[name] ?? {};
    entries[name] = { ...existing, enabled };
    return { ...cur, entries };
  });

  return { name, enabled, source: info.source, configFile: cfgFile };
}

export function removePlugin(name: string, opts?: PluginHostOptions): RemovePluginResult {
  const info = getPluginInfo(name, opts);
  if (!info) throw new Error(`plugin "${name}" not found`);
  if (info.source === 'builtin') {
    throw new Error(`cannot remove built-in plugin "${name}"; use "ave plugin disable ${name}" instead`);
  }

  let removedDir: string | null = null;
  const uDir = userPluginsDir(opts);
  if (isPathInside(uDir, info.dir) && normalizePathForCompare(info.dir) !== normalizePathForCompare(uDir)) {
    fs.rmSync(info.dir, { recursive: true, force: true });
    removedDir = info.dir;
  }

  const cfgFile = updatePluginsConfig((cur) => {
    const entries = { ...(cur.entries ?? {}) };
    delete entries[name];
    return { ...cur, entries };
  });

  return { name, removedDir, unregistered: true, configFile: cfgFile };
}
