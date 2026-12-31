// External runtime plugin manifest schema, types, and path/version safety helpers.
// Pure core module (no filesystem or server dependencies) so manifests and plugin
// contracts can be validated anywhere in ave.
import { z } from 'zod';

export const PLUGIN_MANIFEST_FILE = 'ave-plugin.json';

export const PLUGIN_CAPABILITIES = ['commands', 'analyzers', 'transforms', 'models'] as const;
export type PluginCapability = (typeof PLUGIN_CAPABILITIES)[number];

export const PLUGIN_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const PLUGIN_COMMAND_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const PLUGIN_MODEL_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
export const SHA256_RE = /^[0-9a-fA-F]{64}$/;

/**
 * True when `relPath` is a clean relative path that cannot escape its root directory
 * (no leading slash, no Windows drive letter, no `..` traversal, no null bytes).
 */
export function isSafePluginRelativePath(relPath: string): boolean {
  if (!relPath || relPath.includes('\0')) return false;
  if (relPath.startsWith('/') || relPath.startsWith('\\')) return false;
  if (/^[A-Za-z]:/.test(relPath)) return false;
  const parts = relPath.split(/[\\/]+/);
  if (parts.some((p) => p === '..' || p === '')) return false;
  return true;
}

export const pluginCommandSchema = z.strictObject({
  name: z.string().regex(PLUGIN_COMMAND_RE, 'command name must be lowercase letters, digits, or hyphens'),
  description: z.string().min(1),
  usage: z.string().min(1),
});

