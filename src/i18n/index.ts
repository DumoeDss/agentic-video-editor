// Interface language of the editor (docs/i18n.md). Every text the page shows comes from a catalog:
//   en.ts       the English text of every key (the source; the type MessageKey is its keys)
//   zh-CN.ts    简体中文: a Record<MessageKey, string> — a key missing there is a type error
//   fx-zh-CN.ts display names and one-line descriptions of library items, categories, parameters
// Code uses t('key', { param }) ; static HTML uses data-i18n="key" (text), data-i18n-title,
// data-i18n-placeholder, data-i18n-aria (applyI18n). The project file, `ave list` and the CLI stay
// English: only what people read in the editor is translated.
//
// Language: the one chosen in the page (remembered in localStorage "ave.lang"), else the browser's
// (navigator.languages: the first zh-* or en-* wins), else English.
import { en, type MessageKey } from './en.ts';
import { zhCN } from './zh-CN.ts';
import { fxZhCN } from './fx-zh-CN.ts';

export type { MessageKey };
export type Lang = 'en' | 'zh-CN';
export const LANGS: ReadonlyArray<{ id: Lang; label: string }> = [
  { id: 'zh-CN', label: '中文' },
  { id: 'en', label: 'English' },
];
const CATALOGS: Record<Lang, Record<MessageKey, string>> = { en, 'zh-CN': zhCN };
const STORE = 'ave.lang';

let current: Lang = 'en';

/** The language for a browser's language list (first zh-* -> 简体中文, first en-* -> English). */
export function detectLang(langs: readonly string[] | undefined): Lang {
  for (const l of langs ?? []) {
    if (/^zh\b/i.test(l)) return 'zh-CN';
    if (/^en\b/i.test(l)) return 'en';
  }
  return 'en';
}

/** The stored choice: a language, or "auto" (follow the browser). */
export function storedLang(): Lang | 'auto' {
  try {
    const v = globalThis.localStorage?.getItem(STORE);
    return v === 'en' || v === 'zh-CN' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

/** Pick the language at page start: the stored choice, else the browser's. */
export function initLang(): Lang {
  const s = storedLang();
  current = s === 'auto' ? detectLang((globalThis as any).navigator?.languages ?? [(globalThis as any).navigator?.language]) : s;
  try {
    (globalThis as any).document?.documentElement?.setAttribute('lang', current);
  } catch {
    /* no document */
  }
  return current;
}

/** Remember a choice ("auto": follow the browser again). The page reloads to apply it. */
export function storeLang(l: Lang | 'auto'): void {
  try {
    if (l === 'auto') globalThis.localStorage?.removeItem(STORE);
    else globalThis.localStorage?.setItem(STORE, l);
  } catch {
    /* storage blocked: the choice lasts until the page reloads */
  }
}

export const lang = (): Lang => current;
/** For tests and the Node side. */
export function setLang(l: Lang): void {
  current = l;
}

/** The text of a key in the current language, with {name} placeholders filled. */
/**
 * A clip or track type ("video", "lyricMotion" …) in the current language: its "type.<name>" text
 * when the catalogs have one (test/i18n.test.ts: every registered clip type does), else the type itself.
 */
export function typeText(type: string): string {
  const k = `type.${type}`;
  return k in en ? t(k as MessageKey) : type;
}

export function t(key: MessageKey, params?: Record<string, string | number>): string {
  const s = CATALOGS[current][key] ?? en[key] ?? key;
  return params ? s.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m)) : s;
}

/** Static HTML: data-i18n (text), data-i18n-title, data-i18n-placeholder, data-i18n-aria. */
export function applyI18n(root: ParentNode): void {
  for (const e of root.querySelectorAll('[data-i18n]') as any as Iterable<HTMLElement>) e.textContent = t(e.dataset.i18n as MessageKey);
  for (const e of root.querySelectorAll('[data-i18n-title]') as any as Iterable<HTMLElement>) e.title = t(e.dataset.i18nTitle as MessageKey);
  for (const e of root.querySelectorAll('[data-i18n-placeholder]') as any as Iterable<HTMLInputElement>) e.placeholder = t(e.dataset.i18nPlaceholder as MessageKey);
  for (const e of root.querySelectorAll('[data-i18n-aria]') as any as Iterable<HTMLElement>) e.setAttribute('aria-label', t(e.dataset.i18nAria as MessageKey));
}

/** "pageCurl" -> "Page curl". */
export const humanize = (id: string) => {
  const s = id.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export type LibKind = 'transition' | 'effect' | 'textAnimation' | 'textPreset' | 'title' | 'gradePreset';

/** Display name and one-line description of a library item (transition, effect, …) in the current language. */
export function itemText(kind: LibKind, name: string, description: string): { name: string; desc: string } {
  if (current === 'zh-CN') {
    const z = (fxZhCN as any)[kind]?.[name] as [string, string] | undefined;
    if (z) return { name: z[0], desc: z[1] };
  }
  // English: the item's own name (what the project file says) and description
  return { name, desc: description };
}

/** A library category ("blur", "light" …) in the current language. */
export function categoryText(cat: string): string {
  if (current === 'zh-CN') return (fxZhCN.category as Record<string, string>)[cat] ?? cat;
  return cat;
}

/** A parameter's label (its key: "radius", "softness" …) in the current language. */
export function paramText(key: string): string {
  if (current === 'zh-CN') return (fxZhCN.param as Record<string, string>)[key] ?? key;
  return key;
}

/** A choice value of a parameter ("left", "center" …) in the current language (the value itself in English). */
export function valueText(v: string): string {
  if (current === 'zh-CN') return (fxZhCN.value as Record<string, string>)[v] ?? v;
  return v;
}

/** The label of an HTML-clip var (as the component declares it, in English) in the current language. */
export function varLabelText(label: string): string {
  if (current === 'zh-CN') return fxZhCN.varLabel[label] ?? label;
  return label;
}

/** A choice of an HTML-clip var ("top-left", "center" …) in the current language. */
export function varValueText(v: string): string {
  if (current === 'zh-CN') return fxZhCN.varValue[v] ?? (fxZhCN.value as Record<string, string>)[v] ?? v;
  return v;
}
