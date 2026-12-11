export interface AeroScenarioDescriptor {
  id: string;
  name: string;
  category: 'PID' | 'WIND_ENERGY' | 'GPS_EKF' | 'ACTUATOR_SENSOR' | 'MISSION_GEOFENCE' | 'NOMINAL';
  difficulty: 'Düşük' | 'Orta' | 'Kritik';
  summary: string;
  faultSummary: string;
  passCriteria: string[];
}

export interface AeroWaypoint {
  northM: number;
  eastM: number;
  altM: number;
  holdS: number;
}

export interface AeroNoFlyZone {
  centerNorthM: number;
  centerEastM: number;
  radiusM: number;
}

export interface AeroMissionGeometry {
  geofenceRadiusM: number;
  geofenceMaxAltM: number;
  waypoints: AeroWaypoint[];
  noFlyZones: AeroNoFlyZone[];
}

export interface AeroTelemetrySample {
  t: number;
  n: number;
  e: number;
  alt: number;
  tn: number;
  te: number;
  talt: number;
  spd: number;
  roll: number;
  pitch: number;
  yaw: number;
  rcmd: number;
  pcmd: number;
  wind: number;
  battV: number;
  currA: number;
  soc: number;
  sat: number;
  m: [number, number, number, number];
  gps: number;
  sats: number;
  drift: number;
  ekfVar: number;
  mode: string;
}

export interface AeroMavlinkFrame {
  seq: number;
  sysid: number;
  compid: number;
  msgid: number;
  msgName: string;
  timestampMs: number;
  byteLength: number;
  crcHex: string;
  crcValid: boolean;
  hex: string;
  fields: Record<string, unknown>;
}

export interface AeroEvent {
  tS: number;
  severity: 'INFO' | 'WARN' | 'CRITICAL' | string;
  code: string;
  message: string;
}

export interface AeroMetrics {
  maxRollDeg?: number;
  maxPitchDeg?: number;
  rollOvershootPct: number;
  settlingTimeS: number;
  oscillationIndex: number;
  rmsAttitudeErrDeg?: number;
  minBatteryV: number;
  endSocPct?: number;
  peakCurrentA: number;
  maxMotorSaturationPct: number;
  maxAltitudeErrorM: number;
  minAltitudeM?: number;
  maxHorizontalErrorM?: number;
  finalGoalDistM?: number;
  maxEkfDriftM: number;
  maxEkfPosVariance: number;
  maxYawErrorDeg?: number;
  baroBiasPeakM?: number;
  motorFaultActive?: boolean;
  gpsDropoutDurationS?: number;
  crashed: boolean;
  brownout: boolean;
  rtlTriggered: boolean;
  gpsFailsafeTriggered: boolean;
  waypointsTotal?: number;
  waypointsReached?: number;
  geofenceBreached?: boolean;
  geofenceBreachCount?: number;
  maxGeofenceExcursionM?: number;
  noFlyZoneBreached?: boolean;
  minNoFlyClearanceM?: number;
  mavlinkFramesGenerated?: number;
  mavlinkCrcValidCount?: number;
  simSteps?: number;
  computeTimeMs: number;
}

export interface AeroParamDiff {
  param: string;
  before: unknown;
  after: unknown;
}

export interface AeroIteration {
  iteration: number;
  verdict: 'PASS' | 'WARN' | 'FAIL' | string;
  passed: boolean;
  score: number;
  rootCauses: string[];
  failureReasons: string[];
  hypothesis: string;
  paramDiffs: AeroParamDiff[];
  appliedPid: Record<string, unknown>;
  mavlinkAudit: {
    totalSampledFrames: number;
    crcVerifiedCount: number;
    integrityPct: number;
    gpsOutageFrames: number;
    highEkfVarianceFrames: number;
  };
  metrics: AeroMetrics;
}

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

export const AIRFRAME_CATALOG: AirframeProfile[] = [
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
    summary: '4 rotorlu X-konfigürasyonlu çevik referans çok rotorlu platform.',
  },
  {
    id: 'hexacopter_heavy',
    label: 'Hexacopter H6 Ağır Yük',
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
    summary: 'Tek motor arızasında %40 yedekli 6 rotorlu ağır sınıf gövde.',
  },
  {
    id: 'fixed_wing',
    label: 'Sabit Kanat İHA (Fixed-Wing)',
    shortLabel: 'Sabit Kanat',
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
    summary: 'Aerodinamik kanat taşımasıyla uzun menzilli düşük sürüklemeli İHA.',
  },
  {
    id: 'vtol_quadplane',
    label: 'QuadPlane VTOL Hibrit',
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
    summary: 'Dikey kalkış ve ileri uçuşta kanat taşımasını birleştiren hibrit VTOL.',
  },
];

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
  thresholds: {
    minPassScore: number;
    minPassRatePct: number;
    requireZeroCrcErrors: boolean;
    requireZeroGeofenceBreaches: boolean;
    includeMonteCarlo: boolean;
    monteCarloRuns: number;
  };
  rules: CiGateRuleEvaluation[];
  matrix: CiGateCellResult[];
  monteCarloSummary?: CiGateMonteCarloSummary;
  junitXml: string;
  githubActionsYaml: string;
}

