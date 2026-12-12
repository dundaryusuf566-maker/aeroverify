#!/usr/bin/env node
/**
 * AeroVerify launcher — one command to set up and start the app (Windows, Linux, macOS).
 *
 *   node scripts/aeroverify.mjs start     # (default) set up whatever is missing, start, open the browser
 *   node scripts/aeroverify.mjs setup     # only set up (prerequisites, dependencies, kernel, UI, shortcut)
 *   node scripts/aeroverify.mjs doctor    # report what is installed / missing, change nothing
 *   node scripts/aeroverify.mjs shortcut  # (Windows) create the desktop shortcut
 *
 * Options: --yes (install missing prerequisites without asking), --no-browser, --port <n>, --no-shortcut
 *
 * Double-clicking AeroVerify.cmd (Windows) or running ./aeroverify.sh (Linux/macOS) calls this script.
 * It also runs unchanged inside the portable package (app/aeroverify.mjs), where Node, Python, the
 * kernel and the UI are bundled and nothing needs to be installed or built.
 *
 * Only Node built-ins are used: the script must work before `npm install` has ever run.
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IS_WINDOWS = process.platform === 'win32';
// Console messages follow the system language (Turkish or English); AEROVERIFY_LANG=en|tr overrides it.
const LANG = /^tr/i.test(process.env.AEROVERIFY_LANG || Intl.DateTimeFormat().resolvedOptions().locale || process.env.LANG || '')
  ? 'tr'
  : 'en';
const L = (en, tr) => (LANG === 'tr' ? tr : en);
const EXE = IS_WINDOWS ? '.exe' : '';
const MIN_NODE = [20, 6, 0]; // `node --import tsx` needs 20.6+
const MIN_PYTHON = [3, 10, 0];
const STATE_FILE = path.join(ROOT, '.aeroverify-launcher.json');

/** winget package ids used when the user agrees to install a missing prerequisite (Windows). */
export const WINGET_IDS = {
  node: 'OpenJS.NodeJS.LTS',
  python: 'Python.Python.3.12',
  compiler: 'BrechtSanders.WinLibs.POSIX.UCRT',
};

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested in scripts/aeroverify.test.ts)
// ---------------------------------------------------------------------------

/** "v22.3.1" / "Python 3.12.4" / "g++ (Rev2) 14.2.0" → [major, minor, patch] or null. */
export function parseVersion(text) {
  const m = String(text ?? '').match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null;
}

/** True when version a >= b (both [major, minor, patch]). */
export function versionAtLeast(a, b) {
  if (!a) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return true;
}

/** Extracts the value of `reg query <key> /v Path`. */
export function parseRegQueryPath(output) {
  const m = String(output ?? '').match(/^\s*Path\s+REG_(?:EXPAND_)?SZ\s+(.*?)\s*$/im);
  return m ? m[1] : '';
}

/** Expands %VAR% references (REG_EXPAND_SZ) with the given environment; unknown ones are kept. */
export function expandWindowsEnv(value, env) {
  const lookup = Object.fromEntries(Object.entries(env).map(([k, v]) => [k.toUpperCase(), v]));
  return String(value ?? '').replace(/%([^%]+)%/g, (whole, name) => lookup[name.toUpperCase()] ?? whole);
}

/** Joins PATH lists, dropping empty and duplicate entries (case-insensitive on Windows). */
export function mergePathLists(lists, windows = IS_WINDOWS) {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    for (const raw of String(list ?? '').split(windows ? ';' : ':')) {
      const entry = raw.trim();
      if (!entry) continue;
      const key = windows ? entry.toLowerCase().replace(/[\\/]+$/, '') : entry;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
    }
  }
  return out.join(windows ? ';' : ':');
}

/**
 * Places a C++20 compiler may live on Windows besides PATH: MSYS2, and the WinLibs package that
 * `winget install BrechtSanders.WinLibs.POSIX.UCRT` unpacks under %LOCALAPPDATA%.
 * `listDir` is injected so this stays testable.
 */
export function windowsCompilerCandidates(env, listDir) {
  const out = [];
  const localAppData = env.LOCALAPPDATA ?? '';
  const systemDrive = env.SystemDrive ?? env.SYSTEMDRIVE ?? 'C:';
  for (const sub of ['ucrt64', 'mingw64', 'clang64']) {
    out.push(path.win32.join(`${systemDrive}\\`, 'msys64', sub, 'bin', sub === 'clang64' ? 'clang++.exe' : 'g++.exe'));
  }
  if (localAppData) {
    const pkgRoot = path.win32.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
    for (const dir of listDir(pkgRoot)) {
      if (/^BrechtSanders\.WinLibs/i.test(dir)) {
        out.push(path.win32.join(pkgRoot, dir, 'mingw64', 'bin', 'g++.exe'));
      }
    }
    out.push(path.win32.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'g++.exe'));
  }
  return out;
}

