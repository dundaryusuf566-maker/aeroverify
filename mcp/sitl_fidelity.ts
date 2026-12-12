/**
 * Sim-to-firmware fidelity benchmark.
 *
 * Runs the SAME scenario twice and scores how closely AeroVerify's internal C++20 kernel
 * reproduces real ArduCopter behaviour:
 *   1. internal kernel  (runSingleSitlMission)
 *   2. real ArduCopter SITL, with the scenario's wind / gust / GPS-loss / motor / baro
 *      faults injected through ArduPilot's own SIM_* parameters
 * Both time series go through the SAME metric functions, so the comparison is apples-to-apples.
 *
 * Every SIM_* and tuning parameter that is touched is restored afterwards, the barometer
 * drift is reversed (SITL accumulates it), and GPS is always re-enabled.
 */

import { applyParamWithAlternates, assertSimulatorVehicle } from './ardupilot_flight_test.ts';
import { DEFAULT_MESSAGE_RATES_HZ, MAV_CMD, MavlinkLink } from './mavlink_link.ts';
import { acquireSitlLock, releaseSitlLock } from './sitl_lock.ts';
import { L } from './i18n.ts';
import {
  comparePlaneMetrics,
  computePlaneMetrics,
  eas2tas,
  finishPlaneSession,
  flyPlaneScenarioOnSitl,
  PLANE_FIDELITY_SCENARIOS,
  PLANE_FIDELITY_TOLERANCES,
  planeKernelInputFor,
  planeKernelTrack,
  preparePlaneSession,
  type PlaneFidelityMetrics,
} from './plane_fidelity.ts';

const LOCK_NAME = 'Simulator ↔ firmware fidelity comparison';

// ---------------------------------------------------------------------------
// Scenario mapping (mirrors core/physics_engine.hpp presetScenario)
// ---------------------------------------------------------------------------
export interface FidelityScenario {
  id: string;
  label: string;
  durationS: number;
  startAltM: number;
  targetNorthM: number;
  targetEastM: number;
  targetAltM: number;
  windNorthMps: number;
  windEastMps: number;
  turbulenceIntensity: number;
  maxTiltDeg: number;
  maxHorizSpeedMps: number;
  gust?: { startS: number; durationS: number; northMps: number; eastMps: number };
  gpsDropout?: { startS: number; durationS: number };
  motorFault?: { startS: number; motorIndex: number; efficiency: number };
  baroDrift?: { startS: number; mps: number };
  /**
   * Scenario aspects the real SITL cannot reproduce 1:1 (shown in the report). They are switched off on
   * the internal-model side too (see kernelOverrides), so both sides fly exactly the same physical inputs.
   */
  notMapped: string[];
  /** Applied to the internal kernel run so it matches what SITL can reproduce. */
  kernelOverrides: Record<string, unknown>;
  /** Kernel preset to start from when it differs from the scenario id (hold-out scenarios). */
  kernelScenarioId?: string;
  /** True for scenarios that were NOT used to calibrate the internal model (honest validation). */
  holdout?: boolean;
}

export const FIDELITY_SCENARIOS: Record<string, FidelityScenario> = {
  nominal_hover: {
    id: 'nominal_hover',
    label: 'Nominal flight (30 m N / 8 m E, 3.4 m/s wind)',
    durationS: 18,
    startAltM: 15,
    targetNorthM: 30,
    targetEastM: 8,
    targetAltM: 17,
    windNorthMps: -3,
    windEastMps: 1.5,
    turbulenceIntensity: 0.3,
    maxTiltDeg: 22,
    maxHorizSpeedMps: 6.5,
    notMapped: ['Optical-flow fallback (no effect without a GPS outage)'],
    kernelOverrides: {},
  },
  wind_energy_crisis: {
    id: 'wind_energy_crisis',
    label: 'Strong headwind + gusts (85 m N, 9.8 m/s → 16 m/s)',
    durationS: 24,
    startAltM: 22,
    targetNorthM: 85,
    targetEastM: 10,
    targetAltM: 22,
    windNorthMps: -9.5,
    windEastMps: -2.5,
    turbulenceIntensity: 0.85,
    maxTiltDeg: 36,
    maxHorizSpeedMps: 11.5,
    gust: { startS: 4, durationS: 10, northMps: -6.5, eastMps: -1.5 },
    notMapped: ['Battery: 60% starting SoC and voltage collapse (the SITL pack does not sag; full pack in the internal model)', 'Downdraft gust', '0.25 kg payload'],
    kernelOverrides: { initialSoc: 1, payloadMassKg: 0, gustDownMps: 0 },
  },
  gps_denied_urban: {
    id: 'gps_denied_urban',
    label: 'GPS outage (t=4–15 s) + crosswind',
    durationS: 22,
    startAltM: 18,
    targetNorthM: 32,
    targetEastM: 10,
    targetAltM: 18,
    windNorthMps: -4,
    windEastMps: 3.5,
    turbulenceIntensity: 0.55,
    maxTiltDeg: 24,
    maxHorizSpeedMps: 6.5,
    gpsDropout: { startS: 4, durationS: 11 },
    notMapped: ['IMU accel/gyro bias (the SITL IMU is perfect)'],
    kernelOverrides: { imuAccelBiasMps2: 0, imuGyroBiasRps: 0 },
  },
  actuator_sensor_fault: {
    id: 'actuator_sensor_fault',
    label: 'M2 22% thrust loss + barometer drift + wind',
    durationS: 20,
    startAltM: 18,
    targetNorthM: 36,
    targetEastM: 6,
    targetAltM: 20,
    windNorthMps: -4.5,
    windEastMps: 2,
    turbulenceIntensity: 0.45,
    maxTiltDeg: 28,
    maxHorizSpeedMps: 8,
    motorFault: { startS: 2.5, motorIndex: 1, efficiency: 0.78 },
    baroDrift: { startS: 2, mps: 0.34 },
    notMapped: ['+28° compass bias', 'Altitude-dependent wind shear'],
    kernelOverrides: { compassBiasDeg: 0, windShearMpsPer10m: 0 },
  },
  holdout_crosswind: {
    id: 'holdout_crosswind',
    label: 'Validation (not used for calibration): 58 m crosswind long leg + 5 m climb',
    durationS: 22,
    startAltM: 20,
    targetNorthM: 20,
    targetEastM: 55,
    targetAltM: 25,
    windNorthMps: -6,
    windEastMps: 1,
    turbulenceIntensity: 0.4,
    maxTiltDeg: 30,
    maxHorizSpeedMps: 9,
    notMapped: [],
    holdout: true,
    kernelScenarioId: 'nominal_hover',
    kernelOverrides: {
      durationS: 22,
      startAltM: 20,
      targetNorthM: 20,
      targetEastM: 55,
      targetAltM: 25,
      windNorthMps: -6,
      windEastMps: 1,
      turbulenceIntensity: 0.4,
      pid: { maxTiltDeg: 30, maxHorizSpeedMps: 9 },
    },
  },
};

