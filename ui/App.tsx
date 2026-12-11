import { useEffect, useState } from 'react';
import { Activity, Moon, Sun } from 'lucide-react';
import { AeroVerifyView } from './AeroVerifyView';

const THEME_STORAGE_KEY = 'aeroverify.theme';

function initialDarkMode(): boolean {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'dark') return true;
    if (stored === 'light') return false;
  } catch {
    /* storage unavailable */
  }
  // Default: dark console, unless the OS explicitly prefers light
  return !window.matchMedia?.('(prefers-color-scheme: light)').matches;
}

export function App() {
  const [dark, setDark] = useState(initialDarkMode);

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
    <div className="h-dvh w-full flex flex-col overflow-hidden bg-[#F8F9FB] dark:bg-[#0D1117] text-slate-900 dark:text-slate-100">
      <header className="h-12 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1520] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <Activity className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
          <span className="font-semibold text-sm tracking-tight text-slate-950 dark:text-slate-100 truncate">
            AeroVerify Standalone
          </span>
          <span className="hidden sm:inline text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
            / C++20 400Hz SITL · Python 3.10+ · MCP JSON-RPC 2.0
          </span>
        </div>

        <button
          type="button"
          onClick={() => setDark((prev) => !prev)}
          aria-pressed={dark}
          title={dark ? 'Açık temaya geç' : 'Koyu temaya geç'}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
        >
          {dark ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-slate-500" />}
          <span>{dark ? 'Açık Tema' : 'Koyu Tema'}</span>
        </button>
      </header>

      <div className="flex-1 min-h-0 flex flex-col">
        <AeroVerifyView />
      </div>
    </div>
  );
}
