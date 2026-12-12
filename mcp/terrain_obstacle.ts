import { normalizeAirframeType, type AirframeType } from './ci_gate.ts';
import { L } from './i18n.ts';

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
  /** Row-major [row * gridN + col], row=0 -> -spanM/2 (South), col=0 -> -spanM/2 (West) */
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

export interface TerrainVerificationRequest {
  preset?: TerrainPresetId | string;
  airframeType?: AirframeType | string;
  targetAglM?: number;
  minSafeAglM?: number;
  safetyBufferM?: number;
  cruiseSpeedMs?: number;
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

interface GaussianHill {
  northM: number;
  eastM: number;
  ampM: number;
  sigmaN: number;
  sigmaE: number;
}

interface PresetBlueprint {
  id: TerrainPresetId;
  name: string;
  description: string;
  baseMslM: number;
  spanM: number;
  hills: GaussianHill[];
  slopeN: number;
  slopeE: number;
  obstacles: Array<{
    id: string;
    label: string;
    kind: ObstacleKind;
    northM: number;
    eastM: number;
    widthM: number;
    depthM: number;
    heightM: number;
  }>;
  waypoints: Array<{ label: string; northM: number; eastM: number }>;
}

const TERRAIN_BLUEPRINTS: Record<TerrainPresetId, PresetBlueprint> = {
  urban_canyon: {
    id: 'urban_canyon',
    name: 'Urban canyon & skyscraper corridor',
    description:
      'AGL-controlled corridor flight between 6 high-rises, a radio tower and a helipad tower on a rising city slope.',
    baseMslM: 110,
    spanM: 180,
    slopeN: 0.045,
    slopeE: 0.02,
    hills: [
      { northM: 28, eastM: 18, ampM: 11.5, sigmaN: 34, sigmaE: 38 },
      { northM: -22, eastM: -26, ampM: 7.5, sigmaN: 28, sigmaE: 30 },
      { northM: 46, eastM: -32, ampM: 9.0, sigmaN: 26, sigmaE: 28 },
    ],
    obstacles: [
      { id: 'BLD-A1', label: 'Finance Tower A', kind: 'building', northM: -18, eastM: -14, widthM: 15, depthM: 14, heightM: 34 },
      { id: 'BLD-B2', label: 'Central Plaza B', kind: 'building', northM: 6, eastM: 4, widthM: 16, depthM: 15, heightM: 39 },
      { id: 'TWR-R1', label: 'GSM relay tower', kind: 'tower', northM: 24, eastM: -18, widthM: 7, depthM: 7, heightM: 44 },
      { id: 'BLD-C3', label: 'Hospital helipad', kind: 'building', northM: 32, eastM: 16, widthM: 18, depthM: 16, heightM: 28 },
      { id: 'BLD-D4', label: 'North Residence', kind: 'building', northM: -6, eastM: 30, widthM: 15, depthM: 14, heightM: 31 },
      { id: 'BLD-E5', label: 'Canyon Tower E', kind: 'building', northM: 46, eastM: -4, widthM: 14, depthM: 14, heightM: 35 },
    ],
    waypoints: [
      { label: 'HOME', northM: -54, eastM: -34 },
      { label: 'WP1', northM: -16, eastM: -10 },
      { label: 'WP2', northM: 12, eastM: 6 },
      { label: 'WP3', northM: 36, eastM: 12 },
      { label: 'WP4', northM: 52, eastM: -18 },
    ],
  },
  mountain_ridge: {
    id: 'mountain_ridge',
    name: 'Mountain ridge & valley crossing (AGL following)',
    description:
      'Laser-altimeter (LiDAR) terrain following over a high valley at 840 m MSL, a ridge climbing +36 m, a summit relay tower and rocky spurs.',
    baseMslM: 840,
    spanM: 200,
    slopeN: 0.14,
    slopeE: 0.03,
    hills: [
      { northM: 10, eastM: 0, ampM: 26.0, sigmaN: 24, sigmaE: 52 },
      { northM: 42, eastM: 22, ampM: 34.0, sigmaN: 28, sigmaE: 36 },
      { northM: -28, eastM: -24, ampM: 14.0, sigmaN: 26, sigmaE: 28 },
      { northM: 28, eastM: -34, ampM: 22.0, sigmaN: 22, sigmaE: 26 },
    ],
    obstacles: [
      { id: 'TWR-M1', label: 'Summit radar mast', kind: 'tower', northM: 12, eastM: 4, widthM: 7, depthM: 7, heightM: 26 },
      { id: 'SP-R1', label: 'West rock spur', kind: 'ridge_spire', northM: -4, eastM: -20, widthM: 14, depthM: 14, heightM: 18 },
      { id: 'SP-R2', label: 'East ridge cliff', kind: 'ridge_spire', northM: 34, eastM: 20, widthM: 16, depthM: 15, heightM: 20 },
      { id: 'TWR-M2', label: 'Weather station', kind: 'tower', northM: 44, eastM: -10, widthM: 6, depthM: 6, heightM: 22 },
      { id: 'BLD-M3', label: 'Mountain lookout hut', kind: 'building', northM: -26, eastM: 18, widthM: 12, depthM: 10, heightM: 13 },
    ],
    waypoints: [
      { label: 'HOME', northM: -60, eastM: -16 },
      { label: 'WP1', northM: -18, eastM: -6 },
      { label: 'WP2', northM: 14, eastM: 4 },
      { label: 'WP3', northM: 42, eastM: 18 },
      { label: 'WP4', northM: 58, eastM: -12 },
    ],
  },
  coastal_industrial: {
    id: 'coastal_industrial',
    name: 'Coastal port & industrial crane corridor',
    description:
      '3D obstacle avoidance around tall storage silos, port crane towers and a control building on a port rising from the coastal cliff.',
    baseMslM: 12,
    spanM: 180,
    slopeN: 0.055,
    slopeE: -0.025,
    hills: [
      { northM: 38, eastM: -26, ampM: 16.5, sigmaN: 28, sigmaE: 34 },
      { northM: 18, eastM: 30, ampM: 9.0, sigmaN: 26, sigmaE: 26 },
      { northM: -30, eastM: 24, ampM: 6.5, sigmaN: 25, sigmaE: 30 },
    ],
    obstacles: [
      { id: 'SIL-1', label: 'LNG storage silo A', kind: 'silo', northM: -14, eastM: -6, widthM: 15, depthM: 15, heightM: 25 },
      { id: 'SIL-2', label: 'LNG storage silo B', kind: 'silo', northM: 4, eastM: -20, widthM: 15, depthM: 15, heightM: 25 },
      { id: 'TWR-C1', label: 'Port crane tower 1', kind: 'tower', northM: 12, eastM: 6, widthM: 8, depthM: 8, heightM: 38 },
      { id: 'BLD-P1', label: 'Port control center', kind: 'building', northM: 28, eastM: 22, widthM: 18, depthM: 14, heightM: 22 },
      { id: 'TWR-C2', label: 'Wind turbine tower', kind: 'tower', northM: 38, eastM: -12, widthM: 8, depthM: 8, heightM: 42 },
      { id: 'SIL-3', label: 'East grain silo', kind: 'silo', northM: -22, eastM: 22, widthM: 14, depthM: 14, heightM: 21 },
    ],
    waypoints: [
      { label: 'HOME', northM: -52, eastM: -28 },
      { label: 'WP1', northM: -14, eastM: -6 },
      { label: 'WP2', northM: 14, eastM: 6 },
      { label: 'WP3', northM: 36, eastM: -6 },
      { label: 'WP4', northM: 48, eastM: 26 },
    ],
  },
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function round(v: number, digits = 2): number {
  const f = Math.pow(10, digits);
  return Math.round(v * f) / f;
}

export function normalizeTerrainPreset(raw: unknown): TerrainPresetId {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'mountain_ridge' || s === 'mountain' || s === 'ridge' || s === 'dag') {
    return 'mountain_ridge';
  }
  if (s === 'coastal_industrial' || s === 'coastal' || s === 'industrial' || s === 'liman') {
    return 'coastal_industrial';
  }
  return 'urban_canyon';
}

/**
 * Evaluates exact smooth terrain elevation in MSL (meters above sea level)
 * at any NED coordinate (northM, eastM).
 */
export function evaluateTerrainElevationMsl(
  preset: TerrainPresetId,
  northM: number,
  eastM: number
): number {
  const bp = TERRAIN_BLUEPRINTS[preset] ?? TERRAIN_BLUEPRINTS.urban_canyon;
  let elev = bp.baseMslM + northM * bp.slopeN + eastM * bp.slopeE;
  for (const h of bp.hills) {
    const dn = northM - h.northM;
    const de = eastM - h.eastM;
    const arg = -0.5 * ((dn * dn) / (h.sigmaN * h.sigmaN) + (de * de) / (h.sigmaE * h.sigmaE));
    elev += h.ampM * Math.exp(arg);
  }
  // Subtle micro-undulation for natural topographic contours
  elev += 0.85 * Math.sin(northM * 0.065) * Math.cos(eastM * 0.055);
  return Math.max(bp.baseMslM - 8, elev);
}

/**
 * Generates a row-major DEM heightfield grid spanning [-spanM/2, +spanM/2] in North & East.
 */
export function sampleTerrainGrid(preset: TerrainPresetId, gridN = 41): TerrainGridData {
  const bp = TERRAIN_BLUEPRINTS[preset] ?? TERRAIN_BLUEPRINTS.urban_canyon;
  const n = clamp(Math.round(gridN), 17, 65);
  const half = bp.spanM * 0.5;
  const elevationsMsl: number[] = [];
  let minMslM = Number.POSITIVE_INFINITY;
  let maxMslM = Number.NEGATIVE_INFINITY;

  for (let row = 0; row < n; row++) {
    const northM = -half + (row / (n - 1)) * bp.spanM;
    for (let col = 0; col < n; col++) {
      const eastM = -half + (col / (n - 1)) * bp.spanM;
      const z = round(evaluateTerrainElevationMsl(preset, northM, eastM), 2);
      elevationsMsl.push(z);
      if (z < minMslM) minMslM = z;
      if (z > maxMslM) maxMslM = z;
    }
  }

  return {
    spanM: bp.spanM,
    gridN: n,
    baseMslM: bp.baseMslM,
    minMslM: round(minMslM, 2),
    maxMslM: round(maxMslM, 2),
    elevationsMsl,
  };
}

export function buildPresetObstacles(preset: TerrainPresetId): TerrainObstacle[] {
  const bp = TERRAIN_BLUEPRINTS[preset] ?? TERRAIN_BLUEPRINTS.urban_canyon;
  return bp.obstacles.map((o) => {
    const baseMslM = round(evaluateTerrainElevationMsl(preset, o.northM, o.eastM), 2);
    const radiusM = round(Math.max(o.widthM, o.depthM) * 0.5, 2);
    return {
      ...o,
      radiusM,
      baseMslM,
      topMslM: round(baseMslM + o.heightM, 2),
    };
  });
}

/**
 * Computes exact signed 3D Euclidean clearance (meters) from an aircraft at (northM, eastM, altMsl)
 * to a 3D obstacle volume. Negative values indicate penetration inside the obstacle.
 */
export function computeObstacleClearanceM(
  northM: number,
  eastM: number,
  altMsl: number,
  obs: TerrainObstacle
): number {
  let horizDist: number;
  if (obs.kind === 'silo' || obs.kind === 'tower' || obs.kind === 'ridge_spire') {
    const radial = Math.hypot(northM - obs.northM, eastM - obs.eastM);
    horizDist = radial - obs.radiusM;
  } else {
    const dn = Math.abs(northM - obs.northM) - obs.depthM * 0.5;
    const de = Math.abs(eastM - obs.eastM) - obs.widthM * 0.5;
    if (dn > 0 || de > 0) {
      horizDist = Math.hypot(Math.max(0, dn), Math.max(0, de));
    } else {
      horizDist = Math.max(dn, de); // negative inside footprint
    }
  }

  const vertAboveTop = altMsl - obs.topMslM;

  // Outside horizontally and/or above roof
  if (horizDist > 0 && vertAboveTop > 0) {
    return Math.hypot(horizDist, vertAboveTop);
  }
  if (horizDist > 0) {
    return horizDist;
  }
  if (vertAboveTop > 0) {
    return vertAboveTop;
  }
  // Inside both footprint and below roof -> negative penetration depth
  return Math.max(horizDist, vertAboveTop);
}

function findNearestObstacle(
  northM: number,
  eastM: number,
  altMsl: number,
  obstacles: TerrainObstacle[]
): {
  obstacle: TerrainObstacle | null;
  clearanceM: number;
  topAtPosMsl: number;
} {
  let bestObs: TerrainObstacle | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  let topAtPosMsl = 0;

  for (const obs of obstacles) {
    const d = computeObstacleClearanceM(northM, eastM, altMsl, obs);
    if (d < bestDist) {
      bestDist = d;
      bestObs = obs;
    }
    const radial = Math.hypot(northM - obs.northM, eastM - obs.eastM);
    if (radial <= obs.radiusM + 4.5 && obs.topMslM > topAtPosMsl) {
      topAtPosMsl = obs.topMslM;
    }
  }

  return {
    obstacle: bestObs,
    clearanceM: Number.isFinite(bestDist) ? bestDist : 999,
    topAtPosMsl,
  };
}

function samplePolyline(
  waypoints: Array<{ northM: number; eastM: number }>,
  numSteps: number
): Array<{ n: number; e: number; headingRad: number; distAlongM: number }> {
  const segLengths: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < waypoints.length - 1; i++) {
    const l = Math.hypot(
      waypoints[i + 1].northM - waypoints[i].northM,
      waypoints[i + 1].eastM - waypoints[i].eastM
    );
    segLengths.push(Math.max(1e-3, l));
    totalLen += l;
  }

