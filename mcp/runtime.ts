/**
 * Cross-platform runtime resolution for the native C++20 SITL kernel and the
 * Python closed-loop agent.
 *
 * - Windows toolchains (MinGW / MSVC) emit `sitl_kernel.exe`; POSIX emits `sitl_kernel`.
 * - Windows rarely ships a `python3` command (and the Microsoft Store alias is a stub),
 *   so the interpreter is resolved from AEROVERIFY_PYTHON → python3 → python → py -3.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const AEROVERIFY_ROOT = path.resolve(__dirname, '..');
export const KERNEL_BIN_DIR = path.resolve(AEROVERIFY_ROOT, 'core', 'bin');
export const PYTHON_AGENT_PATH = path.resolve(AEROVERIFY_ROOT, 'agent', 'closed_loop_agent.py');

const IS_WINDOWS = process.platform === 'win32';

/** Preferred kernel path for this platform (used in messages and as default). */
export const SITL_KERNEL_PATH = path.resolve(KERNEL_BIN_DIR, IS_WINDOWS ? 'sitl_kernel.exe' : 'sitl_kernel');

/**
 * Returns the first existing kernel binary. Honors AEROVERIFY_KERNEL for custom
 * builds, then falls back to both `.exe` and suffix-less names so that a binary
 * produced by MSYS2 `make` (no suffix) or by the Node build script (`.exe`) works.
 */
export function resolveKernelPath(): string | null {
  const candidates = [
    process.env.AEROVERIFY_KERNEL?.trim(),
    SITL_KERNEL_PATH,
    path.resolve(KERNEL_BIN_DIR, IS_WINDOWS ? 'sitl_kernel' : 'sitl_kernel.exe'),
  ].filter((p): p is string => Boolean(p));
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return path.resolve(candidate);
    } catch {
      /* not found – try next */
    }
  }
  return null;
}

export interface PythonCommand {
  executable: string;
  /** Arguments that must precede the script path (e.g. `-3` for the Windows `py` launcher). */
  prefixArgs: string[];
  version: string;
}

let cachedPython: PythonCommand | null | undefined;
let lastProbeMs = 0;
/** A missing interpreter is re-probed periodically so installing Python needs no server restart. */
const NEGATIVE_CACHE_MS = 30_000;

function probePython(executable: string, prefixArgs: string[]): PythonCommand | null {
  try {
    const probe = spawnSync(
      executable,
      [...prefixArgs, '-c', 'import sys; print("%d.%d.%d" % sys.version_info[:3]); sys.exit(0 if sys.version_info >= (3, 10) else 3)'],
      { encoding: 'utf8', shell: false, timeout: 5000, windowsHide: true }
    );
    if (probe.status === 0 && /^\d+\.\d+\.\d+/.test(probe.stdout.trim())) {
      return { executable, prefixArgs, version: probe.stdout.trim() };
    }
  } catch {
    /* ignore – candidate unavailable */
  }
  return null;
}

/**
 * Resolves a Python >= 3.10 interpreter once and caches the result.
 * Pass `refresh = true` to re-probe (e.g. after the user installs Python).
 */
export function resolvePython(refresh = false): PythonCommand | null {
  const negativeExpired = cachedPython === null && Date.now() - lastProbeMs > NEGATIVE_CACHE_MS;
  if (cachedPython !== undefined && !refresh && !negativeExpired) return cachedPython;
  lastProbeMs = Date.now();
  const override = process.env.AEROVERIFY_PYTHON?.trim();
  const candidates: Array<[string, string[]]> = override
    ? [[override, []]]
    : IS_WINDOWS
      ? [['python', []], ['py', ['-3']], ['python3', []]]
      : [['python3', []], ['python', []]];
  cachedPython = null;
  for (const [exe, prefix] of candidates) {
    const found = probePython(exe, prefix);
    if (found) {
      cachedPython = found;
      break;
    }
  }
  return cachedPython;
}

/** Environment for child processes: force UTF-8 so Turkish text survives Windows code pages. */
export function childProcessEnv(): NodeJS.ProcessEnv {
  return { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
}