export interface AeroClosedLoopReport {
  agent: string;
  scenarioId: string;
  scenarioName: string;
  airframeType?: AirframeType;
  airframe?: {
    id: string;
    label: string;
    mavType: number;
    rotorCount: number;
    massKg: number;
    wingLiftCapable: boolean;
    redundancyFactor: number;
  };
  converged: boolean;
  totalIterations: number;
  initialVerdict: string;
  initialScore: number;
  finalVerdict: string;
  finalScore: number;
  overallParamDiffs: AeroParamDiff[];
  iterations: AeroIteration[];
  mavlinkAudit: {
    totalSampledFrames: number;
    crcVerifiedCount: number;
    corruptedCount: number;
    integrityPct: number;
    messageHistogram: Record<string, number>;
    criticalStatusTexts: string[];
    gpsOutageFrames: number;
    highEkfVarianceFrames: number;
  };
  ardupilotParams: string;
  mission?: AeroMissionGeometry;
  qgcWaypoints?: string;
  baselineTelemetry: AeroTelemetrySample[];
  baselineMetrics: AeroMetrics;
  bestRun: {
    summary: {
      passed: boolean;
      verdict: string;
      score: number;
      failureReasons: string[];
      rootCauses: string[];
    };
    pid: Record<string, unknown>;
    mission?: AeroMissionGeometry;
    metrics: AeroMetrics;
    events: AeroEvent[];
    telemetry: AeroTelemetrySample[];
    mavlinkFrames: AeroMavlinkFrame[];
  };
}

export interface AeroMcpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface AeroMcpAuditEntry {
  id: string;
  timestamp: string;
  method: string;
  toolName?: string;
  durationMs: number;
  ok: boolean;
  summary: string;
}

export interface AeroStatusPayload {
  ok: boolean;
  protocolVersion: string;
  stack: {
    cpp20Kernel: { ready: boolean; engine: string; binary?: string };
    pythonAgent: { ready: boolean; engine: string; interpreter?: string | null };
    mcpControlPlane: { ready: boolean; toolsCount: number; transport: string };
  };
  /** Actionable setup hints when the kernel or Python agent is missing */
  hints?: string[];
  tools: AeroMcpTool[];
  recentAudit: AeroMcpAuditEntry[];
}

export interface FaultOverrides {
  airframeType?: AirframeType;
  windNorthMps: number;
  gustNorthMps: number;
  initialSocPct: number;
  gpsDropoutDurationS: number;
  stepRollDeg: number;
  maxIterations: number;
  motorEfficiencyPct?: number;
  baroDriftMps?: number;
  compassBiasDeg?: number;
  windShearMpsPer10m?: number;
}

export interface MonteCarloRunSample {
  runIndex: number;
  seed: number;
  passed: boolean;
  verdict: string;
  score: number;
  windNorthMps: number;
  initialSoc: number;
  payloadMassKg: number;
  motorEfficiency: number;
  minBatteryV: number;
  maxMotorSaturationPct: number;
  maxEkfDriftM: number;
  rollOvershootPct: number;
  maxAltitudeErrorM: number;
  maxYawErrorDeg: number;
  crashed: boolean;
}

export interface MonteCarloReport {
  engine: string;
  scenarioId: string;
  totalRuns: number;
  passedRuns: number;
  failedRuns: number;
  crashedRuns: number;
  passRatePct: number;
  avgScore: number;
  durationMs: number;
  envelope: {
    p05MinBatteryV: number;
    p50MinBatteryV: number;
    p95MotorSatPct: number;
    p95EkfDriftM: number;
    p95RollOvershootPct: number;
    p95AltErrorM: number;
    p95YawErrorDeg: number;
  };
  worstRun: MonteCarloRunSample;
  runs: MonteCarloRunSample[];
}

export interface TlogDiagnosisReport {
  totalBytes: number;
  totalFrames: number;
  crcValidFrames: number;
  crcCorruptedFrames: number;
  crcIntegrityPct: number;
  durationS: number;
  messageHistogram: Record<string, number>;
  telemetrySummary: {
    minBatteryV: number | null;
    peakCurrentA: number | null;
    minSocPct: number | null;
    maxRollDeg: number;
    maxPitchDeg: number;
    maxEkfPosVar: number;
    gpsOutageFrames: number;
  };
  criticalAlerts: string[];
  detectedAnomalies: string[];
  recommendedScenarioId: string;
  replayScenarioPayload: Record<string, unknown>;
}

