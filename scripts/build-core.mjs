#!/usr/bin/env node
/**
 * Cross-platform build script for the C++20 SITL kernel.
 *
 * Works on Linux, macOS and Windows (MinGW-w64 / MSYS2 g++, or clang++) without
 * requiring `make`, `mkdir -p` or `rm -rf`. Produces:
 *   core/bin/sitl_kernel[.exe]       – native CLI runner used by MCP + Python agent
 *   core/bin/sitl_kernel_test[.exe]  – 45 deterministic kernel unit tests
 *
 * Usage:
 *   node scripts/build-core.mjs            # build both binaries (incremental)
 *   node scripts/build-core.mjs --test     # build, then run the kernel test-suite
 *   node scripts/build-core.mjs --clean    # remove core/bin
 *   node scripts/build-core.mjs --force    # rebuild even if binaries are up to date
 *
 * Compiler override: set CXX (e.g. CXX=clang++).
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = path.join(ROOT, 'core');
const BIN = path.join(CORE, 'bin');
const EXE = process.platform === 'win32' ? '.exe' : '';
// Every header the kernel includes — the simulation itself lives in core/sim/*.hpp.
const HEADERS = [
  'physics_engine.hpp',
  'mavlink_v2.hpp',
  'json_lite.hpp',
  ...fs
    .readdirSync(path.join(CORE, 'sim'))
    .filter((f) => f.endsWith('.hpp'))
    .sort()
    .map((f) => path.join('sim', f)),
];
const FLAGS = ['-O3', '-std=c++20', '-Wall', '-Wextra', '-Wpedantic'];

const argv = new Set(process.argv.slice(2));

function log(msg) {
  console.log(`[build-core] ${msg}`);
}

function findCompiler() {
  const candidates = [process.env.CXX, 'g++', 'clang++', 'c++'].filter(Boolean);
  for (const cxx of candidates) {
    const probe = spawnSync(cxx, ['--version'], { encoding: 'utf8', shell: false });
    if (probe.status === 0) return cxx;
  }
  console.error(
    '[build-core] C++20 derleyicisi bulunamadı (g++ / clang++).\n' +
      '  • Linux:   sudo apt install g++\n' +
      '  • macOS:   xcode-select --install\n' +
      '  • Windows: MSYS2 (https://www.msys2.org) → pacman -S mingw-w64-ucrt-x86_64-gcc\n' +
      '             ve ...\\msys64\\ucrt64\\bin klasörünü PATH değişkenine ekleyin.\n' +
      '  Farklı bir derleyici için CXX ortam değişkenini ayarlayın.'
  );
  process.exit(1);
}

function isStale(target, sources) {
  if (argv.has('--force') || !fs.existsSync(target)) return true;
  const targetMtime = fs.statSync(target).mtimeMs;
  return sources.some((src) => fs.statSync(path.join(CORE, src)).mtimeMs > targetMtime);
}

function compile(cxx, source, outName) {
  const out = path.join(BIN, `${outName}${EXE}`);
  if (!isStale(out, [source, ...HEADERS])) {
    log(`${path.relative(ROOT, out)} güncel, atlanıyor.`);
    return out;
  }
  log(`${cxx} ${FLAGS.join(' ')} -o ${path.relative(ROOT, out)} core/${source}`);
  // MinGW: link libstdc++/libgcc statically so the .exe also runs when spawned from
  // Node/Python outside the MSYS2 shell (otherwise it silently fails with a missing DLL).
  const extra = process.platform === 'win32' && /g\+\+/.test(path.basename(cxx)) ? ['-static'] : [];
  const res = spawnSync(cxx, [...FLAGS, ...extra, '-o', out, source], { cwd: CORE, stdio: 'inherit', shell: false });
  if (res.status !== 0) {
    console.error(`[build-core] Derleme başarısız: core/${source}`);
    process.exit(res.status ?? 1);
  }
  return out;
}

if (argv.has('--clean')) {
  fs.rmSync(BIN, { recursive: true, force: true });
  log('core/bin temizlendi.');
  process.exit(0);
}

fs.mkdirSync(BIN, { recursive: true });
const cxx = findCompiler();
compile(cxx, 'main.cpp', 'sitl_kernel');
const testBin = compile(cxx, 'test_kernel.cpp', 'sitl_kernel_test');

if (argv.has('--test')) {
  const res = spawnSync(testBin, [], { cwd: CORE, stdio: 'inherit', shell: false });
  process.exit(res.status ?? 1);
}