export const pluginModelSchema = z.strictObject({
  id: z.string().regex(PLUGIN_MODEL_ID_RE, 'model id must be lowercase letters, digits, ".", "_", or "-"'),
  description: z.string().min(1),
  url: z
    .string()
    .min(1)
    .refine((u) => /^https?:\/\//i.test(u), 'model url must use http:// or https://'),
  sha256: z.string().regex(SHA256_RE, 'model sha256 must be a 64-character hexadecimal string'),
  license: z.string().min(1),
  sizeBytes: z.number().int().positive().optional(),
  optional: z.boolean().optional(),
  /** Optional explicit upstream repository or attribution notice (recorded in LICENCES.json). */
  upstream: z.string().min(1).optional(),
  /** Optional filename inside .cache/models/<plugin>/<modelId>/ (defaults to URL basename). */
  filename: z
    .string()
    .min(1)
    .refine((f) => isSafePluginRelativePath(f) && !/[\\/]/.test(f), 'model filename must be a plain file name without path separators')
    .optional(),
});

export const pluginManifestSchema = z
  .strictObject({
    name: z.string().regex(PLUGIN_NAME_RE, 'plugin name must start with a lowercase letter or digit and use only a-z, 0-9, "-", "_"'),
    version: z.string().regex(SEMVER_RE, 'plugin version must be semantic version x.y.z'),
    description: z.string().min(1),
    license: z.string().min(1),
    aveVersion: z.string().min(1).optional(),
    entry: z
      .string()
      .min(1)
      .refine(isSafePluginRelativePath, 'plugin entry must be a safe relative path inside the plugin folder'),
    capabilities: z.array(z.enum(PLUGIN_CAPABILITIES)).min(1),
    commands: z.array(pluginCommandSchema).optional(),
    models: z.array(pluginModelSchema).optional(),
  })
  .superRefine((m, ctx) => {
    if (m.commands) {
      const seen = new Set<string>();
      m.commands.forEach((cmd, idx) => {
        if (seen.has(cmd.name)) {
          ctx.addIssue({ code: 'custom', path: ['commands', idx, 'name'], message: `duplicate command "${cmd.name}"` });
        }
        seen.add(cmd.name);
      });
    }
    if (m.models) {
      const seen = new Set<string>();
      m.models.forEach((mod, idx) => {
        if (seen.has(mod.id)) {
          ctx.addIssue({ code: 'custom', path: ['models', idx, 'id'], message: `duplicate model id "${mod.id}"` });
        }
        seen.add(mod.id);
      });
    }
  });

export type PluginCommandDescriptor = z.infer<typeof pluginCommandSchema>;
export type PluginModelDescriptor = z.infer<typeof pluginModelSchema>;
export type PluginManifest = z.infer<typeof pluginManifestSchema>;

export type ManifestValidationResult =
  | { ok: true; manifest: PluginManifest; errors: [] }
  | { ok: false; manifest?: undefined; errors: string[] };

/** Validate raw JSON parsed from ave-plugin.json. */
export function validatePluginManifest(raw: unknown): ManifestValidationResult {
  const parsed = pluginManifestSchema.safeParse(raw);
  if (parsed.success) return { ok: true, manifest: parsed.data, errors: [] };
  const errors = parsed.error.issues.map((iss) => {
    const loc = iss.path.length ? iss.path.join('.') : '(root)';
    return `${loc}: ${iss.message}`;
  });
  return { ok: false, errors };
}

function parseSemver(v: string): [number, number, number] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v.trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function cmpSemver(a: [number, number, number], b: [number, number, number]): number {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

/**
 * Check a plugin's optional `aveVersion` constraint against the current ave version.
 * Supports `*`, exact `x.y.z`, `>=x.y.z`, `^x.y.z`, and `~x.y.z`.
 */
export function checkAveVersionCompat(required: string | undefined, current: string): { compatible: boolean; reason?: string } {
  if (!required || required.trim() === '*') return { compatible: true };
  const cur = parseSemver(current);
  if (!cur) return { compatible: true };
  const req = required.trim();
  if (req.startsWith('>=')) {
    const target = parseSemver(req.slice(2));
    if (!target) return { compatible: false, reason: `unrecognized aveVersion constraint "${req}"` };
    return cmpSemver(cur, target) >= 0
      ? { compatible: true }
      : { compatible: false, reason: `requires ave ${req}, current is ${current}` };
  }
  if (req.startsWith('^')) {
    const target = parseSemver(req.slice(1));
    if (!target) return { compatible: false, reason: `unrecognized aveVersion constraint "${req}"` };
    const ok = cmpSemver(cur, target) >= 0 && cur[0] === target[0];
    return ok ? { compatible: true } : { compatible: false, reason: `requires ave ${req}, current is ${current}` };
  }
  if (req.startsWith('~')) {
    const target = parseSemver(req.slice(1));
    if (!target) return { compatible: false, reason: `unrecognized aveVersion constraint "${req}"` };
    const ok = cmpSemver(cur, target) >= 0 && cur[0] === target[0] && cur[1] === target[1];
    return ok ? { compatible: true } : { compatible: false, reason: `requires ave ${req}, current is ${current}` };
  }
  const exact = parseSemver(req);
  if (!exact) return { compatible: false, reason: `unrecognized aveVersion constraint "${req}"` };
  return cmpSemver(cur, exact) === 0
    ? { compatible: true }
    : { compatible: false, reason: `requires ave ${req}, current is ${current}` };
}

// ------------------------------------------------------------------ Runtime plugin contract

export interface PluginCommandContext {
  pluginName: string;
  manifest: PluginManifest;
  pluginDir: string;
  cwd: string;
  modelsDir: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** Returns the local verified file path for a declared model if downloaded, else null. */
  getModelPath: (modelId: string) => string | null;
}

export interface PluginCommandResult {
  exitCode: number;
  data?: unknown;
}

export type PluginCommandHandler = (
  args: string[],
  ctx: PluginCommandContext,
) => Promise<number | PluginCommandResult> | number | PluginCommandResult;

export interface AveExternalPlugin {
  name?: string;
  commands?: Record<string, PluginCommandHandler>;
  analyzers?: Record<string, (...args: any[]) => unknown>;
  transforms?: Record<string, (...args: any[]) => unknown>;
  init?: (ctx: Omit<PluginCommandContext, 'out' | 'err'>) => Promise<void> | void;
}

export interface PluginModelLicenseEntry {
  plugin: string;
  pluginVersion: string;
  pluginLicense: string;
  modelId: string;
  description: string;
  license: string;
  upstream?: string;
  url: string;
  sha256: string;
  filename: string;
  filePath: string;
  sizeBytes: number;
  optional: boolean;
  downloadedAt: string;
}

export interface ModelLicencesDocument {
  schemaVersion: 1;
  updatedAt: string;
  models: PluginModelLicenseEntry[];
}
