/**
 * Executable CI/CD Release Gate CLI for AeroVerify SITL.
 *
 * Usage:
 *   npx tsx aeroverify/mcp/ci_gate_cli.ts \
 *     --airframes "quadcopter_x,hexacopter_heavy,fixed_wing,vtol_quadplane" \
 *     --scenarios "wind_energy_crisis,actuator_sensor_fault,mission_geofence_rtl" \
 *     --min-score 85 --min-pass-rate 100 --junit aeroverify-junit.xml
 *
 * Exits with code 0 on PASS, 1 on FAIL.
 */

import fs from 'node:fs';
import path from 'node:path';
import { executeCiVerificationGate } from './control_plane.ts';
import { L } from './i18n.ts';

function parseArgValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}

/** Writes a file below the current directory (sub-folders allowed, escaping it is not). */
function writeInsideCwd(target: string, content: string, flag: string): string {
  const cwd = process.cwd();
  const safeOut = path.resolve(cwd, target);
  const rel = path.relative(cwd, safeOut);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(L(`The ${flag} path must be inside the working directory: ${target}`, `${flag} yolu çalışma dizini dışında olamaz: ${target}`));
  }
  fs.mkdirSync(path.dirname(safeOut), { recursive: true });
  fs.writeFileSync(safeOut, content, 'utf8');
  return safeOut;
}

const HELP = `AeroVerify CI/CD Release Gate

Usage: npm run ci:gate -- [options]

  --airframes <list>      Comma-separated: quadcopter_x,hexacopter_heavy,fixed_wing,vtol_quadplane
  --scenarios <list>      Comma-separated scenario IDs (see README)
  --min-score <0-100>     Minimum per-cell score (default from gate config)
  --min-pass-rate <0-100> Minimum matrix pass rate in %
  --monte-carlo <runs>    Add a Monte Carlo P05/P95 stress gate with N runs
  --junit <file>          Write JUnit XML (relative to the current directory)
  --workflow <file>       Also write a ready-to-commit GitHub Actions workflow YAML
  --project-dir <dir>     Repo-relative project folder for that workflow ("." = repo root)
  -h, --help              Show this help

Exit code: 0 = PASS, 1 = FAIL / error.`;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(HELP);
    return;
  }
  const afRaw = parseArgValue(args, '--airframes');
  const scRaw = parseArgValue(args, '--scenarios');
  const minScoreRaw = parseArgValue(args, '--min-score');
  const minPassRateRaw = parseArgValue(args, '--min-pass-rate');
  const mcRunsRaw = parseArgValue(args, '--monte-carlo');
  const junitPath = parseArgValue(args, '--junit');
  const workflowPath = parseArgValue(args, '--workflow');
  const projectDir = parseArgValue(args, '--project-dir');

  const report = await executeCiVerificationGate({
    airframes: afRaw ? afRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
    scenarios: scRaw ? scRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
    minPassScore: minScoreRaw ? Number(minScoreRaw) : undefined,
    minPassRatePct: minPassRateRaw ? Number(minPassRateRaw) : undefined,
    includeMonteCarlo: Boolean(mcRunsRaw),
    monteCarloRuns: mcRunsRaw ? Number(mcRunsRaw) : undefined,
    projectDir,
  });

  if (junitPath) {
    const safeOut = writeInsideCwd(junitPath, report.junitXml, '--junit');
    console.log(`[AeroVerify CI Gate] JUnit XML written to ${safeOut}`);
  }
  if (workflowPath) {
    const safeOut = writeInsideCwd(workflowPath, report.githubActionsYaml, '--workflow');
    console.log(`[AeroVerify CI Gate] GitHub Actions workflow written to ${safeOut}`);
  }

  console.log(
    `[AeroVerify CI Gate] Status=${report.gateStatus} ExitCode=${report.exitCode} ` +
      `Passed=${report.summary.passedCells}/${report.summary.totalCells} ` +
      `AvgScore=${report.summary.avgScore}/100 CRC=${report.summary.crcIntegrityPct}% ` +
      `Duration=${report.summary.totalDurationMs}ms`
  );
  for (const rule of report.rules) {
    console.log(`  [${rule.passed ? 'PASS' : 'FAIL'}] ${rule.label} — ${rule.detail}`);
  }

  process.exit(report.exitCode);
}

main().catch((err) => {
  console.error('[AeroVerify CI Gate] Fatal error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