/** Kernel input for a benchmark scenario: its preset plus the overrides that keep both sides comparable. */
export function kernelInputFor(sc: FidelityScenario): Record<string, unknown> {
  return { scenarioId: sc.kernelScenarioId ?? sc.id, airframeType: 'quadcopter_x', ...sc.kernelOverrides };
}

// ---------------------------------------------------------------------------
// Shared metric extraction (identical for both sources)
// ---------------------------------------------------------------------------
export interface TrackSample {
  t: number; // s since the target was commanded
  n: number; // m north of the start point
  e: number; // m east of the start point
  alt: number; // m (start altitude = scenario.startAltM)
  roll: number;
  pitch: number;
  speed: number; // horizontal ground speed m/s
  motorMaxPct: number | null; // highest motor command 0..100
  mode: string;
}

export interface FidelityMetrics {
  finalGoalDistM: number;
  timeToTargetS: number | null;
  maxTiltDeg: number;
  rmsTiltDeg: number;
  maxAltDeviationM: number;
  maxGroundSpeedMps: number;
  maxMotorPct: number | null;
  finalMode: string;
}

const round = (v: number, d = 2) => Number(v.toFixed(d));

export function computeTrackMetrics(samples: TrackSample[], sc: FidelityScenario): FidelityMetrics {
  const inWindow = samples.filter((s) => s.t >= 0 && s.t <= sc.durationS);
  const last = inWindow[inWindow.length - 1];
  const dist = (s: TrackSample) => Math.hypot(sc.targetNorthM - s.n, sc.targetEastM - s.e);
  const reach = inWindow.find((s) => dist(s) <= 2);
  const tilts = inWindow.map((s) => Math.hypot(s.roll, s.pitch));
  const motors = inWindow.map((s) => s.motorMaxPct).filter((m): m is number => m !== null);
  return {
    finalGoalDistM: last ? round(dist(last)) : NaN,
    timeToTargetS: reach ? round(reach.t, 1) : null,
    maxTiltDeg: round(Math.max(0, ...tilts), 1),
    rmsTiltDeg: round(tilts.length ? Math.sqrt(tilts.reduce((a, b) => a + b * b, 0) / tilts.length) : 0, 2),
    maxAltDeviationM: round(Math.max(0, ...inWindow.map((s) => Math.abs(s.alt - sc.targetAltM)))),
    maxGroundSpeedMps: round(Math.max(0, ...inWindow.map((s) => s.speed)), 1),
    maxMotorPct: motors.length ? round(Math.max(...motors), 1) : null,
    finalMode: last?.mode ?? '—',
  };
}

interface MetricTolerance {
  key: keyof FidelityMetrics;
  label: string;
  unit: string;
  /** Agreement if |real − internal| ≤ abs OR ≤ rel·|real|. */
  abs: number;
  rel: number;
}

export const FIDELITY_TOLERANCES: MetricTolerance[] = [
  { key: 'finalGoalDistM', label: 'Distance to goal at the end', unit: 'm', abs: 3, rel: 0.25 },
  { key: 'timeToTargetS', label: 'Time to reach the goal', unit: 's', abs: 2, rel: 0.25 },
  { key: 'maxTiltDeg', label: 'Maximum tilt', unit: '°', abs: 5, rel: 0.25 },
  { key: 'rmsTiltDeg', label: 'RMS tilt (attitude activity)', unit: '°', abs: 3, rel: 0.3 },
  { key: 'maxAltDeviationM', label: 'Max altitude deviation', unit: 'm', abs: 1.5, rel: 0.3 },
  { key: 'maxGroundSpeedMps', label: 'Max ground speed', unit: 'm/s', abs: 1.5, rel: 0.25 },
  { key: 'maxMotorPct', label: 'Max motor command', unit: '%', abs: 15, rel: 0 },
];

