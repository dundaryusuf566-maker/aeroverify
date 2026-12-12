import type {
  AeroMissionGeometry,
  AeroTelemetrySample,
} from './aeroVerify';
import { pct } from './i18n';

export type Camera3DMode = 'orbit' | 'chase' | 'top';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Airspace3DBounds {
  center: Vec3;
  radiusM: number;
  maxAltM: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface CameraPresetPose {
  position: Vec3;
  target: Vec3;
}

/**
 * Converts aerospace NED (North, East, Altitude-Up in meters) into Three.js
 * right-handed world space (+X = East, +Y = Altitude Up, -Z = North).
 */
export function nedToScene3D(northM: number, eastM: number, altM: number): Vec3 {
  return {
    x: Number.isFinite(eastM) ? eastM : 0,
    y: Number.isFinite(altM) ? Math.max(0.15, altM) : 0.15,
    z: Number.isFinite(northM) ? -northM : 0,
  };
}

/**
 * Shortest-arc linear interpolation between two angles in degrees (-180..180).
 */
export function lerpAngleDeg(aDeg: number, bDeg: number, alpha: number): number {
  const t = Math.max(0, Math.min(1, alpha));
  let diff = ((bDeg - aDeg + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return aDeg + diff * t;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Smoothly interpolates an AeroTelemetrySample at any continuous timestamp `timeS`
 * so 3D replay glides smoothly between telemetry keyframes.
 */
export function interpolateTelemetrySample(
  samples: AeroTelemetrySample[],
  timeS: number
): AeroTelemetrySample | null {
  if (!samples || samples.length === 0) return null;
  if (samples.length === 1) return samples[0];
  if (timeS <= samples[0].t) return samples[0];
  const last = samples[samples.length - 1];
  if (timeS >= last.t) return last;

  // Binary search for bracketing keyframes [lo, hi]
  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= timeS) lo = mid;
    else hi = mid;
  }

  const s0 = samples[lo];
  const s1 = samples[hi];
  const dt = Math.max(1e-6, s1.t - s0.t);
  const a = Math.max(0, Math.min(1, (timeS - s0.t) / dt));

  return {
    t: timeS,
    n: lerp(s0.n, s1.n, a),
    e: lerp(s0.e, s1.e, a),
    alt: lerp(s0.alt, s1.alt, a),
    tn: lerp(s0.tn, s1.tn, a),
    te: lerp(s0.te, s1.te, a),
    talt: lerp(s0.talt, s1.talt, a),
    spd: lerp(s0.spd, s1.spd, a),
    roll: lerp(s0.roll, s1.roll, a),
    pitch: lerp(s0.pitch, s1.pitch, a),
    yaw: lerpAngleDeg(s0.yaw, s1.yaw, a),
    rcmd: lerp(s0.rcmd, s1.rcmd, a),
    pcmd: lerp(s0.pcmd, s1.pcmd, a),
    wind: lerp(s0.wind, s1.wind, a),
    battV: lerp(s0.battV, s1.battV, a),
    currA: lerp(s0.currA, s1.currA, a),
    soc: lerp(s0.soc, s1.soc, a),
    sat: lerp(s0.sat, s1.sat, a),
    m: [
      lerp(s0.m[0], s1.m[0], a),
      lerp(s0.m[1], s1.m[1], a),
      lerp(s0.m[2], s1.m[2], a),
      lerp(s0.m[3], s1.m[3], a),
    ],
    gps: a < 0.5 ? s0.gps : s1.gps,
    sats: Math.round(lerp(s0.sats, s1.sats, a)),
    drift: lerp(s0.drift, s1.drift, a),
    ekfVar: lerp(s0.ekfVar, s1.ekfVar, a),
    mode: a < 0.5 ? s0.mode : s1.mode,
  };
}

/**
 * Computes world-space bounding cylinder & center enclosing baseline trajectory,
 * converged trajectory, geofence, waypoints, and No-Fly Zones.
 */
export function computeAirspace3DBounds(
  baseline: AeroTelemetrySample[],
  converged: AeroTelemetrySample[],
  mission?: AeroMissionGeometry | null
): Airspace3DBounds {
  let minX = -15;
  let maxX = 15;
  let minZ = -15;
  let maxZ = 15;
  let maxAltM = 24;

  const includePoint = (n: number, e: number, alt: number) => {
    const p = nedToScene3D(n, e, alt);
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
    if (p.y > maxAltM) maxAltM = p.y;
  };

  for (const s of baseline) {
    includePoint(s.n, s.e, s.alt);
  }
  for (const s of converged) {
    includePoint(s.n, s.e, s.alt);
  }

  if (mission) {
    const r = Math.max(20, mission.geofenceRadiusM || 45);
    minX = Math.min(minX, -r);
    maxX = Math.max(maxX, r);
    minZ = Math.min(minZ, -r);
    maxZ = Math.max(maxZ, r);
    maxAltM = Math.max(maxAltM, mission.geofenceMaxAltM || 26);

    for (const wp of mission.waypoints) {
      includePoint(wp.northM, wp.eastM, wp.altM);
    }
    for (const nfz of mission.noFlyZones) {
      includePoint(nfz.centerNorthM + nfz.radiusM, nfz.centerEastM + nfz.radiusM, maxAltM);
      includePoint(nfz.centerNorthM - nfz.radiusM, nfz.centerEastM - nfz.radiusM, maxAltM);
    }
  }

  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;
  const radiusM = Math.max(22, Math.hypot(spanX, spanZ) * 0.52);

  return {
    center: { x: cx, y: Math.max(8, maxAltM * 0.45), z: cz },
    radiusM,
    maxAltM,
    minX,
    maxX,
    minZ,
    maxZ,
  };
}

/**
 * Computes ideal camera position & look-at target for each camera preset
 * ('orbit', 'chase', 'top').
 */
export function computeCameraPresetPose(
  mode: Camera3DMode,
  sample: AeroTelemetrySample | null,
  bounds: Airspace3DBounds
): CameraPresetPose {
  const craftPos = sample
    ? nedToScene3D(sample.n, sample.e, sample.alt)
    : { x: bounds.center.x, y: bounds.center.y, z: bounds.center.z };

  if (mode === 'chase') {
    // Behind and slightly above the aircraft along its yaw heading
    const yawRad = ((sample?.yaw ?? 0) * Math.PI) / 180;
    // In NED->Scene3D: yaw=0 points North (-Z), yaw=90 points East (+X)
    const fwdX = Math.sin(yawRad);
    const fwdZ = -Math.cos(yawRad);
    const dist = 14.5;
    const height = 6.2;
    return {
      position: {
        x: craftPos.x - fwdX * dist,
        y: Math.max(2.5, craftPos.y + height),
        z: craftPos.z - fwdZ * dist,
      },
      target: {
        x: craftPos.x + fwdX * 4.0,
        y: craftPos.y,
        z: craftPos.z + fwdZ * 4.0,
      },
    };
  }

  if (mode === 'top') {
    const height = Math.max(58, bounds.radiusM * 1.95);
    return {
      position: {
        x: bounds.center.x,
        y: height,
        z: bounds.center.z + 6,
      },
      target: {
        x: bounds.center.x,
        y: 0,
        z: bounds.center.z,
      },
    };
  }

  // Default tactical 3/4 orbit view framing the entire flight envelope
  const d = Math.max(36, bounds.radiusM * 1.25);
  return {
    position: {
      x: bounds.center.x + d * 0.78,
      y: Math.max(26, bounds.maxAltM * 1.35 + d * 0.34),
      z: bounds.center.z + d * 0.84,
    },
    target: {
      x: bounds.center.x,
      y: Math.max(6, bounds.maxAltM * 0.38),
      z: bounds.center.z,
    },
  };
}

/**
 * Formats an aerospace telemetry sample into compact HUD display values.
 */
export function formatTelemetry3DHud(sample: AeroTelemetrySample | null): {
  timeText: string;
  altText: string;
  spdText: string;
  attText: string;
  battText: string;
  modeText: string;
} {
  if (!sample) {
    return {
      timeText: '0.0s',
      altText: '0.0 m',
      spdText: '0.0 m/s',
      attText: 'R 0.0° · P 0.0° · Y 0°',
      battText: '-- V',
      modeText: 'STANDBY',
    };
  }
  const socPct = sample.soc <= 1.05 ? Math.round(sample.soc * 100) : Math.round(sample.soc);
  return {
    timeText: `${sample.t.toFixed(1)}s`,
    altText: `${sample.alt.toFixed(1)} m`,
    spdText: `${sample.spd.toFixed(1)} m/s`,
    attText: `R ${sample.roll >= 0 ? '+' : ''}${sample.roll.toFixed(1)}° · P ${sample.pitch >= 0 ? '+' : ''}${sample.pitch.toFixed(1)}° · Y ${Math.round(sample.yaw)}°`,
    battText: `${sample.battV.toFixed(2)}V (${pct(socPct)})`,
    modeText: sample.mode || 'GUIDED',
  };
}
