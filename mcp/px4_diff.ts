import {
  AIRFRAME_PROFILES,
  normalizeAirframeType,
  type AirframeType,
} from './ci_gate.ts';
import { L } from './i18n.ts';

export type ParamFormatKind = 'ardupilot' | 'px4';

export interface Px4ExportInput {
  pid: Record<string, unknown>;
  scenarioId: string;
  airframeType?: string;
  verdict?: string;
  score?: number;
  iterations?: number;
  geofenceRadiusM?: number;
  geofenceMaxAltM?: number;
  sysId?: number;
}

export interface ParsedParamEntry {
  name: string;
  value: string;
  numericValue: number | null;
  typeCode?: number;
}

export interface ParamDiffRow {
  name: string;
  status: 'ADDED' | 'REMOVED' | 'CHANGED' | 'UNCHANGED';
  before: string | null;
  after: string | null;
  numericDelta: number | null;
}

export interface MetricDeltaRow {
  key: string;
  label: string;
  unit: string;
  before: number;
  after: number;
  delta: number;
  lowerIsBetter: boolean;
  status: 'IMPROVED' | 'REGRESSED' | 'UNCHANGED';
}

export interface FlightVersionSummary {
  label: string;
  scenarioId: string;
  airframeType: AirframeType;
  airframeLabel: string;
  verdict: string;
  score: number;
  iterations: number;
  minBatteryV: number;
  endSocPct: number;
  maxMotorSaturationPct: number;
  rollOvershootPct: number;
  settlingTimeS: number;
  maxEkfDriftM: number;
  maxAltitudeErrorM: number;
  nfzBreaches: number;
  geofenceBreaches: number;
  crcIntegrityPct: number;
  ardupilotParams: string;
  px4Params: string;
}

export interface FlightVersionDiffReport {
  engine: string;
  comparedAt: string;
  overallStatus: 'IMPROVED' | 'EQUIVALENT' | 'REGRESSED';
  summary: string;
  versionA: FlightVersionSummary;
  versionB: FlightVersionSummary;
  metricDeltas: MetricDeltaRow[];
  ardupilotParamDiffs: ParamDiffRow[];
  px4ParamDiffs: ParamDiffRow[];
  changedArdupilotCount: number;
  changedPx4Count: number;
  markdownReport: string;
}

function getAirframeLabel(af: AirframeType): string {
  return AIRFRAME_PROFILES.find((p) => p.id === af)?.label ?? af;
}

function px4BatteryActionCode(action: string): number {
  switch (action.toUpperCase()) {
    case 'LAND':
      return 3; // Land mode
    case 'RTL':
    case 'ECO_RTL':
      return 2; // Return mode
    case 'WARN':
      return 1; // Warning
    default:
      return 0; // None
  }
}

function px4AutostartAndType(af: AirframeType): { autostart: number; mavType: number; label: string } {
  switch (af) {
    case 'hexacopter_heavy':
      return { autostart: 6001, mavType: 13, label: 'PX4 Generic Hexarotor X (MAV_TYPE=13)' };
    case 'fixed_wing':
      return { autostart: 2100, mavType: 1, label: 'PX4 Standard Plane Fixed-Wing (MAV_TYPE=1)' };
    case 'vtol_quadplane':
      return { autostart: 13000, mavType: 22, label: 'PX4 Standard VTOL QuadPlane (MAV_TYPE=22)' };
    default:
      return { autostart: 4001, mavType: 2, label: 'PX4 Generic Quadcopter X (MAV_TYPE=2)' };
  }
}

/**
 * Generates authentic QGroundControl-compatible PX4 `.params` file (5-column TSV):
 * Vehicle-Id\tComponent-Id\tName\tValue\tType (6=INT32, 9=FLOAT32)
 */