  const out: Array<{ n: number; e: number; headingRad: number; distAlongM: number }> = [];
  for (let k = 0; k < numSteps; k++) {
    const frac = k / Math.max(1, numSteps - 1);
    const targetDist = frac * totalLen;
    let acc = 0;
    let segIdx = 0;
    while (segIdx < segLengths.length - 1 && acc + segLengths[segIdx] < targetDist) {
      acc += segLengths[segIdx];
      segIdx++;
    }
    const localFrac = clamp((targetDist - acc) / segLengths[segIdx], 0, 1);
    const a = waypoints[segIdx];
    const b = waypoints[segIdx + 1];
    const n = a.northM + (b.northM - a.northM) * localFrac;
    const e = a.eastM + (b.eastM - a.eastM) * localFrac;
    const headingRad = Math.atan2(b.eastM - a.eastM, b.northM - a.northM);
    out.push({ n, e, headingRad, distAlongM: targetDist });
  }
  return out;
}

function buildPhaseMetricsAndEvents(
  samples: TerrainFlightSample[],
  minSafeAglM: number,
  safetyBufferM: number
): { metrics: TerrainPhaseMetrics; events: TerrainConflictEvent[] } {
  let minAglM = Number.POSITIVE_INFINITY;
  let maxAglM = Number.NEGATIVE_INFINITY;
  let sumAgl = 0;
  let maxAltMslM = Number.NEGATIVE_INFINITY;
  let minObstacleClearanceM = Number.POSITIVE_INFINITY;
  let cfitBreachCount = 0;
  let lowAglCount = 0;
  let obstacleBreachCount = 0;
  let maxClimbRateMs = 0;
  let totalPathLengthM = 0;
  const events: TerrainConflictEvent[] = [];

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.altAgl < minAglM) minAglM = s.altAgl;
    if (s.altAgl > maxAglM) maxAglM = s.altAgl;
    sumAgl += s.altAgl;
    if (s.altMsl > maxAltMslM) maxAltMslM = s.altMsl;
    if (s.nearestObstacleDistM < minObstacleClearanceM) {
      minObstacleClearanceM = s.nearestObstacleDistM;
    }
    if (Math.abs(s.climbRateMs) > maxClimbRateMs) {
      maxClimbRateMs = Math.abs(s.climbRateMs);
    }
    if (i > 0) {
      const prev = samples[i - 1];
      totalPathLengthM += Math.hypot(s.n - prev.n, s.e - prev.e, s.altMsl - prev.altMsl);
    }

    if (s.altAgl <= 0.5) {
      cfitBreachCount++;
      if (events.length < 8 && (events.length === 0 || s.t - events[events.length - 1].t >= 1.4)) {
        events.push({
          t: s.t,
          kind: 'CFIT_TERRAIN',
          northM: s.n,
          eastM: s.e,
          altMsl: s.altMsl,
          altAgl: s.altAgl,
          clearanceM: s.altAgl,
          obstacleId: null,
          detail: L(`Controlled flight into terrain (CFIT) risk: AGL ${s.altAgl.toFixed(1)} m (ground ${s.groundMsl.toFixed(1)} m MSL)`, `Arazi çarpma (CFIT) riski — AGL ${s.altAgl.toFixed(1)} m (Zemin ${s.groundMsl.toFixed(1)} m MSL)`),
        });
      }
    } else if (s.altAgl < minSafeAglM) {
      lowAglCount++;
      if (events.length < 8 && (events.length === 0 || s.t - events[events.length - 1].t >= 1.6)) {
        events.push({
          t: s.t,
          kind: 'LOW_AGL',
          northM: s.n,
          eastM: s.e,
          altMsl: s.altMsl,
          altAgl: s.altAgl,
          clearanceM: s.altAgl,
          obstacleId: null,
          detail: L(`Low AGL violation: ${s.altAgl.toFixed(1)} m < ${minSafeAglM.toFixed(1)} m safety floor`, `Düşük AGL ihlali — ${s.altAgl.toFixed(1)} m < ${minSafeAglM.toFixed(1)} m güvenlik tabanı`),
        });
      }
    }

    if (s.nearestObstacleDistM < safetyBufferM) {
      obstacleBreachCount++;
      const isCollision = s.nearestObstacleDistM <= 0.5;
      if (events.length < 10 && (events.length === 0 || s.t - events[events.length - 1].t >= 1.4)) {
        events.push({
          t: s.t,
          kind: isCollision ? 'OBSTACLE_COLLISION' : 'OBSTACLE_PROXIMITY',
          northM: s.n,
          eastM: s.e,
          altMsl: s.altMsl,
          altAgl: s.altAgl,
          clearanceM: s.nearestObstacleDistM,
          obstacleId: s.nearestObstacleId,
          detail: isCollision
            ? L(`Collision with ${s.nearestObstacleLabel ?? L('Obstacle', 'Engel')} (${s.nearestObstacleDistM.toFixed(1)} m)`, `${s.nearestObstacleLabel ?? L('Obstacle', 'Engel')} çarpışması (${s.nearestObstacleDistM.toFixed(1)} m)`)
            : L(`${s.nearestObstacleLabel ?? L('Obstacle', 'Engel')} buffer violation (${s.nearestObstacleDistM.toFixed(1)} m < ${safetyBufferM.toFixed(1)} m)`, `${s.nearestObstacleLabel ?? L('Obstacle', 'Engel')} tampon ihlali (${s.nearestObstacleDistM.toFixed(1)} m < ${safetyBufferM.toFixed(1)} m)`),
        });
      }
    }
  }

  return {
    metrics: {
      minAglM: round(minAglM, 2),
      maxAglM: round(maxAglM, 2),
      meanAglM: round(sumAgl / Math.max(1, samples.length), 2),
      maxAltMslM: round(maxAltMslM, 2),
      minObstacleClearanceM: round(minObstacleClearanceM, 2),
      cfitBreachCount,
      lowAglCount,
      obstacleBreachCount,
      maxClimbRateMs: round(maxClimbRateMs, 2),
      totalPathLengthM: round(totalPathLengthM, 1),
    },
    events,
  };
}

