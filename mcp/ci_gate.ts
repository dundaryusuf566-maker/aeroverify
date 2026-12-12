import { L } from './i18n.ts';
/**
 * AeroVerify Multi-Airframe Profiles & Automated CI/CD Verification Gate
 *
 * Provides the authoritative 4-airframe vehicle catalog (Quadcopter X4,
 * Hexacopter H6 Heavy-Lift, Fixed-Wing UAV, QuadPlane VTOL), strict input
 * allowlisting, CI/CD release gate evaluation, XML-escaped JUnit report
 * generation, and GitHub Actions workflow YAML synthesis.
 */

export type AirframeType =
  | 'quadcopter_x'
  | 'hexacopter_heavy'
  | 'fixed_wing'
  | 'vtol_quadplane';

export interface AirframeProfile {
  id: AirframeType;
  label: string;
  shortLabel: string;
  category: 'MULTIROTOR' | 'FIXED_WING' | 'VTOL';
  mavType: number;
  mavTypeName: string;
  rotorCount: number;
  massKg: number;
  maxThrustN: number;
  cruiseSpeedMps: number;
  wingLiftCapable: boolean;
  redundancyPct: number;
  ardupilotFirmware: string;
  summary: string;
}

export const AIRFRAME_PROFILES: AirframeProfile[] = [
  {
    id: 'quadcopter_x',
    label: 'Quadcopter X4',
    shortLabel: 'Quad X4',
    category: 'MULTIROTOR',
    mavType: 2,
    mavTypeName: 'MAV_TYPE_QUADROTOR',
    rotorCount: 4,
    massKg: 1.8,
    maxThrustN: 41.6,
    cruiseSpeedMps: 7.5,
    wingLiftCapable: false,
    redundancyPct: 0,
    ardupilotFirmware: 'ArduCopter (FRAME_CLASS=1)',
    summary: 'Standard agile 4-rotor X-configuration reference multirotor.',
  },
  {
    id: 'hexacopter_heavy',
    label: 'Hexacopter H6 heavy lift',
    shortLabel: 'Hexa H6',
    category: 'MULTIROTOR',
    mavType: 13,
    mavTypeName: 'MAV_TYPE_HEXAROTOR',
    rotorCount: 6,
    massKg: 3.2,
    maxThrustN: 78.4,
    cruiseSpeedMps: 7.0,
    wingLiftCapable: false,
    redundancyPct: 40,
    ardupilotFirmware: 'ArduCopter (FRAME_CLASS=2)',
    summary: 'Heavy 6-rotor airframe for high payloads with 40% redundancy if one motor fails.',
  },
  {
    id: 'fixed_wing',
    label: 'Fixed-wing UAV',
    shortLabel: 'Fixed-wing',
    category: 'FIXED_WING',
    mavType: 1,
    mavTypeName: 'MAV_TYPE_FIXED_WING',
    rotorCount: 1,
    massKg: 2.25,
    maxThrustN: 52.8,
    cruiseSpeedMps: 14.5,
    wingLiftCapable: true,
    redundancyPct: 12,
    ardupilotFirmware: 'ArduPlane (TECS + AIRSPEED_CRUISE)',
    summary: 'Long-range fixed-wing UAV that flies on low-drag wing lift.',
  },
  {
    id: 'vtol_quadplane',
    label: 'QuadPlane VTOL hybrid',
    shortLabel: 'VTOL QuadPlane',
    category: 'VTOL',
    mavType: 22,
    mavTypeName: 'MAV_TYPE_VTOL_TILTROTOR',
    rotorCount: 5,
    massKg: 3.05,
    maxThrustN: 73.6,
    cruiseSpeedMps: 13.5,
    wingLiftCapable: true,
    redundancyPct: 18,
    ardupilotFirmware: 'ArduPlane QuadPlane (Q_ENABLE=1)',
    summary: 'Hybrid VTOL that takes off and lands vertically (4 lift motors) and uses wing lift in forward flight.',
  },
];

const AIRFRAME_SET = new Set<AirframeType>(AIRFRAME_PROFILES.map((a) => a.id));

const ALLOWED_SCENARIOS = [
  'nominal_hover',
  'pid_oscillation_step',
  'wind_energy_crisis',
  'gps_denied_urban',
  'actuator_sensor_fault',
  'mission_geofence_rtl',
] as const;