export function formatPx4Params(input: Px4ExportInput): string {
  const af = normalizeAirframeType(input.airframeType);
  const meta = px4AutostartAndType(af);
  const pid = input.pid ?? {};
  const sysId = Math.max(1, Math.min(250, Math.round(Number(input.sysId ?? 1) || 1)));
  const compId = 1;

  const num = (k: string, def: number): number => {
    const v = Number(pid[k]);
    return Number.isFinite(v) ? v : def;
  };
  const str = (k: string, def: string): string => (typeof pid[k] === 'string' ? (pid[k] as string) : def);
  const bool = (k: string, def: boolean): boolean => (typeof pid[k] === 'boolean' ? (pid[k] as boolean) : def);

  const rollP = num('rollP', 5.2);
  const pitchP = num('pitchP', 5.2);
  const yawP = num('yawP', 2.8);
  const rateP = num('rateP', 0.18);
  const rateI = num('rateI', 0.08);
  const rateD = num('rateD', 0.012);
  const altP = num('altP', 1.4);
  const velZP = num('velZP', 2.6);
  const velZI = num('velZI', 0.45);
  const posP = num('posP', 0.95);
  const velXyP = num('velXyP', 2.2);
  const maxTiltDeg = num('maxTiltDeg', 24.0);
  const cruiseSpeedMps = num('maxCruiseSpeedMps', num('maxHorizSpeedMps', 6.5));
  const battFailV = num('batteryFailsafeV', 13.4);
  const battLowThr = Number(Math.max(0.12, Math.min(0.45, (battFailV - 12.0) / 4.8)).toFixed(3));
  const battCritThr = Number(Math.max(0.08, battLowThr - 0.06).toFixed(3));
  const battAct = px4BatteryActionCode(str('batteryFailsafeAction', 'NONE'));
  const optFlow = bool('opticalFlowEnabled', false);
  const rangefinder = bool('rangefinderEnabled', false);
  const ekfGate = num('ekfInnovationGate', 3.5);
  const compassAct = str('compassFailsafeAction', 'NONE').toUpperCase();
  const geofenceAct = str('geofenceAction', 'NONE').toUpperCase();
  const fenceEnabled = geofenceAct === 'CLAMP_RTL' || geofenceAct === 'AVOID_AND_CLAMP';
  const oaEnabled = geofenceAct === 'AVOID_AND_CLAMP';
  const fenceRadius = Math.max(10, Number(input.geofenceRadiusM ?? 50) || 50);
  const fenceAlt = Math.max(8, Number(input.geofenceMaxAltM ?? 30) || 30);

  const row = (name: string, value: string | number, typeCode: 6 | 9) =>
    `${sysId}\t${compId}\t${name}\t${value}\t${typeCode}`;

  const lines: string[] = [
    '# Onboard parameters for Vehicle 1',
    `# AeroVerify Closed-Loop Verified PX4 Parameters — ${meta.label}`,
    `# Scenario: ${input.scenarioId} | Airframe: ${af} | Verdict: ${input.verdict ?? 'VERIFIED'} | Score: ${input.score ?? 100}/100 | Iterations: ${input.iterations ?? 1}`,
    '# Vehicle-Id\tComponent-Id\tName\tValue\tType',
    row('SYS_AUTOSTART', meta.autostart, 6),
    row('MAV_TYPE', meta.mavType, 6),
  ];

  if (af === 'fixed_wing') {
    lines.push(
      row('FW_AIRSPD_TRIM', '22.0000', 9),
      row('FW_AIRSPD_MIN', '10.0000', 9),
      row('FW_R_LIM', '50.0000', 9),
      row('FW_T_CLMB_MAX', '5.0000', 9),
      row('FW_T_SINK_MAX', '5.0000', 9),
      row('NAV_LOITER_RAD', '80.0000', 9),
      row('NAV_ACC_RAD', '50.0000', 9)
    );
  } else if (af === 'vtol_quadplane') {
    lines.push(
      row('VT_TYPE', 2, 6),
      row('VT_TRANS_MIN_TM', '5.0000', 9),
      row('VT_ARSP_TRANS', '13.5000', 9),
      row('FW_AIRSPD_TRIM', '13.5000', 9)
    );
  } else if (af === 'hexacopter_heavy') {
    lines.push(row('CA_ROTOR_COUNT', 6, 6));
  } else {
    lines.push(row('CA_ROTOR_COUNT', 4, 6));
  }

  lines.push(
    row('MC_ROLL_P', rollP.toFixed(4), 9),
    row('MC_PITCH_P', pitchP.toFixed(4), 9),
    row('MC_YAW_P', yawP.toFixed(4), 9),
    row('MC_ROLLRATE_P', rateP.toFixed(4), 9),
    row('MC_ROLLRATE_I', rateI.toFixed(4), 9),
    row('MC_ROLLRATE_D', rateD.toFixed(5), 9),
    row('MC_PITCHRATE_P', rateP.toFixed(4), 9),
    row('MC_PITCHRATE_I', rateI.toFixed(4), 9),
    row('MC_PITCHRATE_D', rateD.toFixed(5), 9),
    row('MPC_Z_P', altP.toFixed(4), 9),
    row('MPC_Z_VEL_P_ACC', velZP.toFixed(4), 9),
    row('MPC_Z_VEL_I_ACC', velZI.toFixed(4), 9),
    row('MPC_XY_P', posP.toFixed(4), 9),
    row('MPC_XY_VEL_P_ACC', velXyP.toFixed(4), 9),
    row('MPC_TILTMAX_AIR', maxTiltDeg.toFixed(2), 9),
    row('MPC_XY_CRUISE', cruiseSpeedMps.toFixed(2), 9),
    row('BAT1_LOW_THR', battLowThr.toFixed(3), 9),
    row('BAT1_CRIT_THR', battCritThr.toFixed(3), 9),
    row('COM_LOW_BAT_ACT', battAct, 6),
    row('EKF2_OF_CTRL', optFlow ? 1 : 0, 6),
    row('EKF2_HGT_REF', rangefinder ? 2 : 0, 6),
    row('EKF2_VEL_GATE', ekfGate.toFixed(2), 9),
    row('EKF2_MAG_TYPE', compassAct === 'GSF_YAW_RESET' ? 0 : 1, 6),
    row('GF_ACTION', fenceEnabled ? 2 : 0, 6),
    row('GF_MAX_HOR_DIST', fenceRadius.toFixed(1), 9),
    row('GF_MAX_VER_DIST', fenceAlt.toFixed(1), 9),
    row('CP_DIST', oaEnabled ? '4.00' : '-1.00', 9)
  );

  return lines.join('\n') + '\n';
}

