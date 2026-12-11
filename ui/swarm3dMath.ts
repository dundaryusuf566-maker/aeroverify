import {
  lerpAngleDeg,
  nedToScene3D,
  type Vec3,
} from './flight3dMath';
import type {
  SwarmPhaseResult,
  SwarmTelemetrySample,
  SwarmVehicleTrack,
  SwarmVerificationReport,
} from './aeroVerify';

export type SwarmCamera3DMode = 'orbit' | 'conflict' | 'top';

export interface SwarmVehicleInstant3D {
  sysid: number;
  callsign: string;
  color: string;
  airframeType: SwarmVehicleTrack['airframeType'];
  assignedLayerAltM: number;
  sample: SwarmTelemetrySample;
  position: Vec3;
  inBreach: boolean;
}

export interface SwarmPairLink3D {
  pairId: string;
  sysidA: number;
  sysidB: number;
  callsignA: string;
  callsignB: string;
  posA: Vec3;
  posB: Vec3;
  dist3DM: number;
  horizontalM: number;
  verticalM: number;
  status: 'BREACH' | 'WARNING' | 'SAFE';
}

export interface SwarmInstantSnapshot3D {
  timeS: number;
  vehicles: SwarmVehicleInstant3D[];
  links: SwarmPairLink3D[];
  closestPair: SwarmPairLink3D | null;
  activeBreachCount: number;
}

export interface Swarm3DBounds {
  center: Vec3;
  radiusM: number;
  maxAltM: number;
}

export interface SwarmCameraPose3D {
  position: Vec3;
  target: Vec3;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Smoothly interpolates a SwarmTelemetrySample at continuous timestamp `timeS`
 * using binary search and shortest-arc yaw interpolation.
 */
export function interpolateSwarmSample(
  samples: SwarmTelemetrySample[],
  timeS: number
): SwarmTelemetrySample | null {
  if (!samples || samples.length === 0) return null;
  if (samples.length === 1 || timeS <= samples[0].t) return samples[0];
  const last = samples[samples.length - 1];
  if (timeS >= last.t) return last;

  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= timeS) lo = mid;
    else hi = mid;
  }

  const a = samples[lo];
  const b = samples[hi];
  const dt = Math.max(1e-6, b.t - a.t);
  const f = Math.max(0, Math.min(1, (timeS - a.t) / dt));

  return {
    t: timeS,
    n: lerp(a.n, b.n, f),
    e: lerp(a.e, b.e, f),
    alt: lerp(a.alt, b.alt, f),
    speedMps: lerp(a.speedMps, b.speedMps, f),
    yawDeg: lerpAngleDeg(a.yawDeg, b.yawDeg, f),
    battV: lerp(a.battV, b.battV, f),
    soc: lerp(a.soc, b.soc, f),
  };
}

/**
 * Evaluates all 2-5 UAV 3D world positions and pairwise separation links
 * at continuous timestamp `timeS`, marking active breaches (< minSeparationM)
 * and warning proximity (< minSeparationM * 1.35).
 */
export function computeSwarmInstantSnapshot(
  phase: SwarmPhaseResult | null,
  timeS: number,
  minSeparationM: number
): SwarmInstantSnapshot3D {
  if (!phase || phase.vehicles.length === 0) {
    return {
      timeS,
      vehicles: [],
      links: [],
      closestPair: null,
      activeBreachCount: 0,
    };
  }

  const safeMinSep = Math.max(1, minSeparationM);
  const warnThreshold = safeMinSep * 1.35;

  const vehicles: SwarmVehicleInstant3D[] = [];
  for (const v of phase.vehicles) {
    const sample = interpolateSwarmSample(v.samples, timeS);
    if (!sample) continue;
    vehicles.push({
      sysid: v.sysid,
      callsign: v.callsign,
      color: v.color,
      airframeType: v.airframeType,
      assignedLayerAltM: v.assignedLayerAltM,
      sample,
      position: nedToScene3D(sample.n, sample.e, sample.alt),
      inBreach: false,
    });
  }

  const links: SwarmPairLink3D[] = [];
  let activeBreachCount = 0;

  for (let i = 0; i < vehicles.length; i++) {
    for (let j = i + 1; j < vehicles.length; j++) {
      const va = vehicles[i];
      const vb = vehicles[j];
      const dn = va.sample.n - vb.sample.n;
      const de = va.sample.e - vb.sample.e;
      const dz = va.sample.alt - vb.sample.alt;
      const horizontalM = Math.hypot(dn, de);
      const verticalM = Math.abs(dz);
      const dist3DM = Math.hypot(dn, de, dz);

      let status: SwarmPairLink3D['status'] = 'SAFE';
      if (dist3DM < safeMinSep) {
        status = 'BREACH';
        activeBreachCount++;
        va.inBreach = true;
        vb.inBreach = true;
      } else if (dist3DM < warnThreshold) {
        status = 'WARNING';
      }

      links.push({
        pairId: `${va.callsign} ↔ ${vb.callsign}`,
        sysidA: va.sysid,
        sysidB: vb.sysid,
        callsignA: va.callsign,
        callsignB: vb.callsign,
        posA: va.position,
        posB: vb.position,
        dist3DM: Number(dist3DM.toFixed(2)),
        horizontalM: Number(horizontalM.toFixed(2)),
        verticalM: Number(verticalM.toFixed(2)),
        status,
      });
    }
  }

  links.sort((a, b) => a.dist3DM - b.dist3DM);

  return {
    timeS,
    vehicles,
    links,
    closestPair: links[0] ?? null,
    activeBreachCount,
  };
}