function buildArdupilotTerrainParams(
  preset: TerrainPresetId,
  targetAglM: number,
  minSafeAglM: number,
  safetyBufferM: number,
  maxClimbRateMs: number
): string {
  const speedUpCmS = Math.round(clamp(Math.max(2.5, maxClimbRateMs * 1.25), 2.5, 6.0) * 100);
  const lookAheadM = preset === 'mountain_ridge' ? 35 : 25;
  return [
    `# AeroVerify ArduPilot Terrain-Following & 3D Obstacle Avoidance Parameters`,
    `# Preset: ${preset} | Target AGL: ${targetAglM.toFixed(1)} m | Min Safe AGL: ${minSafeAglM.toFixed(1)} m`,
    `TERRAIN_ENABLE,1`,
    `TERRAIN_FOLLOW,1`,
    `TERRAIN_SPACING,15`,
    `TERRAIN_MARGIN,${round(minSafeAglM, 1)}`,
    `TERRAIN_LOOKAHD,${lookAheadM}`,
    `RNGFND1_TYPE,20`,
    `RNGFND1_MAX_CM,${Math.round(Math.max(40, targetAglM * 2.5) * 100)}`,
    `AVOID_ENABLE,7`,
    `AVOID_MARGIN,${round(safetyBufferM, 1)}`,
    `OA_TYPE,1`,
    `OA_MARGIN_MAX,${round(safetyBufferM + 2.0, 1)}`,
    `WPNAV_SPEED_UP,${speedUpCmS}`,
  ].join('\n');
}