export interface MetricComparison {
  key: string;
  label: string;
  unit: string;
  internal: number | null;
  real: number | null;
  delta: number | null;
  agree: boolean | null;
}

export function compareMetrics(internal: FidelityMetrics, real: FidelityMetrics): MetricComparison[] {
  return FIDELITY_TOLERANCES.map((tol) => {
    const a = internal[tol.key] as number | null;
    const b = real[tol.key] as number | null;
    if (a === null && b === null) {
      return { key: tol.key, label: tol.label, unit: tol.unit, internal: a, real: b, delta: null, agree: true };
    }
    if (a === null || b === null || !Number.isFinite(a) || !Number.isFinite(b)) {
      // One side reached the target / produced the value and the other did not
      return { key: tol.key, label: tol.label, unit: tol.unit, internal: a, real: b, delta: null, agree: false };
    }
    const delta = round(a - b);
    const agree = Math.abs(delta) <= tol.abs || Math.abs(delta) <= tol.rel * Math.abs(b);
    return { key: tol.key, label: tol.label, unit: tol.unit, internal: a, real: b, delta, agree };
  });
}

// ---------------------------------------------------------------------------
// Internal kernel side
// ---------------------------------------------------------------------------
type KernelRunner = (input: Record<string, unknown>) => Promise<Record<string, unknown>>;

export function kernelTelemetryToTrack(telemetry: Array<Record<string, unknown>>, sc: FidelityScenario): TrackSample[] {
  return telemetry.map((s) => {
    const motors = Array.isArray(s.m) ? (s.m as number[]) : [];
    return {
      t: Number(s.t),
      n: Number(s.n),
      e: Number(s.e),
      alt: Number(s.alt),
      roll: Number(s.roll),
      pitch: Number(s.pitch),
      speed: Number(s.spd),
      motorMaxPct: motors.length ? Math.max(...motors) * 100 : null,
      mode: String(s.mode ?? '—'),
    };
  }).filter((s) => Number.isFinite(s.t) && s.t <= sc.durationS + 1e-6);
}

