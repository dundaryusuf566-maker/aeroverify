/**
 * Server-side language support (English default, Turkish on request).
 *
 * - The language travels with each request: the HTTP server reads the `X-AeroVerify-Lang` header (or `?lang=`)
 *   and runs the handler inside `withLang()`. MCP over stdio uses `AEROVERIFY_LANG` (default `en`).
 * - Messages built at run time use `L('English', 'Türkçe')`.
 * - Fixed texts declared once at module level (scenario names, tool descriptions, preset labels) stay English in
 *   the code; `localizeDeep()` swaps them for Turkish on the way out when the request asked for Turkish.
 * - The C++ kernel and the Python agent receive `lang` in their JSON input and localize their own texts.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { TR_STATIC } from './locales_tr.ts';

export type Lang = 'en' | 'tr';

const store = new AsyncLocalStorage<Lang>();

export function normalizeLang(value: unknown): Lang {
  if (typeof value !== 'string') return 'en';
  return value.trim().toLowerCase().startsWith('tr') ? 'tr' : 'en';
}

const DEFAULT_LANG: Lang = normalizeLang(process.env.AEROVERIFY_LANG);

export function currentLang(): Lang {
  return store.getStore() ?? DEFAULT_LANG;
}

/** Run `fn` (and everything it awaits) with the given language. */
export function withLang<T>(lang: Lang, fn: () => T): T {
  return store.run(lang, fn);
}

/** Pick the text for the active language. */
export function L(en: string, tr: string): string {
  return currentLang() === 'tr' ? tr : en;
}

/** Percent in the active language's order: `45%` / `%45`. */
export function pct(value: string | number): string {
  return currentLang() === 'tr' ? `%${value}` : `${value}%`;
}

/**
 * Replace fixed English texts (exact matches in TR_STATIC) with Turkish, recursively.
 * Returns the value unchanged for English. Does not touch object keys.
 */
export function localizeDeep<T>(value: T, lang: Lang = currentLang()): T {
  if (lang !== 'tr') return value;
  const walk = (v: unknown, depth: number): unknown => {
    if (typeof v === 'string') return TR_STATIC[v] ?? v;
    if (depth > 12 || v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = walk(x, depth + 1);
    return out;
  };
  return walk(value, 0) as T;
}
