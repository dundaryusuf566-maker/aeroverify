/**
 * Runs the C++20 kernel and the Python closed-loop agent as sandboxed subprocesses; health report.
 * Part of the MCP control plane (see mcp/control_plane.ts for the public facade).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  AEROVERIFY_ROOT,
  childProcessEnv,
  PYTHON_AGENT_PATH,
  resolveKernelPath,
  resolvePython,
  SITL_KERNEL_PATH,
} from './runtime.ts';
import { MCP_PROTOCOL_VERSION, MCP_SERVER_INFO } from './mcp_protocol.ts';
import { SCENARIO_CATALOG, sanitizeScenarioInput } from './scenario_catalog.ts';
import { MCP_TOOLS } from './tool_definitions.ts';
import { recentAuditLog } from './audit_log.ts';
import { L, currentLang } from './i18n.ts';

const MAX_STDOUT_BYTES = 8 * 1024 * 1024;

function runSubprocessJson(
  executable: string,
  args: string[],
  stdinJson: string,
  timeoutMs = 15000
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd: AEROVERIFY_ROOT,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: childProcessEnv(),
      windowsHide: true,
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        reject(new Error(`Subprocess timed out after ${timeoutMs}ms`));
      }
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_STDOUT_BYTES) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          child.kill('SIGKILL');
          reject(new Error('Subprocess stdout exceeded safety limit'));
        }
        return;
      }
      stdoutChunks.push(chunk);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrChunks.push(chunk);
    });

    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const out = Buffer.concat(stdoutChunks).toString('utf-8').trim();
      const errOut = Buffer.concat(stderrChunks).toString('utf-8').trim();
      if (code !== 0) {
        // Keep only the tail of stderr (Python tracebacks end with the actual error line)
        const tail = errOut.split(/\r?\n/).filter(Boolean).slice(-6).join('\n');
        reject(new Error(tail || `${path.basename(executable)} exited with code ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(out) as Record<string, unknown>);
      } catch {
        reject(new Error(`Failed to parse JSON output from ${path.basename(executable)}`));
      }
    });

    // A child that crashes before reading stdin raises EPIPE on the write side;
    // without this listener Node would treat it as an uncaught error and kill the server.
    child.stdin.on('error', () => {
      /* surfaced through the 'close' / 'error' handlers */
    });
    child.stdin.end(stdinJson);
  });
}


export function getAeroVerifyHealth(): Record<string, unknown> {
  const kernelPath = resolveKernelPath();
  const python = resolvePython();
  const agentScriptReady = fs.existsSync(PYTHON_AGENT_PATH);
  const agentReady = agentScriptReady && python !== null;
  const hints: string[] = [];
  if (!kernelPath) hints.push(L('The C++20 kernel is not built: run `npm run build:core`.', 'C++20 çekirdeği derlenmemiş: `npm run build:core` çalıştırın.'));
  if (!python) hints.push(L('Python 3.10+ not found: install Python or set the AEROVERIFY_PYTHON environment variable.', 'Python 3.10+ bulunamadı: Python kurun veya AEROVERIFY_PYTHON ortam değişkenini ayarlayın.'));
  return {
    ok: kernelPath !== null && agentReady,
    server: MCP_SERVER_INFO,
    protocolVersion: MCP_PROTOCOL_VERSION,
    platform: process.platform,
    stack: {
      cpp20Kernel: {
        ready: kernelPath !== null,
        engine: '400Hz RK4 6-DoF + MAVLink v2',
        binary: path.basename(kernelPath ?? SITL_KERNEL_PATH),
      },
      pythonAgent: {
        ready: agentReady,
        engine: 'Python Closed-Loop Solver',
        interpreter: python ? `${python.executable}${python.prefixArgs.length ? ` ${python.prefixArgs.join(' ')}` : ''} (${python.version})` : null,
      },
      mcpControlPlane: { ready: true, toolsCount: MCP_TOOLS.length, transport: 'JSON-RPC 2.0 (HTTP + stdio)' },
    },
    hints,
    scenariosCount: SCENARIO_CATALOG.length,
    recentCallsCount: recentAuditLog.length,
  };
}

export function ensureKernelExecutable(): string {
  const kernelPath = resolveKernelPath();
  if (!kernelPath) {
    throw new Error(
      L(`The C++20 SITL kernel is not built (${path.relative(AEROVERIFY_ROOT, SITL_KERNEL_PATH)}). Run \`npm run build:core\` first.`, `C++20 SITL çekirdeği derlenmemiş (${path.relative(AEROVERIFY_ROOT, SITL_KERNEL_PATH)}). Önce \`npm run build:core\` çalıştırın.`)
    );
  }
  if (process.platform !== 'win32') {
    try {
      fs.accessSync(kernelPath, fs.constants.X_OK);
    } catch {
      fs.chmodSync(kernelPath, 0o755);
    }
  }
  return kernelPath;
}

export async function runSingleSitlMission(input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const kernelPath = ensureKernelExecutable();
  const clean = { ...sanitizeScenarioInput(input), lang: currentLang() };
  return runSubprocessJson(kernelPath, ['--stdin'], JSON.stringify(clean), 15000);
}

export async function runClosedLoopVerification(input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const kernelPath = ensureKernelExecutable();
  if (!fs.existsSync(PYTHON_AGENT_PATH)) {
    throw new Error(L('Python closed-loop agent not found.', 'Python kapalı döngü ajanı bulunamadı.'));
  }
  const python = resolvePython();
  if (!python) {
    throw new Error(
      L('No Python 3.10+ interpreter found. Install Python or set the AEROVERIFY_PYTHON environment variable (e.g. C:\\Python312\\python.exe).', 'Python 3.10+ yorumlayıcısı bulunamadı. Python kurun veya AEROVERIFY_PYTHON ortam değişkenini (ör. C:\\Python312\\python.exe) ayarlayın.')
    );
  }
  const rawScenario: Record<string, unknown> =
    input.scenario && typeof input.scenario === 'object' && !Array.isArray(input.scenario)
      ? {
          ...(typeof input.airframeType === 'string' ? { airframeType: input.airframeType } : {}),
          ...(input.scenario as Record<string, unknown>),
        }
      : typeof input.scenario === 'string' && !input.scenarioId
        ? { ...input, scenarioId: input.scenario }
        : input;
  const scenario = { ...sanitizeScenarioInput(rawScenario), lang: currentLang() };
  const maxIterations = Math.max(1, Math.min(6, Number(input.maxIterations ?? 5) || 5));
  const targetScore = Math.max(70, Math.min(100, Number(input.targetScore ?? 90) || 90));

  return runSubprocessJson(
    python.executable,
    [...python.prefixArgs, PYTHON_AGENT_PATH, '--stdin', '--kernel', kernelPath],
    JSON.stringify({ scenario, maxIterations, targetScore }),
    20000
  );
}
