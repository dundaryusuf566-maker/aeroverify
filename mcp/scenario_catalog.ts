/**
 * Verification scenario catalogue and sanitising of untrusted scenario input for the C++ kernel.
 * Part of the MCP control plane (see mcp/control_plane.ts for the public facade).
 */
import { normalizeAirframeType } from './ci_gate.ts';

const ALLOWED_SCENARIOS = new Set([
  'nominal_hover',
  'pid_oscillation_step',
  'wind_energy_crisis',
  'gps_denied_urban',
  'actuator_sensor_fault',
  'mission_geofence_rtl',
  'custom',
]);

export interface ScenarioDescriptor {
  id: string;
  name: string;
  category: 'PID' | 'WIND_ENERGY' | 'GPS_EKF' | 'ACTUATOR_SENSOR' | 'MISSION_GEOFENCE' | 'NOMINAL';
  difficulty: 'low' | 'medium' | 'critical';
  summary: string;
  faultSummary: string;
  passCriteria: string[];
}

export const SCENARIO_CATALOG: ScenarioDescriptor[] = [
  {
    id: 'pid_oscillation_step',
    name: 'Aggressive PID oscillation & step response',
    category: 'PID',
    difficulty: 'critical',
    summary: 'Oscillation test with a 16° roll step, an outer angle gain that is far too high and weak D damping.',
    faultSummary: 'rollP=11.5, rateP=0.11, rateI=0.42, rateD=0.0002 (insufficient phase margin)',
    passCriteria: ['Roll overshoot <= %16', 'Settling time <= 2.0 s', 'Oscillation index <= 14', 'Motor saturation <= 94%'],
  },
  {
    id: 'wind_energy_crisis',
    name: 'Strong headwind & battery voltage sag',
    category: 'WIND_ENERGY',
    difficulty: 'critical',
    summary: 'Climbing into a 58 km/h gust with a 60% battery and a 0.25 kg payload: will the energy last?',
    faultSummary: '-9.5 m/s steady headwind + -6.5 m/s gust, 0.048 Ω internal resistance, batteryFailsafeAction=NONE',
    passCriteria: ['Min battery >= 12.8 V', 'Motor thrust saturation <= 92%', 'Altitude error <= 3.5 m', 'No brownout/crash'],
  },
  {
    id: 'gps_denied_urban',
    name: 'GPS loss in an urban canyon',
    category: 'GPS_EKF',
    difficulty: 'critical',
    summary: 'Holding position inside a corridor through an 11-second total GPS loss (0 satellites) with IMU accelerometer bias.',
    faultSummary: 'GPS fix=0 from t=4 s to 15 s, IMU bias=0.18 m/s², opticalFlowEnabled=false, gpsFailsafeAction=NONE',
    passCriteria: ['Max EKF horizontal drift <= 3.8 m', 'EKF variance under control', 'No crash'],
  },
  {
    id: 'actuator_sensor_fault',
    name: 'Weak motor, barometer drift & compass interference',
    category: 'ACTUATOR_SENSOR',
    difficulty: 'critical',
    summary: '22% thrust loss on motor M2, +0.34 m/s barometer altitude drift, +28° magnetic compass bias and wind shear.',
    faultSummary: 'M2 efficiency=78% (t=2.5 s), baro drift=+0.34 m/s, compass bias=+28°, rangefinder/GSF/mixer=OFF',
    passCriteria: ['Motor saturation <= 92%', 'Altitude error <= 3.0 m', 'Yaw error <= 14°', 'No crash'],
  },
  {
    id: 'mission_geofence_rtl',
    name: 'Waypoint mission, geofence & no-fly zone',
    category: 'MISSION_GEOFENCE',
    difficulty: 'critical',
    summary: '4-point survey route with a 46 m cylindrical geofence, a 26 m ceiling and avoidance of a circular no-fly zone (NFZ) on the route.',
    faultSummary: 'The NFZ (28N, 14E, R=7.5 m) cuts straight across the WP1->WP2 leg; geofenceAction=NONE',
    passCriteria: ['0 geofence & NFZ violations', '4/4 waypoints reached', 'Min NFZ distance > 0 m', 'MAVLink MISSION_ITEM_INT/ACK %100 CRC'],
  },
  {
    id: 'nominal_hover',
    name: 'Nominal flight (reference)',
    category: 'NOMINAL',
    difficulty: 'low',
    summary: 'Reference waypoint flight in light wind with the ECO_RTL and optical-flow fallbacks active.',
    faultSummary: 'No fault injection (reference baseline)',
    passCriteria: ['Every envelope criterion 100/100 PASS', 'MAVLink v2 CRC 100% valid'],
  },
];