const SCENARIO_SET = new Set<string>(ALLOWED_SCENARIOS);

export function normalizeAirframeType(raw: unknown): AirframeType {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (AIRFRAME_SET.has(s as AirframeType)) {
    return s as AirframeType;
  }
  return 'quadcopter_x';
}

export function getAirframeProfile(airframeType: unknown): AirframeProfile {
  const id = normalizeAirframeType(airframeType);
  return AIRFRAME_PROFILES.find((p) => p.id === id) || AIRFRAME_PROFILES[0];
}

export interface CiGateThresholds {
  minPassScore: number;
  minPassRatePct: number;
  requireZeroCrcErrors: boolean;
  requireZeroGeofenceBreaches: boolean;
  includeMonteCarlo: boolean;
  monteCarloRuns: number;
}

export interface CiGateCellResult {
  airframeType: AirframeType;
  airframeLabel: string;
  mavType: number;
  scenarioId: string;
  scenarioName: string;
  converged: boolean;
  initialVerdict: string;
  finalVerdict: string;
  finalScore: number;
  totalIterations: number;
  crcIntegrityPct: number;
  geofenceBreached: boolean;
  noFlyZoneBreached: boolean;
  minBatteryV: number;
  maxMotorSaturationPct: number;
  computeTimeMs: number;
  passedGate: boolean;
  failureNote?: string;
}

export interface CiGateRuleEvaluation {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface CiGateMonteCarloSummary {
  airframeType: AirframeType;
  scenarioId: string;
  runs: number;
  passRatePct: number;
  p05MinBatteryV: number;
  p95MotorSatPct: number;
  passed: boolean;
}

export interface CiVerificationGateReport {
  generatedAt: string;
  gateStatus: 'PASS' | 'FAIL';
  exitCode: 0 | 1;
  releaseBadge: 'RELEASE_READY' | 'BLOCKED';
  summary: {
    totalCells: number;
    passedCells: number;
    failedCells: number;
    passRatePct: number;
    avgScore: number;
    minScore: number;
    crcIntegrityPct: number;
    totalGeofenceBreaches: number;
    totalDurationMs: number;
    airframesTested: AirframeType[];
    scenariosTested: string[];
  };
  thresholds: CiGateThresholds;
  rules: CiGateRuleEvaluation[];
  matrix: CiGateCellResult[];
  monteCarloSummary?: CiGateMonteCarloSummary;
  junitXml: string;
  githubActionsYaml: string;
}

export interface CiGateRequestOptions {
  airframes?: string[];
  scenarios?: string[];
  minPassScore?: number;
  minPassRatePct?: number;
  requireZeroCrcErrors?: boolean;
  requireZeroGeofenceBreaches?: boolean;
  includeMonteCarlo?: boolean;
  monteCarloRuns?: number;
  /**
   * Repository-relative directory that contains this project's package.json, used in the
   * generated GitHub Actions workflow. Use "." when AeroVerify is the repository root.
   */
  projectDir?: string;
}

/** Restricts the workflow working directory to a safe repository-relative path. */
export function sanitizeProjectDir(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim().replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '') : '';
  if (!value) return typeof raw === 'string' && raw.trim() !== '' ? '.' : 'aeroverify';
  if (value === '.') return '.';
  if (!/^[A-Za-z0-9._/-]{1,80}$/.test(value) || value.split('/').some((seg) => seg === '..' || seg === '')) {
    return 'aeroverify';
  }
  return value;
}