/** Explicit Python install locations on Windows (python.org / winget installs are per-user). */
export function windowsPythonCandidates(env, listDir) {
  const out = [];
  const base = env.LOCALAPPDATA ? path.win32.join(env.LOCALAPPDATA, 'Programs', 'Python') : '';
  if (base) {
    const dirs = listDir(base)
      .filter((d) => /^Python3\d+$/i.test(d))
      .sort((a, b) => Number(b.slice(7)) - Number(a.slice(7)));
    for (const d of dirs) out.push(path.win32.join(base, d, 'python.exe'));
  }
  return out;
}

/** Newest modification time (ms) of the given files/directories (recursive), 0 when none exist. */
export function newestMtime(paths) {
  let newest = 0;
  const visit = (p) => {
    let st;
    try {
      st = fs.statSync(p);
    } catch {
      return;
    }
    if (st.isDirectory()) {
      for (const child of fs.readdirSync(p)) visit(path.join(p, child));
    } else if (st.mtimeMs > newest) {
      newest = st.mtimeMs;
    }
  };
  for (const p of paths) visit(p);
  return newest;
}

/** Reads PORT / AEROVERIFY_HOST from a .env file (the server itself loads .env with dotenv). */
export function readDotEnv(text) {
  const out = {};
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#')) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

// ---------------------------------------------------------------------------
// Console helpers
// ---------------------------------------------------------------------------

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
const ok = (s) => console.log(`  ${paint('32', '✓')} ${s}`);
const warn = (s) => console.log(`  ${paint('33', '!')} ${s}`);
const fail = (s) => console.log(`  ${paint('31', '✗')} ${s}`);
const step = (s) => console.log(`\n${paint('36', '▸')} ${paint('1', s)}`);

function listDirSafe(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function writeState(patch) {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify({ ...readState(), ...patch }, null, 2));
  } catch {
    /* read-only folder: not important */
  }
}

async function confirm(question, options) {
  if (options.yes) return true;
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((resolve) => rl.question(`  ? ${question} ${L('[Y/n]', '[E/h]')} `, resolve));
  rl.close();
  return !/^\s*(h|hayır|hayir|n|no)\s*$/i.test(String(answer));
}

/** Runs a command with inherited output. Windows .cmd shims (npm) need a shell; arguments are fixed. */
function run(cmd, args, opts = {}) {
  const common = { cwd: ROOT, stdio: 'inherit', env: opts.env ?? process.env, windowsHide: false };
  // npm/npx are .cmd shims on Windows and need a shell. The command line is built from fixed,
  // space-free arguments (passing an args array together with shell:true is deprecated, DEP0190).
  const r =
    IS_WINDOWS && /^(npm|npx)$/i.test(cmd)
      ? spawnSync([cmd, ...args].join(' '), { ...common, shell: true })
      : spawnSync(cmd, args, common);
  return r.status === 0;
}

/** Sets PATH in an env object without creating a second, differently-cased key (Windows: "Path"). */
function setPath(env, value) {
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  env[key] = value;
}

function getPath(env) {
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH');
  return key ? env[key] : '';
}

