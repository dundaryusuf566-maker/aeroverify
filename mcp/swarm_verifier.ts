import {
  AIRFRAME_PROFILES,
  normalizeAirframeType,
  type AirframeType,
} from './ci_gate.ts';
import { L } from './i18n.ts';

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

export interface SwarmVerificationRequest {
  preset?: string;
  strategy?: string;
  vehicleCount?: number;
  minSeparationM?: number;
  airframeType?: string;
  windNorthMps?: number;
  seed?: number;
}

export interface SanitizedSwarmRequest {
  preset: SwarmPresetId;
  strategy: SwarmDeconflictionStrategy;
  vehicleCount: number;
  minSeparationM: number;
  airframeType: AirframeType;
  windNorthMps: number;
  seed: number;
}

export interface SwarmVerificationDeps {
  runSingleSitlMission: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

const ALLOWED_PRESETS = new Set<SwarmPresetId>([
  'crossing_corridor',
  'v_formation_nfz',
  'perimeter_swarm',
]);

const ALLOWED_STRATEGIES = new Set<SwarmDeconflictionStrategy>([
  'hybrid_3d',
  'altitude_layering',
  'lateral_offset',
]);

const PRESET_LABELS: Record<SwarmPresetId, string> = {
  crossing_corridor: 'Crossing corridor intersection',
  v_formation_nfz: 'V formation + NFZ avoidance',
  perimeter_swarm: 'Perimeter patrol swarm',
};

const STRATEGY_LABELS: Record<SwarmDeconflictionStrategy, string> = {
  hybrid_3d: 'Hybrid 3D (altitude + lateral + NFZ)',
  altitude_layering: 'Vertical altitude layering (ΔZ)',
  lateral_offset: 'Lateral corridor separation',
};

const VEHICLE_COLORS = ['#06b6d4', '#10b981', '#f59e0b', '#a855f7', '#f43f5e'];

function getAirframeLabel(type: AirframeType): string {
  return AIRFRAME_PROFILES.find((p) => p.id === type)?.label ?? type;
}

export function sanitizeSwarmRequest(raw: SwarmVerificationRequest = {}): SanitizedSwarmRequest {
  const presetCandidate = typeof raw.preset === 'string' ? raw.preset.trim().toLowerCase() : '';
  const preset: SwarmPresetId = ALLOWED_PRESETS.has(presetCandidate as SwarmPresetId)
    ? (presetCandidate as SwarmPresetId)
    : 'crossing_corridor';

  const strategyCandidate = typeof raw.strategy === 'string' ? raw.strategy.trim().toLowerCase() : '';
  const strategy: SwarmDeconflictionStrategy = ALLOWED_STRATEGIES.has(
    strategyCandidate as SwarmDeconflictionStrategy
  )
    ? (strategyCandidate as SwarmDeconflictionStrategy)
    : 'hybrid_3d';

  const defaultCount = preset === 'perimeter_swarm' ? 5 : preset === 'v_formation_nfz' ? 4 : 3;
  const rawCount = Number(raw.vehicleCount);
  const vehicleCount = Number.isFinite(rawCount)
    ? Math.max(2, Math.min(5, Math.round(rawCount)))
    : defaultCount;

  const rawSep = Number(raw.minSeparationM);
  const minSeparationM = Number.isFinite(rawSep)
    ? Number(Math.max(4, Math.min(20, rawSep)).toFixed(1))
    : 8.0;

  const airframeType = normalizeAirframeType(raw.airframeType);

  const rawWind = Number(raw.windNorthMps);
  const windNorthMps = Number.isFinite(rawWind)
    ? Number(Math.max(-14, Math.min(14, rawWind)).toFixed(1))
    : -3.5;

  const rawSeed = Number(raw.seed);
  const seed = Number.isFinite(rawSeed) ? Math.max(1, Math.min(99999, Math.round(rawSeed))) : 420;

  return {
    preset,
    strategy,
    vehicleCount,
    minSeparationM,
    airframeType,
    windNorthMps,
    seed,
  };
}

interface VehiclePlanSpec {
  sysid: number;
  callsign: string;
  color: string;
  airframeType: AirframeType;
  startPos: { northM: number; eastM: number; altM: number };
  waypoints: SwarmWaypoint[];
  cruiseSpeedMps: number;
  assignedLayerAltM: number;
  geofenceAction: 'NONE' | 'AVOID_AND_CLAMP';
}

function buildSwarmPresetGeometry(req: SanitizedSwarmRequest): {
  geofenceRadiusM: number;
  geofenceMaxAltM: number;
  noFlyZones: SwarmNoFlyZone[];
  baselineSpecs: VehiclePlanSpec[];
  deconflictedSpecs: VehiclePlanSpec[];
} {
  const geofenceRadiusM = 68;
  const geofenceMaxAltM = 95;
  const noFlyZones: SwarmNoFlyZone[] =
    req.preset === 'v_formation_nfz'
      ? [{ centerNorthM: 4, centerEastM: 0, radiusM: 11 }]
      : req.preset === 'perimeter_swarm'
        ? [{ centerNorthM: 0, centerEastM: 0, radiusM: 9 }]
        : [{ centerNorthM: 20, centerEastM: 20, radiusM: 9 }];

  const fleetAirframes: AirframeType[] = [
    req.airframeType,
    req.airframeType === 'quadcopter_x' ? 'hexacopter_heavy' : req.airframeType,
    req.airframeType,
    req.airframeType === 'fixed_wing' ? 'vtol_quadplane' : req.airframeType,
    req.airframeType,
  ];

  // Vertical spacing safely above minSeparationM + altitude tracking margin
  const verticalStepM = Math.max(req.minSeparationM + 3.2, 10.5);
  const lateralStepM = Math.max(req.minSeparationM + 5.5, 13.5);
  const baseAltM = 22;

  const baselineSpecs: VehiclePlanSpec[] = [];
  const deconflictedSpecs: VehiclePlanSpec[] = [];

  for (let i = 0; i < req.vehicleCount; i++) {
    const sysid = i + 1;
    const callsign = `AERO-0${sysid}`;
    const color = VEHICLE_COLORS[i % VEHICLE_COLORS.length];
    const af = fleetAirframes[i % fleetAirframes.length];

    // 1) Baseline (uncoordinated — same altitude, crossing hub or NFZ)
    let bStart = { northM: 0, eastM: 0, altM: baseAltM };
    let bWaypoints: SwarmWaypoint[] = [];

    if (req.preset === 'crossing_corridor') {
      const crossingAnglesDeg = [180, 270, 225, 135, 315];
      const rad = (crossingAnglesDeg[i % crossingAnglesDeg.length] * Math.PI) / 180;
      const r = 30;
      const sn = Number((Math.cos(rad) * r).toFixed(1));
      const se = Number((Math.sin(rad) * r).toFixed(1));
      bStart = { northM: sn, eastM: se, altM: baseAltM };
      bWaypoints = [
        { northM: 0, eastM: 0, altM: baseAltM, holdS: 0 },
        { northM: Number((-sn).toFixed(1)), eastM: Number((-se).toFixed(1)), altM: baseAltM, holdS: 1.5 },
      ];
    } else if (req.preset === 'v_formation_nfz') {
      const side = i === 0 ? 0 : i % 2 === 1 ? -Math.ceil(i / 2) : Math.ceil(i / 2);
      const sn = Number((-32 - Math.abs(side) * 2.5).toFixed(1));
      const se = Number((side * 3.8).toFixed(1));
      bStart = { northM: sn, eastM: se, altM: baseAltM };
      bWaypoints = [
        { northM: 4, eastM: Number((side * 1.4).toFixed(1)), altM: baseAltM, holdS: 0 },
        { northM: 32, eastM: Number((side * 2.5).toFixed(1)), altM: baseAltM, holdS: 1.5 },
      ];
    } else {
      // perimeter_swarm: symmetric radial spokes crossing central hub + NFZ
      const angleRad = (i * (2 * Math.PI)) / req.vehicleCount;
      const r = 32;
      const sn = Number((Math.cos(angleRad) * r).toFixed(1));
      const se = Number((Math.sin(angleRad) * r).toFixed(1));
      bStart = { northM: sn, eastM: se, altM: baseAltM };
      bWaypoints = [
        { northM: 0, eastM: 0, altM: baseAltM, holdS: 0 },
        { northM: Number((-sn).toFixed(1)), eastM: Number((-se).toFixed(1)), altM: baseAltM, holdS: 1.5 },
      ];
    }

    baselineSpecs.push({
      sysid,
      callsign,
      color,
      airframeType: af,
      startPos: bStart,
      waypoints: bWaypoints,
      cruiseSpeedMps: 6.2,
      assignedLayerAltM: baseAltM,
      geofenceAction: 'NONE',
    });

    // 2) Deconflicted plan according to strategy
    const layerAltM =
      req.strategy === 'lateral_offset'
        ? baseAltM
        : Number(Math.min(geofenceMaxAltM - 8, 15 + i * verticalStepM).toFixed(1));
    const speedMps = Number((5.2 + (i % 3) * 0.7).toFixed(1));

    let dStart = { ...bStart, altM: layerAltM };
    let dWaypoints: SwarmWaypoint[] = [];

    if (req.strategy === 'lateral_offset') {
      // Dedicated non-crossing parallel corridors safely outside NFZs and spaced >= lateralStepM
      const centeredIdx = i - (req.vehicleCount - 1) / 2;
      if (req.preset === 'v_formation_nfz') {
        // Split left & right around central NFZ (radius 11m at N=4,E=0)
        const laneE =
          centeredIdx < 0
            ? Number((-17.5 + (centeredIdx + 0.5) * lateralStepM).toFixed(1))
            : Number((17.5 + (centeredIdx - 0.5) * lateralStepM).toFixed(1));
        const clampedE = Math.max(-44, Math.min(44, laneE));
        dStart = { northM: -32, eastM: clampedE, altM: baseAltM };
        dWaypoints = [
          { northM: 4, eastM: clampedE, altM: baseAltM, holdS: 0 },
          { northM: 32, eastM: clampedE, altM: baseAltM, holdS: 1.5 },
        ];
      } else {
        // Non-crossing parallel transit lanes well outside central/corner NFZs
        const laneShiftE = req.preset === 'crossing_corridor' ? -7.5 : 0;
        const laneE = Number((centeredIdx * lateralStepM + laneShiftE).toFixed(1));
        const clampedE = Math.max(-46, Math.min(46, laneE));
        // Avoid NFZ at (0,0,r=9) for perimeter_swarm by shifting inner lane outside r=14m
        const finalE =
          req.preset === 'perimeter_swarm'
            ? Number(((centeredIdx >= 0 ? 1 : -1) * (14.5 + Math.floor(Math.abs(centeredIdx)) * lateralStepM)).toFixed(1))
            : clampedE;
        const boundedE = Math.max(-48, Math.min(48, finalE));
        dStart = { northM: -30, eastM: boundedE, altM: baseAltM };
        dWaypoints = [
          { northM: 0, eastM: boundedE, altM: baseAltM, holdS: 0 },
          { northM: 30, eastM: boundedE, altM: baseAltM, holdS: 1.5 },
        ];
      }
    } else if (req.strategy === 'altitude_layering') {
      // Preserve crossing/formation geometry horizontally, separate cleanly in 3D altitude + NFZ bypass
      dStart = { ...bStart, altM: layerAltM };
      dWaypoints = bWaypoints.map((wp, wpIdx) => {
        if (req.preset === 'v_formation_nfz' && wpIdx === 0) {
          const bypassE = i % 2 === 0 ? 17 : -17;
          return { northM: 4, eastM: bypassE, altM: layerAltM, holdS: 0 };
        }
        if (req.preset === 'perimeter_swarm' && wpIdx === 0) {
          const angleRad = (i * (2 * Math.PI)) / req.vehicleCount + Math.PI / 2;
          return {
            northM: Number((Math.cos(angleRad) * 15).toFixed(1)),
            eastM: Number((Math.sin(angleRad) * 15).toFixed(1)),
            altM: layerAltM,
            holdS: 0,
          };
        }
        return { ...wp, altM: layerAltM };
      });
    } else {
      // hybrid_3d: Vertical altitude layering + smooth lateral corridor bypass around hub & NFZ
      dStart = { ...bStart, altM: layerAltM };
      const lateralOffsetM = (i % 2 === 0 ? 1 : -1) * (7 + Math.floor(i / 2) * 3.5);
      dWaypoints = bWaypoints.map((wp, wpIdx) => {
        if (wpIdx === 0) {
          if (req.preset === 'v_formation_nfz') {
            return {
              northM: 4,
              eastM: i % 2 === 0 ? 17.5 : -17.5,
              altM: layerAltM,
              holdS: 0,
            };
          }
          if (req.preset === 'perimeter_swarm') {
            const angleRad = (i * (2 * Math.PI)) / req.vehicleCount + Math.PI / 2;
            return {
              northM: Number((Math.cos(angleRad) * 16).toFixed(1)),
              eastM: Number((Math.sin(angleRad) * 16).toFixed(1)),
              altM: layerAltM,
              holdS: 0,
            };
          }
          // crossing_corridor: slight lateral arc around origin while vertically layered
          return {
            northM: Number((wp.northM + lateralOffsetM * 0.45).toFixed(1)),
            eastM: Number((wp.eastM - lateralOffsetM * 0.45).toFixed(1)),
            altM: layerAltM,
            holdS: 0,
          };
        }
        return { ...wp, altM: layerAltM };
      });
    }

    deconflictedSpecs.push({
      sysid,
      callsign,
      color,
      airframeType: af,
      startPos: dStart,
      waypoints: dWaypoints,
      cruiseSpeedMps: speedMps,
      assignedLayerAltM: layerAltM,
      geofenceAction: 'AVOID_AND_CLAMP',
    });
  }

  return {
    geofenceRadiusM,
    geofenceMaxAltM,
    noFlyZones,
    baselineSpecs,
    deconflictedSpecs,
  };
}

/**
 * Pure, deterministic pairwise 3D & horizontal Euclidean separation analyzer.
 * Evaluates all N*(N-1)/2 vehicle pairs at every synced timestamp.
 */
export function analyzeSwarmSeparation(
  vehicles: SwarmVehicleTrack[],
  minSeparationM: number
): {
  pairs: SwarmPairSeparation[];
  conflicts: SwarmConflictEvent[];
  minSeparation3DM: number;
  breachCount: number;
  conflictingPairsCount: number;
} {
  const pairs: SwarmPairSeparation[] = [];
  const conflicts: SwarmConflictEvent[] = [];
  let globalMin3D = Infinity;
  let totalBreachCount = 0;

  for (let i = 0; i < vehicles.length; i++) {
    for (let j = i + 1; j < vehicles.length; j++) {
      const va = vehicles[i];
      const vb = vehicles[j];
      const len = Math.min(va.samples.length, vb.samples.length);
      const pairId = `${va.callsign}↔${vb.callsign}`;

      let min3D = Infinity;
      let minHoriz = Infinity;
      let vertAtClosest = 0;
      let closestTimeS = 0;
      let breachSamples = 0;
      let closestMid = { northM: 0, eastM: 0, altM: 0 };

      for (let k = 0; k < len; k++) {
        const sa = va.samples[k];
        const sb = vb.samples[k];
        const dn = sa.n - sb.n;
        const de = sa.e - sb.e;
        const dz = sa.alt - sb.alt;
        const dHoriz = Math.hypot(dn, de);
        const d3D = Math.sqrt(dn * dn + de * de + dz * dz);

        if (dHoriz < minHoriz) minHoriz = dHoriz;
        if (d3D < min3D) {
          min3D = d3D;
          vertAtClosest = Math.abs(dz);
          closestTimeS = sa.t;
          closestMid = {
            northM: Number(((sa.n + sb.n) * 0.5).toFixed(2)),
            eastM: Number(((sa.e + sb.e) * 0.5).toFixed(2)),
            altM: Number(((sa.alt + sb.alt) * 0.5).toFixed(2)),
          };
        }

        if (d3D < minSeparationM) {
          breachSamples += 1;
          totalBreachCount += 1;
        }
      }

      if (!Number.isFinite(min3D)) min3D = 0;
      if (!Number.isFinite(minHoriz)) minHoriz = 0;
      if (min3D < globalMin3D) globalMin3D = min3D;

      const passed = min3D >= minSeparationM;
      pairs.push({
        pairId,
        vehicleA: va.callsign,
        vehicleB: vb.callsign,
        sysidA: va.sysid,
        sysidB: vb.sysid,
        minSeparation3DM: Number(min3D.toFixed(2)),
        minHorizontalM: Number(minHoriz.toFixed(2)),
        verticalAtClosestM: Number(vertAtClosest.toFixed(2)),
        closestTimeS: Number(closestTimeS.toFixed(2)),
        breachSamples,
        passed,
        closestMidpoint: closestMid,
      });

      if (!passed) {
        conflicts.push({
          pairId,
          vehicleA: va.callsign,
          vehicleB: vb.callsign,
          timeS: Number(closestTimeS.toFixed(2)),
          separation3DM: Number(min3D.toFixed(2)),
          horizontalM: Number(minHoriz.toFixed(2)),
          verticalM: Number(vertAtClosest.toFixed(2)),
          midpointNorthM: closestMid.northM,
          midpointEastM: closestMid.eastM,
          midpointAltM: closestMid.altM,
        });
      }
    }
  }

  const conflictingPairsCount = pairs.filter((p) => !p.passed).length;

  return {
    pairs,
    conflicts,
    minSeparation3DM: Number((Number.isFinite(globalMin3D) ? globalMin3D : 0).toFixed(2)),
    breachCount: totalBreachCount,
    conflictingPairsCount,
  };
}

async function runSwarmPhase(
  phase: 'baseline' | 'deconflicted',
  specs: VehiclePlanSpec[],
  req: SanitizedSwarmRequest,
  geofenceRadiusM: number,
  geofenceMaxAltM: number,
  noFlyZones: SwarmNoFlyZone[],
  deps: SwarmVerificationDeps
): Promise<SwarmPhaseResult> {
  const durationS = 18;
  const telemetryHz = 5;

  const vehicles = await Promise.all(
    specs.map(async (spec, idx) => {
      const payload: Record<string, unknown> = {
        scenarioId: 'mission_geofence_rtl',
        airframeType: spec.airframeType,
        durationS,
        telemetryHz,
        seed: req.seed + idx * 31 + (phase === 'deconflicted' ? 1000 : 0),
        startNorthM: spec.startPos.northM,
        startEastM: spec.startPos.eastM,
        startAltM: spec.startPos.altM,
        targetNorthM: spec.waypoints[spec.waypoints.length - 1]?.northM ?? 0,
        targetEastM: spec.waypoints[spec.waypoints.length - 1]?.eastM ?? 0,
        targetAltM: spec.assignedLayerAltM,
        windNorthMps: req.windNorthMps,
        windEastMps: 1.2,
        initialSoc: 0.84,
        geofenceRadiusM,
        geofenceMaxAltM,
        waypoints: spec.waypoints,
        noFlyZones,
        pid: {
          maxCruiseSpeedMps: spec.cruiseSpeedMps,
          geofenceAction: spec.geofenceAction,
          rollP: 4.8,
          pitchP: 4.8,
          rateD: 0.016,
          altP: 1.5,
          posP: 0.95,
        },
      };

      const raw = await deps.runSingleSitlMission(payload);
      const summary = (raw.summary ?? {}) as Record<string, unknown>;
      const metrics = (raw.metrics ?? {}) as Record<string, unknown>;
      const mavAudit = (raw.mavlinkAudit ?? {}) as Record<string, unknown>;
      const rawTelemetry = Array.isArray(raw.telemetry)
        ? (raw.telemetry as Array<Record<string, unknown>>)
        : [];

      const samples: SwarmTelemetrySample[] = rawTelemetry.map((s) => ({
        t: Number(Number(s.t ?? 0).toFixed(2)),
        n: Number(Number(s.n ?? 0).toFixed(2)),
        e: Number(Number(s.e ?? 0).toFixed(2)),
        alt: Number(Number(s.alt ?? spec.assignedLayerAltM).toFixed(2)),
        speedMps: Number(Number(s.speedMps ?? 0).toFixed(2)),
        yawDeg: Number(Number(s.yawDeg ?? 0).toFixed(1)),
        battV: Number(Number(s.battV ?? 15.2).toFixed(2)),
        soc: Number(Number(s.soc ?? 80).toFixed(1)),
      }));

      return {
        sysid: spec.sysid,
        callsign: spec.callsign,
        color: spec.color,
        airframeType: spec.airframeType,
        airframeLabel: getAirframeLabel(spec.airframeType),
        assignedLayerAltM: spec.assignedLayerAltM,
        cruiseSpeedMps: spec.cruiseSpeedMps,
        startPos: spec.startPos,
        waypoints: spec.waypoints,
        passed: Boolean(summary.passed),
        score: Number(summary.score ?? 0),
        minBatteryV: Number(metrics.minBatteryV ?? 0),
        nfzBreaches: Number(metrics.nfzBreaches ?? 0),
        geofenceBreaches: Number(metrics.geofenceBreaches ?? 0),
        crashed: Boolean(metrics.crashed),
        crcIntegrityPct: Number(mavAudit.integrityPct ?? 100),
        framesEmitted: Number(mavAudit.framesEmitted ?? 0),
        samples,
      } satisfies SwarmVehicleTrack;
    })
  );

  const sep = analyzeSwarmSeparation(vehicles, req.minSeparationM);
  const totalNfzBreaches = vehicles.reduce((acc, v) => acc + v.nfzBreaches, 0);
  const totalGeofenceBreaches = vehicles.reduce((acc, v) => acc + v.geofenceBreaches, 0);
  const anyCrashed = vehicles.some((v) => v.crashed);
  const fleetCrcIntegrityPct = Number(
    (
      vehicles.reduce((acc, v) => acc + v.crcIntegrityPct, 0) / Math.max(1, vehicles.length)
    ).toFixed(1)
  );
  const minFleetBatteryV = Number(
    Math.min(...vehicles.map((v) => v.minBatteryV)).toFixed(2)
  );

  let score = 100;
  if (sep.conflictingPairsCount > 0) score -= Math.min(55, sep.conflictingPairsCount * 22 + Math.min(20, sep.breachCount));
  if (totalNfzBreaches > 0) score -= Math.min(25, totalNfzBreaches * 12);
  if (totalGeofenceBreaches > 0) score -= Math.min(20, totalGeofenceBreaches * 10);
  if (anyCrashed) score -= 40;
  score = Math.max(0, Math.min(100, Math.round(score)));

  const verdict: 'PASS' | 'WARN' | 'FAIL' =
    sep.breachCount === 0 && totalNfzBreaches === 0 && totalGeofenceBreaches === 0 && !anyCrashed
      ? 'PASS'
      : sep.conflictingPairsCount === 0 && !anyCrashed
        ? 'WARN'
        : 'FAIL';

  return {
    phase,
    verdict,
    score,
    minSeparation3DM: sep.minSeparation3DM,
    breachCount: sep.breachCount,
    conflictingPairsCount: sep.conflictingPairsCount,
    totalNfzBreaches,
    totalGeofenceBreaches,
    fleetCrcIntegrityPct,
    minFleetBatteryV,
    durationS,
    vehicles,
    pairs: sep.pairs,
    conflicts: sep.conflicts,
  };
}

export async function runSwarmVerification(
  rawInput: SwarmVerificationRequest,
  deps: SwarmVerificationDeps
): Promise<SwarmVerificationReport> {
  const started = Date.now();
  const req = sanitizeSwarmRequest(rawInput);
  const geom = buildSwarmPresetGeometry(req);

  const baseline = await runSwarmPhase(
    'baseline',
    geom.baselineSpecs,
    req,
    geom.geofenceRadiusM,
    geom.geofenceMaxAltM,
    geom.noFlyZones,
    deps
  );

  const deconflicted = await runSwarmPhase(
    'deconflicted',
    geom.deconflictedSpecs,
    req,
    geom.geofenceRadiusM,
    geom.geofenceMaxAltM,
    geom.noFlyZones,
    deps
  );

  const durationMs = Date.now() - started;
  const resolutionSummary =
    deconflicted.verdict === 'PASS'
      ? L(`${req.vehicleCount} drones separated with ${STRATEGY_LABELS[req.strategy]}: baseline minimum distance ${baseline.minSeparation3DM.toFixed(1)} m (${baseline.breachCount} violations) → verified ${deconflicted.minSeparation3DM.toFixed(1)} m (0 violations, ${deconflicted.totalNfzBreaches} NFZ violations, CRC ${deconflicted.fleetCrcIntegrityPct.toFixed(0)}%).`, `${req.vehicleCount} İHA ${STRATEGY_LABELS[req.strategy]} ile ayrıştırıldı: taban minimum mesafe ${baseline.minSeparation3DM.toFixed(1)}m (${baseline.breachCount} ihlal) → doğrulanmış ${deconflicted.minSeparation3DM.toFixed(1)}m (0 ihlal, ${deconflicted.totalNfzBreaches} NFZ ihlali, CRC %${deconflicted.fleetCrcIntegrityPct.toFixed(0)}).`)
      : L(`After separation ${deconflicted.breachCount} distance violations and ${deconflicted.totalNfzBreaches} NFZ violations remain (min distance ${deconflicted.minSeparation3DM.toFixed(1)} m < ${req.minSeparationM} m).`, `Ayrıştırma sonrasında ${deconflicted.breachCount} mesafe ihlali ve ${deconflicted.totalNfzBreaches} NFZ ihlali kaldı (min mesafe ${deconflicted.minSeparation3DM.toFixed(1)}m < ${req.minSeparationM}m).`);

  return {
    engine: 'aeroverify-swarm-cpp20-v1.5',
    executedAt: new Date().toISOString(),
    preset: req.preset,
    presetLabel: PRESET_LABELS[req.preset],
    strategy: req.strategy,
    strategyLabel: STRATEGY_LABELS[req.strategy],
    vehicleCount: req.vehicleCount,
    minSeparationM: req.minSeparationM,
    geofenceRadiusM: geom.geofenceRadiusM,
    geofenceMaxAltM: geom.geofenceMaxAltM,
    noFlyZones: geom.noFlyZones,
    verdict: deconflicted.verdict,
    score: deconflicted.score,
    durationMs,
    resolutionSummary,
    baseline,
    deconflicted,
  };
}
