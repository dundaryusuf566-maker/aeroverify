import {
  AIRFRAME_CATALOG,
  type AeroClosedLoopReport,
  type AirframeType,
} from './aeroVerify';
import { t } from './i18n';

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
  id?: string;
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
  return AIRFRAME_CATALOG.find((a) => a.id === af)?.label ?? af;
}

function px4BatteryActionCode(action: string): number {
  switch (action.toUpperCase()) {
    case 'LAND':
      return 3;
    case 'RTL':
    case 'ECO_RTL':
      return 2;
    case 'WARN':
      return 1;
    default:
      return 0;
  }
}

function px4AutostartMeta(af: AirframeType): { autostart: number; mavType: number; label: string } {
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

export function buildPx4ParamsFromReport(
  report: AeroClosedLoopReport,
  airframeOverride?: AirframeType
): string {
  const af: AirframeType = (airframeOverride ?? report.airframeType ?? 'quadcopter_x') as AirframeType;
  const meta = px4AutostartMeta(af);
  const pid = (report.bestRun?.pid ?? {}) as Record<string, unknown>;
  const mission = report.mission ?? report.bestRun?.mission;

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
  const fenceRadius = Math.max(10, Number(mission?.geofenceRadiusM ?? 50) || 50);
  const fenceAlt = Math.max(8, Number(mission?.geofenceMaxAltM ?? 30) || 30);

  const row = (name: string, value: string | number, typeCode: 6 | 9) =>
    `1\t1\t${name}\t${value}\t${typeCode}`;

  const lines: string[] = [
    '# Onboard parameters for Vehicle 1',
    `# AeroVerify Closed-Loop Verified PX4 Parameters — ${meta.label}`,
    `# Scenario: ${report.scenarioId} | Airframe: ${af} | Verdict: ${report.finalVerdict} | Score: ${report.finalScore}/100 | Iterations: ${report.totalIterations}`,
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

export function createSnapshotFromReport(
  report: AeroClosedLoopReport,
  airframeType: AirframeType,
  customLabel?: string
): FlightVersionSummary {
  const px4Params = buildPx4ParamsFromReport(report, airframeType);
  const afLabel = getAirframeLabel(airframeType);
  return {
    id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label: customLabel || `${afLabel} · ${report.scenarioId}`,
    scenarioId: report.scenarioId,
    airframeType,
    airframeLabel: afLabel,
    verdict: report.finalVerdict,
    score: report.finalScore,
    iterations: report.totalIterations,
    minBatteryV: report.bestRun.metrics.minBatteryV,
    endSocPct: report.bestRun.metrics.endSocPct ?? 0,
    maxMotorSaturationPct: report.bestRun.metrics.maxMotorSaturationPct,
    rollOvershootPct: report.bestRun.metrics.rollOvershootPct,
    settlingTimeS: report.bestRun.metrics.settlingTimeS,
    maxEkfDriftM: report.bestRun.metrics.maxEkfDriftM,
    maxAltitudeErrorM: report.bestRun.metrics.maxAltitudeErrorM,
    nfzBreaches: report.bestRun.metrics.noFlyZoneBreached ? 1 : 0,
    geofenceBreaches:
      report.bestRun.metrics.geofenceBreachCount ?? (report.bestRun.metrics.geofenceBreached ? 1 : 0),
    crcIntegrityPct: report.mavlinkAudit.integrityPct,
    ardupilotParams: report.ardupilotParams,
    px4Params,
  };
}

export function parseParamText(text: string): Map<string, ParsedParamEntry> {
  const map = new Map<string, ParsedParamEntry>();
  const lines = String(text || '').split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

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
      if (sameNumeric || a.value === b.value) {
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

  const rank = { CHANGED: 0, ADDED: 1, REMOVED: 2, UNCHANGED: 3 };
  return rows.sort((x, y) => rank[x.status] - rank[y.status] || x.name.localeCompare(y.name));
}

export function compareFlightSnapshots(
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
    { key: 'score', label: t('Verification score'), unit: '/100', lowerIsBetter: false, epsilon: 0.5 },
    { key: 'minBatteryV', label: t('Min battery voltage'), unit: 'V', lowerIsBetter: false, epsilon: 0.05 },
    { key: 'endSocPct', label: t('Remaining battery (SoC)'), unit: '%', lowerIsBetter: false, epsilon: 0.5 },
    { key: 'maxMotorSaturationPct', label: t('Max motor saturation'), unit: '%', lowerIsBetter: true, epsilon: 0.5 },
    { key: 'rollOvershootPct', label: t('Roll overshoot'), unit: '%', lowerIsBetter: true, epsilon: 0.5 },
    { key: 'maxEkfDriftM', label: t('Max EKF drift'), unit: 'm', lowerIsBetter: true, epsilon: 0.05 },
    { key: 'maxAltitudeErrorM', label: t('Max altitude error'), unit: 'm', lowerIsBetter: true, epsilon: 0.05 },
    { key: 'nfzBreaches', label: t('NFZ violations'), unit: '', lowerIsBetter: true, epsilon: 0.1 },
    { key: 'crcIntegrityPct', label: t('MAVLink CRC integrity'), unit: '%', lowerIsBetter: false, epsilon: 0.1 },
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
    t('{0} metrics improved, {1} regressed; {2} ArduPilot and {3} PX4 parameter differences found.', { 0: improvedCount, 1: regressedCount, 2: changedArdupilotCount, 3: changedPx4Count });

  const mdLines = [
    t('# AeroVerify version / flight diff report'),
    ``,
    t('- **Base (version A):** {0}, {1} · {2} ({3} {4}/100)', { 0: versionA.label, 1: versionA.airframeLabel, 2: versionA.scenarioId, 3: versionA.verdict, 4: versionA.score }),
    t('- **Candidate (version B):** {0}, {1} · {2} ({3} {4}/100)', { 0: versionB.label, 1: versionB.airframeLabel, 2: versionB.scenarioId, 3: versionB.verdict, 4: versionB.score }),
    t('- **Overall verdict:** **{0}**', { 0: overallStatus }),
    ``,
    t('## Physical KPI differences'),
    t('| Metric | Version A | Version B | Diff (Δ) | Status |'),
    `| :--- | :---: | :---: | :---: | :---: |`,
    ...metricDeltas.map(
      (m) =>
        `| ${m.label} | ${m.before}${m.unit} | ${m.after}${m.unit} | ${m.delta > 0 ? '+' : ''}${m.delta}${m.unit} | ${m.status} |`
    ),
    ``,
    t('## Changed PX4 parameters ({0})', { 0: changedPx4Count }),
    t('| Parameter | Version A | Version B | Status |'),
    `| :--- | :---: | :---: | :---: |`,
    ...px4ParamDiffs
      .filter((p) => p.status !== 'UNCHANGED')
      .map((p) => `| \`${p.name}\` | ${p.before ?? '—'} | ${p.after ?? '—'} | ${p.status} |`),
  ];

  return {
    engine: 'aeroverify-version-diff-client-v1.6',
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