function probe(cmd, args) {
  try {
    const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 8000, windowsHide: true, shell: false });
    if (r.status === 0) return `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  } catch {
    /* not available */
  }
  return null;
}

/** After winget installs something, pick up the new PATH from the registry for this process. */
function refreshWindowsPath() {
  if (!IS_WINDOWS) return;
  const read = (key) => {
    const r = spawnSync('reg', ['query', key, '/v', 'Path'], { encoding: 'utf8', windowsHide: true });
    return expandWindowsEnv(parseRegQueryPath(r.stdout), process.env);
  };
  const machine = read('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment');
  const user = read('HKCU\\Environment');
  setPath(process.env, mergePathLists([getPath(process.env), machine, user], true));
}

function hasWinget() {
  return IS_WINDOWS && probe('winget', ['--version']) !== null;
}

async function wingetInstall(id, label, options) {
  if (!hasWinget()) return false;
  if (!(await confirm(L(`${label} not found. Install it now with winget? (package: ${id})`, `${label} bulunamadı. Şimdi winget ile kurulsun mu? (paket: ${id})`), options))) return false;
  console.log(L(`    winget install -e --id ${id}  (a Windows approval window may open)`, `    winget install -e --id ${id}  (Windows onay penceresi açılabilir)`));
  const done = run('winget', [
    'install',
    '-e',
    '--id',
    id,
    '--accept-source-agreements',
    '--accept-package-agreements',
    '--disable-interactivity',
  ]);
  refreshWindowsPath();
  return done;
}

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

export function isPackaged(root = ROOT) {
  return fs.existsSync(path.join(root, 'app', 'server.mjs'));
}

function bundledPython() {
  const p = path.join(ROOT, 'runtime', 'python', IS_WINDOWS ? 'python.exe' : 'bin/python3');
  return fs.existsSync(p) ? p : null;
}

/** First Python >= 3.10, as { executable, prefixArgs, version }. Mirrors mcp/runtime.ts. */
function findPython() {
  const candidates = [];
  const fromEnv = process.env.AEROVERIFY_PYTHON?.trim();
  if (fromEnv) candidates.push([fromEnv, []]);
  const bundled = bundledPython();
  if (bundled) candidates.push([bundled, []]);
  if (IS_WINDOWS) {
    candidates.push(['python', []], ['py', ['-3']], ['python3', []]);
    for (const p of windowsPythonCandidates(process.env, listDirSafe)) candidates.push([p, []]);
  } else {
    candidates.push(['python3', []], ['python', []]);
  }
  for (const [exe, prefix] of candidates) {
    const out = probe(exe, [...prefix, '--version']);
    const v = parseVersion(out);
    if (out && /python/i.test(out) && versionAtLeast(v, MIN_PYTHON)) {
      return { executable: exe, prefixArgs: prefix, version: v.join('.') };
    }
  }
  return null;
}

function findCompiler() {
  const names = [process.env.CXX, 'g++', 'clang++'].filter(Boolean);
  if (IS_WINDOWS) names.push(...windowsCompilerCandidates(process.env, listDirSafe));
  for (const name of names) {
    if (path.isAbsolute(name) && !fs.existsSync(name)) continue;
    const out = probe(name, ['--version']);
    if (out) return { cxx: name, version: (parseVersion(out) ?? []).join('.') };
  }
  return null;
}

function kernelPath() {
  return path.join(ROOT, 'core', 'bin', `sitl_kernel${EXE}`);
}

function uiIsStale() {
  const built = path.join(ROOT, 'dist', 'index.html');
  if (!fs.existsSync(built)) return true;
  const sources = ['ui', 'index.html', 'vite.config.ts', 'package.json'].map((p) => path.join(ROOT, p));
  return newestMtime(sources) > fs.statSync(built).mtimeMs;
}

function depsAreStale() {
  const marker = path.join(ROOT, 'node_modules', '.package-lock.json');
  if (!fs.existsSync(marker)) return true;
  const lock = path.join(ROOT, 'package-lock.json');
  const manifest = path.join(ROOT, 'package.json');
  return newestMtime([lock, manifest]) > fs.statSync(marker).mtimeMs;
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

async function setup(options) {
  const packaged = isPackaged();
  console.log(paint('1', `\nAeroVerify kurulum denetimi${packaged ? L(' (portable package)', ' (taşınabilir paket)') : ''}`));
  let healthy = true;

  step('Node.js');
  const nodeVersion = parseVersion(process.version);
  if (versionAtLeast(nodeVersion, MIN_NODE)) ok(`Node.js ${process.version}`);
  else {
    fail(L(`Node.js ${process.version} is too old; 20.6 or newer is needed (https://nodejs.org).`, `Node.js ${process.version} eski; en az 20.6 gerekli (https://nodejs.org).`));
    return false;
  }

  step(L('Python (closed-loop agent)', 'Python (kapalı döngü ajanı)'));
  let python = findPython();
  if (!python && IS_WINDOWS && (await wingetInstall(WINGET_IDS.python, 'Python 3.10+', options))) python = findPython();
  if (python) {
    ok(`Python ${python.version} (${python.executable}${python.prefixArgs.length ? ' ' + python.prefixArgs.join(' ') : ''})`);
    if (path.isAbsolute(python.executable)) process.env.AEROVERIFY_PYTHON = python.executable;
  } else {
    healthy = false;
    fail(L('Python 3.10+ not found. The closed-loop agent will not work; the rest of the app will.', 'Python 3.10+ bulunamadı. Kapalı döngü ajanı çalışmaz; uygulamanın geri kalanı çalışır.'));
    console.log(IS_WINDOWS ? L('    Install: https://www.python.org/downloads/ (tick "Add python.exe to PATH")', '    Kurulum: https://www.python.org/downloads/ ("Add python.exe to PATH" kutusunu işaretleyin)') : L('    Install: sudo apt install python3  /  brew install python', '    Kurulum: sudo apt install python3  /  brew install python'));
  }

  if (packaged) {
    step(L('Package contents', 'Paket içeriği'));
    for (const [label, p] of [
      ['Sunucu', path.join(ROOT, 'app', 'server.mjs')],
      [L('User interface', 'Arayüz'), path.join(ROOT, 'dist', 'index.html')],
      [L('C++ kernel', 'C++ çekirdeği'), kernelPath()],
    ]) {
      if (fs.existsSync(p)) ok(label);
      else {
        fail(L(`${label} is missing (${path.relative(ROOT, p)}). Download the package again.`, `${label} eksik (${path.relative(ROOT, p)}). Paketi yeniden indirin.`));
        healthy = false;
      }
    }
    await maybeShortcut(options);
    return healthy;
  }

  step(L('npm dependencies', 'npm bağımlılıkları'));
  if (depsAreStale()) {
    const cmd = fs.existsSync(path.join(ROOT, 'package-lock.json')) ? 'ci' : 'install';
    console.log(L(`    Running npm ${cmd} (the first time can take a few minutes)…`, `    npm ${cmd} çalışıyor (ilk seferde birkaç dakika sürebilir)…`));
    if (!run('npm', [cmd, '--no-audit', '--no-fund'])) {
      fail(L(`npm ${cmd} failed. Check the internet connection and try again.`, `npm ${cmd} başarısız oldu. İnternet bağlantısını kontrol edip tekrar deneyin.`));
      return false;
    }
  }
  ok(L('node_modules up to date', 'node_modules güncel'));

  step(L('C++20 SITL kernel', 'C++20 SITL çekirdeği'));
  let compiler = findCompiler();
  const haveKernel = fs.existsSync(kernelPath());
  if (!compiler && !haveKernel && IS_WINDOWS && (await wingetInstall(WINGET_IDS.compiler, L('C++20 compiler (g++)', 'C++20 derleyicisi (g++)'), options))) {
    compiler = findCompiler();
  }
  if (compiler) {
    const env = { ...process.env, CXX: compiler.cxx };
    if (path.isAbsolute(compiler.cxx)) {
      setPath(env, mergePathLists([path.dirname(compiler.cxx), getPath(process.env)]));
    }
    if (!run(process.execPath, [path.join(ROOT, 'scripts', 'build-core.mjs')], { env })) {
      fail(L('The kernel could not be built (see the compiler output above).', 'Çekirdek derlenemedi (yukarıdaki derleyici çıktısına bakın).'));
      return false;
    }
    ok(L(`Kernel ready (compiler: ${path.basename(compiler.cxx)} ${compiler.version})`, `Çekirdek hazır (derleyici: ${path.basename(compiler.cxx)} ${compiler.version})`));
  } else if (haveKernel) {
    warn(L('No compiler; using the existing kernel (it cannot be rebuilt if the C++ sources change).', 'Derleyici yok; mevcut çekirdek kullanılıyor (C++ kaynakları değişirse yeniden derlenemez).'));
  } else {
    fail(L('No C++20 compiler and the kernel is not built.', 'C++20 derleyicisi yok ve çekirdek derlenmemiş.'));
    console.log(
      IS_WINDOWS
        ? L(`    Install: winget install -e --id ${WINGET_IDS.compiler}   (or use the portable package, no install needed)`, `    Kurulum: winget install -e --id ${WINGET_IDS.compiler}   (ya da kurulumsuz taşınabilir paketi kullanın)`)
        : L('    Install: sudo apt install g++   /   xcode-select --install', '    Kurulum: sudo apt install g++   /   xcode-select --install')
    );
    return false;
  }

  step(L('Operator console', 'Operatör arayüzü'));
  if (uiIsStale()) {
    console.log(L('    Building the user interface…', '    Arayüz derleniyor…'));
    if (!run('npm', ['run', 'build'])) {
      fail(L('The user interface could not be built.', 'Arayüz derlenemedi.'));
      return false;
    }
  }
  ok(L('User interface ready', 'Arayüz hazır'));

  await maybeShortcut(options);
  return healthy;
}