/**
 * Computes world-space 3D airspace bounds enclosing all UAV tracks, geofence, and NFZs.
 */
export function computeSwarm3DBounds(report: SwarmVerificationReport | null): Swarm3DBounds {
  if (!report) {
    return {
      center: { x: 0, y: 14, z: 0 },
      radiusM: 42,
      maxAltM: 34,
    };
  }

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  let maxAltM = 24;

  const include = (n: number, e: number, alt: number) => {
    const p = nedToScene3D(n, e, alt);
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
    if (p.y > maxAltM) maxAltM = p.y;
  };

  for (const phase of [report.baseline, report.deconflicted]) {
    for (const v of phase.vehicles) {
      for (const s of v.samples) {
        include(s.n, s.e, s.alt);
      }
    }
  }

  if (!Number.isFinite(minX)) {
    minX = -28;
    maxX = 28;
    minZ = -28;
    maxZ = 28;
  }

  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const trackSpan = Math.hypot(maxX - minX, maxZ - minZ) * 0.5;
  const radiusM = Math.max(28, Math.min(72, trackSpan * 1.08));

  return {
    center: { x: cx, y: Math.max(12, maxAltM * 0.52), z: cz },
    radiusM,
    maxAltM,
  };
}

/**
 * Computes camera position & look-at target for Swarm 3D camera presets
 * ('orbit', 'conflict', 'top').
 */
export function computeSwarmCameraPose(
  mode: SwarmCamera3DMode,
  snapshot: SwarmInstantSnapshot3D,
  bounds: Swarm3DBounds,
  fallbackConflictPoint?: { northM: number; eastM: number; altM: number } | null
): SwarmCameraPose3D {
  if (mode === 'top') {
    return {
      position: {
        x: bounds.center.x,
        y: Math.max(72, bounds.maxAltM + bounds.radiusM * 1.65),
        z: bounds.center.z + 8,
      },
      target: {
        x: bounds.center.x,
        y: 0,
        z: bounds.center.z,
      },
    };
  }

  if (mode === 'conflict') {
    let focus: Vec3 = bounds.center;
    if (snapshot.closestPair) {
      focus = {
        x: (snapshot.closestPair.posA.x + snapshot.closestPair.posB.x) * 0.5,
        y: (snapshot.closestPair.posA.y + snapshot.closestPair.posB.y) * 0.5,
        z: (snapshot.closestPair.posA.z + snapshot.closestPair.posB.z) * 0.5,
      };
    } else if (fallbackConflictPoint) {
      focus = nedToScene3D(
        fallbackConflictPoint.northM,
        fallbackConflictPoint.eastM,
        fallbackConflictPoint.altM
      );
    }
    const span = snapshot.closestPair ? Math.max(24, snapshot.closestPair.dist3DM * 1.65) : 28;
    return {
      position: {
        x: focus.x + span * 0.94,
        y: Math.max(16, focus.y + span * 0.52),
        z: focus.z + span * 1.02,
      },
      target: focus,
    };
  }

  // Default tactical 3/4 orbit view framing all 2-5 vehicles, altitude layers & safety spheres
  const d = Math.max(44, bounds.radiusM * 1.15);
  return {
    position: {
      x: bounds.center.x + d * 0.72,
      y: Math.max(32, bounds.maxAltM * 0.96 + d * 0.36),
      z: bounds.center.z + d * 0.84,
    },
    target: {
      x: bounds.center.x,
      y: Math.max(12, bounds.maxAltM * 0.52),
      z: bounds.center.z,
    },
  };
}