function buildPx4TerrainParams(
  preset: TerrainPresetId,
  targetAglM: number,
  minSafeAglM: number,
  safetyBufferM: number,
  maxClimbRateMs: number
): string {
  const maxUp = round(clamp(Math.max(2.8, maxClimbRateMs * 1.25), 2.8, 6.0), 1);
  return [
    `# AeroVerify PX4 Terrain & Collision Prevention Parameters (QGroundControl TSV)`,
    `# Preset: ${preset} | Target AGL: ${targetAglM.toFixed(1)} m | Buffer: ${safetyBufferM.toFixed(1)} m`,
    `# Vehicle-Id\tComponent-Id\tName\tValue\tType`,
    `1\t1\tMPC_ALT_MODE\t2\t6`,
    `1\t1\tEKF2_HGT_REF\t2\t6`,
    `1\t1\tEKF2_RNG_CTRL\t2\t6`,
    `1\t1\tCP_DIST\t${round(safetyBufferM, 1)}\t9`,
    `1\t1\tCP_DELAY\t0.25\t9`,
    `1\t1\tMPC_Z_VEL_MAX_UP\t${maxUp}\t9`,
    `1\t1\tMIS_TAKEOFF_ALT\t${round(Math.max(minSafeAglM + 4, targetAglM), 1)}\t9`,
  ].join('\n');
}