/**
 * Parses either ArduPilot `.param` (NAME,VALUE) or PX4 `.params` (VID\tCID\tNAME\tVALUE\tTYPE)
 * into a deterministic map of parameters.
 */
export function parseParamText(text: string): Map<string, ParsedParamEntry> {
  const map = new Map<string, ParsedParamEntry>();
  const lines = String(text || '').split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    // PX4 QGC 5-column TSV
    if (line.includes('\t')) {
      const cols = line.split('\t').map((c) => c.trim());
      if (cols.length >= 4 && cols[2]) {
        const name = cols[2];
        const value = cols[3];
        const numVal = Number(value);
        const typeCode = cols[4] ? Number(cols[4]) : undefined;
        map.set(name, {
          name,
          value,
          numericValue: Number.isFinite(numVal) ? numVal : null,
          typeCode: Number.isFinite(typeCode) ? typeCode : undefined,
        });
        continue;
      }
    }

    // ArduPilot CSV or whitespace pair
    const commaIdx = line.indexOf(',');
    if (commaIdx > 0) {
      const name = line.slice(0, commaIdx).trim();
      const value = line.slice(commaIdx + 1).trim();
      const numVal = Number(value);
      if (name) {
        map.set(name, {
          name,
          value,
          numericValue: Number.isFinite(numVal) ? numVal : null,
        });
      }
    }
  }

  return map;
}

