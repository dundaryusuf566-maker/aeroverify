/**
 * MAVLink hex-frame inspection and ArduPilot .param / QGC WPL 110 exporters.
 * Part of the MCP control plane (see mcp/control_plane.ts for the public facade).
 */
import { crc16Mcrf4xx, CRC_EXTRA_TABLE, MSG_NAME_TABLE } from './mavlink_protocol.ts';
import { normalizeAirframeType } from './ci_gate.ts';
import { ARDUPLANE_ROLL_DEFAULTS, clampPlaneParam, planeGainRatiosFromPid } from './plane_gains.ts';

export function inspectMavlinkHexFrame(hexInput: string): Record<string, unknown> {
  const cleaned = String(hexInput ?? '').replace(/\s+/g, '').toUpperCase();
  if (!cleaned || cleaned.length > 600 || cleaned.length % 2 !== 0 || !/^[0-9A-F]+$/.test(cleaned)) {
    return { valid: false, crcValid: false, error: 'INVALID_HEX_FORMAT' };
  }
  const buf = Buffer.from(cleaned, 'hex');
  if (buf.length < 12 || buf[0] !== 0xfd) {
    return { valid: false, crcValid: false, error: 'INVALID_MAVLINK_V2_STX_OR_LENGTH' };
  }
  const payloadLen = buf[1];
  if (buf.length !== 10 + payloadLen + 2) {
    return { valid: false, crcValid: false, error: 'FRAME_LENGTH_MISMATCH' };
  }
  const incompatFlags = buf[2];
  const compatFlags = buf[3];
  const seq = buf[4];
  const sysid = buf[5];
  const compid = buf[6];
  const msgid = buf[7] | (buf[8] << 8) | (buf[9] << 16);
  const wireCrc = buf[10 + payloadLen] | (buf[11 + payloadLen] << 8);
  const crcExtra = CRC_EXTRA_TABLE[msgid] ?? 0;
  const computedCrc = crc16Mcrf4xx(buf.subarray(1, 10 + payloadLen), crcExtra);

  return {
    valid: true,
    protocol: 'MAVLink v2',
    stx: '0xFD',
    payloadLen,
    incompatFlags,
    compatFlags,
    seq,
    sysid,
    compid,
    msgid,
    msgName: MSG_NAME_TABLE[msgid] ?? `MSG_${msgid}`,
    crcExtra,
    wireCrcHex: `0x${wireCrc.toString(16).toUpperCase().padStart(4, '0')}`,
    computedCrcHex: `0x${computedCrc.toString(16).toUpperCase().padStart(4, '0')}`,
    crcValid: wireCrc === computedCrc,
    byteLength: buf.length,
  };
}

/**
 * ArduPlane .param text for the fixed-wing airframe: its own roll controller and failsafe codes, no copter
 * ATC_/PSC_/WPNAV_/MOT_ lines. Same output as agent/ardupilot_export.py.
 */
function formatArduPlaneParams(
  args: { scenarioId?: string; verdict?: string; score?: number; iterations?: number },
  pid: Record<string, unknown>,
  battAct: number,
  optflow: boolean,
  rangefinder: boolean
): string {
  const ratios = planeGainRatiosFromPid(pid);
  const fence = ['CLAMP_RTL', 'AVOID_AND_CLAMP'].includes(String(pid.geofenceAction ?? 'NONE').toUpperCase());
  const gate = Number(pid.ekfInnovationGate);
  const battV = Number(pid.batteryFailsafeV);
  return (
    [
      '# AeroVerify Closed-Loop Verified ArduPilot Parameters',
      `# Airframe: fixed_wing | Scenario: ${args.scenarioId ?? 'custom'} | Verdict: ${args.verdict ?? 'VERIFIED'} | Score: ${args.score ?? 100}/100 | Iterations: ${args.iterations ?? 1}`,
      '# Generated via AeroVerify MCP Control Plane',
      // Values the fixed-wing model was calibrated with against ArduPlane SITL (core/sim/fixed_wing.hpp)
      'AIRSPEED_CRUISE,22',
      'AIRSPEED_MIN,10',
      'AIRSPEED_MAX,30',
      'ROLL_LIMIT_DEG,65',
      'TECS_CLMB_MAX,5',
      'TECS_SINK_MAX,5',
      'WP_LOITER_RAD,80',
      'WP_RADIUS,50',
      'NAVL1_PERIOD,15',
      '# Roll gains = ArduPlane defaults x AeroVerify ratio (bandwidth -> RLL2SRV_TCONST, damping -> RLL_RATE_P)',
      ...Object.entries(ARDUPLANE_ROLL_DEFAULTS).map(([name, base]) => `${name},${clampPlaneParam(name, base * (ratios[name] ?? 1)).toFixed(4)}`),
      `BATT_LOW_VOLT,${(Number.isFinite(battV) ? battV : 13.4).toFixed(2)}`,
      // ArduPlane BATT_FS_LOW_ACT: 0 none, 1 RTL (a plane cannot land on the spot: LAND -> RTL)
      `BATT_FS_LOW_ACT,${battAct === 0 ? 0 : 1}`,
      `FLOW_TYPE,${optflow ? 1 : 0}`,
      `EK3_VEL_I_GATE,${Math.round((Number.isFinite(gate) ? gate : 3.5) * 100)}`,
      `RNGFND1_TYPE,${rangefinder ? 1 : 0}`,
      `EK3_SRC1_POSZ,${rangefinder ? 2 : 1}`,
      `FENCE_ENABLE,${fence ? 1 : 0}`,
      `FENCE_TYPE,${fence ? 7 : 0}`,
      `FENCE_ACTION,${fence ? 1 : 0}`,
    ].join('\n') + '\n'
  );
}