export interface BidirectionalCommandFrame {
  seq: number;
  sysid: number;
  compid: number;
  msgid: number;
  msgName: string;
  byteLength: number;
  crcHex: string;
  crcValid: boolean;
  hex: string;
  fields: Record<string, unknown>;
}

export interface BidirectionalCommandResult {
  action: 'PARAM_SET' | 'COMMAND_LONG' | 'MISSION_ITEM_INT';
  accepted: boolean;
  statusText: string;
  txFrame: BidirectionalCommandFrame;
  rxFrame: BidirectionalCommandFrame;
  appliedParam?: { paramId: string; previousValue: number | null; newValue: number };
}

export interface UdpBridgeResult {
  host: string;
  port: number;
  packetsSent: number;
  bytesSent: number;
  durationMs: number;
  loopbackVerified: boolean;
  loopbackReceivedPackets: number;
  sampleHeaderHex: string;
}

export type SitlBridgeProfile = 'px4' | 'ardupilot' | 'ardupilot_tcp' | 'loopback_sim';

export interface LiveSitlFrameEntry {
  direction: 'RX' | 'TX';
  timestampIso: string;
  msgid: number;
  msgName: string;
  seq: number;
  sysid: number;
  crcValid: boolean;
  hex: string;
  fields: Record<string, unknown>;
}

export interface LiveSitlTelemetrySnapshot {
  rollDeg: number;
  pitchDeg: number;
  yawDeg: number;
  batteryV: number | null;
  currentA: number | null;
  socPct: number | null;
  gpsFix: number;
  satellites: number;
  altM: number;
  ekfPosVar: number;
  flightMode: string;
}

export interface ExternalSitlBridgeStatus {
  connected: boolean;
  profile: SitlBridgeProfile | null;
  host: string;
  listenPort: number;
  targetPort: number;
  simulatedPeerActive: boolean;
  autopilotDetected: 'PX4' | 'ARDUPILOT' | 'UNKNOWN';
  vehicleSysId: number | null;
  vehicleCompId: number | null;
  startedAtIso: string | null;
  lastRxIso: string | null;
  packetsRx: number;
  packetsTx: number;
  crcErrors: number;
  messageCounts: Record<string, number>;
  liveTelemetry: LiveSitlTelemetrySnapshot;
  paramsCache: Record<string, number>;
  recentFrames: LiveSitlFrameEntry[];
}

export interface ExternalSitlCommandReply {
  sent: boolean;
  ackReceived: boolean;
  rttMs: number;
  statusText: string;
  txFrame: BidirectionalCommandFrame;
  rxFrame: LiveSitlFrameEntry | null;
}

export interface FlightLogSparklinePoint {
  t: number;
  battV: number;
  rollDeg: number;
  vibMps2: number;
  ekfVar: number;
}

export interface FlightLogAnalysisReport {
  format: 'ARDUPILOT_DATAFLASH' | 'PX4_ULOG' | 'MAVLINK_TLOG';
  formatLabel: string;
  autopilotDetected: 'ArduPilot' | 'PX4' | 'MAVLink GCS';
  filename?: string;
  totalBytes: number;
  totalRecords: number;
  durationS: number;
  firmwareInfo: string;
  messageHistogram: Record<string, number>;
  telemetrySummary: {
    minBatteryV: number | null;
    peakCurrentA: number | null;
    maxRollDeg: number;
    maxPitchDeg: number;
    maxVibrationMps2: number;
    totalAccelClips: number;
    maxEkfPosVar: number;
    gpsOutageCount: number;
    maxMotorSpreadPct: number;
  };
  criticalMessages: string[];
  detectedAnomalies: string[];
  recommendedScenarioId: string;
  replayScenarioPayload: Record<string, unknown>;
  sparklineSamples: FlightLogSparklinePoint[];
}