export function sanitizeCiGateOptions(raw?: CiGateRequestOptions): {
  airframes: AirframeType[];
  scenarios: string[];
  thresholds: CiGateThresholds;
} {
  const rawAirframes = Array.isArray(raw?.airframes) ? raw!.airframes : [];
  const airframes: AirframeType[] = [];
  for (const item of rawAirframes) {
    if (typeof item === 'string' && AIRFRAME_SET.has(item.trim().toLowerCase() as AirframeType)) {
      const af = item.trim().toLowerCase() as AirframeType;
      if (!airframes.includes(af)) airframes.push(af);
    }
  }
  if (airframes.length === 0) {
    airframes.push('quadcopter_x', 'hexacopter_heavy', 'fixed_wing', 'vtol_quadplane');
  }

  const rawScenarios = Array.isArray(raw?.scenarios) ? raw!.scenarios : [];
  const scenarios: string[] = [];
  for (const item of rawScenarios) {
    if (typeof item === 'string' && SCENARIO_SET.has(item.trim())) {
      const sc = item.trim();
      if (!scenarios.includes(sc)) scenarios.push(sc);
    }
  }
  if (scenarios.length === 0) {
    scenarios.push('wind_energy_crisis', 'actuator_sensor_fault', 'mission_geofence_rtl');
  }

  const clampNum = (v: unknown, fallback: number, lo: number, hi: number): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(lo, Math.min(hi, n));
  };

  return {
    airframes,
    scenarios,
    thresholds: {
      minPassScore: Math.round(clampNum(raw?.minPassScore, 85, 50, 100)),
      minPassRatePct: Math.round(clampNum(raw?.minPassRatePct, 100, 50, 100)),
      requireZeroCrcErrors: raw?.requireZeroCrcErrors !== false,
      requireZeroGeofenceBreaches: raw?.requireZeroGeofenceBreaches !== false,
      includeMonteCarlo: Boolean(raw?.includeMonteCarlo),
      monteCarloRuns: Math.round(clampNum(raw?.monteCarloRuns, 8, 6, 20)),
    },
  };
}

export function escapeXml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function evaluateCiGateRules(
  matrix: CiGateCellResult[],
  thresholds: CiGateThresholds,
  monteCarloSummary?: CiGateMonteCarloSummary
): CiGateRuleEvaluation[] {
  const total = matrix.length;
  const passedCount = matrix.filter((c) => c.passedGate).length;
  const passRatePct = total > 0 ? Math.round((passedCount / total) * 1000) / 10 : 0;
  const minScore = total > 0 ? Math.min(...matrix.map((c) => c.finalScore)) : 0;
  const minCrc = total > 0 ? Math.min(...matrix.map((c) => c.crcIntegrityPct)) : 0;
  const totalBreaches = matrix.filter((c) => c.geofenceBreached || c.noFlyZoneBreached).length;

  const rules: CiGateRuleEvaluation[] = [
    {
      id: 'MATRIX_PASS_RATE',
      label: L(`Matrix pass rate >= ${thresholds.minPassRatePct}%`, `Matris Geçiş Oranı >= %${thresholds.minPassRatePct}`),
      passed: total > 0 && passRatePct >= thresholds.minPassRatePct,
      detail: L(`${passedCount}/${total} cells passed (${passRatePct.toFixed(1)}%)`, `${passedCount}/${total} hücre geçti (%${passRatePct.toFixed(1)})`),
    },
    {
      id: 'MIN_SCORE_THRESHOLD',
      label: L(`Lowest verification score >= ${thresholds.minPassScore}/100`, `En Düşük Doğrulama Skoru >= ${thresholds.minPassScore}/100`),
      passed: total > 0 && minScore >= thresholds.minPassScore,
      detail: L(`Lowest score: ${minScore}/100`, `En düşük skor: ${minScore}/100`),
    },
    {
      id: 'MAVLINK_CRC_INTEGRITY',
      label: L('MAVLink v2 X.25 CRC integrity (100%)', 'MAVLink v2 X.25 CRC Bütünlüğü (%100)'),
      passed: !thresholds.requireZeroCrcErrors || minCrc >= 99.99,
      detail: L(`Lowest CRC integrity: ${minCrc.toFixed(1)}%`, `En düşük CRC bütünlüğü: %${minCrc.toFixed(1)}`),
    },
    {
      id: 'ZERO_GEOFENCE_NFZ_BREACH',
      label: L('Zero geofence / no-fly zone (NFZ) violations', 'Sıfır Geofence / Yasak Bölge (NFZ) İhlali'),
      passed: !thresholds.requireZeroGeofenceBreaches || totalBreaches === 0,
      detail:
        totalBreaches === 0
          ? L('0 violations across all airframes and scenarios', 'Tüm gövde ve senaryolarda 0 ihlal')
          : L(`Geofence/NFZ violation detected in ${totalBreaches} cells`, `${totalBreaches} hücrede geofence/NFZ ihlali tespit edildi`),
    },
  ];

  if (monteCarloSummary) {
    rules.push({
      id: 'MONTE_CARLO_P95_GATE',
      label: L(`Monte Carlo stress gate (${monteCarloSummary.runs} runs)`, `Monte Carlo Stres Kapısı (${monteCarloSummary.runs} koşu)`),
      passed: monteCarloSummary.passed,
      detail: L(`Pass ${monteCarloSummary.passRatePct.toFixed(0)}% · P05 battery ${monteCarloSummary.p05MinBatteryV.toFixed(2)} V · P95 motor ${monteCarloSummary.p95MotorSatPct.toFixed(1)}%`, `Geçiş %${monteCarloSummary.passRatePct.toFixed(0)} · P05 Batarya ${monteCarloSummary.p05MinBatteryV.toFixed(2)}V · P95 Motor %${monteCarloSummary.p95MotorSatPct.toFixed(1)}`),
    });
  }

  return rules;
}

