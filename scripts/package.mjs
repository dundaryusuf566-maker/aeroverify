#!/usr/bin/env node
/**
 * Builds the portable AeroVerify package: a folder (and .zip / .tar.gz) that runs on a machine with
 * NOTHING installed — no Node.js, no Python, no compiler, no npm install.
 *
 *   npm run package                      # build for the current platform
 *   npm run package -- --smoke           # …and start the packaged server once to prove it works
 *   node scripts/package.mjs --python-embed <zip-path|url|none> --out release --no-archive
 *
 * Layout of release/AeroVerify-<version>-<platform>/:
 *   AeroVerify.cmd | aeroverify.sh   double-click / run to start (opens the browser)
 *   app/server.mjs                   the whole server bundled into one file (esbuild)
 *   app/aeroverify.mjs               the launcher (same as scripts/aeroverify.mjs)
 *   dist/                            operator console (vite build)
 *   core/bin/sitl_kernel[.exe]       C++20 SITL kernel
 *   agent/*.py                       Python closed-loop agent (standard library only)
 *   runtime/node/                    Node.js binary (copied from the Node running this script)
 *   runtime/python/                  Windows: CPython embeddable distribution; elsewhere system python3 is used
 *
 * The Windows package is meant to be built on Windows (locally or by .github/workflows/release.yml):
 * it copies the running node.exe and the freshly built sitl_kernel.exe.
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IS_WINDOWS = process.platform === 'win32';
const EXE = IS_WINDOWS ? '.exe' : '';
const PYTHON_EMBED_DEFAULT = 'https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip';

function platformTag() {
  const os = IS_WINDOWS ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux';
  return `${os}-${process.arch}`;
}

function parseArgs(argv) {
  const o = { out: path.join(ROOT, 'release'), pythonEmbed: IS_WINDOWS ? PYTHON_EMBED_DEFAULT : 'none', archive: true, smoke: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--out') o.out = path.resolve(argv[++i]);
    else if (a === '--python-embed') o.pythonEmbed = argv[++i];
    else if (a === '--no-archive') o.archive = false;
    else if (a === '--smoke') o.smoke = true;
  }
  return o;
}

function log(msg) {
  console.log(`[package] ${msg}`);
}

function run(cmd, args, opts = {}) {
  // npm is a .cmd shim on Windows: run it through the shell as one fixed command line (DEP0190)
  const viaShell = IS_WINDOWS && /^npm$/i.test(cmd);
  const r = viaShell
    ? spawnSync([cmd, ...args].join(' '), { cwd: ROOT, stdio: 'inherit', shell: true, ...opts })
    : spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (exit code ${r.status})`);
}

function copy(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true });
}

function dirSize(p) {
  const st = fs.statSync(p);
  if (!st.isDirectory()) return st.size;
  return fs.readdirSync(p).reduce((sum, c) => sum + dirSize(path.join(p, c)), 0);
}

async function bundleServer(outFile) {
  const esbuild = await import('esbuild');
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'server.ts')],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    // vite is only used by the development server; the package always runs with --production.
    external: ['vite'],
    // CommonJS dependencies (express…) call require(): give the ESM bundle a real one.
    banner: { js: "import { createRequire as __avCreateRequire } from 'node:module';\nconst require = __avCreateRequire(import.meta.url);" },
    legalComments: 'external',
    logLevel: 'warning',
  });
}

async function obtainPythonEmbed(source, cacheDir) {
  if (/^https?:\/\//.test(source)) {
    const file = path.join(cacheDir, path.basename(new URL(source).pathname));
    if (!fs.existsSync(file)) {
      log(`Downloading embedded Python: ${source}`);
      const res = await fetch(source);
      if (!res.ok) throw new Error(`Python indirilemedi: HTTP ${res.status}`);
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    }
    return file;
  }
  if (!fs.existsSync(source)) throw new Error(`--python-embed file not found: ${source}`);
  return path.resolve(source);
}

function freePort() {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function request(port, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request(
      { host: '127.0.0.1', port, method, path: urlPath, timeout: 120_000, headers: data ? { 'content-type': 'application/json', 'content-length': data.length } : {} },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode, text }));
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    if (data) req.write(data);
    req.end();
  });
}

/** Starts the packaged server with the packaged Node and exercises UI, kernel and Python agent. */
async function smokeTest(pkgDir) {
  const node = path.join(pkgDir, 'runtime', 'node', `node${EXE}`);
  const port = await freePort();
  const env = { ...process.env, PORT: String(port), NODE_ENV: 'production', AEROVERIFY_HOST: '127.0.0.1' };
  delete env.AEROVERIFY_KERNEL;
  const py = path.join(pkgDir, 'runtime', 'python', 'python.exe');
  if (fs.existsSync(py)) env.AEROVERIFY_PYTHON = py;
  else delete env.AEROVERIFY_PYTHON;
  const child = spawn(node, [path.join(pkgDir, 'app', 'server.mjs'), '--production'], { cwd: pkgDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (c) => (output += c));
  child.stderr.on('data', (c) => (output += c));
  try {
    const deadline = Date.now() + 60_000;
    for (;;) {
      if (child.exitCode !== null) throw new Error(`The packaged server exited:\n${output}`);
      try {
        const r = await request(port, 'GET', '/api/aeroverify/status');
        if (r.status === 200) break;
      } catch {
        /* not up yet */
      }
      if (Date.now() > deadline) throw new Error(`The packaged server did not start within 60 s:\n${output}`);
      await new Promise((r) => setTimeout(r, 500));
    }
    const page = await request(port, 'GET', '/');
    if (page.status !== 200 || !page.text.includes('<div id="root">')) throw new Error('The user interface (index.html) is not served.');
    log('smoke: user interface ✓');

    const call = async (name, args) => {
      const r = await request(port, 'POST', '/api/aeroverify/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
      const json = JSON.parse(r.text);
      if (json.error || json.result?.isError) throw new Error(`${name} hata verdi: ${r.text.slice(0, 400)}`);
      return JSON.parse(json.result.content[0].text);
    };
    const mission = await call('run_sitl_mission', { scenarioId: 'nominal_hover' });
    if (mission.summary?.verdict !== 'PASS') throw new Error(`The kernel returned an unexpected result: ${JSON.stringify(mission.summary)}`);
    log('smoke: C++ kernel ✓');
    const verify = await call('run_closed_loop_verify', { scenarioId: 'gps_denied_urban', maxIterations: 3 });
    if (!verify.converged) throw new Error(`The Python agent did not converge: ${JSON.stringify(verify).slice(0, 300)}`);
    log('smoke: Python closed-loop agent ✓');
  } finally {
    child.kill();
  }
}

function launcherCmd() {
  return [
    '@echo off',
    'rem AeroVerify (tasinabilir paket) - cift tiklayin. Kurulum gerekmez.',
    'setlocal',
    'cd /d "%~dp0"',
    'title AeroVerify',
    '"%~dp0runtime\\node\\node.exe" "%~dp0app\\aeroverify.mjs" start %*',
    'if errorlevel 1 (',
    '  echo.',
    '  echo  AeroVerify stopped with an error. Read the message above.',
    '  echo  AeroVerify bir hata ile kapandi. Yukaridaki mesaji okuyun.',
    '  pause',
    ')',
    '',
  ].join('\r\n');
}

function launcherSh() {
  return [
    '#!/usr/bin/env sh',
    '# AeroVerify (portable package): starts the app and opens the browser. Needs python3 for the agent.',
    'cd "$(dirname "$0")" || exit 1',
    'exec ./runtime/node/node app/aeroverify.mjs start "$@"',
    '',
  ].join('\n');
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const name = `AeroVerify-${version}-${platformTag()}`;
  const pkgDir = path.join(o.out, name);

  log(`Preparing ${name}`);
  run(process.execPath, [path.join(ROOT, 'scripts', 'build-core.mjs')]);
  run('npm', ['run', 'build']);

  fs.rmSync(pkgDir, { recursive: true, force: true });
  fs.mkdirSync(pkgDir, { recursive: true });

  log('Sunucu tek dosyaya paketleniyor (esbuild)');
  await bundleServer(path.join(pkgDir, 'app', 'server.mjs'));
  copy(path.join(ROOT, 'scripts', 'aeroverify.mjs'), path.join(pkgDir, 'app', 'aeroverify.mjs'));

  copy(path.join(ROOT, 'dist'), path.join(pkgDir, 'dist'));
  copy(path.join(ROOT, 'core', 'bin', `sitl_kernel${EXE}`), path.join(pkgDir, 'core', 'bin', `sitl_kernel${EXE}`));
  for (const f of ['__init__.py', 'closed_loop_agent.py', 'mavlink_inspector.py', 'ardupilot_export.py']) {
    copy(path.join(ROOT, 'agent', f), path.join(pkgDir, 'agent', f));
  }
  fs.mkdirSync(path.join(pkgDir, 'data'), { recursive: true });
  for (const f of ['.env.example', 'CHANGELOG.md', 'INSTALL.md', 'KURULUM.md']) {
    if (fs.existsSync(path.join(ROOT, f))) copy(path.join(ROOT, f), path.join(pkgDir, f));
  }

  log(`Node.js ekleniyor (${process.version})`);
  copy(process.execPath, path.join(pkgDir, 'runtime', 'node', `node${EXE}`));
  const nodeLicense = path.join(path.dirname(process.execPath), IS_WINDOWS ? 'LICENSE' : '../LICENSE');
  if (fs.existsSync(nodeLicense)) copy(nodeLicense, path.join(pkgDir, 'runtime', 'node', 'LICENSE'));

  if (o.pythonEmbed && o.pythonEmbed !== 'none') {
    const zip = await obtainPythonEmbed(o.pythonEmbed, path.join(o.out, '.cache'));
    const pyDir = path.join(pkgDir, 'runtime', 'python');
    fs.mkdirSync(pyDir, { recursive: true });
    log(`Extracting embedded Python: ${path.basename(zip)}`);
    run('tar', ['-xf', zip, '-C', pyDir]);
    const pyExe = path.join(pyDir, `python${EXE}`);
    const v = spawnSync(pyExe, ['--version'], { encoding: 'utf8' });
    if (v.status !== 0) throw new Error('The embedded Python could not be run.');
    log(`Python ready: ${v.stdout.trim()}`);
  } else {
    log('Python not bundled: python3 will be used on the target machine.');
  }

  if (IS_WINDOWS) {
    fs.writeFileSync(path.join(pkgDir, 'AeroVerify.cmd'), launcherCmd());
  } else {
    fs.writeFileSync(path.join(pkgDir, 'aeroverify.sh'), launcherSh(), { mode: 0o755 });
  }

  if (o.smoke) {
    log('Smoke test: starting the packaged server independent of the source folder');
    await smokeTest(pkgDir);
  }

  const sizeMb = (dirSize(pkgDir) / 1024 / 1024).toFixed(1);
  log(`Folder ready: ${path.relative(ROOT, pkgDir)} (${sizeMb} MB)`);
  if (o.archive) {
    const archive = path.join(o.out, `${name}${IS_WINDOWS ? '.zip' : '.tar.gz'}`);
    fs.rmSync(archive, { force: true });
    // Windows 10+ ships bsdtar, which writes .zip with -a
    run('tar', IS_WINDOWS ? ['-a', '-c', '-f', archive, '-C', o.out, name] : ['-czf', archive, '-C', o.out, name]);
    log(`Archive: ${path.relative(ROOT, archive)} (${(fs.statSync(archive).size / 1024 / 1024).toFixed(1)} MB)`);
  }
}

main().catch((err) => {
  console.error(`[package] HATA: ${err.message}`);
  process.exit(1);
});
