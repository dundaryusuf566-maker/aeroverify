/**
 * Minimal i18n for the operator console (English default, Turkish available).
 *
 * The English text itself is the key: `t('Run verification')` renders as-is in English and is looked up in
 * ui/locales/tr.ts for Turkish. Placeholders use `{name}`: `t('{n} iterations', { n: 3 })`.
 * A missing Turkish entry falls back to English, so an untranslated string is visible but never broken.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { TR } from './locales/tr';

export type Lang = 'en' | 'tr';
export const LANG_STORAGE_KEY = 'aeroverify.lang';

const DICTIONARIES: Record<Lang, Record<string, string>> = { en: {}, tr: TR };

export function translate(lang: Lang, text: string, vars?: Record<string, string | number>): string {
  const template = DICTIONARIES[lang][text] ?? text;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

/**
 * The active language for code outside React hooks (helpers, module-level tables, agent replies).
 * I18nProvider keeps it in sync before every render, so `t()` and `useI18n().t` always agree.
 */
let currentLang: Lang = typeof window === 'undefined' ? 'en' : initialLang();

/** Translate with the active language. Safe to call anywhere during render or in event handlers. */
export function t(text: string, vars?: Record<string, string | number>): string {
  return translate(currentLang, text, vars);
}

export function getLang(): Lang {
  return currentLang;
}

export function initialLang(): Lang {
  try {
    const stored = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (stored === 'en' || stored === 'tr') return stored;
  } catch {
    /* storage unavailable */
  }
  return 'en';
}

interface I18nValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (text: string, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nValue>({
  lang: 'en',
  setLang: () => undefined,
  t: (text, vars) => translate('en', text, vars),
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  currentLang = lang;

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title =
      lang === 'tr'
        ? 'AeroVerify — MAVLink / SITL Kapalı Döngü Doğrulama & MCP Kontrol Düzlemi'
        : 'AeroVerify — MAVLink / SITL Closed-Loop Verification & MCP Control Plane';
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      /* ignore */
    }
  }, [lang]);

  const setLang = useCallback((next: Lang) => setLangState(next), []);
  const tLang = useCallback((text: string, vars?: Record<string, string | number>) => translate(lang, text, vars), [lang]);
  const value = useMemo(() => ({ lang, setLang, t: tLang }), [lang, setLang, tLang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}

/** Percent in the active language's order: `45%` in English, `%45` in Turkish. */
export function pct(value: string | number | null | undefined): string {
  return currentLang === 'tr' ? `%${value}` : `${value}%`;
}
