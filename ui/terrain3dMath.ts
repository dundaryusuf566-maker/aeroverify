import type {
  TerrainFlightSample,
  TerrainGridData,
  TerrainVerificationReport,
} from './aeroVerify';
import { lerpAngleDeg, type CameraPresetPose, type Vec3 } from './flight3dMath';

export type TerrainCamera3DMode = 'orbit' | 'chase' | 'ridge' | 'top';

export interface Terrain3DBounds {
  center: Vec3;
  spanM: number;
  baseMslM: number;
  maxRelAltM: number;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Converts NED + MSL altitude into local Three.js scene coordinates relative to `baseMslM`
 * (+X = East, +Y = Altitude above baseMslM, -Z = North).
 */
export function terrainNedMslToScene3D(
  northM: number,
  eastM: number,
  altMslM: number,
  baseMslM: number
): Vec3 {
  return {
    x: Number.isFinite(eastM) ? eastM : 0,
    y: Number.isFinite(altMslM - baseMslM) ? altMslM - baseMslM : 0,
    z: Number.isFinite(northM) ? -northM : 0,
  };
}

/**
 * Smoothly interpolates a TerrainFlightSample at continuous timestamp `timeS`.
 */
export function interpolateTerrainSample(
  samples: TerrainFlightSample[],
  timeS: number
): TerrainFlightSample | null {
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

  const s0 = samples[lo];
  const s1 = samples[hi];
  const dt = Math.max(1e-6, s1.t - s0.t);
  const a = clamp((timeS - s0.t) / dt, 0, 1);

  return {
    t: timeS,
    distAlongM: lerp(s0.distAlongM, s1.distAlongM, a),
    n: lerp(s0.n, s1.n, a),
    e: lerp(s0.e, s1.e, a),
    altMsl: lerp(s0.altMsl, s1.altMsl, a),
    groundMsl: lerp(s0.groundMsl, s1.groundMsl, a),
    altAgl: lerp(s0.altAgl, s1.altAgl, a),
    targetAgl: lerp(s0.targetAgl, s1.targetAgl, a),
    nearestObstacleId: a < 0.5 ? s0.nearestObstacleId : s1.nearestObstacleId,
    nearestObstacleLabel: a < 0.5 ? s0.nearestObstacleLabel : s1.nearestObstacleLabel,
    nearestObstacleDistM: lerp(s0.nearestObstacleDistM, s1.nearestObstacleDistM, a),
    obstacleTopMslAtPos: lerp(s0.obstacleTopMslAtPos, s1.obstacleTopMslAtPos, a),
    climbRateMs: lerp(s0.climbRateMs, s1.climbRateMs, a),
    speedMs: lerp(s0.speedMs, s1.speedMs, a),
    roll: lerp(s0.roll, s1.roll, a),
    pitch: lerp(s0.pitch, s1.pitch, a),
    yaw: lerpAngleDeg(s0.yaw, s1.yaw, a),
    lidarRangeM: lerp(s0.lidarRangeM, s1.lidarRangeM, a),
    hazardLevel: a < 0.5 ? s0.hazardLevel : s1.hazardLevel,
  };
}

/**
 * Bilinearly samples terrain elevation (MSL) from a TerrainGridData matrix at (northM, eastM).
 */
export function sampleGridElevationMsl(
  grid: TerrainGridData,
  northM: number,
  eastM: number
): number {
  const half = grid.spanM * 0.5;
  const u = clamp((eastM + half) / Math.max(1e-6, grid.spanM), 0, 1) * (grid.gridN - 1);
  const v = clamp((northM + half) / Math.max(1e-6, grid.spanM), 0, 1) * (grid.gridN - 1);

  const c0 = Math.floor(u);
  const r0 = Math.floor(v);
  const c1 = Math.min(grid.gridN - 1, c0 + 1);
  const r1 = Math.min(grid.gridN - 1, r0 + 1);
  const fu = u - c0;
  const fv = v - r0;

  const z00 = grid.elevationsMsl[r0 * grid.gridN + c0] ?? grid.baseMslM;
  const z10 = grid.elevationsMsl[r0 * grid.gridN + c1] ?? grid.baseMslM;
  const z01 = grid.elevationsMsl[r1 * grid.gridN + c0] ?? grid.baseMslM;
  const z11 = grid.elevationsMsl[r1 * grid.gridN + c1] ?? grid.baseMslM;

  const z0 = lerp(z00, z10, fu);
  const z1 = lerp(z01, z11, fu);
  return lerp(z0, z1, fv);
}

/**
 * Maps normalized terrain elevation t in [0, 1] into natural aviation hypsometric tint RGB [0..1].
 * Lowlands: deep slate-teal / pine valley -> mid slopes: olive/ochre -> ridges: warm stone -> peaks: cool grey-slate.
 */
export function elevationToHypsometricRgb(normHeight: number): [number, number, number] {
  const t = clamp(normHeight, 0, 1);
  const stops: Array<{ t: number; rgb: [number, number, number] }> = [
    { t: 0.0, rgb: [0.11, 0.24, 0.27] },
    { t: 0.28, rgb: [0.17, 0.34, 0.25] },
    { t: 0.58, rgb: [0.38, 0.42, 0.26] },
    { t: 0.82, rgb: [0.52, 0.45, 0.35] },
    { t: 1.0, rgb: [0.68, 0.71, 0.75] },
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (t <= b.t) {
      const f = (t - a.t) / Math.max(1e-6, b.t - a.t);
      return [
        lerp(a.rgb[0], b.rgb[0], f),
        lerp(a.rgb[1], b.rgb[1], f),
        lerp(a.rgb[2], b.rgb[2], f),
      ];
    }
  }
  return stops[stops.length - 1].rgb;
}

export function computeTerrain3DBounds(report: TerrainVerificationReport | null): Terrain3DBounds {
  if (!report) {
    return {
      center: { x: 0, y: 18, z: 0 },
      spanM: 180,
      baseMslM: 100,
      maxRelAltM: 55,
    };
  }
  const baseMslM = report.baseMslM;
  const maxObsTop = report.obstacles.reduce((acc, o) => Math.max(acc, o.topMslM - baseMslM), 30);
  const maxFlight = Math.max(
    report.verified.metrics.maxAltMslM - baseMslM,
    report.baseline.metrics.maxAltMslM - baseMslM
  );
  const maxRelAltM = Math.max(38, maxObsTop, maxFlight);

  return {
    center: { x: 0, y: Math.max(12, maxRelAltM * 0.36), z: 0 },
    spanM: report.grid.spanM,
    baseMslM,
    maxRelAltM,
  };
}

export function computeTerrainCameraPose(
  mode: TerrainCamera3DMode,
  sample: TerrainFlightSample | null,
  bounds: Terrain3DBounds,
  report: TerrainVerificationReport | null
): CameraPresetPose {
  const craftPos = sample
    ? terrainNedMslToScene3D(sample.n, sample.e, sample.altMsl, bounds.baseMslM)
    : bounds.center;

  if (mode === 'chase') {
    const yawRad = ((sample?.yaw ?? 0) * Math.PI) / 180;
    const fwdX = Math.sin(yawRad);
    const fwdZ = -Math.cos(yawRad);
    return {
      position: {
        x: craftPos.x - fwdX * 26,
        y: Math.max(craftPos.y + 11, 14),
        z: craftPos.z - fwdZ * 26,
      },
      target: {
        x: craftPos.x + fwdX * 14,
        y: Math.max(2, craftPos.y - 2),
        z: craftPos.z + fwdZ * 14,
      },
    };
  }

  if (mode === 'ridge') {
    // Low dramatic oblique angle highlighting buildings/ridge relief & AGL laser beam
    const focusObs = report?.obstacles?.[1] ?? report?.obstacles?.[0];
    const focusPos = focusObs
      ? terrainNedMslToScene3D(focusObs.northM, focusObs.eastM, focusObs.baseMslM + focusObs.heightM * 0.55, bounds.baseMslM)
      : bounds.center;
    return {
      position: {
        x: focusPos.x + 64,
        y: Math.max(28, focusPos.y + 18),
        z: focusPos.z + 44,
      },
      target: {
        x: focusPos.x,
        y: Math.max(10, focusPos.y),
        z: focusPos.z,
      },
    };
  }

  if (mode === 'top') {
    const h = Math.max(140, bounds.spanM * 1.15);
    return {
      position: { x: 0, y: h, z: 18 },
      target: { x: 0, y: 4, z: 0 },
    };
  }

  // Default 3/4 tactical aerial framing
  const d = Math.max(88, bounds.spanM * 0.62);
  return {
    position: {
      x: d * 0.82,
      y: Math.max(62, bounds.maxRelAltM * 1.35 + 24),
      z: d * 0.88,
    },
    target: {
      x: 0,
      y: Math.max(12, bounds.maxRelAltM * 0.34),
      z: 0,
    },
  };
}