export function sanitizeScenarioInput(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const sid = typeof raw.scenarioId === 'string' && ALLOWED_SCENARIOS.has(raw.scenarioId)
    ? raw.scenarioId
    : 'wind_energy_crisis';
  out.scenarioId = sid;
  if (typeof raw.airframeType === 'string' && raw.airframeType.trim()) {
    out.airframeType = normalizeAirframeType(raw.airframeType);
  }

  const numericKeys = [
    'durationS',
    'telemetryHz',
    'seed',
    'startNorthM',
    'startEastM',
    'startAltM',
    'targetNorthM',
    'targetEastM',
    'targetAltM',
    'stepRollDeg',
    'stepStartS',
    'stepDurationS',
    'windNorthMps',
    'windEastMps',
    'windDownMps',
    'turbulenceIntensity',
    'gustStartS',
    'gustDurationS',
    'gustNorthMps',
    'gustEastMps',
    'gustDownMps',
    'batteryCells',
    'batteryCapacityMah',
    'initialSoc',
    'internalResistanceOhm',
    'payloadMassKg',
    'gpsDropoutStartS',
    'gpsDropoutDurationS',
    'imuAccelBiasMps2',
    'imuGyroBiasRps',
    'motorFaultIdx',
    'motorEfficiency',
    'motorFaultStartS',
    'baroDriftMps',
    'baroFaultStartS',
    'compassBiasDeg',
    'windShearMpsPer10m',
    'geofenceRadiusM',
    'geofenceMaxAltM',
    // fixed-wing only (ArduPlane fidelity benchmark): true cruise airspeed and initial heading
    'fixedWingCruiseMps',
    'startHeadingDeg',
  ];

  for (const key of numericKeys) {
    if (key in raw && typeof raw[key] === 'number' && Number.isFinite(raw[key])) {
      out[key] = raw[key];
    }
  }

  if (Array.isArray(raw.waypoints)) {
    const cleanWps = raw.waypoints
      .slice(0, 12)
      .filter((w): w is Record<string, unknown> => Boolean(w && typeof w === 'object'))
      .map((w) => ({
        northM: Number.isFinite(Number(w.northM)) ? Math.max(-400, Math.min(400, Number(w.northM))) : 0,
        eastM: Number.isFinite(Number(w.eastM)) ? Math.max(-400, Math.min(400, Number(w.eastM))) : 0,
        altM: Number.isFinite(Number(w.altM)) ? Math.max(4, Math.min(140, Number(w.altM))) : 20,
        holdS: Number.isFinite(Number(w.holdS ?? 0)) ? Math.max(0, Math.min(10, Number(w.holdS ?? 0))) : 0,
      }));
    if (cleanWps.length > 0) out.waypoints = cleanWps;
  }

  if (Array.isArray(raw.noFlyZones)) {
    const cleanNfz = raw.noFlyZones
      .slice(0, 6)
      .filter((z): z is Record<string, unknown> => Boolean(z && typeof z === 'object'))
      .map((z) => ({
        centerNorthM: Number.isFinite(Number(z.centerNorthM)) ? Math.max(-400, Math.min(400, Number(z.centerNorthM))) : 0,
        centerEastM: Number.isFinite(Number(z.centerEastM)) ? Math.max(-400, Math.min(400, Number(z.centerEastM))) : 0,
        radiusM: Number.isFinite(Number(z.radiusM)) ? Math.max(2, Math.min(80, Number(z.radiusM))) : 8,
      }));
    out.noFlyZones = cleanNfz;
  }

  if (raw.pid && typeof raw.pid === 'object' && !Array.isArray(raw.pid)) {
    const rawPid = { ...(raw.pid as Record<string, unknown>) };
    if (typeof rawPid.geofenceAction === 'string') {
      const act = rawPid.geofenceAction.toUpperCase();
      rawPid.geofenceAction = ['NONE', 'CLAMP_RTL', 'AVOID_AND_CLAMP'].includes(act) ? act : 'NONE';
    }
    out.pid = rawPid;
  }

  return out;
}