// ---------------------------------------------------------------------------
// Real ArduCopter side
// ---------------------------------------------------------------------------
const toNE = (lat0: number, lon0: number, lat: number, lon: number) => {
  const R = 6378137;
  return {
    n: (((lat - lat0) * Math.PI) / 180) * R,
    e: (((lon - lon0) * Math.PI) / 180) * R * Math.cos((lat0 * Math.PI) / 180),
  };
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wind "coming from" direction in degrees (ArduPilot SIM_WIND_DIR convention) for an air-velocity vector. */
export function windFromDirectionDeg(northMps: number, eastMps: number): number {
  const deg = (Math.atan2(-eastMps, -northMps) * 180) / Math.PI;
  return round((deg + 360) % 360, 1);
}

export interface RealRunResult {
  track: TrackSample[];
  events: string[];
  firmwareMessages: string[];
}

async function flyScenarioOnSitl(link: MavlinkLink, sc: FidelityScenario, events: string[]): Promise<TrackSample[]> {
  const track: TrackSample[] = [];
  const restore: Array<[string, number]> = [];
  const setSim = async (name: string, value: number, remember = true) => {
    if (remember && !restore.some(([n]) => n === name)) {
      const before = await link.getParam(name);
      if (before === null) throw new Error(L(`Parameter ${name} not found (this SITL version may not support it).`, `${name} parametresi bulunamadı (SITL sürümü desteklenmiyor olabilir).`));
      restore.push([name, before]);
    }
    await link.setParam(name, value);
  };
  const tuningRestore: Array<[string, number]> = [];
  let baroDriftAppliedS = 0;
  let t0Ms = 0;
  let origin: { lat: number; lon: number } | null = null;

  // Ground truth (SIM_STATE) is preferred: the EKF estimate is exactly what GPS loss / baro drift corrupt,
  // while the internal kernel reports TRUE position — both sides must measure the same physical quantity.
  let truthAltOffset: number | null = null;
  const onFrame = (f: { msgid: number }) => {
    if (!t0Ms) return;
    const s = link.latest;
    const truth = s.truth;
    const useTruth = Boolean(truth && Number.isFinite(truth.latDeg) && truth.latDeg !== 0);
    if (useTruth ? f.msgid !== 108 : f.msgid !== 33) return;
    const lat = useTruth ? truth!.latDeg : s.latDeg;
    const lon = useTruth ? truth!.lonDeg : s.lonDeg;
    if (lat === undefined || lon === undefined) return;
    if (!origin) origin = { lat, lon };
    if (useTruth && truthAltOffset === null) truthAltOffset = truth!.altMslM - sc.startAltM;
    const ne = toNE(origin.lat, origin.lon, lat, lon);
    const pwm = s.servoPwm?.slice(0, 4).filter((p) => p > 900);
    track.push({
      t: (link.now() - t0Ms) / 1000,
      n: ne.n,
      e: ne.e,
      alt: useTruth ? truth!.altMslM - (truthAltOffset as number) : (s.relAltM ?? 0),
      roll: useTruth ? truth!.rollDeg : (s.rollDeg ?? 0),
      pitch: useTruth ? truth!.pitchDeg : (s.pitchDeg ?? 0),
      speed: useTruth ? Math.hypot(truth!.vnMps, truth!.veMps) : Math.hypot(s.vxMps ?? 0, s.vyMps ?? 0),
      motorMaxPct: pwm && pwm.length ? Math.max(...pwm.map((p) => (p - 1000) / 10)) : null,
      mode: link.vehicle.modeName,
    });
  };
  link.on('frame', onFrame);

  try {
    // 1. Environment + limits (before takeoff so the wind is steady at t=0)
    const windSpeed = Math.hypot(sc.windNorthMps, sc.windEastMps);
    // SITL scales wind by sqrt(alt/60 m) below 60 m by default (SIM_WIND_T=0): at 15–22 m that silently
    // halves the scenario wind. Use the altitude-independent profile, and a gust onset (SIM_WIND_TC) close
    // to the internal model's 0.6 s ramp instead of the 5 s default.
    await setSim('SIM_WIND_T', 1);
    await setSim('SIM_WIND_TC', 2);
    await setSim('SIM_WIND_DIR', windFromDirectionDeg(sc.windNorthMps, sc.windEastMps));
    await setSim('SIM_WIND_SPD', round(windSpeed, 2));
    await setSim('SIM_WIND_TURB', round(sc.turbulenceIntensity * 2, 2)); // intensity 0..1 → ±m/s (documented assumption)
    for (const [name, value] of [
      ['ATC_ANGLE_MAX', sc.maxTiltDeg],
      ['WP_SPD', sc.maxHorizSpeedMps],
    ] as const) {
      const r = await applyParamWithAlternates(link, name, value);
      if (r) tuningRestore.push([r.param, r.before]);
    }
    events.push(L(`Wind ${round(windSpeed, 1)} m/s, direction ${windFromDirectionDeg(sc.windNorthMps, sc.windEastMps)}° · tilt ≤ ${sc.maxTiltDeg}° · speed ≤ ${sc.maxHorizSpeedMps} m/s`, `Rüzgâr ${round(windSpeed, 1)} m/s, yön ${windFromDirectionDeg(sc.windNorthMps, sc.windEastMps)}° · eğim ≤ ${sc.maxTiltDeg}° · hız ≤ ${sc.maxHorizSpeedMps} m/s`));

    // 2. GUIDED → ARM → climb to the scenario start altitude → settle
    await link.setMode('GUIDED');
    const armDeadline = Date.now() + 60_000;
    while (!link.vehicle.armed && Date.now() < armDeadline) {
      const r = await link.command(MAV_CMD.COMPONENT_ARM_DISARM, [1, 0], 3000);
      if (r.result === 0) await link.waitFor((f) => f.msgid === 0 && Boolean(f.decodedFields.armed), 3000);
      if (!link.vehicle.armed) await sleep(2000);
    }
    if (!link.vehicle.armed) throw new Error(L('Could not arm the vehicle (EKF/GPS not ready).', 'Araç ARM edilemedi (EKF/GPS hazırlığı).'));
    // Right after the previous scenario's landing the landed-detector may still be settling (strong wind
    // on the ground): retry the takeoff for a while instead of failing the whole scenario.
    let tk = await link.command(MAV_CMD.NAV_TAKEOFF, [0, 0, 0, 0, 0, 0, sc.startAltM], 3000);
    const takeoffDeadline = Date.now() + 30_000;
    while (tk.result !== 0 && Date.now() < takeoffDeadline) {
      await sleep(2000);
      if (!link.vehicle.armed) await link.command(MAV_CMD.COMPONENT_ARM_DISARM, [1, 0], 3000);
      if (link.vehicle.modeName !== 'GUIDED') await link.setMode('GUIDED').catch(() => undefined);
      tk = await link.command(MAV_CMD.NAV_TAKEOFF, [0, 0, 0, 0, 0, 0, sc.startAltM], 3000);
    }
    if (tk.result !== 0) {
      const last = link.statusTexts.slice(-3).map((m) => m.text).join(' · ');
      throw new Error(L(`TAKEOFF rejected (${tk.resultName})${last ? ` — ${last}` : ''}.`, `TAKEOFF reddedildi (${tk.resultName})${last ? ` — ${last}` : ''}.`));
    }
    const climbDeadline = Date.now() + 60_000;
    while (Date.now() < climbDeadline && (link.latest.relAltM ?? 0) < sc.startAltM * 0.95) await sleep(100);
    await sleep(4000); // let the position controller settle in the wind
    events.push(L(`Hovering into the wind at the start altitude of ${sc.startAltM} m`, `Başlangıç irtifası ${sc.startAltM} m'de rüzgâra karşı askıda`));

    // 3. t = 0: command the scenario target (offset from the current position)
    origin = null;
    t0Ms = link.now();
    const p = Buffer.alloc(53);
    p.writeFloatLE(sc.targetNorthM, 4);
    p.writeFloatLE(sc.targetEastM, 8);
    p.writeFloatLE(-(sc.targetAltM - sc.startAltM), 12); // NED: down positive
    p.writeUInt16LE(0x0df8, 48);
    p[50] = link.vehicle.sysid ?? 1;
    p[51] = link.vehicle.compid ?? 1;
    p[52] = 7; // MAV_FRAME_LOCAL_OFFSET_NED
    link.send(84, p);

    // 4. Timed fault injections, exactly at the scenario's timestamps
    type Action = { atS: number; label: string; run: () => Promise<void> };
    const actions: Action[] = [];
    if (sc.gust) {
      const g = sc.gust;
      const gn = sc.windNorthMps + g.northMps;
      const ge = sc.windEastMps + g.eastMps;
      actions.push({
        atS: g.startS,
        label: L(`Gust: ${round(Math.hypot(gn, ge), 1)} m/s`, `Hamle: ${round(Math.hypot(gn, ge), 1)} m/s`),
        run: async () => {
          await setSim('SIM_WIND_DIR', windFromDirectionDeg(gn, ge), false);
          await setSim('SIM_WIND_SPD', round(Math.hypot(gn, ge), 2), false);
        },
      });
      actions.push({
        atS: g.startS + g.durationS,
        label: L('Gust over', 'Hamle bitti'),
        run: async () => {
          await setSim('SIM_WIND_DIR', windFromDirectionDeg(sc.windNorthMps, sc.windEastMps), false);
          await setSim('SIM_WIND_SPD', round(windSpeed, 2), false);
        },
      });
    }
    if (sc.gpsDropout) {
      const g = sc.gpsDropout;
      actions.push({ atS: g.startS, label: L('GPS turned off', 'GPS kapatıldı'), run: () => setSim('SIM_GPS1_ENABLE', 0) });
      actions.push({ atS: g.startS + g.durationS, label: L('GPS turned back on', 'GPS geri açıldı'), run: () => setSim('SIM_GPS1_ENABLE', 1, false) });
    }
    if (sc.motorFault) {
      const m = sc.motorFault;
      actions.push({
        atS: m.startS,
        label: L(`Motor ${m.motorIndex + 1} thrust ×${m.efficiency}`, `Motor ${m.motorIndex + 1} itkisi ×${m.efficiency}`),
        run: async () => {
          await setSim('SIM_ENGINE_MUL', m.efficiency);
          await setSim('SIM_ENGINE_FAIL', 1 << m.motorIndex);
        },
      });
    }
    if (sc.baroDrift) {
      const b = sc.baroDrift;
      actions.push({ atS: b.startS, label: L(`Barometer drift +${b.mps} m/s`, `Barometre kayması +${b.mps} m/s`), run: () => setSim('SIM_BARO_DRIFT', b.mps) });
    }
    actions.sort((a, b) => a.atS - b.atS);
    for (const a of actions) {
      const waitMs = t0Ms + a.atS * 1000 - link.now();
      if (waitMs > 0) await sleep(waitMs);
      await a.run();
      events.push(`t=${round((link.now() - t0Ms) / 1000, 1)} s · ${a.label}`);
    }
    const endWait = t0Ms + sc.durationS * 1000 - link.now();
    if (endWait > 0) await sleep(endWait);
    if (sc.baroDrift) baroDriftAppliedS = sc.durationS - sc.baroDrift.startS;
    events.push(L(`t=${sc.durationS} s · scenario window over, last mode ${link.vehicle.modeName}`, `t=${sc.durationS} s · senaryo penceresi bitti, son mod ${link.vehicle.modeName}`));
  } finally {
    link.off('frame', onFrame);
    // Always: GPS back, faults off, wind restored — before anything else
    try {
      if (restore.some(([n]) => n === 'SIM_GPS1_ENABLE')) await link.setParam('SIM_GPS1_ENABLE', 1);
      if (restore.some(([n]) => n === 'SIM_ENGINE_MUL')) await link.setParam('SIM_ENGINE_FAIL', 0);
      // SITL integrates baro drift permanently: run it backwards for the same duration to cancel the offset
      if (baroDriftAppliedS > 0 && sc.baroDrift) {
        const rev = Math.min(2, sc.baroDrift.mps * 2);
        await link.setParam('SIM_BARO_DRIFT', -rev);
        await sleep(((sc.baroDrift.mps * baroDriftAppliedS) / rev) * 1000);
        await link.setParam('SIM_BARO_DRIFT', 0);
        events.push(L('Barometer drift reset in the opposite direction', 'Barometre kayması ters yönde sıfırlandı'));
      }
    } catch {
      /* continue with restore below */
    }
    // Restore the simulated environment BEFORE landing: with SIM_WIND_T=1 the full scenario wind also
    // blows at ground level, which keeps ArduCopter's landed-detector from ever declaring touchdown.
    for (const [name, value] of [...restore].reverse()) {
      try {
        await link.setParam(name, value);
      } catch {
        events.push(L(`WARNING: could not restore ${name}`, `UYARI: ${name} geri yüklenemedi`));
      }
    }
    if (link.vehicle.armed) {
      try {
        await link.setMode('LAND', 4000);
      } catch {
        /* best effort */
      }
      const landDeadline = Date.now() + 120_000;
      while (link.vehicle.armed && Date.now() < landDeadline) {
        await sleep(250);
        // On the ground with zero throttle but the landed-detector still not satisfied: this is a verified
        // simulator (SIM_SPEEDUP present), so a forced disarm is safe and keeps the next scenario runnable.
        if ((link.latest.relAltM ?? 99) < 0.3 && (link.latest.throttlePct ?? 100) === 0 && Date.now() > landDeadline - 100_000) {
          await link.command(MAV_CMD.COMPONENT_ARM_DISARM, [0, 21196], 3000).catch(() => undefined);
        }
      }
    }
    for (const [name, value] of tuningRestore) {
      try {
        await link.setParam(name, value);
      } catch {
        events.push(L(`WARNING: could not restore ${name}`, `UYARI: ${name} geri yüklenemedi`));
      }
    }
  }
  return track;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
export interface ScenarioFidelity {
  scenarioId: string;
  label: string;
  ok: boolean;
  error?: string;
  internal: FidelityMetrics | PlaneFidelityMetrics | null;
  real: FidelityMetrics | PlaneFidelityMetrics | null;
  comparisons: MetricComparison[];
  /** True for scenarios that were NOT used to calibrate the model. */
  holdout?: boolean;
  agreementPct: number | null;
  events: string[];
  notMapped: string[];
  traces: {
    internal: Array<{ t: number; n: number; e: number; alt: number }>;
    real: Array<{ t: number; n: number; e: number; alt: number }>;
  };
}

export interface FidelityReport {
  ok: boolean;
  overallAgreementPct: number | null;
  verdict: 'HIGH' | 'MEDIUM' | 'LOW' | 'NOT_RUN';
  /** Firmware the comparison ran against. */
  vehicleClass?: 'copter' | 'plane';
  connection: string;
  scenarios: ScenarioFidelity[];
  findings: string[];
  markdown: string;
}


function verdictText(v: FidelityReport['verdict']): string {
  const en = { HIGH: 'high', MEDIUM: 'medium', LOW: 'low', NOT_RUN: 'not run' }[v];
  const tr = { HIGH: 'YÜKSEK', MEDIUM: 'ORTA', LOW: 'DÜŞÜK', NOT_RUN: 'ÇALIŞTIRILAMADI' }[v];
  return L(en, tr);
}

function downsample<T extends { t: number; n: number; e: number; alt: number }>(xs: T[], max = 240) {
  const stride = Math.max(1, Math.ceil(xs.length / max));
  return xs.filter((_, i) => i % stride === 0).map((s) => ({ t: round(s.t), n: round(s.n), e: round(s.e), alt: round(s.alt) }));
}

/** ArduPlane branch: kernel (fixed_wing) vs real ArduPlane SITL, one shared flight. */
async function runPlaneScenarios(
  link: MavlinkLink,
  ids: string[],
  kernelRunner: KernelRunner,
  results: ScenarioFidelity[],
  addConnection: (text: string) => void
): Promise<void> {
  const setupEvents: string[] = [];
  const session = await preparePlaneSession(link, setupEvents);
  const cruise = await link.getParam('AIRSPEED_CRUISE', 800);
  addConnection(L(' · ArduPlane', ' · ArduPlane'));
  try {
    for (const id of ids) {
      const sc = PLANE_FIDELITY_SCENARIOS[id];
      const events: string[] = results.length === 0 ? [...setupEvents] : [];
      const entry: ScenarioFidelity = {
        scenarioId: id,
        label: L(sc.label, PLANE_SCENARIO_TR[id] ?? sc.label),
        ok: false,
        internal: null,
        real: null,
        comparisons: [],
        agreementPct: null,
        events,
        notMapped: sc.notMapped,
        holdout: sc.holdout,
        traces: { internal: [], real: [] },
      };
      try {
        const realTrack = await flyPlaneScenarioOnSitl(session, sc, events);
        entry.real = computePlaneMetrics(realTrack, sc, 0);
        // SITL flies equivalent airspeed: the kernel gets the same TRUE airspeed at this altitude
        const factor = session.altMslM !== null ? eas2tas(session.altMslM) : 1;
        events.push(
          L(
            `Kernel true airspeed ${(sc.airspeedMps * factor).toFixed(2)} m/s (EAS→TAS ×${factor.toFixed(3)} at ${Math.round(session.altMslM ?? 0)} m above sea level)`,
            `Çekirdek gerçek hava hızı ${(sc.airspeedMps * factor).toFixed(2)} m/s (deniz seviyesinden ${Math.round(session.altMslM ?? 0)} m'de EAS→TAS ×${factor.toFixed(3)})`
          )
        );
        const kernel = await kernelRunner(planeKernelInputFor(sc, factor));
        const internalTrack = planeKernelTrack((kernel.telemetry as Array<Record<string, unknown>>) ?? []);
        entry.internal = computePlaneMetrics(internalTrack, sc, sc.kernelSettleS);
        entry.comparisons = comparePlaneMetrics(entry.internal, entry.real);
        const scored = entry.comparisons.filter((c) => c.agree !== null);
        entry.agreementPct = scored.length ? Math.round((scored.filter((c) => c.agree).length / scored.length) * 100) : null;
        const win = (xs: typeof realTrack, t0: number) =>
          downsample(xs.filter((p) => p.t >= t0 && p.t <= t0 + sc.measureS).map((p) => ({ t: p.t - t0, n: p.n, e: p.e, alt: p.alt })));
        entry.traces = { internal: win(internalTrack, sc.kernelSettleS), real: win(realTrack, 0) };
        entry.ok = true;
      } catch (err) {
        entry.error = err instanceof Error ? err.message : String(err);
      }
      results.push(entry);
      if (!link.isOpen) break;
    }
  } finally {
    if (link.isOpen) await finishPlaneSession(session, cruise, results[results.length - 1]?.events ?? []);
  }
}

const PLANE_SCENARIO_TR: Record<string, string> = {
  plane_loiter_calm: 'Sabit kanat: 22 m/s, durgun havada bekleme dairesi',
  plane_loiter_wind: 'Sabit kanat: 22 m/s, 8 m/s batı rüzgarında bekleme dairesi',
  plane_climb: 'Sabit kanat: daire çizerken 60 m tırmanma (TECS)',
  holdout_plane_slow_wind: 'Doğrulama (kalibrasyonda kullanılmadı): 18 m/s, 6 m/s güney rüzgarında bekleme dairesi',
};

export async function runSitlFidelityBenchmark(options: {
  scenarios?: string[];
  port?: number;
  host?: string;
  kernelRunner: KernelRunner;
  /** Optional hook receiving the full-rate tracks (for calibration work / offline analysis). */
  onTracks?: (scenarioId: string, internal: TrackSample[], real: TrackSample[]) => void;
}): Promise<FidelityReport> {
  const requested = options.scenarios?.length ? options.scenarios : [];
  const unknown = requested.filter((id) => !(id in FIDELITY_SCENARIOS) && !(id in PLANE_FIDELITY_SCENARIOS));
  if (unknown.length) {
    const all = [...Object.keys(FIDELITY_SCENARIOS), ...Object.keys(PLANE_FIDELITY_SCENARIOS)].join(', ');
    throw new Error(L(`Supported scenarios: ${all}`, `Desteklenen senaryolar: ${all}`));
  }
  let ids = requested.length ? requested : Object.keys(FIDELITY_SCENARIOS);
  let vehicleClass: 'copter' | 'plane' = 'copter';
  acquireSitlLock(LOCK_NAME);
  const results: ScenarioFidelity[] = [];
  let link: MavlinkLink | null = null;
  let connection = L('could not connect', 'bağlantı kurulamadı');

  try {
    link = await MavlinkLink.open({ transport: 'tcp', host: options.host, port: options.port ?? 5762 });
    connection = `TCP ${link.host}:${link.port}`;
    const vehicle = await link.waitForHeartbeat(10_000);
    link.startHeartbeat();
    if (vehicle.autopilot !== 'ARDUPILOT' || (!vehicle.isMultirotor && !vehicle.isFixedWing)) {
      throw new Error(L('This comparison needs ArduCopter or ArduPlane SITL.', 'Bu kıyaslama ArduCopter veya ArduPlane SITL gerektirir.'));
    }
    vehicleClass = vehicle.isFixedWing ? 'plane' : 'copter';
    // Scenario set follows the connected firmware: plane scenarios for ArduPlane, copter scenarios for ArduCopter
    const planeIds = ids.filter((id) => id in PLANE_FIDELITY_SCENARIOS);
    const copterIds = ids.filter((id) => id in FIDELITY_SCENARIOS);
    if (vehicleClass === 'plane') ids = planeIds.length ? planeIds : Object.keys(PLANE_FIDELITY_SCENARIOS);
    else if (copterIds.length) ids = copterIds;
    else throw new Error(L('The selected scenarios are for ArduPlane, but ArduCopter is connected.', 'Seçilen senaryolar ArduPlane için, ama bağlı araç ArduCopter.'));
    await assertSimulatorVehicle(link);
    if (vehicleClass === 'plane') {
      await runPlaneScenarios(link, ids, options.kernelRunner, results, (c) => (connection += c));
    } else {
    if (vehicle.armed) throw new Error(L('The vehicle is already armed; not started for safety.', 'Araç zaten ARM durumda; güvenlik nedeniyle başlatılmadı.'));
    await link.setMessageRates({ ...DEFAULT_MESSAGE_RATES_HZ, 108: 10 }); // + SIM_STATE ground truth
    const truthSeen = await link.waitFor((f) => f.msgid === 108, 2500);
    connection += truthSeen ? L(' · true position: SIM_STATE', ' · gerçek konum: SIM_STATE') : L(' · no true position (EKF estimate used)', ' · gerçek konum yok (EKF tahmini kullanıldı)');

    for (const id of ids) {
      const sc = FIDELITY_SCENARIOS[id];
      const events: string[] = [];
      const entry: ScenarioFidelity = {
        scenarioId: id,
        label: sc.label,
        ok: false,
        internal: null,
        real: null,
        comparisons: [],
        agreementPct: null,
        events,
        notMapped: sc.notMapped,
        traces: { internal: [], real: [] },
      };
      try {
        const kernel = await options.kernelRunner(kernelInputFor(sc));
        const internalTrack = kernelTelemetryToTrack((kernel.telemetry as Array<Record<string, unknown>>) ?? [], sc);
        const internalMetrics = computeTrackMetrics(internalTrack, sc);
        entry.internal = internalMetrics;
        entry.traces.internal = downsample(internalTrack);

        const realTrack = await flyScenarioOnSitl(link, sc, events);
        const realMetrics = computeTrackMetrics(realTrack, sc);
        entry.real = realMetrics;
        entry.traces.real = downsample(realTrack);
        options.onTracks?.(id, internalTrack, realTrack);
        entry.comparisons = compareMetrics(internalMetrics, realMetrics);
        const scored = entry.comparisons.filter((c) => c.agree !== null);
        entry.agreementPct = scored.length ? Math.round((scored.filter((c) => c.agree).length / scored.length) * 100) : null;
        entry.ok = true;
      } catch (err) {
        entry.error = err instanceof Error ? err.message : String(err);
      }
      results.push(entry);
      if (!link.isOpen) break;
    }
    }
  } catch (err) {
    results.push({
      scenarioId: '-',
      label: L('Connection', 'Bağlantı'),
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      internal: null,
      real: null,
      comparisons: [],
      agreementPct: null,
      events: [],
      notMapped: [],
      traces: { internal: [], real: [] },
    });
  } finally {
    link?.close();
    releaseSitlLock(LOCK_NAME);
  }

  const done = results.filter((r) => r.ok && r.agreementPct !== null);
  const overall = done.length ? Math.round(done.reduce((s, r) => s + (r.agreementPct ?? 0), 0) / done.length) : null;
  const verdict: FidelityReport['verdict'] =
    overall === null ? 'NOT_RUN' : overall >= 80 ? 'HIGH' : overall >= 55 ? 'MEDIUM' : 'LOW';

  // Systematic findings: metrics that disagree in the same direction across scenarios
  const findings: string[] = [];
  const tolTable: Array<{ key: string; label: string }> =
    vehicleClass === 'plane' ? PLANE_FIDELITY_TOLERANCES : FIDELITY_TOLERANCES;
  for (const tol of tolTable) {
    const deltas = done
      .map((r) => r.comparisons.find((c) => c.key === tol.key))
      .filter((c): c is MetricComparison => Boolean(c && c.agree === false && c.delta !== null));
    if (deltas.length >= 2) {
      const higher = deltas.filter((c) => (c.delta ?? 0) > 0).length;
      const dir = higher >= deltas.length / 2 ? L('high', 'yüksek') : L('low', 'düşük');
      findings.push(L(`The internal model systematically estimates the "${tol.label}" metric ${dir} than the real firmware in ${deltas.length} scenarios.`, `İç model "${tol.label}" metriğini ${deltas.length} senaryoda sistematik olarak gerçek firmware'den ${dir} tahmin ediyor.`));
    }
  }
  for (const r of done) {
    const failsafeFamily = (m: string) => (/LAND/.test(m) ? 'LAND' : /RTL/.test(m) ? 'RTL' : 'NAV');
    if (vehicleClass === 'plane') break;
    if (r.internal && r.real && /LAND|RTL/.test(r.real.finalMode) && failsafeFamily(r.internal.finalMode) !== failsafeFamily(r.real.finalMode)) {
      findings.push(L(`${r.scenarioId}: real ArduCopter switched to ${r.real.finalMode} failsafe mode; the internal model does not model this behaviour (${r.internal.finalMode}).`, `${r.scenarioId}: gerçek ArduCopter ${r.real.finalMode} failsafe moduna geçti; iç model bu davranışı modellemiyor (${r.internal.finalMode}).`));
    }
  }

  const fw = vehicleClass === 'plane' ? 'ArduPlane' : 'ArduCopter';
  const md: string[] = [
    L('# AeroVerify · simulator ↔ real firmware fidelity report', '# AeroVerify · Simülatör ↔ Gerçek Firmware Sadakat Raporu'),
    '',
    L(
      `**Overall agreement:** ${overall ?? '—'}% (${verdictText(verdict)}) · **Connection:** ${connection}`,
      L(`**Overall agreement:** ${overall ?? '—'}% (${verdictText(verdict)}) · **Connection:** ${connection}`, `**Genel uyum:** ${overall ?? '—'}% (${verdictText(verdict)}) · **Bağlantı:** ${connection}`),
    ),
    '',
    L(`Each scenario ran both in the AeroVerify C++20 kernel and in real ${fw} SITL with the same start, goal, wind, limits and fault timing; the metrics were computed by the same function.`, `Her senaryo hem AeroVerify iç C++20 çekirdeğinde hem gerçek ${fw} SITL'de aynı başlangıç, hedef, rüzgâr, sınır ve arıza zamanlamasıyla koşturuldu; metrikler aynı fonksiyonla hesaplandı.`),
  ];
  if (findings.length) md.push('', L('## Findings', '## Bulgular'), '', ...findings.map((f) => `- ${f}`));
  for (const r of results) {
    md.push('', `## ${r.scenarioId} — ${r.label}`, '');
    if (!r.ok) {
      md.push(L(`Could not run: ${r.error ?? '-'}`, `Çalıştırılamadı: ${r.error ?? '-'}`));
      continue;
    }
    md.push(L(`Agreement: **${r.agreementPct}%**`, `Uyum: **${r.agreementPct}%**`), '', L(`| Metric | Internal model | Real ${fw} | Difference | Agreement |`, `| Metrik | İç model | Gerçek ${fw} | Fark | Uyum |`), '| :--- | ---: | ---: | ---: | :---: |');
    for (const c of r.comparisons) md.push(`| ${c.label} (${c.unit}) | ${c.internal ?? '—'} | ${c.real ?? '—'} | ${c.delta ?? '—'} | ${c.agree ? '✓' : '✗'} |`);
    md.push(L(`| Last mode | ${r.internal?.finalMode} | ${r.real?.finalMode} | | |`, `| Son mod | ${r.internal?.finalMode} | ${r.real?.finalMode} | | |`));
    if (r.notMapped.length) md.push('', L(`Unmatched items (also off in the internal model for a fair comparison): ${r.notMapped.join('; ')}`, `Eşlenemeyen öğeler (adil kıyas için iç modelde de kapalı): ${r.notMapped.join('; ')}`));
    if (r.events.length) md.push('', ...r.events.map((e) => `- ${e}`));
  }

  return {
    ok: done.length > 0,
    overallAgreementPct: overall,
    verdict,
    vehicleClass,
    connection,
    scenarios: results,
    findings,
    markdown: md.join('\n'),
  };
}