export function diffParamTexts(beforeText: string, afterText: string): ParamDiffRow[] {
  const beforeMap = parseParamText(beforeText);
  const afterMap = parseParamText(afterText);
  const keys = Array.from(new Set([...beforeMap.keys(), ...afterMap.keys()])).sort();
  const rows: ParamDiffRow[] = [];

  for (const name of keys) {
    const a = beforeMap.get(name);
    const b = afterMap.get(name);
    if (!a && b) {
      rows.push({ name, status: 'ADDED', before: null, after: b.value, numericDelta: null });
    } else if (a && !b) {
      rows.push({ name, status: 'REMOVED', before: a.value, after: null, numericDelta: null });
    } else if (a && b) {
      const sameNumeric =
        a.numericValue !== null &&
        b.numericValue !== null &&
        Math.abs(a.numericValue - b.numericValue) < 1e-6;
      const sameRaw = a.value === b.value;
      if (sameNumeric || sameRaw) {
        rows.push({ name, status: 'UNCHANGED', before: a.value, after: b.value, numericDelta: 0 });
      } else {
        const delta =
          a.numericValue !== null && b.numericValue !== null
            ? Number((b.numericValue - a.numericValue).toFixed(5))
            : null;
        rows.push({ name, status: 'CHANGED', before: a.value, after: b.value, numericDelta: delta });
      }
    }
  }

  // Sort changed/added/removed first for immediate engineering scanability
  const rank = { CHANGED: 0, ADDED: 1, REMOVED: 2, UNCHANGED: 3 };
  return rows.sort((x, y) => rank[x.status] - rank[y.status] || x.name.localeCompare(y.name));
}