async function maybeShortcut(options) {
  if (!IS_WINDOWS || options.noShortcut) return;
  const state = readState();
  if (state.shortcutOffered && !options.forceShortcut) return;
  writeState({ shortcutOffered: true });
  if (!options.forceShortcut && !(await confirm(L('Add an "AeroVerify" shortcut to the desktop?', 'Masaüstüne "AeroVerify" kısayolu eklensin mi?'), { yes: false }))) return;
  createShortcut();
}

function createShortcut() {
  const target = path.join(ROOT, 'AeroVerify.cmd');
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const ps = [
    '$d=[Environment]::GetFolderPath("Desktop");',
    '$s=(New-Object -ComObject WScript.Shell).CreateShortcut([IO.Path]::Combine($d,"AeroVerify.lnk"));',
    `$s.TargetPath=${q(target)};`,
    `$s.WorkingDirectory=${q(ROOT)};`,
    L('$s.Description="AeroVerify - UAV verification console";', '$s.Description="AeroVerify - UAV doğrulama konsolu";'),
    '$s.IconLocation="%SystemRoot%\\System32\\imageres.dll,109";',
    '$s.Save()',
  ].join('');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (r.status === 0) ok(L('Desktop shortcut created: AeroVerify', 'Masaüstü kısayolu oluşturuldu: AeroVerify'));
  else warn(L('Could not create the shortcut; start AeroVerify by double-clicking AeroVerify.cmd.', 'Kısayol oluşturulamadı; AeroVerify.cmd dosyasını çift tıklayarak başlatabilirsiniz.'));
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

function httpGetJson(url, timeoutMs) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, json: JSON.parse(body) });
        } catch {
          resolve({ status: res.statusCode, json: null });
        }
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
  });
}

