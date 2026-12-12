// Unit tests for the launcher's pure helpers (scripts/aeroverify.mjs) + a `doctor` run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  expandWindowsEnv,
  isPackaged,
  mergePathLists,
  parseRegQueryPath,
  parseVersion,
  readDotEnv,
  ROOT,
  versionAtLeast,
  windowsCompilerCandidates,
  windowsPythonCandidates,
  WINGET_IDS,
} from './aeroverify.mjs';

const LAUNCHER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'aeroverify.mjs');

test('parses versions from node / python / compiler banners', () => {
  assert.deepEqual(parseVersion('v22.3.1'), [22, 3, 1]);
  assert.deepEqual(parseVersion('Python 3.12.4'), [3, 12, 4]);
  assert.deepEqual(parseVersion('g++.exe (MinGW-W64 x86_64-ucrt-posix-seh, built by Brecht Sanders, r3) 16.1.0'), [16, 1, 0]);
  assert.deepEqual(parseVersion('clang version 18.1'), [18, 1, 0]);
  assert.equal(parseVersion('no digits'), null);
  assert.equal(versionAtLeast([20, 6, 0], [20, 6, 0]), true);
  assert.equal(versionAtLeast([20, 5, 9], [20, 6, 0]), false);
  assert.equal(versionAtLeast([22, 0, 0], [20, 6, 0]), true);
  assert.equal(versionAtLeast([3, 9, 18], [3, 10, 0]), false);
  assert.equal(versionAtLeast(null, [3, 10, 0]), false);
});

test('reads and expands the Windows PATH from `reg query` output', () => {
  const out = '\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    %USERPROFILE%\\AppData\\Local\\Programs\\Python\\Python312\\;C:\\Tools\r\n\r\n';
  const raw = parseRegQueryPath(out);
  assert.equal(raw, '%USERPROFILE%\\AppData\\Local\\Programs\\Python\\Python312\\;C:\\Tools');
  assert.equal(
    expandWindowsEnv(raw, { UserProfile: 'C:\\Users\\ASUS' }),
    'C:\\Users\\ASUS\\AppData\\Local\\Programs\\Python\\Python312\\;C:\\Tools'
  );
  assert.equal(expandWindowsEnv('%UNKNOWN%\\x', {}), '%UNKNOWN%\\x');
  assert.equal(parseRegQueryPath('ERROR: The system was unable to find the specified registry key'), '');
});

test('merges PATH lists without duplicates (case-insensitive, trailing slash) on Windows', () => {
  assert.equal(
    mergePathLists(['C:\\Windows;C:\\Tools\\', 'c:\\tools;D:\\New', ';;'], true),
    'C:\\Windows;C:\\Tools\\;D:\\New'
  );
  assert.equal(mergePathLists(['/usr/bin:/bin', '/bin:/opt/x'], false), '/usr/bin:/bin:/opt/x');
});

test('finds compilers in MSYS2 and in the WinLibs package that winget unpacks', () => {
  const fakeDirs = {
    'C:\\Users\\A\\AppData\\Local\\Microsoft\\WinGet\\Packages': [
      'BrechtSanders.WinLibs.POSIX.UCRT_Microsoft.Winget.Source_8wekyb3d8bbwe',
      'Git.Git_xyz',
    ],
  };
  const list = windowsCompilerCandidates({ LOCALAPPDATA: 'C:\\Users\\A\\AppData\\Local', SystemDrive: 'C:' }, (d) => fakeDirs[d] ?? []);
  assert.ok(list.includes('C:\\msys64\\ucrt64\\bin\\g++.exe'));
  assert.ok(
    list.includes(
      'C:\\Users\\A\\AppData\\Local\\Microsoft\\WinGet\\Packages\\BrechtSanders.WinLibs.POSIX.UCRT_Microsoft.Winget.Source_8wekyb3d8bbwe\\mingw64\\bin\\g++.exe'
    )
  );
  assert.ok(!list.some((p) => p.includes('Git.Git')));
  assert.equal(WINGET_IDS.compiler, 'BrechtSanders.WinLibs.POSIX.UCRT');
});

test('prefers the newest per-user Python install on Windows', () => {
  const list = windowsPythonCandidates({ LOCALAPPDATA: 'C:\\L' }, () => ['Python39', 'Python312', 'Python313', 'Launcher']);
  assert.deepEqual(list, [
    'C:\\L\\Programs\\Python\\Python313\\python.exe',
    'C:\\L\\Programs\\Python\\Python312\\python.exe',
    'C:\\L\\Programs\\Python\\Python39\\python.exe',
  ]);
  assert.deepEqual(windowsPythonCandidates({}, () => ['Python312']), []);
});

test('reads PORT / host from a .env file, ignoring comments and quotes', () => {
  const env = readDotEnv('# comment\nPORT=3005\r\nAEROVERIFY_HOST="127.0.0.1"\n  # PORT=1\nEMPTY=\n');
  assert.equal(env.PORT, '3005');
  assert.equal(env.AEROVERIFY_HOST, '127.0.0.1');
  assert.equal(env.EMPTY, '');
});

test('tells a source checkout from the portable package', () => {
  assert.equal(isPackaged(ROOT), false);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'av-pkg-'));
  try {
    fs.mkdirSync(path.join(tmp, 'app'));
    fs.writeFileSync(path.join(tmp, 'app', 'server.mjs'), '');
    assert.equal(isPackaged(tmp), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('`doctor` reports the environment without changing anything', () => {
  const r = spawnSync(process.execPath, [LAUNCHER, 'doctor'], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Node\.js: v\d+/);
  assert.match(r.stdout, /C\+\+ (kernel|çekirdeği)/);
});