export function compareFlightVersionSummaries(
  versionA: FlightVersionSummary,
  versionB: FlightVersionSummary
): FlightVersionDiffReport {
  const metricDefs: Array<{
    key: keyof FlightVersionSummary;
    label: string;
    unit: string;
    lowerIsBetter: boolean;
    epsilon: number;
  }> = [
    { key: 'score', label: L('Verification score', 'Doğrulama Skoru'), unit: '/100', lowerIsBetter: false, epsilon: 0.5 },
    { key: 'minBatteryV', label: L('Min battery voltage', 'Min Batarya Voltajı'), unit: 'V', lowerIsBetter: false, epsilon: 0.05 },
    { key: 'endSocPct', label: L('Remaining battery (SoC)', 'Kalan Batarya (SoC)'), unit: '%', lowerIsBetter: false, epsilon: 0.5 },
    { key: 'maxMotorSaturationPct', label: L('Max motor saturation', 'Maks Motor Doyumu'), unit: '%', lowerIsBetter: true, epsilon: 0.5 },
    { key: 'rollOvershootPct', label: L('Roll overshoot', 'Roll Aşımı (Overshoot)'), unit: '%', lowerIsBetter: true, epsilon: 0.5 },
    { key: 'maxEkfDriftM', label: L('Max EKF drift', 'Maks EKF Sapması'), unit: 'm', lowerIsBetter: true, epsilon: 0.05 },
    { key: 'maxAltitudeErrorM', label: L('Max altitude error', 'Maks İrtifa Hatası'), unit: 'm', lowerIsBetter: true, epsilon: 0.05 },
    { key: 'nfzBreaches', label: L('NFZ violations', 'NFZ İhlali'), unit: '', lowerIsBetter: true, epsilon: 0.1 },
    { key: 'crcIntegrityPct', label: L('MAVLink CRC integrity', 'MAVLink CRC Bütünlüğü'), unit: '%', lowerIsBetter: false, epsilon: 0.1 },
  ];

  const metricDeltas: MetricDeltaRow[] = metricDefs.map((def) => {
    const before = Number(versionA[def.key] ?? 0);
    const after = Number(versionB[def.key] ?? 0);
    const delta = Number((after - before).toFixed(3));
    let status: 'IMPROVED' | 'REGRESSED' | 'UNCHANGED' = 'UNCHANGED';
    if (Math.abs(delta) >= def.epsilon) {
      const better = def.lowerIsBetter ? delta < 0 : delta > 0;
      status = better ? 'IMPROVED' : 'REGRESSED';
    }
    return {
      key: String(def.key),
      label: def.label,
      unit: def.unit,
      before: Number(before.toFixed(2)),
      after: Number(after.toFixed(2)),
      delta,
      lowerIsBetter: def.lowerIsBetter,
      status,
    };
  });

  const ardupilotParamDiffs = diffParamTexts(versionA.ardupilotParams, versionB.ardupilotParams);
  const px4ParamDiffs = diffParamTexts(versionA.px4Params, versionB.px4Params);
  const changedArdupilotCount = ardupilotParamDiffs.filter((r) => r.status !== 'UNCHANGED').length;
  const changedPx4Count = px4ParamDiffs.filter((r) => r.status !== 'UNCHANGED').length;

  const improvedCount = metricDeltas.filter((m) => m.status === 'IMPROVED').length;
  const regressedCount = metricDeltas.filter((m) => m.status === 'REGRESSED').length;
  const scoreDelta = versionB.score - versionA.score;

  let overallStatus: 'IMPROVED' | 'EQUIVALENT' | 'REGRESSED' = 'EQUIVALENT';
  if (scoreDelta < -3 || versionB.nfzBreaches > versionA.nfzBreaches || (regressedCount > improvedCount && scoreDelta <= 0)) {
    overallStatus = 'REGRESSED';
  } else if (scoreDelta > 0 || improvedCount > regressedCount) {
    overallStatus = 'IMPROVED';
  }

  const summary =
    `${versionA.label} (${versionA.verdict} ${versionA.score}/100) vs ${versionB.label} (${versionB.verdict} ${versionB.score}/100): ` +
    L(`${improvedCount} metrics improved, ${regressedCount} regressed; ${changedArdupilotCount} ArduPilot and ${changedPx4Count} PX4 parameter differences found.`, `${improvedCount} metrik iyileşti, ${regressedCount} metrik geriledi; ArduPilot'ta ${changedArdupilotCount}, PX4'te ${changedPx4Count} parametre farkı saptandı.`);

  const mdLines = [
    L('# AeroVerify version / flight diff report', '# AeroVerify Sürüm / Uçuş Fark (Diff) Raporu'),
    ``,
    L(`- **Date:** ${new Date().toISOString()}`, `- **Tarih:** ${new Date().toISOString()}`),
    L(`- **Base (version A):** ${versionA.label}, ${versionA.airframeLabel} · ${versionA.scenarioId} (${versionA.verdict} ${versionA.score}/100)`, `- **Baz (Sürüm A):** ${versionA.label} — ${versionA.airframeLabel} · ${versionA.scenarioId} (${versionA.verdict} ${versionA.score}/100)`),
    L(`- **Candidate (version B):** ${versionB.label}, ${versionB.airframeLabel} · ${versionB.scenarioId} (${versionB.verdict} ${versionB.score}/100)`, `- **Aday (Sürüm B):** ${versionB.label} — ${versionB.airframeLabel} · ${versionB.scenarioId} (${versionB.verdict} ${versionB.score}/100)`),
    L(`- **Overall verdict:** **${overallStatus}**`, `- **Genel Karar:** **${overallStatus}**`),
    ``,
    L('## Physical KPI differences', '## Fiziksel KPI Farkları'),
    L('| Metric | Version A | Version B | Diff (Δ) | Status |', '| Metrik | Sürüm A | Sürüm B | Fark (Δ) | Durum |'),
    `| :--- | :---: | :---: | :---: | :---: |`,
    ...metricDeltas.map(
      (m) =>
        `| ${m.label} | ${m.before}${m.unit} | ${m.after}${m.unit} | ${m.delta > 0 ? '+' : ''}${m.delta}${m.unit} | ${m.status} |`
    ),
    ``,
    L(`## Changed PX4 parameters (${changedPx4Count})`, `## Değişen PX4 Parametreleri (${changedPx4Count})`),
    L('| Parameter | Version A | Version B | Status |', '| Parametre | Sürüm A | Sürüm B | Durum |'),
    `| :--- | :---: | :---: | :---: |`,
    ...px4ParamDiffs
      .filter((p) => p.status !== 'UNCHANGED')
      .map((p) => `| \`${p.name}\` | ${p.before ?? '—'} | ${p.after ?? '—'} | ${p.status} |`),
    ``,
    L(`## Changed ArduPilot parameters (${changedArdupilotCount})`, `## Değişen ArduPilot Parametreleri (${changedArdupilotCount})`),
    L('| Parameter | Version A | Version B | Status |', '| Parametre | Sürüm A | Sürüm B | Durum |'),
    `| :--- | :---: | :---: | :---: |`,
    ...ardupilotParamDiffs
      .filter((p) => p.status !== 'UNCHANGED')
      .map((p) => `| \`${p.name}\` | ${p.before ?? '—'} | ${p.after ?? '—'} | ${p.status} |`),
  ];

  return {
    engine: 'aeroverify-version-diff-v1.6',
    comparedAt: new Date().toISOString(),
    overallStatus,
    summary,
    versionA,
    versionB,
    metricDeltas,
    ardupilotParamDiffs,
    px4ParamDiffs,
    changedArdupilotCount,
    changedPx4Count,
    markdownReport: mdLines.join('\n') + '\n',
  };
}