export function formatArdupilotParamsTs(args: {
  pid: Record<string, unknown>;
  scenarioId?: string;
  airframeType?: string;
  verdict?: string;
  score?: number;
  iterations?: number;
}): string {
  const pid = args.pid || {};
  const af = normalizeAirframeType(args.airframeType);
  const num = (k: string, fb: number) => {
    const v = Number(pid[k]);
    return Number.isFinite(v) ? v : fb;
  };
  const battActMap: Record<string, number> = { NONE: 0, LAND: 1, RTL: 2, ECO_RTL: 2 };
  const gpsActMap: Record<string, number> = {
    NONE: 0,
    ALT_HOLD_BRAKE: 2,
    OPTICAL_FLOW_FALLBACK: 1,
    LAND: 1,
  };
  const battAct = battActMap[String(pid.batteryFailsafeAction ?? 'NONE').toUpperCase()] ?? 0;
  const gpsAct = gpsActMap[String(pid.gpsFailsafeAction ?? 'NONE').toUpperCase()] ?? 1;
  const optflow = Boolean(pid.opticalFlowEnabled);
  const rangefinder = Boolean(pid.rangefinderEnabled);
  const gsfYaw = String(pid.compassFailsafeAction ?? 'NONE').toUpperCase() === 'GSF_YAW_RESET';
  const motorComp = Boolean(pid.motorCompensationEnabled);

  const frameLines: string[] = [];
  if (af === 'hexacopter_heavy') {
    frameLines.push('FRAME_CLASS,2', 'FRAME_TYPE,1', 'MOT_THST_EXPO,0.68');
  } else if (af === 'fixed_wing') {
    return formatArduPlaneParams(args, pid, battAct, optflow, rangefinder);
  } else if (af === 'vtol_quadplane') {
    frameLines.push('Q_ENABLE,1', 'Q_FRAME_CLASS,1', 'Q_FRAME_TYPE,1', 'Q_TRANSITION_MS,5000', 'AIRSPEED_CRUISE,13.5');
  } else {
    frameLines.push('FRAME_CLASS,1', 'FRAME_TYPE,1');
  }

  return [
    '# AeroVerify Closed-Loop Verified ArduPilot Parameters',
    `# Airframe: ${af} | Scenario: ${args.scenarioId ?? 'custom'} | Verdict: ${args.verdict ?? 'VERIFIED'} | Score: ${args.score ?? 100}/100 | Iterations: ${args.iterations ?? 1}`,
    '# Generated via AeroVerify MCP Control Plane',
    ...frameLines,
    `ATC_ANG_RLL_P,${num('rollP', 5.2).toFixed(4)}`,
    `ATC_ANG_PIT_P,${num('pitchP', 5.2).toFixed(4)}`,
    `ATC_ANG_YAW_P,${num('yawP', 2.8).toFixed(4)}`,
    `ATC_RAT_RLL_P,${num('rateP', 0.21).toFixed(4)}`,
    `ATC_RAT_RLL_I,${num('rateI', 0.08).toFixed(4)}`,
    `ATC_RAT_RLL_D,${num('rateD', 0.012).toFixed(5)}`,
    `ATC_RAT_PIT_P,${num('rateP', 0.21).toFixed(4)}`,
    `ATC_RAT_PIT_I,${num('rateI', 0.08).toFixed(4)}`,
    `ATC_RAT_PIT_D,${num('rateD', 0.012).toFixed(5)}`,
    `PSC_POSZ_P,${num('altP', 1.6).toFixed(4)}`,
    `PSC_VELZ_P,${num('velZP', 2.8).toFixed(4)}`,
    `PSC_VELZ_I,${num('velZI', 0.45).toFixed(4)}`,
    `PSC_POSXY_P,${num('posP', 0.95).toFixed(4)}`,
    `PSC_VELXY_P,${num('velXyP', 2.4).toFixed(4)}`,
    `ANGLE_MAX,${Math.round(num('maxTiltDeg', 24.0) * 100)}`,
    `WPNAV_SPEED,${Math.round(num('maxHorizSpeedMps', 6.5) * 100)}`,
    `BATT_LOW_VOLT,${num('batteryFailsafeV', 13.4).toFixed(2)}`,
    `BATT_FS_LOW_ACT,${battAct}`,
    `FS_EKF_ACTION,${gpsAct}`,
    `FLOW_TYPE,${optflow ? 1 : 0}`,
    `EK3_SRC2_VELXY,${optflow ? 5 : 0}`,
    `EK3_VEL_I_GATE,${Math.round(num('ekfInnovationGate', 3.5) * 100)}`,
    `RNGFND1_TYPE,${rangefinder ? 1 : 0}`,
    `EK3_SRC1_POSZ,${rangefinder ? 2 : 1}`,
    `EK3_YAW_USE_GSF,${gsfYaw ? 1 : 0}`,
    `MOT_THST_HOVER,${motorComp ? '0.48' : '0.42'}`,
    `FENCE_ENABLE,${['CLAMP_RTL', 'AVOID_AND_CLAMP'].includes(String(pid.geofenceAction ?? 'NONE').toUpperCase()) ? 1 : 0}`,
    `FENCE_TYPE,${['CLAMP_RTL', 'AVOID_AND_CLAMP'].includes(String(pid.geofenceAction ?? 'NONE').toUpperCase()) ? 7 : 0}`,
    `FENCE_ACTION,${['CLAMP_RTL', 'AVOID_AND_CLAMP'].includes(String(pid.geofenceAction ?? 'NONE').toUpperCase()) ? 1 : 0}`,
    `OA_TYPE,${String(pid.geofenceAction ?? 'NONE').toUpperCase() === 'AVOID_AND_CLAMP' ? 1 : 0}`,
  ].join('\n') + '\n';
}