export const DEFAULT_FAULT_OVERRIDES: Record<string, FaultOverrides> = {
  wind_energy_crisis: {
    windNorthMps: -9.5,
    gustNorthMps: -6.5,
    initialSocPct: 60,
    gpsDropoutDurationS: 0,
    stepRollDeg: 0,
    maxIterations: 5,
    motorEfficiencyPct: 100,
    baroDriftMps: 0,
    compassBiasDeg: 0,
    windShearMpsPer10m: 0,
  },
  pid_oscillation_step: {
    windNorthMps: 1.5,
    gustNorthMps: 0,
    initialSocPct: 88,
    gpsDropoutDurationS: 0,
    stepRollDeg: 16,
    maxIterations: 5,
    motorEfficiencyPct: 100,
    baroDriftMps: 0,
    compassBiasDeg: 0,
    windShearMpsPer10m: 0,
  },
  gps_denied_urban: {
    windNorthMps: -4.0,
    gustNorthMps: 0,
    initialSocPct: 80,
    gpsDropoutDurationS: 11,
    stepRollDeg: 0,
    maxIterations: 5,
    motorEfficiencyPct: 100,
    baroDriftMps: 0,
    compassBiasDeg: 0,
    windShearMpsPer10m: 0,
  },
  actuator_sensor_fault: {
    windNorthMps: -5.0,
    gustNorthMps: 0,
    initialSocPct: 78,
    gpsDropoutDurationS: 0,
    stepRollDeg: 0,
    maxIterations: 5,
    motorEfficiencyPct: 78,
    baroDriftMps: 0.34,
    compassBiasDeg: 28,
    windShearMpsPer10m: 1.6,
  },
  mission_geofence_rtl: {
    windNorthMps: -5.0,
    gustNorthMps: 0,
    initialSocPct: 74,
    gpsDropoutDurationS: 0,
    stepRollDeg: 0,
    maxIterations: 5,
    motorEfficiencyPct: 100,
    baroDriftMps: 0,
    compassBiasDeg: 0,
    windShearMpsPer10m: 0,
  },
  nominal_hover: {
    windNorthMps: -3.0,
    gustNorthMps: 0,
    initialSocPct: 86,
    gpsDropoutDurationS: 0,
    stepRollDeg: 0,
    maxIterations: 4,
    motorEfficiencyPct: 100,
    baroDriftMps: 0,
    compassBiasDeg: 0,
    windShearMpsPer10m: 0,
  },
};

export const MISSION_PLAN_PRESETS: Record<string, { label: string; plan: AeroMissionGeometry }> = {
  scan_nfz: {
    label: 'Tarama + NFZ Kaçınma',
    plan: {
      geofenceRadiusM: 46,
      geofenceMaxAltM: 26,
      waypoints: [
        { northM: 28, eastM: 0, altM: 20, holdS: 0.15 },
        { northM: 28, eastM: 28, altM: 22, holdS: 0.15 },
        { northM: 2, eastM: 26, altM: 20, holdS: 0.15 },
        { northM: 0, eastM: 0, altM: 18, holdS: 0.0 },
      ],
      noFlyZones: [{ centerNorthM: 28, centerEastM: 14, radiusM: 7.5 }],
    },
  },
  square_patrol: {
    label: 'Kare Çevre Devriyesi',
    plan: {
      geofenceRadiusM: 48,
      geofenceMaxAltM: 28,
      waypoints: [
        { northM: 22, eastM: -18, altM: 20, holdS: 0.1 },
        { northM: 22, eastM: 18, altM: 21, holdS: 0.1 },
        { northM: -14, eastM: 18, altM: 20, holdS: 0.1 },
        { northM: 0, eastM: 0, altM: 18, holdS: 0.0 },
      ],
      noFlyZones: [{ centerNorthM: 22, centerEastM: 0, radiusM: 6.5 }],
    },
  },
};

export function projectMissionNedToSvg(
  northM: number,
  eastM: number,
  extentM: number,
  width: number,
  height: number,
  pad = 26
): { x: number; y: number } {
  const usable = Math.max(10, Math.min(width, height) - pad * 2);
  const cx = width * 0.5;
  const cy = height * 0.5;
  const scale = usable / Math.max(20, extentM * 2);
  return {
    x: cx + eastM * scale,
    y: cy - northM * scale,
  };
}

export function unprojectMissionSvgToNed(
  svgX: number,
  svgY: number,
  extentM: number,
  width: number,
  height: number,
  pad = 26
): { northM: number; eastM: number } {
  const usable = Math.max(10, Math.min(width, height) - pad * 2);
  const cx = width * 0.5;
  const cy = height * 0.5;
  const scale = usable / Math.max(20, extentM * 2);
  const eastM = Math.round(((svgX - cx) / scale) * 2) / 2;
  const northM = Math.round(((cy - svgY) / scale) * 2) / 2;
  return {
    northM: Math.max(-extentM, Math.min(extentM, northM)),
    eastM: Math.max(-extentM, Math.min(extentM, eastM)),
  };
}