export interface CompareVersionsRequest {
  scenarioId?: string;
  airframeA?: string;
  airframeB?: string;
  scenarioA?: string;
  scenarioB?: string;
  labelA?: string;
  labelB?: string;
  modeA?: 'baseline' | 'verified';
  modeB?: 'baseline' | 'verified';
}

export interface CompareVersionsDeps {
  runClosedLoopVerify: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
  formatArdupilotParams: (input: {
    pid: Record<string, unknown>;
    scenarioId: string;
    airframeType?: AirframeType;
    verdict?: string;
    score?: number;
    iterations?: number;
  }) => string;
}

function buildVersionSummaryFromClosedLoop(
  rep: Record<string, unknown>,
  label: string,
  airframeType: AirframeType,
  scenarioId: string,
  mode: 'baseline' | 'verified',
  formatArdupilotParams: CompareVersionsDeps['formatArdupilotParams']
): FlightVersionSummary {
  const bestRun = (rep.bestRun ?? {}) as Record<string, unknown>;
  const bestMetrics = (bestRun.metrics ?? {}) as Record<string, unknown>;
  const baseMetrics = (rep.baselineMetrics ?? bestMetrics) as Record<string, unknown>;
  const mavAudit = (rep.mavlinkAudit ?? {}) as Record<string, unknown>;
  const mission = (rep.mission ?? bestRun.mission ?? {}) as Record<string, unknown>;
  const iterationsArr = Array.isArray(rep.iterations) ? (rep.iterations as Array<Record<string, unknown>>) : [];
  const rawFirstPid = iterationsArr[0]?.appliedPid ?? iterationsArr[0]?.pid;
  const firstIterPid =
    rawFirstPid && typeof rawFirstPid === 'object'
      ? (rawFirstPid as Record<string, unknown>)
      : {};
  const bestPid = (bestRun.pid ?? {}) as Record<string, unknown>;

  const useBaseline = mode === 'baseline';
  const metrics = useBaseline ? baseMetrics : bestMetrics;
  const pid = useBaseline && Object.keys(firstIterPid).length > 0 ? firstIterPid : bestPid;
  const verdict = String(useBaseline ? rep.initialVerdict ?? 'FAIL' : rep.finalVerdict ?? 'PASS');
  const score = Number(useBaseline ? rep.initialScore ?? 0 : rep.finalScore ?? 100);
  const totalIterations = useBaseline ? 1 : Number(rep.totalIterations ?? 1);

  const ardupilotParams = useBaseline
    ? formatArdupilotParams({ pid, scenarioId, airframeType, verdict, score, iterations: 1 })
    : typeof rep.ardupilotParams === 'string' && rep.ardupilotParams.trim()
      ? rep.ardupilotParams
      : formatArdupilotParams({ pid, scenarioId, airframeType, verdict, score, iterations: totalIterations });

  const px4Params = formatPx4Params({
    pid,
    scenarioId,
    airframeType,
    verdict,
    score,
    iterations: totalIterations,
    geofenceRadiusM: Number(mission.geofenceRadiusM ?? 50) || 50,
    geofenceMaxAltM: Number(mission.geofenceMaxAltM ?? 30) || 30,
  });

  return {
    label,
    scenarioId,
    airframeType,
    airframeLabel: getAirframeLabel(airframeType),
    verdict,
    score,
    iterations: totalIterations,
    minBatteryV: Number(metrics.minBatteryV ?? 0),
    endSocPct: Number(metrics.endSocPct ?? 0),
    maxMotorSaturationPct: Number(metrics.maxMotorSaturationPct ?? 0),
    rollOvershootPct: Number(metrics.rollOvershootPct ?? 0),
    settlingTimeS: Number(metrics.settlingTimeS ?? 0),
    maxEkfDriftM: Number(metrics.maxEkfDriftM ?? 0),
    maxAltitudeErrorM: Number(metrics.maxAltitudeErrorM ?? 0),
    nfzBreaches: Number(metrics.nfzBreaches ?? (metrics.noFlyZoneBreached ? 1 : 0)),
    geofenceBreaches: Number(
      metrics.geofenceBreaches ?? metrics.geofenceBreachCount ?? (metrics.geofenceBreached ? 1 : 0)
    ),
    crcIntegrityPct: Number(mavAudit.integrityPct ?? 100),
    ardupilotParams,
    px4Params,
  };
}

