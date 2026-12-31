// Project License Ledger: scans a project for font licenses (project files + font store + system),
// imported HyperFrames component LICENSE.md notices, vendored JIZURA notice (when lyricMotion clips
// are present), and media assets vs user-declared `assets` / `meta.licenses` manifests.
import fs from 'node:fs';
import path from 'node:path';
import { allClips } from './resolve.ts';
import { GENERIC_FAMILIES, stackSource, textFontStacks } from './font-usage.ts';
import { parseJsonc } from './jsonc.ts';
import type { ReasonCode } from './reason-codes.ts';
import type { RProject } from './types.ts';

export interface DeclaredLicense {
  /** Relative path, filename, or asset id */
  match: string;
  license: string;
  author?: string;
  origin?: string;
  notice?: string;
  kind?: string;
}

export interface FontStoreEntry {
  family: string;
  license: string;
  licenseFile: string;
  source: string;
}

export type LicenseCategory = 'font' | 'component' | 'engine' | 'media' | 'declared' | 'plugin';

export interface PluginModelLicenseInput {
  plugin: string;
  pluginVersion?: string;
  pluginLicense?: string;
  modelId: string;
  description?: string;
  license: string;
  upstream?: string;
  url?: string;
  filePath?: string;
  downloaded?: boolean;
  verified?: boolean;
  optional?: boolean;
}

export interface LicenseEntry {
  category: LicenseCategory;
  kind: string;
  id: string;
  name: string;
  license: string;
  status: 'ok' | 'warning' | 'missing';
  source?: string;
  author?: string;
  path?: string;
  noticeFile?: string;
  noticeText?: string;
  clips?: string[];
  notes?: string;
}

export interface LicenseWarning {
  code: ReasonCode;
  category: LicenseCategory;
  target: string;
  message: string;
}

export interface LicenseLedger {
  schemaVersion: 1;
  project: string;
  generatedAt: string;
  ok: boolean;
  summary: {
    total: number;
    ok: number;
    warnings: number;
    missing: number;
  };
  entries: LicenseEntry[];
  warnings: LicenseWarning[];
}

export interface ScanLicenseOptions {
  /** Optional raw project object (may contain `meta.licenses` or `assets` declarations) */
  rawProject?: unknown;
  /** Additional declared license entries (e.g. from sibling `licenses.json`) */
  declaredLicenses?: DeclaredLicense[];
  /** Lookup a family in the font store */
  fontStoreLookup?: (family: string) => FontStoreEntry | undefined;
  /** Set of lowercase system-installed font family names */
  installedFamilies?: Set<string>;
  /** Override path to vendored JIZURA directory (contains LICENSE & optional VERSION) */
  jizuraRoot?: string;
  /** Repo/tool root for locating default vendor/jizura when project.lyricEngine is absent */
  toolRoot?: string;
  /** Optional discovered/enabled external plugin model descriptors to include in the ledger */
  pluginModels?: PluginModelLicenseInput[];
}

const LICENSE_FILE_NAMES = ['LICENSE.md', 'LICENSE.txt', 'LICENSE', 'OFL.txt', 'LICENCE.md', 'LICENCE.txt', 'LICENCE', 'NOTICE', 'NOTICE.txt'];

const relPosix = (baseDir: string, absPath: string): string => {
  const rel = path.relative(baseDir, absPath).replace(/\\/g, '/');
  return rel.startsWith('..') ? absPath.replace(/\\/g, '/') : rel;
};

const normKey = (s: string): string => s.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();

function extractDeclaredFromValue(val: unknown): DeclaredLicense[] {
  const out: DeclaredLicense[] = [];
  const pushEntry = (matchKey: string, obj: unknown) => {
    if (typeof obj === 'string') {
      if (obj.trim()) out.push({ match: matchKey, license: obj.trim() });
      return;
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    const o = obj as Record<string, unknown>;
    const match = String(o.path ?? o.src ?? o.file ?? o.id ?? o.name ?? matchKey ?? '').trim();
    const license = typeof o.license === 'string' ? o.license.trim() : '';
    if (!match || !license) return;
    out.push({
      match,
      license,
      ...(typeof o.author === 'string' ? { author: o.author } : {}),
      ...(typeof o.origin === 'string'
        ? { origin: o.origin }
        : typeof o.source === 'string'
          ? { origin: o.source }
          : {}),
      ...(typeof o.notice === 'string' ? { notice: o.notice } : {}),
      ...(typeof o.kind === 'string' ? { kind: o.kind } : {}),
    });
  };

  if (Array.isArray(val)) {
    for (const item of val) pushEntry('', item);
  } else if (val && typeof val === 'object') {
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) pushEntry(k, v);
  }
  return out;
}