function portIsFree(port, host) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, host, () => srv.close(() => resolve(true)));
  });
}

function openBrowser(url) {
  const [cmd, args] = IS_WINDOWS
    ? ['explorer.exe', [url]]
    : process.platform === 'darwin'
      ? ['open', [url]]
      : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    /* the URL is printed anyway */
  }
}

async function start(options) {
  const ready = await setup(options);
  if (!ready && !isPackaged() && !fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    fail(L('Setup could not finish; fix the steps above and try again.', 'Kurulum tamamlanamadı; yukarıdaki adımları düzeltip tekrar deneyin.'));
    return 1;
  }

  const dotenv = readDotEnv(fs.existsSync(path.join(ROOT, '.env')) ? fs.readFileSync(path.join(ROOT, '.env'), 'utf8') : '');
  const host = (process.env.AEROVERIFY_HOST || dotenv.AEROVERIFY_HOST || '127.0.0.1').trim();
  const probeHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  let port = Number(options.port || process.env.PORT || dotenv.PORT || 3001);

  step(L('Starting', 'Başlatılıyor'));
  const existing = await httpGetJson(`http://${probeHost}:${port}/api/aeroverify/status`, 1500);
  if (existing?.json?.ok && /AeroVerify/i.test(JSON.stringify(existing.json.server ?? ''))) {
    const url = `http://${probeHost}:${port}`;
    ok(L(`AeroVerify is already running: ${url}`, `AeroVerify zaten çalışıyor: ${url}`));
    if (!options.noBrowser) openBrowser(url);
    return 0;
  }
  if (!(await portIsFree(port, probeHost))) {
    const original = port;
    for (let p = port + 1; p <= port + 20; p += 1) {
      if (await portIsFree(p, probeHost)) {
        port = p;
        break;
      }
    }
    if (port === original) {
      fail(L(`Port ${original} and the next 20 ports are in use. Pick a free port with PORT=... in .env.`, `Port ${original} ve sonraki 20 port kullanımda. .env içinde PORT=... ile boş bir port seçin.`));
      return 1;
    }
    warn(L(`Port ${original} is used by another program; using ${port}.`, `Port ${original} başka bir program tarafından kullanılıyor; ${port} kullanılacak.`));
  }

  const packaged = isPackaged();
  const env = { ...process.env, PORT: String(port), NODE_ENV: 'production' };
  const python = findPython();
  if (python && (path.isAbsolute(python.executable) || bundledPython())) env.AEROVERIFY_PYTHON = python.executable;
  const args = packaged
    ? [path.join(ROOT, 'app', 'server.mjs'), '--production']
    : ['--import', 'tsx', path.join(ROOT, 'server.ts'), '--production'];
  const child = spawn(process.execPath, args, { cwd: ROOT, env, stdio: 'inherit', windowsHide: false });

  let exited = false;
  child.on('exit', (code) => {
    exited = true;
    process.exitCode = code ?? 0;
  });
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      if (!exited) child.kill(sig);
    });
  }

  const url = `http://${probeHost}:${port}`;
  const deadline = Date.now() + 90_000;
  while (!exited && Date.now() < deadline) {
    const r = await httpGetJson(`${url}/api/aeroverify/status`, 1500);
    if (r?.json?.ok) break;
    await new Promise((res) => setTimeout(res, 500));
  }
  if (exited) {
    fail(L('The server could not start (see the error message above).', 'Sunucu başlatılamadı (yukarıdaki hata mesajına bakın).'));
    return process.exitCode || 1;
  }
  console.log(`\n  ${paint('32;1', L('AeroVerify is running:', 'AeroVerify çalışıyor:'))} ${paint('1', url)}`);
  console.log(L('  If the browser does not open, copy this address. To stop, close this window or press Ctrl+C.\n', '  Tarayıcı açılmazsa bu adresi kopyalayın. Kapatmak için bu pencereyi kapatın veya Ctrl+C.\n'));
  if (!options.noBrowser) openBrowser(url);

  await new Promise((resolve) => child.on('exit', resolve));
  return process.exitCode ?? 0;
}