export function buildClientQgcWpl110(
  waypoints: AeroWaypoint[],
  homeLatDeg = 41.0082,
  homeLonDeg = 28.9784,
  homeAltM = 18.0
): string {
  const metersPerDegLat = 111111.0;
  const metersPerDegLon = 111111.0 * Math.cos((homeLatDeg * Math.PI) / 180.0);
  const lines: string[] = [
    'QGC WPL 110',
    `0\t1\t0\t16\t0.000000\t0.000000\t0.000000\t0.000000\t${homeLatDeg.toFixed(7)}\t${homeLonDeg.toFixed(7)}\t${homeAltM.toFixed(2)}\t1`,
  ];
  waypoints.slice(0, 12).forEach((wp, idx) => {
    const lat = homeLatDeg + wp.northM / metersPerDegLat;
    const lon = homeLonDeg + wp.eastM / metersPerDegLon;
    lines.push(
      `${idx + 1}\t0\t3\t16\t${wp.holdS.toFixed(2)}\t2.50\t0.00\t0.00\t${lat.toFixed(7)}\t${lon.toFixed(7)}\t${wp.altM.toFixed(2)}\t1`
    );
  });
  lines.push(`${Math.min(12, waypoints.length) + 1}\t0\t3\t20\t0.00\t0.00\t0.00\t0.00\t0.0000000\t0.0000000\t0.00\t1`);
  return lines.join('\n') + '\n';
}

export function buildSvgPolyline(
  points: Array<{ x: number; y: number }>,
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
  width: number,
  height: number,
  pad = 14
): string {
  if (points.length === 0) return '';
  const dx = Math.max(1e-6, xMax - xMin);
  const dy = Math.max(1e-6, yMax - yMin);
  const innerW = Math.max(1, width - pad * 2);
  const innerH = Math.max(1, height - pad * 2);

  return points
    .map((pt) => {
      const px = pad + ((pt.x - xMin) / dx) * innerW;
      const py = height - pad - ((pt.y - yMin) / dy) * innerH;
      return `${px.toFixed(1)},${py.toFixed(1)}`;
    })
    .join(' ');
}

export interface TrajectoryBounds {
  minE: number;
  maxE: number;
  minN: number;
  maxN: number;
}

export function computeTrajectoryBounds(
  baseline: AeroTelemetrySample[],
  converged: AeroTelemetrySample[]
): TrajectoryBounds {
  const all = [...baseline, ...converged];
  if (all.length === 0) {
    return { minE: -10, maxE: 10, minN: -10, maxN: 40 };
  }
  let minE = Infinity;
  let maxE = -Infinity;
  let minN = Infinity;
  let maxN = -Infinity;

  for (const s of all) {
    minE = Math.min(minE, s.e, s.te);
    maxE = Math.max(maxE, s.e, s.te);
    minN = Math.min(minN, s.n, s.tn);
    maxN = Math.max(maxN, s.n, s.tn);
  }

  const spanE = Math.max(8, maxE - minE);
  const spanN = Math.max(8, maxN - minN);
  const span = Math.max(spanE, spanN) * 1.18;
  const midE = (minE + maxE) * 0.5;
  const midN = (minN + maxN) * 0.5;

  return {
    minE: midE - span * 0.5,
    maxE: midE + span * 0.5,
    minN: midN - span * 0.5,
    maxN: midN + span * 0.5,
  };
}

export function formatEngineeringDelta(
  before: number,
  after: number,
  unit: string,
  decimals = 2,
  lowerIsBetter = true
): { text: string; improved: boolean; neutral: boolean } {
  const diff = after - before;
  if (Math.abs(diff) < Math.pow(10, -decimals) * 0.5) {
    return { text: `0${unit}`, improved: false, neutral: true };
  }
  const sign = diff > 0 ? '+' : '';
  const improved = lowerIsBetter ? diff < 0 : diff > 0;
  return {
    text: `${sign}${diff.toFixed(decimals)}${unit}`,
    improved,
    neutral: false,
  };
}

export function filterMavlinkFrames(
  frames: AeroMavlinkFrame[],
  msgFilter: string
): AeroMavlinkFrame[] {
  if (!msgFilter || msgFilter === 'ALL') return frames;
  return frames.filter((f) => f.msgName === msgFilter);
}