export interface MissionWaypointInput {
  northM: number;
  eastM: number;
  altM: number;
  holdS?: number;
}

export function formatQgcWaypointsWpl110(
  waypoints: MissionWaypointInput[],
  homeLatDeg = 41.0082,
  homeLonDeg = 28.9784,
  homeAltM = 18.0
): string {
  const safeWps = (Array.isArray(waypoints) ? waypoints : []).slice(0, 12);
  const metersPerDegLat = 111111.0;
  const metersPerDegLon = 111111.0 * Math.cos((homeLatDeg * Math.PI) / 180.0);

  const lines: string[] = [
    'QGC WPL 110',
    `0\t1\t0\t16\t0.000000\t0.000000\t0.000000\t0.000000\t${homeLatDeg.toFixed(7)}\t${homeLonDeg.toFixed(7)}\t${homeAltM.toFixed(2)}\t1`,
  ];

  safeWps.forEach((wp, idx) => {
    const n = Number.isFinite(wp.northM) ? Math.max(-400, Math.min(400, wp.northM)) : 0;
    const e = Number.isFinite(wp.eastM) ? Math.max(-400, Math.min(400, wp.eastM)) : 0;
    const alt = Number.isFinite(wp.altM) ? Math.max(4, Math.min(140, wp.altM)) : 20;
    const hold = Number.isFinite(wp.holdS ?? 0) ? Math.max(0, Math.min(10, wp.holdS ?? 0)) : 0;
    const lat = homeLatDeg + n / metersPerDegLat;
    const lon = homeLonDeg + e / metersPerDegLon;
    lines.push(
      `${idx + 1}\t0\t3\t16\t${hold.toFixed(2)}\t2.50\t0.00\t0.00\t${lat.toFixed(7)}\t${lon.toFixed(7)}\t${alt.toFixed(2)}\t1`
    );
  });

  // Append MAV_CMD_NAV_RETURN_TO_LAUNCH (20)
  lines.push(
    `${safeWps.length + 1}\t0\t3\t20\t0.00\t0.00\t0.00\t0.00\t0.0000000\t0.0000000\t0.00\t1`
  );
  return lines.join('\n') + '\n';
}