// ---------------------------------------------------------------------------
// Doctor
// ---------------------------------------------------------------------------

function doctor() {
  const packaged = isPackaged();
  console.log(paint('1', `\nAeroVerify ${L('environment report', 'ortam raporu')}${packaged ? L(' (portable package)', ' (taşınabilir paket)') : ''} — ${ROOT}`));
  const python = findPython();
  const compiler = packaged ? null : findCompiler();
  const rows = [
    ['Node.js', versionAtLeast(parseVersion(process.version), MIN_NODE), process.version],
    ['Python 3.10+', Boolean(python), python ? `${python.version} (${python.executable})` : L('not found', 'bulunamadı')],
    [L('C++ kernel', 'C++ çekirdeği'), fs.existsSync(kernelPath()), path.relative(ROOT, kernelPath())],
    [L('User interface build', 'Arayüz derlemesi'), fs.existsSync(path.join(ROOT, 'dist', 'index.html')), 'dist/index.html'],
  ];
  if (!packaged) {
    rows.push([L('npm dependencies', 'npm bağımlılıkları'), !depsAreStale(), 'node_modules']);
    rows.push([L('C++20 compiler', 'C++20 derleyicisi'), Boolean(compiler), compiler ? `${compiler.cxx} ${compiler.version}` : L('not found (not needed if the kernel exists)', 'bulunamadı (çekirdek varsa gerekmez)')]);
    if (IS_WINDOWS) rows.push(['winget', hasWinget(), L('to install the missing items automatically', 'eksikleri otomatik kurmak için')]);
  }
  for (const [label, good, detail] of rows) (good ? ok : warn)(`${label}: ${detail}`);
  return 0;
}

// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const options = { command: 'start', yes: false, noBrowser: false, noShortcut: false, forceShortcut: false, port: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--yes' || a === '-y') options.yes = true;
    else if (a === '--no-browser') options.noBrowser = true;
    else if (a === '--no-shortcut') options.noShortcut = true;
    else if (a === '--port') options.port = argv[++i] ?? '';
    else if (a === '--help' || a === '-h') options.command = 'help';
    else if (!a.startsWith('-')) options.command = a;
  }
  if (options.command === 'shortcut') options.forceShortcut = true;
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  switch (options.command) {
    case 'start':
      return start(options);
    case 'setup':
      return (await setup(options)) ? 0 : 1;
    case 'doctor':
      return doctor();
    case 'shortcut':
      if (!IS_WINDOWS) {
        warn(L('Shortcut creation is only for Windows.', 'Kısayol oluşturma yalnızca Windows içindir.'));
        return 0;
      }
      createShortcut();
      return 0;
    default:
      console.log(L('Usage: node scripts/aeroverify.mjs [start|setup|doctor|shortcut] [--yes] [--no-browser] [--port N] [--no-shortcut]', 'Kullanım: node scripts/aeroverify.mjs [start|setup|doctor|shortcut] [--yes] [--no-browser] [--port N] [--no-shortcut]'));
      return options.command === 'help' ? 0 : 1;
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().then(
    (code) => process.exit(code ?? 0),
    (err) => {
      console.error(err);
      process.exit(1);
    }
  );
}