export function buildVerifyRequestPayload(
  scenarioId: string,
  overrides: FaultOverrides
): Record<string, unknown> {
  const scenario: Record<string, unknown> = {
    scenarioId,
    windNorthMps: overrides.windNorthMps,
    initialSoc: Math.max(0.15, Math.min(1.0, overrides.initialSocPct / 100)),
  };
  if (overrides.airframeType) {
    scenario.airframeType = overrides.airframeType;
  }
  if (overrides.gustNorthMps !== 0) {
    scenario.gustNorthMps = overrides.gustNorthMps;
    scenario.gustStartS = 4.0;
    scenario.gustDurationS = 10.0;
  }
  if (overrides.gpsDropoutDurationS > 0) {
    scenario.gpsDropoutStartS = 4.0;
    scenario.gpsDropoutDurationS = overrides.gpsDropoutDurationS;
  } else if (scenarioId === 'gps_denied_urban') {
    scenario.gpsDropoutDurationS = 0;
  }
  if (overrides.stepRollDeg !== 0) {
    scenario.stepRollDeg = overrides.stepRollDeg;
    scenario.stepStartS = 1.5;
    scenario.stepDurationS = 4.5;
  }
  const effPct = overrides.motorEfficiencyPct ?? 100;
  if (effPct < 99.5 || scenarioId === 'actuator_sensor_fault') {
    scenario.motorFaultIdx = 1;
    scenario.motorEfficiency = Number(Math.max(0.55, Math.min(1.0, effPct / 100)).toFixed(3));
    scenario.motorFaultStartS = 2.5;
  }
  if (typeof overrides.baroDriftMps === 'number' && Math.abs(overrides.baroDriftMps) > 0.005) {
    scenario.baroDriftMps = overrides.baroDriftMps;
    scenario.baroFaultStartS = 2.0;
  }
  if (typeof overrides.compassBiasDeg === 'number' && Math.abs(overrides.compassBiasDeg) > 0.5) {
    scenario.compassBiasDeg = overrides.compassBiasDeg;
  }
  if (typeof overrides.windShearMpsPer10m === 'number' && Math.abs(overrides.windShearMpsPer10m) > 0.05) {
    scenario.windShearMpsPer10m = overrides.windShearMpsPer10m;
  }
  return {
    scenario,
    maxIterations: overrides.maxIterations,
    targetScore: 90,
  };
}

export type PipelinePresetId =
  | 'full_release_chain'
  | 'log_to_release_chain'
  | 'rapid_tune_chain';

export type PipelineStepKind =
  | 'analyze_log'
  | 'closed_loop_verify'
  | 'monte_carlo_stress'
  | 'gnc_council'
  | 'ci_release_gate';

export interface PipelineStepResult {
  stepIndex: number;
  kind: PipelineStepKind;
  title: string;
  toolName: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  durationMs: number;
  inputSummary: string;
  outputSummary: string;
  handoffNote: string;
  metrics: Record<string, string | number | boolean>;
}

export interface AutonomousPipelineReport {
  engine: string;
  preset: PipelinePresetId;
  executedAt: string;
  airframeType: AirframeType;
  airframeLabel: string;
  initialScenarioId: string;
  resolvedScenarioId: string;
  overallStatus: 'PASS' | 'WARN' | 'FAIL';
  releaseSignoff: 'RELEASE_READY' | 'CONDITIONAL' | 'BLOCKED';
  totalSteps: number;
  passedSteps: number;
  totalDurationMs: number;
  steps: PipelineStepResult[];
  artifacts: {
    hasLogAnalysis: boolean;
    hasVerifiedReport: boolean;
    hasMonteCarlo: boolean;
    hasCiGate: boolean;
    ardupilotParams: string;
    junitXml?: string;
    githubActionsYaml?: string;
    certificateMarkdown: string;
  };
  verifiedReport?: AeroClosedLoopReport;
}

export type SwarmPresetId =
  | 'crossing_corridor'
  | 'v_formation_nfz'
  | 'perimeter_swarm';

export type SwarmDeconflictionStrategy =
  | 'hybrid_3d'
  | 'altitude_layering'
  | 'lateral_offset';

export interface SwarmTelemetrySample {
  t: number;
  n: number;
  e: number;
  alt: number;
  speedMps: number;
  yawDeg: number;
  battV: number;
  soc: number;
}

export interface SwarmWaypoint {
  northM: number;
  eastM: number;
  altM: number;
  holdS?: number;
}

export interface SwarmNoFlyZone {
  centerNorthM: number;
  centerEastM: number;
  radiusM: number;
}

export interface SwarmVehicleTrack {
  sysid: number;
  callsign: string;
  color: string;
  airframeType: AirframeType;
  airframeLabel: string;
  assignedLayerAltM: number;
  cruiseSpeedMps: number;
  startPos: { northM: number; eastM: number; altM: number };
  waypoints: SwarmWaypoint[];
  passed: boolean;
  score: number;
  minBatteryV: number;
  nfzBreaches: number;
  geofenceBreaches: number;
  crashed: boolean;
  crcIntegrityPct: number;
  framesEmitted: number;
  samples: SwarmTelemetrySample[];
}

export interface SwarmPairSeparation {
  pairId: string;
  vehicleA: string;
  vehicleB: string;
  sysidA: number;
  sysidB: number;
  minSeparation3DM: number;
  minHorizontalM: number;
  verticalAtClosestM: number;
  closestTimeS: number;
  breachSamples: number;
  passed: boolean;
  closestMidpoint: { northM: number; eastM: number; altM: number };
}