export async function runCompareFlightVersions(
  rawInput: CompareVersionsRequest,
  deps: CompareVersionsDeps
): Promise<FlightVersionDiffReport> {
  const scenarioA = typeof rawInput.scenarioA === 'string' && rawInput.scenarioA.trim()
    ? rawInput.scenarioA.trim()
    : typeof rawInput.scenarioId === 'string' && rawInput.scenarioId.trim()
      ? rawInput.scenarioId.trim()
      : 'wind_energy_crisis';
  const scenarioB = typeof rawInput.scenarioB === 'string' && rawInput.scenarioB.trim()
    ? rawInput.scenarioB.trim()
    : scenarioA;

  const airframeA = normalizeAirframeType(rawInput.airframeA ?? 'quadcopter_x');
  const airframeB = normalizeAirframeType(rawInput.airframeB ?? 'vtol_quadplane');
  const modeA: 'baseline' | 'verified' = rawInput.modeA === 'baseline' ? 'baseline' : 'verified';
  const modeB: 'baseline' | 'verified' = rawInput.modeB === 'baseline' ? 'baseline' : 'verified';

  const labelA =
    typeof rawInput.labelA === 'string' && rawInput.labelA.trim()
      ? rawInput.labelA.trim().slice(0, 60)
      : `${getAirframeLabel(airframeA)} (${modeA === 'baseline' ? L('Baseline', 'Taban') : L('Verified', 'Doğrulanmış')})`;
  const labelB =
    typeof rawInput.labelB === 'string' && rawInput.labelB.trim()
      ? rawInput.labelB.trim().slice(0, 60)
      : `${getAirframeLabel(airframeB)} (${modeB === 'baseline' ? L('Baseline', 'Taban') : L('Verified', 'Doğrulanmış')})`;

  const sameRun = airframeA === airframeB && scenarioA === scenarioB;
  const repA = await deps.runClosedLoopVerify({
    scenario: { scenarioId: scenarioA, airframeType: airframeA },
    maxIterations: 5,
  });
  const repB = sameRun
    ? repA
    : await deps.runClosedLoopVerify({
        scenario: { scenarioId: scenarioB, airframeType: airframeB },
        maxIterations: 5,
      });

  const summaryA = buildVersionSummaryFromClosedLoop(
    repA,
    labelA,
    airframeA,
    scenarioA,
    modeA,
    deps.formatArdupilotParams
  );
  const summaryB = buildVersionSummaryFromClosedLoop(
    repB,
    labelB,
    airframeB,
    scenarioB,
    modeB,
    deps.formatArdupilotParams
  );

  return compareFlightVersionSummaries(summaryA, summaryB);
}