/**
 * Runs dual-phase 3D Terrain DEM & Obstacle Verification:
 *  1) Baseline constant barometric MSL flight (shows CFIT & 3D obstacle collision hazards)
 *  2) Verified LiDAR AGL Terrain-Following + 3D Obstacle Avoidance corridor (zero breaches)
 */
export function runTerrainObstacleVerification(
  rawReq: TerrainVerificationRequest = {}
): TerrainVerificationReport {
  const preset = normalizeTerrainPreset(rawReq.preset);
  const airframeType = normalizeAirframeType(rawReq.airframeType);
  const bp = TERRAIN_BLUEPRINTS[preset];

  const targetAglM = clamp(Number(rawReq.targetAglM ?? 18), 8, 45);
  const minSafeAglM = clamp(Number(rawReq.minSafeAglM ?? 8), 3, Math.min(25, targetAglM - 2));
  const safetyBufferM = clamp(Number(rawReq.safetyBufferM ?? 7.5), 3, 20);
  const cruiseSpeedMs = clamp(Number(rawReq.cruiseSpeedMs ?? (airframeType === 'fixed_wing' ? 14 : 9.5)), 5, 22);

  const grid = sampleTerrainGrid(preset, 41);
  const obstacles = buildPresetObstacles(preset);
  const waypoints: TerrainWaypoint[] = bp.waypoints.map((w, idx) => ({
    seq: idx,
    label: w.label,
    northM: w.northM,
    eastM: w.eastM,
    groundMslM: round(evaluateTerrainElevationMsl(preset, w.northM, w.eastM), 2),
    targetAglM,
  }));

  const numSteps = 96;
  const nominalPath = samplePolyline(bp.waypoints, numSteps);
  const totalNominalDist = nominalPath[nominalPath.length - 1]?.distAlongM ?? 120;
  const durationS = round(Math.max(12, totalNominalDist / cruiseSpeedMs), 2);
  const dt = durationS / Math.max(1, numSteps - 1);

  const homeGroundMsl = evaluateTerrainElevationMsl(
    preset,
    bp.waypoints[0].northM,
    bp.waypoints[0].eastM
  );
  const baselineFixedMsl = homeGroundMsl + targetAglM;

  // PHASE 1: Baseline constant barometric MSL (no terrain following, no 3D obstacle avoidance)
  const baselineSamples: TerrainFlightSample[] = [];
  for (let i = 0; i < numSteps; i++) {
    const pt = nominalPath[i];
    const t = round(i * dt, 2);
    const groundMsl = evaluateTerrainElevationMsl(preset, pt.n, pt.e);
    // Slight realistic barometric drift +/- 0.6 m
    const altMsl = baselineFixedMsl + 0.55 * Math.sin(t * 0.45);
    const altAgl = altMsl - groundMsl;
    const near = findNearestObstacle(pt.n, pt.e, altMsl, obstacles);
    const yawDeg = ((pt.headingRad * 180) / Math.PI + 360) % 360;
    const hazardLevel: TerrainHazardLevel =
      altAgl < minSafeAglM || near.clearanceM < safetyBufferM
        ? 'BREACH'
        : altAgl < minSafeAglM + 3 || near.clearanceM < safetyBufferM + 3
          ? 'CAUTION'
          : 'SAFE';

    baselineSamples.push({
      t,
      distAlongM: round(pt.distAlongM, 1),
      n: round(pt.n, 2),
      e: round(pt.e, 2),
      altMsl: round(altMsl, 2),
      groundMsl: round(groundMsl, 2),
      altAgl: round(altAgl, 2),
      targetAgl: targetAglM,
      nearestObstacleId: near.obstacle?.id ?? null,
      nearestObstacleLabel: near.obstacle?.label ?? null,
      nearestObstacleDistM: round(near.clearanceM, 2),
      obstacleTopMslAtPos: round(near.topAtPosMsl, 2),
      climbRateMs: round(0.55 * 0.45 * Math.cos(t * 0.45), 2),
      speedMs: round(cruiseSpeedMs, 2),
      roll: round(Math.sin(t * 0.7) * 3.5, 1),
      pitch: round(-5.2, 1),
      yaw: round(yawDeg, 1),
      lidarRangeM: round(Math.max(0, altAgl), 2),
      hazardLevel,
    });
  }

  // PHASE 2: Verified LiDAR AGL Terrain-Following + 3D Obstacle Avoidance
  // Step 2a: Compute smooth lateral obstacle avoidance offsets using potential-field deflection
  const avoidedCoords: Array<{ n: number; e: number; distAlongM: number }> = [];
  for (let i = 0; i < numSteps; i++) {
    const pt = nominalPath[i];
    let n = pt.n;
    let e = pt.e;

    // Endpoints stay pinned to HOME and final WP
    const endFade = Math.sin((i / Math.max(1, numSteps - 1)) * Math.PI);
    const lateralWeight = Math.min(1, endFade * 3.2);

    if (lateralWeight > 0.01) {
      // Iteratively push horizontally clear of any tall obstacle unless we prefer flying well over it
      for (let pass = 0; pass < 4; pass++) {
        for (const obs of obstacles) {
          const dn = n - obs.northM;
          const de = e - obs.eastM;
          const dist = Math.hypot(dn, de);
          const safeHoriz = obs.radiusM + safetyBufferM + 4.5;
          if (dist < safeHoriz) {
            // Choose consistent detour side perpendicular to track heading if nearly head-on
            let ux = dist > 0.5 ? dn / dist : -Math.sin(pt.headingRad);
            let uy = dist > 0.5 ? de / dist : Math.cos(pt.headingRad);
            const cross = Math.cos(pt.headingRad) * de - Math.sin(pt.headingRad) * dn;
            if (Math.abs(cross) < 2.2) {
              // Steer consistently to the right of track to avoid dead-center saddle
              ux = -Math.sin(pt.headingRad);
              uy = Math.cos(pt.headingRad);
            }
            const push = (safeHoriz - dist) * 0.78 * lateralWeight;
            n += ux * push;
            e += uy * push;
          }
        }
      }
    }
    avoidedCoords.push({ n, e, distAlongM: pt.distAlongM });
  }

  // Smooth the lateral trajectory with 3 passes of 3-point Gaussian filter (preserving start/end)
  for (let pass = 0; pass < 4; pass++) {
    const next = avoidedCoords.map((c) => ({ ...c }));
    for (let i = 1; i < numSteps - 1; i++) {
      next[i].n = 0.25 * avoidedCoords[i - 1].n + 0.5 * avoidedCoords[i].n + 0.25 * avoidedCoords[i + 1].n;
      next[i].e = 0.25 * avoidedCoords[i - 1].e + 0.5 * avoidedCoords[i].e + 0.25 * avoidedCoords[i + 1].e;
    }
    for (let i = 0; i < numSteps; i++) {
      avoidedCoords[i] = next[i];
    }
  }

  // Step 2b: Compute required MSL floor along the avoided path (terrain look-ahead + vertical obstacle roof margin)
  const requiredMsl: number[] = [];
  for (let i = 0; i < numSteps; i++) {
    // Look-ahead window across [i-2 .. i+5] for predictive terrain-following climb
    let localPeakGround = evaluateTerrainElevationMsl(preset, avoidedCoords[i].n, avoidedCoords[i].e);
    for (let j = Math.max(0, i - 2); j <= Math.min(numSteps - 1, i + 5); j++) {
      const g = evaluateTerrainElevationMsl(preset, avoidedCoords[j].n, avoidedCoords[j].e);
      if (g > localPeakGround) localPeakGround = g;
    }
    let reqMsl = localPeakGround + targetAglM;

    // Also verify 3D obstacle clearance; if still closer than safetyBuffer + 1.5m horizontally, climb over roof + margin
    const pt = avoidedCoords[i];
    for (const obs of obstacles) {
      const radial = Math.hypot(pt.n - obs.northM, pt.e - obs.eastM);
      if (radial < obs.radiusM + safetyBufferM + 2.5) {
        const roofClearMsl = obs.topMslM + safetyBufferM + 2.5;
        if (roofClearMsl > reqMsl) reqMsl = roofClearMsl;
      }
    }
    requiredMsl.push(reqMsl);
  }

  // Smooth required MSL upward-envelope so climb/descent rates stay smooth & never dip below floor
  const smoothMsl = [...requiredMsl];
  for (let pass = 0; pass < 4; pass++) {
    const copy = [...smoothMsl];
    for (let i = 1; i < numSteps - 1; i++) {
      const avg = 0.25 * copy[i - 1] + 0.5 * copy[i] + 0.25 * copy[i + 1];
      // Preserve safety floor strictly
      const g = evaluateTerrainElevationMsl(preset, avoidedCoords[i].n, avoidedCoords[i].e);
      smoothMsl[i] = Math.max(avg, g + Math.max(minSafeAglM + 2.5, targetAglM - 1.5), requiredMsl[i] - 0.8);
    }
  }

  // Final strict safety guarantee pass (enforce exact minSafeAglM & safetyBufferM)
  for (let i = 0; i < numSteps; i++) {
    const pt = avoidedCoords[i];
    const g = evaluateTerrainElevationMsl(preset, pt.n, pt.e);
    if (smoothMsl[i] < g + minSafeAglM + 1.5) {
      smoothMsl[i] = g + minSafeAglM + 1.5;
    }
    for (const obs of obstacles) {
      const d = computeObstacleClearanceM(pt.n, pt.e, smoothMsl[i], obs);
      if (d < safetyBufferM + 1.2) {
        smoothMsl[i] = Math.max(smoothMsl[i], obs.topMslM + safetyBufferM + 1.5);
      }
    }
  }

  // Bidirectional upper-envelope climb/descent rate smoother (only lifts -> preserves 100% clearance)
  const maxStepDz = 4.2 * dt;
  for (let i = numSteps - 2; i >= 0; i--) {
    if (smoothMsl[i] < smoothMsl[i + 1] - maxStepDz) {
      smoothMsl[i] = smoothMsl[i + 1] - maxStepDz;
    }
  }
  for (let i = 1; i < numSteps; i++) {
    if (smoothMsl[i] < smoothMsl[i - 1] - maxStepDz) {
      smoothMsl[i] = smoothMsl[i - 1] - maxStepDz;
    }
  }

  const verifiedSamples: TerrainFlightSample[] = [];
  for (let i = 0; i < numSteps; i++) {
    const pt = avoidedCoords[i];
    const t = round(i * dt, 2);
    const altMsl = smoothMsl[i];
    const groundMsl = evaluateTerrainElevationMsl(preset, pt.n, pt.e);
    const altAgl = altMsl - groundMsl;
    const near = findNearestObstacle(pt.n, pt.e, altMsl, obstacles);

    const prev = avoidedCoords[Math.max(0, i - 1)];
    const next = avoidedCoords[Math.min(numSteps - 1, i + 1)];
    const segSpanDt = Math.max(1e-3, (Math.min(numSteps - 1, i + 1) - Math.max(0, i - 1)) * dt);
    const vn = (next.n - prev.n) / segSpanDt;
    const ve = (next.e - prev.e) / segSpanDt;
    const vz = (smoothMsl[Math.min(numSteps - 1, i + 1)] - smoothMsl[Math.max(0, i - 1)]) / segSpanDt;
    const horizSpeed = Math.hypot(vn, ve);
    const yawRad = Math.atan2(ve, vn);
    const yawDeg = ((yawRad * 180) / Math.PI + 360) % 360;

    // Estimate bank angle from heading turn rate
    let rollDeg = 0;
    if (i > 0 && i < numSteps - 1) {
      const prevYaw = Math.atan2(pt.e - prev.e, pt.n - prev.n);
      const nextYaw = Math.atan2(next.e - pt.e, next.n - pt.n);
      let dYaw = nextYaw - prevYaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      const yawRate = dYaw / Math.max(0.05, dt);
      rollDeg = clamp(((yawRate * horizSpeed) / 9.81) * (180 / Math.PI), -24, 24);
    }
    const pitchDeg = clamp(-4.5 + vz * 2.2, -16, 14);

    const hazardLevel: TerrainHazardLevel =
      altAgl < minSafeAglM || near.clearanceM < safetyBufferM
        ? 'BREACH'
        : altAgl < minSafeAglM + 2.5 || near.clearanceM < safetyBufferM + 2.0
          ? 'CAUTION'
          : 'SAFE';

    verifiedSamples.push({
      t,
      distAlongM: round(pt.distAlongM, 1),
      n: round(pt.n, 2),
      e: round(pt.e, 2),
      altMsl: round(altMsl, 2),
      groundMsl: round(groundMsl, 2),
      altAgl: round(altAgl, 2),
      targetAgl: targetAglM,
      nearestObstacleId: near.obstacle?.id ?? null,
      nearestObstacleLabel: near.obstacle?.label ?? null,
      nearestObstacleDistM: round(near.clearanceM, 2),
      obstacleTopMslAtPos: round(near.topAtPosMsl, 2),
      climbRateMs: round(vz, 2),
      speedMs: round(Math.hypot(horizSpeed, vz), 2),
      roll: round(rollDeg, 1),
      pitch: round(pitchDeg, 1),
      yaw: round(yawDeg, 1),
      lidarRangeM: round(Math.max(0, altAgl), 2),
      hazardLevel,
    });
  }

  const baselineEval = buildPhaseMetricsAndEvents(baselineSamples, minSafeAglM, safetyBufferM);
  const verifiedEval = buildPhaseMetricsAndEvents(verifiedSamples, minSafeAglM, safetyBufferM);

  const baselinePhase: TerrainPhaseResult = {
    mode: 'baseline_msl',
    label: L('Raw fixed MSL (terrain following off)', 'Ham Sabit MSL (Arazi Takibi Kapalı)'),
    samples: baselineSamples,
    metrics: baselineEval.metrics,
    events: baselineEval.events,
  };

  const verifiedPhase: TerrainPhaseResult = {
    mode: 'terrain_following_avoidance',
    label: L('Verified AGL terrain following & 3D avoidance', 'Doğrulanmış AGL Arazi Takibi & 3B Kaçınma'),
    samples: verifiedSamples,
    metrics: verifiedEval.metrics,
    events: verifiedEval.events,
  };

  // Compute verdict & score on the verified trajectory
  let score = 100;
  if (verifiedPhase.metrics.cfitBreachCount > 0) score -= 50;
  if (verifiedPhase.metrics.obstacleBreachCount > 0) score -= 35;
  if (verifiedPhase.metrics.lowAglCount > 0) score -= 20;
  if (verifiedPhase.metrics.maxClimbRateMs > 6.5) score -= 8;
  score = clamp(Math.round(score), 0, 100);

  const verdict: 'PASS' | 'WARN' | 'FAIL' =
    verifiedPhase.metrics.cfitBreachCount === 0 &&
    verifiedPhase.metrics.obstacleBreachCount === 0 &&
    verifiedPhase.metrics.lowAglCount === 0
      ? 'PASS'
      : verifiedPhase.metrics.cfitBreachCount === 0 && score >= 65
        ? 'WARN'
        : 'FAIL';

  const baselineTotalBreaches =
    baselinePhase.metrics.cfitBreachCount +
    baselinePhase.metrics.lowAglCount +
    baselinePhase.metrics.obstacleBreachCount;

  const summary =
    L(`${bp.name} (${airframeType}): the raw fixed-MSL flight had ${baselineTotalBreaches} violations `, `${bp.name} (${airframeType}): Ham sabit MSL uçuşta ${baselineTotalBreaches} ihlal `) +
    L(`(min AGL ${baselinePhase.metrics.minAglM.toFixed(1)} m, min obstacle ${baselinePhase.metrics.minObstacleClearanceM.toFixed(1)} m). `, `(Min AGL ${baselinePhase.metrics.minAglM.toFixed(1)} m, Min Engel ${baselinePhase.metrics.minObstacleClearanceM.toFixed(1)} m) tespit edildi. `) +
    L('AGL LiDAR terrain following + 3D obstacle avoidance gave 0 CFIT / 0 collisions, ', 'AGL LiDAR arazi takibi + 3B engel kaçınma ile 0 CFIT / 0 çarpışma, ') +
    L(`with min AGL ${verifiedPhase.metrics.minAglM.toFixed(1)} m and min obstacle distance ${verifiedPhase.metrics.minObstacleClearanceM.toFixed(1)} m.`, `Min AGL ${verifiedPhase.metrics.minAglM.toFixed(1)} m ve Min Engel Mesafesi ${verifiedPhase.metrics.minObstacleClearanceM.toFixed(1)} m sağlandı.`);

  return {
    preset,
    presetName: bp.name,
    description: bp.description,
    airframeType,
    baseMslM: bp.baseMslM,
    targetAglM,
    minSafeAglM,
    safetyBufferM,
    durationS,
    grid,
    obstacles,
    waypoints,
    baseline: baselinePhase,
    verified: verifiedPhase,
    verdict,
    score,
    summary,
    ardupilotTerrainParams: buildArdupilotTerrainParams(
      preset,
      targetAglM,
      minSafeAglM,
      safetyBufferM,
      verifiedPhase.metrics.maxClimbRateMs
    ),
    px4TerrainParams: buildPx4TerrainParams(
      preset,
      targetAglM,
      minSafeAglM,
      safetyBufferM,
      verifiedPhase.metrics.maxClimbRateMs
    ),
    generatedAt: new Date().toISOString(),
  };
}
