/**
 * Cross-platform runner for the Python closed-loop agent test-suite.
 * Resolves the interpreter the same way the server does (AEROVERIFY_PYTHON →
 * python3 → python → py -3), so `npm run test:agent` also works on Windows.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { AEROVERIFY_ROOT, childProcessEnv, resolveKernelPath, resolvePython } from '../mcp/runtime.ts';

const python = resolvePython();
if (!python) {
  console.error('[test:agent] Python 3.10+ bulunamadı. Python kurun veya AEROVERIFY_PYTHON ortam değişkenini ayarlayın.');
  process.exit(1);
}
if (!resolveKernelPath()) {
  console.error('[test:agent] C++20 çekirdeği bulunamadı. Önce `npm run build:core` çalıştırın.');
  process.exit(1);
}
console.log(`[test:agent] ${python.executable} ${python.prefixArgs.join(' ')} (Python ${python.version})`);
const res = spawnSync(
  python.executable,
  [...python.prefixArgs, '-m', 'unittest', 'discover', '-s', path.join(AEROVERIFY_ROOT, 'agent'), '-p', 'test_*.py', '-v'],
  { cwd: AEROVERIFY_ROOT, stdio: 'inherit', env: childProcessEnv(), shell: false }
);
process.exit(res.status ?? 1);