export interface SwarmConflictEvent {
  pairId: string;
  vehicleA: string;
  vehicleB: string;
  timeS: number;
  separation3DM: number;
  horizontalM: number;
  verticalM: number;
  midpointNorthM: number;
  midpointEastM: number;
  midpointAltM: number;
}

export interface SwarmPhaseResult {
  phase: 'baseline' | 'deconflicted';
  verdict: 'PASS' | 'WARN' | 'FAIL';
  score: number;
  minSeparation3DM: number;
  breachCount: number;
  conflictingPairsCount: number;
  totalNfzBreaches: number;
  totalGeofenceBreaches: number;
  fleetCrcIntegrityPct: number;
  minFleetBatteryV: number;
  durationS: number;
  vehicles: SwarmVehicleTrack[];
  pairs: SwarmPairSeparation[];
  conflicts: SwarmConflictEvent[];
}

export interface SwarmVerificationReport {
  engine: string;
  executedAt: string;
  preset: SwarmPresetId;
  presetLabel: string;
  strategy: SwarmDeconflictionStrategy;
  strategyLabel: string;
  vehicleCount: number;
  minSeparationM: number;
  geofenceRadiusM: number;
  geofenceMaxAltM: number;
  noFlyZones: SwarmNoFlyZone[];
  verdict: 'PASS' | 'WARN' | 'FAIL';
  score: number;
  durationMs: number;
  resolutionSummary: string;
  baseline: SwarmPhaseResult;
  deconflicted: SwarmPhaseResult;
}

export type NotchMode = 'auto_harmonic' | 'manual' | 'disabled';

export interface BodePoint {
  freqHz: number;
  rawMagDb: number;
  rawPhaseDeg: number;
  filteredMagDb: number;
  filteredPhaseDeg: number;
  notchMagDb: number;
}

export interface FftBinPoint {
  freqHz: number;
  rawDb: number;
  filteredDb: number;
  notchGainDb: number;
}

export interface DetectedSpectralPeak {
  rank: number;
  label: string;
  freqHz: number;
  rawDb: number;
  filteredDb: number;
  attenuationDb: number;
}

export interface StabilityMargins {
  gainCrossoverHz: number | null;
  phaseMarginDeg: number;
  phaseCrossoverHz: number | null;
  gainMarginDb: number;
  closedLoopBandwidthHz: number;
  sensitivityPeakDb: number;
  stable: boolean;
}

export interface NotchFilterConfig {
  mode: NotchMode;
  enabled: boolean;
  centerHz: number;
  bandwidthHz: number;
  harmonics: number;
  attenuationDb: number;
  gyroLpfHz: number;
  harmonicFrequenciesHz: number[];
}

export interface FrequencyAnalysisReport {
  engine: string;
  analyzedAt: string;
  airframeType: AirframeType;
  airframeLabel: string;
  scenarioId: string;
  axis: 'roll' | 'pitch';
  sampleRateHz: number;
  fftSize: number;
  verdict: 'PASS' | 'WARN' | 'FAIL';
  score: number;
  summary: string;
  recommendations: string[];
  notchConfig: NotchFilterConfig;
  baselineMargins: StabilityMargins;
  filteredMargins: StabilityMargins;
  notchPhaseCostDeg: number;
  rawGyroRmsDegS: number;
  filteredGyroRmsDegS: number;
  rmsReductionPct: number;
  primaryPeakAttenuationDb: number;
  peaks: DetectedSpectralPeak[];
  bodePoints: BodePoint[];
  fftBins: FftBinPoint[];
  ardupilotNotchParams: string;
  px4NotchParams: string;
}

export type TerrainPresetId = 'urban_canyon' | 'mountain_ridge' | 'coastal_industrial';
export type ObstacleKind = 'building' | 'tower' | 'silo' | 'ridge_spire';
export type TerrainHazardLevel = 'SAFE' | 'CAUTION' | 'BREACH';

export interface TerrainObstacle {
  id: string;
  label: string;
  kind: ObstacleKind;
  northM: number;
  eastM: number;
  widthM: number;
  depthM: number;
  radiusM: number;
  heightM: number;
  baseMslM: number;
  topMslM: number;
}

export interface TerrainWaypoint {
  seq: number;
  label: string;
  northM: number;
  eastM: number;
  groundMslM: number;
  targetAglM: number;
}

export interface TerrainGridData {
  spanM: number;
  gridN: number;
  baseMslM: number;
  minMslM: number;
  maxMslM: number;
  elevationsMsl: number[];
}