/**
 * Read user-declared license metadata from raw project JSON (`meta.licenses`, `assets`) and
 * optional sibling manifest files (`<project-basename>.licenses.json`, `licenses.json`).
 */
export function readDeclaredLicenses(projectFile: string, rawProject?: unknown): DeclaredLicense[] {
  const out: DeclaredLicense[] = [];
  const abs = path.resolve(projectFile);
  const dir = path.dirname(abs);
  const base = path.basename(abs, path.extname(abs));

  const readObj = (obj: unknown) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    const r = obj as Record<string, unknown>;
    if (r.assets !== undefined) out.push(...extractDeclaredFromValue(r.assets));
    if (r.licenses !== undefined) out.push(...extractDeclaredFromValue(r.licenses));
    if (r.meta && typeof r.meta === 'object' && !Array.isArray(r.meta)) {
      const m = r.meta as Record<string, unknown>;
      if (m.licenses !== undefined) out.push(...extractDeclaredFromValue(m.licenses));
    }
  };

  if (rawProject !== undefined) {
    readObj(rawProject);
  } else if (fs.existsSync(abs)) {
    try {
      readObj(parseJsonc(fs.readFileSync(abs, 'utf8')));
    } catch {
      /* ignore parse failure here */
    }
  }

  for (const cand of [path.join(dir, `${base}.licenses.json`), path.join(dir, 'licenses.json')]) {
    if (!fs.existsSync(cand)) continue;
    try {
      readObj(parseJsonc(fs.readFileSync(cand, 'utf8')));
    } catch {
      /* ignore malformed sibling manifest */
    }
  }

  return out;
}

