import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { AeroVerifyView } from './AeroVerifyView';
import { I18nProvider, useI18n, type Lang } from './i18n';

const THEME_STORAGE_KEY = 'aeroverify.theme';

function initialDarkMode(): boolean {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'dark') return true;
    if (stored === 'light') return false;
  } catch {
    /* storage unavailable */
  }
  // Default: the light workbench; dark is one click away and remembered
  return false;
}

/** VOR compass-rose mark: a bearing ring with a magenta course needle. */
function LogoMark() {
  const ticks = Array.from({ length: 12 }, (_, i) => i * 30);
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="w-7 h-7 shrink-0">
      <circle cx="16" cy="16" r="13" fill="none" stroke="currentColor" strokeWidth="2" className="text-brand-600 dark:text-brand-400" />
      {ticks.map((deg) => (
        <line
          key={deg}
          x1="16"
          y1={deg % 90 === 0 ? 3.5 : 4.5}
          x2="16"
          y2="7"
          stroke="currentColor"
          strokeWidth={deg % 90 === 0 ? 1.8 : 1.1}
          className="text-brand-600 dark:text-brand-400"
          transform={`rotate(${deg} 16 16)`}
        />
      ))}
      <path d="M16 16 L22.5 9.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" className="text-target-600 dark:text-target-400" />
      <circle cx="16" cy="16" r="2.2" fill="currentColor" className="text-ink-900 dark:text-ink-100" />
    </svg>
  );
}

function LanguageSwitch() {
  const { lang, setLang, t } = useI18n();
  const options: Array<{ id: Lang; label: string; name: string }> = [
    { id: 'en', label: 'EN', name: 'English' },
    { id: 'tr', label: 'TR', name: 'Türkçe' },
  ];
  return (
    <div role="radiogroup" aria-label={t('Language')} className="inline-flex rounded-md border border-ink-200 dark:border-ink-700 p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={lang === o.id}
          title={o.name}
          onClick={() => setLang(o.id)}
          className={`px-2 py-1 rounded text-xs font-semibold cursor-pointer transition-colors ${
            lang === o.id
              ? 'bg-ink-900 text-white dark:bg-ink-100 dark:text-ink-900'
              : 'text-ink-600 hover:text-ink-900 dark:text-ink-400 dark:hover:text-ink-100'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Shell() {
  const { t } = useI18n();
  const [dark, setDark] = useState(initialDarkMode);
  // The hosted online demo (AEROVERIFY_PUBLIC_DEMO=1) says which features need a local install
  const [publicDemo, setPublicDemo] = useState(false);
  useEffect(() => {
    fetch('/api/aeroverify/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((h) => setPublicDemo(Boolean(h?.publicDemo)))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, dark ? 'dark' : 'light');
    } catch {
      /* ignore */
    }
  }, [dark]);

  return (
    <div className="h-dvh w-full flex flex-col overflow-hidden bg-ink-50 dark:bg-ink-950 text-ink-900 dark:text-ink-100">
      <header className="h-14 px-4 sm:px-6 border-b border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <LogoMark />
          <div className="min-w-0 leading-tight">
            <div className="font-bold text-[17px] tracking-tight text-ink-950 dark:text-white">AeroVerify</div>
            <div className="hidden sm:block text-xs text-ink-500 dark:text-ink-400 truncate">
              {t('Flight-software verification for drones')}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <LanguageSwitch />
          <button
            type="button"
            onClick={() => setDark((prev) => !prev)}
            aria-pressed={dark}
            aria-label={dark ? t('Switch to light theme') : t('Switch to dark theme')}
            title={dark ? t('Switch to light theme') : t('Switch to dark theme')}
            className="inline-flex items-center justify-center w-9 h-9 rounded-md border border-ink-200 dark:border-ink-700 text-ink-700 dark:text-ink-300 hover:bg-ink-100 dark:hover:bg-ink-800 transition-colors cursor-pointer"
          >
            {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {publicDemo && (
        <div className="px-4 sm:px-6 py-2 text-xs sm:text-[13px] bg-brand-50 text-ink-700 border-b border-brand-100 dark:bg-ink-900 dark:text-ink-300 dark:border-ink-800 shrink-0">
          {t('Online demo: the C++ kernel and the tuning agent run for real on this server. Tests on real ArduPilot SITL need AeroVerify on your own computer:')}{' '}
          <a className="font-semibold text-brand-700 dark:text-brand-300 underline" href="https://github.com/dundaryusuf566-maker/aeroverify" target="_blank" rel="noreferrer">
            GitHub
          </a>
        </div>
      )}
      <div className="flex-1 min-h-0 flex flex-col">
        <AeroVerifyView />
      </div>
    </div>
  );
}

export function App() {
  return (
    <I18nProvider>
      <Shell />
    </I18nProvider>
  );
}