export function buildJunitXml(report: {
  generatedAt: string;
  matrix: CiGateCellResult[];
  monteCarloSummary?: CiGateMonteCarloSummary;
  totalDurationMs: number;
}): string {
  const totalTests = report.matrix.length + (report.monteCarloSummary ? 1 : 0);
  const failedCells = report.matrix.filter((c) => !c.passedGate).length;
  const mcFail = report.monteCarloSummary && !report.monteCarloSummary.passed ? 1 : 0;
  const failures = failedCells + mcFail;
  const timeSec = (report.totalDurationMs / 1000).toFixed(3);

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="AeroVerify SITL CI/CD Gate" tests="${totalTests}" failures="${failures}" time="${timeSec}">`,
    `  <testsuite name="AeroVerify.MultiAirframeSITL" timestamp="${escapeXml(report.generatedAt)}" tests="${totalTests}" failures="${failures}" time="${timeSec}">`,
  ];

  for (const cell of report.matrix) {
    const className = `aeroverify.sitl.${cell.airframeType}`;
    const testName = `${cell.scenarioId} [${cell.airframeLabel}]`;
    const cellSec = (cell.computeTimeMs / 1000).toFixed(3);
    if (cell.passedGate) {
      lines.push(
        `    <testcase classname="${escapeXml(className)}" name="${escapeXml(testName)}" time="${cellSec}" />`
      );
    } else {
      const msg = cell.failureNote || `Verdict=${cell.finalVerdict} Score=${cell.finalScore}/100`;
      lines.push(
        `    <testcase classname="${escapeXml(className)}" name="${escapeXml(testName)}" time="${cellSec}">`
      );
      lines.push(
        `      <failure message="${escapeXml(msg)}">airframe=${escapeXml(cell.airframeType)} scenario=${escapeXml(cell.scenarioId)} verdict=${escapeXml(cell.finalVerdict)} score=${cell.finalScore} crc=${cell.crcIntegrityPct}% geofenceBreach=${cell.geofenceBreached} nfzBreach=${cell.noFlyZoneBreached}</failure>`
      );
      lines.push('    </testcase>');
    }
  }

  if (report.monteCarloSummary) {
    const mc = report.monteCarloSummary;
    const mcName = `monte_carlo_${mc.scenarioId}_${mc.runs}_runs [${mc.airframeType}]`;
    if (mc.passed) {
      lines.push(
        `    <testcase classname="aeroverify.sitl.montecarlo" name="${escapeXml(mcName)}" time="0.500" />`
      );
    } else {
      lines.push(
        `    <testcase classname="aeroverify.sitl.montecarlo" name="${escapeXml(mcName)}" time="0.500">`
      );
      lines.push(
        `      <failure message="Monte Carlo pass rate ${mc.passRatePct}% below gate threshold">P05=${mc.p05MinBatteryV}V P95Sat=${mc.p95MotorSatPct}%</failure>`
      );
      lines.push('    </testcase>');
    }
  }

  lines.push('  </testsuite>');
  lines.push('</testsuites>');
  return lines.join('\n') + '\n';
}

export function buildGithubActionsYaml(
  airframes: AirframeType[],
  scenarios: string[],
  thresholds: CiGateThresholds,
  projectDir = 'aeroverify'
): string {
  const dir = sanitizeProjectDir(projectDir);
  const afArg = airframes.join(',');
  const scArg = scenarios.join(',');
  const mcFlag = thresholds.includeMonteCarlo ? ` --monte-carlo ${thresholds.monteCarloRuns}` : '';
  const artifactPath = dir === '.' ? 'aeroverify-junit.xml' : `${dir}/aeroverify-junit.xml`;
  const lockPath = dir === '.' ? 'package-lock.json' : `${dir}/package-lock.json`;

  return [
    'name: AeroVerify SITL Release Gate',
    '',
    'on:',
    '  push:',
    '    branches: [ main, master ]',
    '  pull_request:',
    '    branches: [ main, master ]',
    '',
    'permissions:',
    '  contents: read',
    '',
    'jobs:',
    '  aeroverify-sitl-gate:',
    '    runs-on: ubuntu-latest',
    '    timeout-minutes: 15',
    '    defaults:',
    '      run:',
    `        working-directory: ${dir}`,
    '    steps:',
    '      - name: Checkout repository',
    '        uses: actions/checkout@v4',
    '',
    '      - name: Setup Node.js 22',
    '        uses: actions/setup-node@v4',
    '        with:',
    '          node-version: "22"',
    '          cache: npm',
    `          cache-dependency-path: ${lockPath}`,
    '',
    '      - name: Setup Python 3.11',
    '        uses: actions/setup-python@v5',
    '        with:',
    '          python-version: "3.11"',
    '',
    '      - name: Install dependencies',
    '        run: npm ci || npm install',
    '',
    '      - name: Build C++20 400Hz SITL kernel & run full test-suite (C++ / Python / MCP / UI)',
    '        run: npm run test:all',
    '',
    '      - name: Execute Multi-Airframe CI/CD Verification Gate (mcp/ci_gate_cli.ts)',
    `        run: npm run ci:gate -- --airframes "${afArg}" --scenarios "${scArg}" --min-score ${thresholds.minPassScore} --min-pass-rate ${thresholds.minPassRatePct}${mcFlag} --junit aeroverify-junit.xml`,
    '',
    '      - name: Upload JUnit Certification Artifact',
    '        if: always()',
    '        uses: actions/upload-artifact@v4',
    '        with:',
    '          name: aeroverify-sitl-junit',
    `          path: ${artifactPath}`,
    '',
  ].join('\n');
}

export interface CiGateExecutors {
  runVerify: (
    scenarioConfig: Record<string, unknown>,
    maxIterations?: number,
    targetScore?: number
  ) => Promise<Record<string, any>>;
  runMonteCarlo?: (options: {
    scenarioId: string;
    airframeType?: AirframeType;
    runs: number;
    useVerifiedConfig: boolean;
  }) => Promise<Record<string, any>>;
}

export async function runCiVerificationGate(
  rawOptions: CiGateRequestOptions | undefined,
  executors: CiGateExecutors
): Promise<CiVerificationGateReport> {
  const wallStart = Date.now();
  const { airframes, scenarios, thresholds } = sanitizeCiGateOptions(rawOptions);

  const matrix: CiGateCellResult[] = [];
  for (const afId of airframes) {
    const profile = getAirframeProfile(afId);
    for (const scenarioId of scenarios) {
      const cellStart = Date.now();
      const rep = await executors.runVerify(
        {
          scenarioId,
          airframeType: afId,
        },
        5,
        90
      );
      const cellElapsedMs = Date.now() - cellStart;
      const metrics = rep.bestRun?.metrics || {};
      const crcPct = Number(rep.mavlinkAudit?.integrityPct ?? 100);
      const geofenceBreached = Boolean(metrics.geofenceBreached);
      const noFlyZoneBreached = Boolean(metrics.noFlyZoneBreached);
      const finalScore = Number(rep.finalScore ?? 0);
      const converged = Boolean(rep.converged);

      const failureNotes: string[] = [];
      if (!converged) failureNotes.push(L(`Did not converge (${rep.finalVerdict})`, `Yakınsama başarısız (${rep.finalVerdict})`));
      if (finalScore < thresholds.minPassScore) {
        failureNotes.push(L(`Score ${finalScore} < threshold ${thresholds.minPassScore}`, `Skor ${finalScore} < eşik ${thresholds.minPassScore}`));
      }
      if (thresholds.requireZeroCrcErrors && crcPct < 99.99) {
        failureNotes.push(L(`CRC integrity ${crcPct.toFixed(1)}%`, `CRC bütünlüğü %${crcPct.toFixed(1)}`));
      }
      if (thresholds.requireZeroGeofenceBreaches && (geofenceBreached || noFlyZoneBreached)) {
        failureNotes.push(L('Geofence/NFZ violation detected', 'Geofence/NFZ ihlali tespit edildi'));
      }

      matrix.push({
        airframeType: afId,
        airframeLabel: profile.label,
        mavType: profile.mavType,
        scenarioId,
        scenarioName: String(rep.scenarioName || scenarioId),
        converged,
        initialVerdict: String(rep.initialVerdict || 'FAIL'),
        finalVerdict: String(rep.finalVerdict || 'FAIL'),
        finalScore,
        totalIterations: Number(rep.totalIterations ?? 1),
        crcIntegrityPct: crcPct,
        geofenceBreached,
        noFlyZoneBreached,
        minBatteryV: Number(metrics.minBatteryV ?? 0),
        maxMotorSaturationPct: Number(metrics.maxMotorSaturationPct ?? 0),
        computeTimeMs: cellElapsedMs,
        passedGate: failureNotes.length === 0,
        failureNote: failureNotes.length > 0 ? failureNotes.join('; ') : undefined,
      });
    }
  }

  let monteCarloSummary: CiGateMonteCarloSummary | undefined;
  if (thresholds.includeMonteCarlo && executors.runMonteCarlo) {
    const targetAf = airframes[0];
    const targetScenario = scenarios.includes('wind_energy_crisis')
      ? 'wind_energy_crisis'
      : scenarios[0];
    const mc = await executors.runMonteCarlo({
      scenarioId: targetScenario,
      airframeType: targetAf,
      runs: thresholds.monteCarloRuns,
      useVerifiedConfig: true,
    });
    const passRatePct = Number(mc.summary?.passRatePct ?? 0);
    const p05MinBatteryV = Number(mc.percentiles?.minBatteryV?.p05 ?? 0);
    const p95MotorSatPct = Number(mc.percentiles?.maxMotorSaturationPct?.p95 ?? 100);
    monteCarloSummary = {
      airframeType: targetAf,
      scenarioId: targetScenario,
      runs: Number(mc.runs ?? thresholds.monteCarloRuns),
      passRatePct,
      p05MinBatteryV,
      p95MotorSatPct,
      passed: passRatePct >= 80 && p05MinBatteryV >= 12.6,
    };
  }

  const totalDurationMs = Math.max(1, Date.now() - wallStart);
  const generatedAt = new Date().toISOString();
  const rules = evaluateCiGateRules(matrix, thresholds, monteCarloSummary);
  const allPassed = rules.every((r) => r.passed);
  const passedCells = matrix.filter((c) => c.passedGate).length;
  const failedCells = matrix.length - passedCells;
  const passRatePct = matrix.length > 0 ? Math.round((passedCells / matrix.length) * 1000) / 10 : 0;
  const avgScore =
    matrix.length > 0
      ? Math.round((matrix.reduce((acc, c) => acc + c.finalScore, 0) / matrix.length) * 10) / 10
      : 0;
  const minScore = matrix.length > 0 ? Math.min(...matrix.map((c) => c.finalScore)) : 0;
  const crcIntegrityPct =
    matrix.length > 0 ? Math.min(...matrix.map((c) => c.crcIntegrityPct)) : 100;
  const totalGeofenceBreaches = matrix.filter(
    (c) => c.geofenceBreached || c.noFlyZoneBreached
  ).length;

  const junitXml = buildJunitXml({
    generatedAt,
    matrix,
    monteCarloSummary,
    totalDurationMs,
  });
  const githubActionsYaml = buildGithubActionsYaml(airframes, scenarios, thresholds, sanitizeProjectDir(rawOptions?.projectDir));

  return {
    generatedAt,
    gateStatus: allPassed ? 'PASS' : 'FAIL',
    exitCode: allPassed ? 0 : 1,
    releaseBadge: allPassed ? 'RELEASE_READY' : 'BLOCKED',
    summary: {
      totalCells: matrix.length,
      passedCells,
      failedCells,
      passRatePct,
      avgScore,
      minScore,
      crcIntegrityPct,
      totalGeofenceBreaches,
      totalDurationMs,
      airframesTested: airframes,
      scenariosTested: scenarios,
    },
    thresholds,
    rules,
    matrix,
    monteCarloSummary,
    junitXml,
    githubActionsYaml,
  };
}