function findSiblingLicenseFile(filePath: string): string | undefined {
  const direct = `${filePath}.license.txt`;
  if (fs.existsSync(direct)) return direct;
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) return undefined;
  for (const name of LICENSE_FILE_NAMES) {
    const p = path.join(dir, name);
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

function readShortText(filePath: string, maxChars = 4000): string | undefined {
  try {
    const txt = fs.readFileSync(filePath, 'utf8').replace(/\r\n?/g, '\n').trim();
    return txt.length > maxChars ? `${txt.slice(0, maxChars)}\n…` : txt;
  } catch {
    return undefined;
  }
}

function parseLicenseMdHeader(text: string): { license?: string; author?: string; source?: string } {
  const license = /^-\s*License:\s*(.+)$/im.exec(text)?.[1]?.trim();
  const author = /^-\s*Author:\s*(.+)$/im.exec(text)?.[1]?.trim();
  const source = /^-\s*Source:\s*(.+)$/im.exec(text)?.[1]?.trim();
  return { license, author, source };
}

function inferLicenseNameFromText(text: string): string {
  if (/SIL Open Font License/i.test(text)) return 'OFL-1.1';
  if (/Apache License\s*,?\s*Version 2\.0/i.test(text)) return 'Apache-2.0';
  if (/\bMIT License\b/i.test(text)) return 'MIT';
  if (/Creative Commons Attribution 4\.0|CC-BY-4\.0/i.test(text)) return 'CC-BY-4.0';
  if (/CC0 1\.0/i.test(text)) return 'CC0-1.0';
  return 'Declared (see notice file)';
}

function findDeclaredMatch(declared: DeclaredLicense[], used: Set<number>, keys: string[]): DeclaredLicense | undefined {
  const normKeys = keys.map(normKey).filter(Boolean);
  for (let i = 0; i < declared.length; i++) {
    const m = normKey(declared[i].match);
    if (normKeys.includes(m)) {
      used.add(i);
      return declared[i];
    }
  }
  return undefined;
}

/** Collect all projects recursively (root + nested comps). */
function collectProjects(root: RProject): RProject[] {
  const seen = new Set<string>();
  const out: RProject[] = [];
  const visit = (p: RProject) => {
    const key = p.file || `anon:${out.length}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(p);
    for (const c of Object.values(p.comps ?? {})) visit(c);
  };
  visit(root);
  return out;
}

/** Scan a resolved project and build a complete license & attribution ledger. */
export function scanProjectLicenses(project: RProject, opts: ScanLicenseOptions = {}): LicenseLedger {
  const projectFile = path.resolve(project.file);
  const projectDir = path.dirname(projectFile);
  const allProjects = collectProjects(project);
  const declared = [
    ...readDeclaredLicenses(projectFile, opts.rawProject),
    ...(opts.declaredLicenses ?? []),
  ];
  const usedDeclared = new Set<number>();
  const installed = opts.installedFamilies ?? new Set<string>();
  const storeLookup = opts.fontStoreLookup ?? (() => undefined);

  const entries: LicenseEntry[] = [];
  const warnings: LicenseWarning[] = [];

  // ------------------------------------------------------------------ 1. Fonts
  const ownFamilies = new Set(project.fonts.map((f) => f.family.toLowerCase()));
  const seenFonts = new Set<string>();

  const addFontEntry = (family: string, clips: string[]) => {
    const key = family.toLowerCase();
    if (seenFonts.has(key) || GENERIC_FAMILIES.has(key)) return;
    seenFonts.add(key);

    const stored = storeLookup(family);
    const projectFontRows = project.fonts.filter((f) => f.family.toLowerCase() === key);
    const fontFiles = projectFontRows.map((f) => project.assets[f.asset]?.path).filter((x): x is string => !!x);

    if (stored) {
      entries.push({
        category: 'font',
        kind: 'font-store',
        id: `font:${key}`,
        name: stored.family,
        license: stored.license === 'OFL' ? 'OFL-1.1' : stored.license === 'Apache' ? 'Apache-2.0' : stored.license,
        status: 'ok',
        source: stored.source,
        noticeFile: stored.licenseFile,
        clips,
      });
      return;
    }

    if (ownFamilies.has(key)) {
      const relPaths = fontFiles.map((f) => relPosix(projectDir, f));
      const decl = findDeclaredMatch(declared, usedDeclared, [
        family,
        ...relPaths,
        ...fontFiles.map((f) => path.basename(f)),
      ]);
      const licFile = fontFiles.map(findSiblingLicenseFile).find(Boolean);
      if (decl) {
        entries.push({
          category: 'font',
          kind: 'project-font',
          id: `font:${key}`,
          name: family,
          license: decl.license,
          status: 'ok',
          author: decl.author,
          source: decl.origin,
          path: relPaths[0],
          noticeText: decl.notice,
          clips,
        });
      } else if (licFile) {
        const txt = readShortText(licFile, 1200);
        entries.push({
          category: 'font',
          kind: 'project-font',
          id: `font:${key}`,
          name: family,
          license: txt ? inferLicenseNameFromText(txt) : 'Declared (see notice file)',
          status: 'ok',
          path: relPaths[0],
          noticeFile: licFile,
          clips,
        });
      } else {
        entries.push({
          category: 'font',
          kind: 'project-font',
          id: `font:${key}`,
          name: family,
          license: 'UNKNOWN',
          status: 'missing',
          path: relPaths[0],
          clips,
        });
        warnings.push({
          code: 'LICENSE_MISSING_FONT',
          category: 'font',
          target: relPaths[0] ?? family,
          message: `font "${family}" (${relPaths[0] ?? 'project font'}) has no accompanying OFL/LICENSE file or declared license entry`,
        });
      }
      return;
    }

    if (installed.has(key)) {
      const decl = findDeclaredMatch(declared, usedDeclared, [family]);
      if (decl) {
        entries.push({
          category: 'font',
          kind: 'installed-font',
          id: `font:${key}`,
          name: family,
          license: decl.license,
          status: 'ok',
          author: decl.author,
          source: decl.origin,
          clips,
        });
      } else {
        entries.push({
          category: 'font',
          kind: 'installed-font',
          id: `font:${key}`,
          name: family,
          license: 'System / OS font (check redistribution rights)',
          status: 'warning',
          clips,
        });
        warnings.push({
          code: 'LICENSE_SYSTEM_FONT',
          category: 'font',
          target: family,
          message: `font "${family}" comes from the local OS rather than the project or font store; system fonts are usually not redistributable`,
        });
      }
      return;
    }

    // Missing font (neither project, store, nor installed)
    entries.push({
      category: 'font',
      kind: 'missing-font',
      id: `font:${key}`,
      name: family,
      license: 'UNKNOWN (font not found)',
      status: 'missing',
      clips,
    });
    warnings.push({
      code: 'LICENSE_MISSING_FONT',
      category: 'font',
      target: family,
      message: `font "${family}" is missing and has no known license`,
    });
  };

  for (const p of allProjects) {
    for (const u of textFontStacks(p)) {
      const resolved = stackSource(u.stack, ownFamilies, (f) => installed.has(f.toLowerCase()));
      addFontEntry(resolved.family, u.clips);
    }
    for (const { clip } of allClips(p)) {
      if (clip.type !== 'lyricMotion') continue;
      for (const f of (clip.props.lyricInfo?.fonts ?? []) as Array<{ family: string }>) {
        if (f?.family) addFontEntry(f.family, [clip.id]);
      }
    }
  }
  // Declared project fonts even if only used by HTML clips
  for (const f of project.fonts) addFontEntry(f.family, []);

  // ------------------------------------------------------------------ 2. Imported HyperFrames / HTML components
  const componentAssets = new Set<string>();
  const seenComponents = new Set<string>();

  for (const p of allProjects) {
    for (const { clip } of allClips(p)) {
      if (clip.type !== 'html' || !clip.asset) continue;
      const asset = p.assets[clip.asset] ?? project.assets[clip.asset];
      if (!asset?.path) continue;
      let dir = path.dirname(asset.path);
      let compDir: string | null = null;
      for (let depth = 0; depth < 3; depth++) {
        if (fs.existsSync(path.join(dir, 'component.json')) || fs.existsSync(path.join(dir, 'LICENSE.md'))) {
          compDir = dir;
          break;
        }
        const parent = path.dirname(dir);
        if (parent === dir) break;
        dir = parent;
      }
      if (!compDir) continue;
      componentAssets.add(asset.id);
      if (seenComponents.has(compDir)) continue;
      seenComponents.add(compDir);

      let meta: any = null;
      const metaPath = path.join(compDir, 'component.json');
      if (fs.existsSync(metaPath)) {
        try {
          meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        } catch {
          meta = null;
        }
      }
      const licMdPath = path.join(compDir, 'LICENSE.md');
      const hasLicMd = fs.existsSync(licMdPath);
      const licMdText = hasLicMd ? readShortText(licMdPath, 2500) : undefined;
      const parsedMd = licMdText ? parseLicenseMdHeader(licMdText) : {};
      const isHyperframes = meta?.source?.kind === 'hyperframes' || /hyperframes/i.test(licMdText ?? '');
      const compId = String(meta?.id ?? path.basename(compDir));
      const compName = String(meta?.title ?? compId);
      const relComp = relPosix(projectDir, compDir);

      if (isHyperframes && !hasLicMd) {
        entries.push({
          category: 'component',
          kind: 'hyperframes',
          id: `component:${compId}`,
          name: compName,
          license: String(meta?.license ?? 'Apache-2.0'),
          status: 'warning',
          source: meta?.source?.origin,
          author: meta?.author,
          path: relComp,
          clips: [clip.id],
        });
        warnings.push({
          code: 'LICENSE_MISSING_COMPONENT_NOTICE',
          category: 'component',
          target: relComp,
          message: `imported hyperframes component "${compId}" (${relComp}) is missing its LICENSE.md attribution file`,
        });
      } else {
        entries.push({
          category: 'component',
          kind: isHyperframes ? 'hyperframes' : meta?.source?.kind === 'builtin' ? 'builtin-title' : 'html-component',
          id: `component:${compId}`,
          name: compName,
          license: String(meta?.license ?? parsedMd.license ?? 'MIT'),
          status: 'ok',
          source: meta?.source?.origin ?? parsedMd.source,
          author: meta?.author ?? parsedMd.author,
          path: relComp,
          ...(hasLicMd ? { noticeFile: licMdPath, noticeText: licMdText } : {}),
          clips: [clip.id],
        });
      }
    }
  }

  // ------------------------------------------------------------------ 3. Vendored JIZURA notice (when lyricMotion present)
  const lyricClipIds: string[] = [];
  for (const p of allProjects) {
    for (const { clip } of allClips(p)) {
      if (clip.type === 'lyricMotion') lyricClipIds.push(clip.id);
    }
  }
  if (lyricClipIds.length > 0) {
    const jRoot =
      opts.jizuraRoot ??
      project.lyricEngine?.root ??
      (opts.toolRoot ? path.join(opts.toolRoot, 'vendor', 'jizura') : undefined);
    const licFile = jRoot && fs.existsSync(path.join(jRoot, 'LICENSE')) ? path.join(jRoot, 'LICENSE') : undefined;
    const versionFile = jRoot && fs.existsSync(path.join(jRoot, 'VERSION')) ? path.join(jRoot, 'VERSION') : undefined;
    const version = project.lyricEngine?.version ?? (versionFile ? readShortText(versionFile, 64) : undefined);
    const noticeText =
      (licFile ? readShortText(licFile, 2500) : undefined) ??
      'MIT License — Copyright (c) 2026 hakoniwa (https://github.com/852wa/JIZURA)';

    entries.push({
      category: 'engine',
      kind: 'lyricMotion-engine',
      id: 'engine:jizura',
      name: version ? `JIZURA ${version}` : 'JIZURA',
      license: 'MIT',
      status: 'ok',
      author: 'hakoniwa',
      source: 'https://github.com/852wa/JIZURA',
      ...(licFile ? { noticeFile: licFile } : {}),
      noticeText,
      clips: lyricClipIds,
    });
  }

  // ------------------------------------------------------------------ 4. Media / user assets
  const assetClips = new Map<string, string[]>();
  for (const p of allProjects) {
    for (const { clip } of allClips(p)) {
      if (clip.asset) {
        const list = assetClips.get(clip.asset) ?? [];
        if (!list.includes(clip.id)) list.push(clip.id);
        assetClips.set(clip.asset, list);
      }
    }
  }

  const seenAssetPaths = new Set<string>();
  for (const asset of Object.values(project.assets)) {
    if (asset.kind === 'font' || asset.kind === 'comp') continue;
    if (componentAssets.has(asset.id)) continue;
    if (asset.kind === 'module' && asset.path.includes('lyric-engine')) continue;
    const rel = relPosix(projectDir, asset.path);
    const norm = normKey(rel);
    if (seenAssetPaths.has(norm)) continue;
    seenAssetPaths.add(norm);

    const clips = assetClips.get(asset.id) ?? [];
    const decl = findDeclaredMatch(declared, usedDeclared, [rel, path.basename(asset.path), asset.id, asset.path]);
    const siblingLic = findSiblingLicenseFile(asset.path);

    if (decl) {
      entries.push({
        category: 'media',
        kind: asset.kind,
        id: `media:${asset.id}`,
        name: rel,
        license: decl.license,
        status: 'ok',
        author: decl.author,
        source: decl.origin,
        path: rel,
        noticeText: decl.notice,
        clips,
      });
    } else if (siblingLic) {
      const txt = readShortText(siblingLic, 1500);
      entries.push({
        category: 'media',
        kind: asset.kind,
        id: `media:${asset.id}`,
        name: rel,
        license: txt ? inferLicenseNameFromText(txt) : 'Declared (see notice file)',
        status: 'ok',
        path: rel,
        noticeFile: siblingLic,
        clips,
      });
    } else {
      entries.push({
        category: 'media',
        kind: asset.kind,
        id: `media:${asset.id}`,
        name: rel,
        license: 'UNKNOWN',
        status: 'missing',
        path: rel,
        clips,
      });
      warnings.push({
        code: 'LICENSE_MISSING_MEDIA',
        category: 'media',
        target: rel,
        message: `${asset.kind} asset "${rel}" has no declared license (add it to licenses.json or meta.licenses)`,
      });
    }
  }

  // Include any remaining user-declared licenses not tied to a probed asset
  declared.forEach((d, idx) => {
    if (usedDeclared.has(idx)) return;
    entries.push({
      category: 'declared',
      kind: d.kind ?? 'declared',
      id: `declared:${idx + 1}`,
      name: d.match,
      license: d.license,
      status: 'ok',
      author: d.author,
      source: d.origin,
      noticeText: d.notice,
    });
  });

  // ------------------------------------------------------------------ 5. External plugin models (optional bridge)
  for (const m of opts.pluginModels ?? []) {
    const lic = m.license?.trim() || 'UNKNOWN';
    const hasMismatch = Boolean(m.downloaded && m.verified === false);
    const status: LicenseEntry['status'] = lic === 'UNKNOWN' ? 'missing' : hasMismatch ? 'warning' : 'ok';
    const stateNote = m.downloaded
      ? m.verified === false
        ? 'downloaded (SHA-256 mismatch)'
        : 'downloaded & SHA-256 verified'
      : 'declared (not downloaded)';
    entries.push({
      category: 'plugin',
      kind: 'plugin-model',
      id: `plugin:${m.plugin}:${m.modelId}`,
      name: `${m.plugin} / ${m.modelId}`,
      license: lic,
      status,
      source: m.upstream ?? m.url,
      ...(m.filePath ? { path: m.filePath } : {}),
      notes: [stateNote, m.description].filter(Boolean).join(' — '),
    });
  }

  const okCount = entries.filter((e) => e.status === 'ok').length;
  const warnCount = entries.filter((e) => e.status === 'warning').length;
  const missingCount = entries.filter((e) => e.status === 'missing').length;

  return {
    schemaVersion: 1,
    project: projectFile,
    generatedAt: new Date().toISOString(),
    ok: warnings.length === 0,
    summary: {
      total: entries.length,
      ok: okCount,
      warnings: warnCount,
      missing: missingCount,
    },
    entries,
    warnings,
  };
}

/** Render a LicenseLedger as a clean Markdown attribution & license report (`LICENCES.md`). */
export function formatLicensesMarkdown(ledger: LicenseLedger): string {
  const lines: string[] = [
    '# Project License & Attribution Ledger',
    '',
    `- **Project**: \`${ledger.project}\``,
    `- **Generated**: ${ledger.generatedAt}`,
    `- **Entries**: ${ledger.summary.total} (${ledger.summary.ok} ok, ${ledger.summary.warnings} warning(s), ${ledger.summary.missing} missing)`,
    '',
  ];

  if (ledger.entries.length > 0) {
    lines.push('## Summary', '');
    lines.push('| Category | Item | License | Status | Source / Author |');
    lines.push('|---|---|---|---|---|');
    for (const e of ledger.entries) {
      const origin = [e.author, e.source].filter(Boolean).join(' · ') || '—';
      const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
      lines.push(`| ${esc(e.category)} | ${esc(e.name)} | ${esc(e.license)} | ${e.status} | ${esc(origin)} |`);
    }
    lines.push('');
  } else {
    lines.push('_No third-party fonts, components, engines, or media assets detected._', '');
  }

  if (ledger.warnings.length > 0) {
    lines.push('## Warnings', '');
    for (const w of ledger.warnings) {
      lines.push(`- **[${w.code}]** \`${w.target}\`: ${w.message}`);
    }
    lines.push('');
  }

  const withNotices = ledger.entries.filter((e) => e.noticeText || e.noticeFile);
  if (withNotices.length > 0) {
    lines.push('## Notices & License Texts', '');
    for (const e of withNotices) {
      lines.push(`### ${e.name} (${e.license})`, '');
      if (e.noticeFile) lines.push(`Notice file: \`${e.noticeFile}\``, '');
      if (e.noticeText) {
        lines.push('```text', e.noticeText.trim(), '```', '');
      }
    }
  }

  return lines.join('\n');
}