export interface TerrainFlightSample {
  t: number;
  distAlongM: number;
  n: number;
  e: number;
  altMsl: number;
  groundMsl: number;
  altAgl: number;
  targetAgl: number;
  nearestObstacleId: string | null;
  nearestObstacleLabel: string | null;
  nearestObstacleDistM: number;
  obstacleTopMslAtPos: number;
  climbRateMs: number;
  speedMs: number;
  roll: number;
  pitch: number;
  yaw: number;
  lidarRangeM: number;
  hazardLevel: TerrainHazardLevel;
}

export interface TerrainConflictEvent {
  t: number;
  kind: 'CFIT_TERRAIN' | 'LOW_AGL' | 'OBSTACLE_COLLISION' | 'OBSTACLE_PROXIMITY';
  northM: number;
  eastM: number;
  altMsl: number;
  altAgl: number;
  clearanceM: number;
  obstacleId: string | null;
  detail: string;
}

export interface TerrainPhaseMetrics {
  minAglM: number;
  maxAglM: number;
  meanAglM: number;
  maxAltMslM: number;
  minObstacleClearanceM: number;
  cfitBreachCount: number;
  lowAglCount: number;
  obstacleBreachCount: number;
  maxClimbRateMs: number;
  totalPathLengthM: number;
}

export interface TerrainPhaseResult {
  mode: 'baseline_msl' | 'terrain_following_avoidance';
  label: string;
  samples: TerrainFlightSample[];
  metrics: TerrainPhaseMetrics;
  events: TerrainConflictEvent[];
}

export interface TerrainVerificationReport {
  preset: TerrainPresetId;
  presetName: string;
  description: string;
  airframeType: AirframeType;
  baseMslM: number;
  targetAglM: number;
  minSafeAglM: number;
  safetyBufferM: number;
  durationS: number;
  grid: TerrainGridData;
  obstacles: TerrainObstacle[];
  waypoints: TerrainWaypoint[];
  baseline: TerrainPhaseResult;
  verified: TerrainPhaseResult;
  verdict: 'PASS' | 'WARN' | 'FAIL';
  score: number;
  summary: string;
  ardupilotTerrainParams: string;
  px4TerrainParams: string;
  generatedAt: string;
}

export type ArchiveVerdict = 'PASS' | 'WARN' | 'FAIL';

export interface ArchivedReleaseEntry {
  id: string;
  releaseTag: string;
  gitSha: string;
  recordedAt: string;
  notes: string;
  source: 'seed' | 'manual' | 'closed_loop' | 'ci_gate';
  scenarioId: string;
  airframeType: AirframeType;
  airframeLabel: string;
  verdict: ArchiveVerdict;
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

export interface ArchiveTrendPoint {
  id: string;
  releaseTag: string;
  recordedAt: string;
  scenarioId: string;
  airframeType: AirframeType;
  verdict: ArchiveVerdict;
  score: number;
  rollOvershootPct: number;
  minBatteryV: number;
  maxMotorSaturationPct: number;
  maxEkfDriftM: number;
}

export interface ArchiveRegressionAlert {
  detected: boolean;
  severity: 'NONE' | 'WARN' | 'CRITICAL';
  headline: string;
  reasons: string[];
  comparedFromTag?: string;
  comparedToTag?: string;
}

export interface ArchiveQueryResult {
  engine: string;
  storagePath: string;
  totalInStore: number;
  filteredCount: number;
  passRatePct: number;
  avgScore: number;
  latestScore: number | null;
  scoreTrendDelta: number;
  regressionAlert: ArchiveRegressionAlert;
  series: ArchiveTrendPoint[];
  entries: ArchivedReleaseEntry[];
}

export interface ArchivedReleaseDiffReport {
  engine: string;
  comparedAt: string;
  overallStatus: 'IMPROVED' | 'EQUIVALENT' | 'REGRESSED';
  summary: string;
  entryAId: string;
  entryBId: string;
  releaseTagA: string;
  releaseTagB: string;
  recordedAtA: string;
  recordedAtB: string;
  versionA: {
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
  };
  versionB: {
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
  };
  metricDeltas: Array<{
    key: string;
    label: string;
    unit: string;
    before: number;
    after: number;
    delta: number;
    lowerIsBetter: boolean;
    status: 'IMPROVED' | 'REGRESSED' | 'UNCHANGED';
  }>;
  ardupilotParamDiffs: Array<{
    name: string;
    status: 'ADDED' | 'REMOVED' | 'CHANGED' | 'UNCHANGED';
    before: string | null;
    after: string | null;
    numericDelta: number | null;
  }>;
  px4ParamDiffs: Array<{
    name: string;
    status: 'ADDED' | 'REMOVED' | 'CHANGED' | 'UNCHANGED';
    before: string | null;
    after: string | null;
    numericDelta: number | null;
  }>;
  changedArdupilotCount: number;
  changedPx4Count: number;
  markdownReport: string;
}



