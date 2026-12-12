/**
 * Sim-to-firmware fidelity benchmark for the FIXED-WING model: the ArduPlane counterpart of sitl_fidelity.ts.
 *
 * Every scenario is flown twice — in AeroVerify's C++20 kernel (fixed_wing) and in REAL ArduPlane SITL — with the
 * same airspeed, altitude, loiter point and wind, and both time series go through the same metric function.
 * Three scenarios repeat the calibration conditions (loiter in calm air, loiter in an 8 m/s crosswind, an 60 m
 * climb); the hold-out scenario (18 m/s in a 6 m/s southerly wind) was NOT used for calibration.
 *
 * SITL flies indicated (equivalent) airspeed while the kernel works in true airspeed; the benchmark converts with
 * the ISA density at the aircraft's real altitude above sea level (SIM_STATE), so both fly the same true speed.
 */
import { DEFAULT_MESSAGE_RATES_HZ, MAV_CMD, type MavlinkLink } from './mavlink_link.ts';
import { fitCircle } from './plane_sitl_probe.ts';
import { L } from './i18n.ts';

export interface PlaneFidelityScenario {
  id: string;
  label: string;
  kind: 'loiter' | 'climb';
  /** Commanded (indicated) airspeed, m/s. */
  airspeedMps: number;
  altM: number;
  /** climb: altitude change commanded at t = 0. */
  climbM?: number;
  windNorthMps: number;
  windEastMps: number;
  /** Measured window length, s. */
  measureS: number;
  /** Kernel run: seconds flown before the measured window starts (circle entry). */
  kernelSettleS: number;
  holdout?: boolean;
  notMapped: string[];
}

export const PLANE_FIDELITY_SCENARIOS: Record<string, PlaneFidelityScenario> = {
  plane_loiter_calm: {
    id: 'plane_loiter_calm',
    label: 'Fixed-wing: loiter at 22 m/s, calm air',
    kind: 'loiter',
    airspeedMps: 22,
    altM: 80,
    windNorthMps: 0,
    windEastMps: 0,
    measureS: 45,
    kernelSettleS: 40,
    notMapped: [],
  },
  plane_loiter_wind: {
    id: 'plane_loiter_wind',
    label: 'Fixed-wing: loiter at 22 m/s in an 8 m/s westerly wind',
    kind: 'loiter',
    airspeedMps: 22,
    altM: 80,
    windNorthMps: 0,
    windEastMps: 8,
    measureS: 50,
    kernelSettleS: 40,
    notMapped: [],
  },
  plane_climb: {
    id: 'plane_climb',
    label: 'Fixed-wing: 60 m climb while circling (TECS)',
    kind: 'climb',
    airspeedMps: 22,
    altM: 80,
    climbM: 60,
    windNorthMps: 0,
    windEastMps: 0,
    measureS: 40,
    kernelSettleS: 0,
    notMapped: [],
  },
  holdout_plane_slow_wind: {
    id: 'holdout_plane_slow_wind',
    label: 'Validation (not used for calibration): loiter at 18 m/s in a 6 m/s southerly wind',
    kind: 'loiter',
    airspeedMps: 18,
    altM: 80,
    windNorthMps: 6,
    windEastMps: 0,
    measureS: 50,
    kernelSettleS: 40,
    holdout: true,
    notMapped: [],
  },
};

export const isPlaneFidelityScenario = (id: string) => id in PLANE_FIDELITY_SCENARIOS;

/** ISA equivalent → true airspeed factor at an altitude above mean sea level. */
export function eas2tas(altMslM: number): number {
  const sigma = Math.pow(Math.max(0.2, 1 - 2.25577e-5 * Math.max(0, altMslM)), 4.2559);
  return Math.sqrt(1 / sigma);
}

/** Wind "coming from" direction (SIM_WIND_DIR convention) for a wind velocity vector. */
const windFromDeg = (n: number, e: number) => {
  const deg = (Math.atan2(-e, -n) * 180) / Math.PI;
  return Number(((deg + 360) % 360).toFixed(1));
};

// ---------------------------------------------------------------------------
// Shared metric extraction
// ---------------------------------------------------------------------------
export interface PlaneTrackSample {
  t: number; // s since the measured window was armed (t = 0)
  n: number;
  e: number;
  alt: number;
  roll: number;
  speed: number; // horizontal ground speed
  throttlePct: number | null;
  mode: string;
}

export interface PlaneFidelityMetrics {
  loiterRadiusM?: number;
  meanBankDeg?: number;
  bankMinDeg?: number;
  bankMaxDeg?: number;
  groundSpeedMinMps?: number;
  groundSpeedMaxMps?: number;
  meanGroundSpeedMps?: number;
  meanThrottlePct?: number | null;
  altStdM?: number;
  climbRateMps?: number | null;
  timeTo90PctS?: number | null;
  altOvershootM?: number;
  finalMode: string;
}

const round = (v: number, d = 2) => Number(v.toFixed(d));
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const std = (xs: number[]) => (xs.length < 2 ? 0 : Math.sqrt(mean(xs.map((x) => (x - mean(xs)) ** 2))));

/** Samples covering the largest whole number of laps around the fitted centre (all samples if < 1 lap). */
export function wholeLaps<T extends { n: number; e: number }>(win: T[], c: { n: number; e: number }): T[] {
  if (win.length < 3) return win;
  let total = 0;
  let prev = Math.atan2(win[0].e - c.e, win[0].n - c.n);
  const cum: number[] = [0];
  for (let i = 1; i < win.length; i++) {
    const a = Math.atan2(win[i].e - c.e, win[i].n - c.n);
    let d = a - prev;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    total += d;
    cum.push(total);
    prev = a;
  }
  const k = Math.floor(Math.abs(total) / (2 * Math.PI));
  if (k < 1) return win;
  const end = cum.findIndex((v) => Math.abs(v) >= k * 2 * Math.PI);
  return win.slice(0, end + 1);
}

/** Window [t0, t0 + measureS] of one track → the scenario's metrics (identical for kernel and SITL). */
export function computePlaneMetrics(samples: PlaneTrackSample[], sc: PlaneFidelityScenario, t0 = 0): PlaneFidelityMetrics {
  const win = samples.filter((s) => s.t >= t0 && s.t <= t0 + sc.measureS);
  const last = win[win.length - 1];
  const thr = win.map((s) => s.throttlePct).filter((v): v is number => v !== null && Number.isFinite(v));
  if (sc.kind === 'loiter') {
    const c = fitCircle(win);
    // Averages over WHOLE laps only: in wind the aircraft spends longer on the slow upwind side, so a partial
    // lap biases mean bank, ground speed and throttle depending on where the window happens to end.
    const laps = wholeLaps(win, c);
    const banks = laps.map((s) => Math.abs(s.roll));
    const lapThr = laps.map((s) => s.throttlePct).filter((v): v is number => v !== null && Number.isFinite(v));
    return {
      loiterRadiusM: round(c.r, 1),
      meanBankDeg: round(mean(banks), 1),
      bankMinDeg: round(Math.min(...banks), 1),
      bankMaxDeg: round(Math.max(...banks), 1),
      groundSpeedMinMps: round(Math.min(...win.map((s) => s.speed)), 1),
      groundSpeedMaxMps: round(Math.max(...win.map((s) => s.speed)), 1),
      meanGroundSpeedMps: round(mean(laps.map((s) => s.speed)), 2),
      meanThrottlePct: lapThr.length ? round(mean(lapThr), 1) : thr.length ? round(mean(thr), 1) : null,
      altStdM: round(std(win.map((s) => s.alt)), 2),
      finalMode: last?.mode ?? '—',
    };
  }
  // climb: rate between 20 % and 80 % of the step, time to 90 %, overshoot over the target
  const dh = sc.climbM ?? 0;
  const base = win[0]?.alt ?? sc.altM;
  const at = (frac: number) => win.find((s) => s.alt - base >= frac * dh);
  const a20 = at(0.2);
  const a80 = at(0.8);
  const a90 = at(0.9);
  const mid = a20 && a80 ? win.filter((s) => s.t >= a20.t && s.t <= a80.t) : [];
  const midThr = mid.map((s) => s.throttlePct).filter((v): v is number => v !== null && Number.isFinite(v));
  return {
    climbRateMps: a20 && a80 && a80.t > a20.t ? round((a80.alt - a20.alt) / (a80.t - a20.t), 2) : null,
    timeTo90PctS: a90 ? round(a90.t - t0, 1) : null,
    altOvershootM: round(Math.max(0, Math.max(...win.map((s) => s.alt)) - (base + dh)), 1),
    meanThrottlePct: midThr.length ? round(mean(midThr), 1) : null,
    finalMode: last?.mode ?? '—',
  };
}

interface PlaneTolerance {
  key: keyof PlaneFidelityMetrics;
  label: string;
  unit: string;
  abs: number;
  rel: number;
}

export const PLANE_FIDELITY_TOLERANCES: PlaneTolerance[] = [
  { key: 'loiterRadiusM', label: 'Loiter radius', unit: 'm', abs: 8, rel: 0.08 },
  { key: 'meanBankDeg', label: 'Mean bank angle', unit: '°', abs: 4, rel: 0.12 },
  { key: 'bankMinDeg', label: 'Lowest bank in the circle', unit: '°', abs: 6, rel: 0.2 },
  { key: 'bankMaxDeg', label: 'Highest bank in the circle', unit: '°', abs: 6, rel: 0.15 },
  { key: 'groundSpeedMinMps', label: 'Lowest ground speed', unit: 'm/s', abs: 2, rel: 0.12 },
  { key: 'groundSpeedMaxMps', label: 'Highest ground speed', unit: 'm/s', abs: 2, rel: 0.08 },
  { key: 'meanGroundSpeedMps', label: 'Mean ground speed', unit: 'm/s', abs: 1, rel: 0.05 },
  { key: 'meanThrottlePct', label: 'Mean throttle', unit: '%', abs: 8, rel: 0.15 },
  { key: 'altStdM', label: 'Altitude spread (std)', unit: 'm', abs: 1.5, rel: 0 },
  { key: 'climbRateMps', label: 'Climb rate', unit: 'm/s', abs: 0.6, rel: 0.15 },
  { key: 'timeTo90PctS', label: 'Time to 90 % of the climb', unit: 's', abs: 4, rel: 0.25 },
  { key: 'altOvershootM', label: 'Altitude overshoot', unit: 'm', abs: 3, rel: 0 },
];

export interface PlaneMetricComparison {
  key: string;
  label: string;
  unit: string;
  internal: number | null;
  real: number | null;
  delta: number | null;
  agree: boolean | null;
}

export function comparePlaneMetrics(internal: PlaneFidelityMetrics, real: PlaneFidelityMetrics): PlaneMetricComparison[] {
  const out: PlaneMetricComparison[] = [];
  for (const tol of PLANE_FIDELITY_TOLERANCES) {
    if (!(tol.key in internal) && !(tol.key in real)) continue; // metric not part of this scenario
    const label = L(tol.label, PLANE_LABEL_TR[tol.key] ?? tol.label);
    const a = (internal[tol.key] ?? null) as number | null;
    const b = (real[tol.key] ?? null) as number | null;
    if (a === null && b === null) {
      out.push({ key: tol.key, label, unit: tol.unit, internal: a, real: b, delta: null, agree: null });
      continue;
    }
    if (a === null || b === null || !Number.isFinite(a) || !Number.isFinite(b)) {
      out.push({ key: tol.key, label, unit: tol.unit, internal: a, real: b, delta: null, agree: false });
      continue;
    }
    const delta = round(a - b);
    const agree = Math.abs(delta) <= tol.abs || Math.abs(delta) <= tol.rel * Math.abs(b);
    out.push({ key: tol.key, label, unit: tol.unit, internal: a, real: b, delta, agree });
  }
  return out;
}

const PLANE_LABEL_TR: Partial<Record<keyof PlaneFidelityMetrics, string>> = {
  loiterRadiusM: 'Bekleme yarıçapı',
  meanBankDeg: 'Ortalama yatış',
  bankMinDeg: 'Dairedeki en düşük yatış',
  bankMaxDeg: 'Dairedeki en yüksek yatış',
  groundSpeedMinMps: 'En düşük yer hızı',
  groundSpeedMaxMps: 'En yüksek yer hızı',
  meanGroundSpeedMps: 'Ortalama yer hızı',
  meanThrottlePct: 'Ortalama gaz',
  altStdM: 'İrtifa saçılımı (std)',
  climbRateMps: 'Tırmanma hızı',
  timeTo90PctS: "Tırmanmanın %90'ına varış süresi",
  altOvershootM: 'İrtifa aşımı',
};

// ---------------------------------------------------------------------------
// Internal kernel side
// ---------------------------------------------------------------------------
/** Kernel input: start on the circle (north of the point, heading east = clockwise like ArduPlane). */
export function planeKernelInputFor(sc: PlaneFidelityScenario, tasFactor: number): Record<string, unknown> {
  const tas = Number((sc.airspeedMps * tasFactor).toFixed(2));
  const r0 = 0.959 * 80 + 0.86 * tas;
  return {
    scenarioId: 'nominal_hover',
    airframeType: 'fixed_wing',
    durationS: Math.min(120, sc.kernelSettleS + sc.measureS + 2),
    startNorthM: Number(r0.toFixed(1)),
    startEastM: 0,
    startAltM: sc.altM,
    targetNorthM: 0,
    targetEastM: 0,
    targetAltM: sc.altM + (sc.kind === 'climb' ? (sc.climbM ?? 0) : 0),
    startHeadingDeg: 90,
    fixedWingCruiseMps: tas,
    windNorthMps: sc.windNorthMps,
    windEastMps: sc.windEastMps,
    windDownMps: 0,
    turbulenceIntensity: 0,
    gustNorthMps: 0,
    gustEastMps: 0,
    gustDownMps: 0,
    telemetryHz: 10,
  };
}

export function planeKernelTrack(telemetry: Array<Record<string, unknown>>): PlaneTrackSample[] {
  return telemetry
    .map((s) => ({
      t: Number(s.t),
      n: Number(s.n),
      e: Number(s.e),
      alt: Number(s.alt),
      roll: Number(s.roll),
      speed: Number(s.spd),
      throttlePct: Array.isArray(s.m) ? Number((s.m as number[])[0]) * 100 : null,
      mode: String(s.mode ?? '—'),
    }))
    .filter((s) => Number.isFinite(s.t));
}

// ---------------------------------------------------------------------------
// Real ArduPlane side
// ---------------------------------------------------------------------------
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const toNE = (lat0: number, lon0: number, lat: number, lon: number) => {
  const R = 6378137;
  return {
    n: (((lat - lat0) * Math.PI) / 180) * R,
    e: (((lon - lon0) * Math.PI) / 180) * R * Math.cos((lat0 * Math.PI) / 180),
  };
};
const fromNE = (lat0: number, lon0: number, n: number, e: number) => {
  const R = 6378137;
  return {
    lat: lat0 + (n / R) * (180 / Math.PI),
    lon: lon0 + (e / (R * Math.cos((lat0 * Math.PI) / 180))) * (180 / Math.PI),
  };
};

export interface PlaneSitlSession {
  link: MavlinkLink;
  point: { lat: number; lon: number };
  wpLoiterRadM: number;
  /** Mean altitude above sea level (for EAS → TAS), m. */
  altMslM: number | null;
}

/**
 * Prepares the aircraft: an aircraft already circling (RTL / LOITER / GUIDED / AUTO) is used as it is; one on the
 * ground takes off in TAKEOFF mode. Returns the loiter point (the aircraft's position at the start).
 */
export async function preparePlaneSession(link: MavlinkLink, events: string[]): Promise<PlaneSitlSession> {
  await link.setMessageRates({ ...DEFAULT_MESSAGE_RATES_HZ, 74: 10, 108: 10 });
  const wp = (await link.getParam('WP_LOITER_RAD', 800)) ?? 80;
  const airborne = link.vehicle.armed && ['RTL', 'LOITER', 'GUIDED', 'AUTO', 'CRUISE', 'CIRCLE'].includes(link.vehicle.modeName);
  if (link.vehicle.armed && !airborne) {
    throw new Error(L(`The aircraft is armed in ${link.vehicle.modeName}; not started for safety.`, `Uçak ${link.vehicle.modeName} modunda ARM durumda; güvenlik nedeniyle başlatılmadı.`));
  }
  if (!airborne) {
    const gpsDeadline = Date.now() + 90_000;
    while (Date.now() < gpsDeadline && !((link.latest.gpsFix ?? 0) >= 3 && link.latest.latDeg)) await sleep(500);
    if (!link.latest.latDeg) throw new Error(L('No 3D GPS fix within 90 s.', '90 s içinde 3B GPS konumu alınamadı.'));
    await link.setMode('TAKEOFF');
    const armDeadline = Date.now() + 60_000;
    while (!link.vehicle.armed && Date.now() < armDeadline) {
      const r = await link.command(MAV_CMD.COMPONENT_ARM_DISARM, [1, 0], 3000);
      if (r.result === 0) await link.waitFor((f) => f.msgid === 0 && Boolean(f.decodedFields.armed), 3000);
      if (!link.vehicle.armed) await sleep(2000);
    }
    if (!link.vehicle.armed) throw new Error(L('Could not arm the aircraft (EKF/GPS not ready).', 'Uçak ARM edilemedi (EKF/GPS hazırlığı).'));
    const climbDeadline = Date.now() + 120_000;
    while (Date.now() < climbDeadline && (link.latest.relAltM ?? 0) < 35) await sleep(250);
    events.push(L('Took off in TAKEOFF mode', 'TAKEOFF moduyla kalkış yapıldı'));
  } else {
    events.push(L(`Continued an aircraft already flying (${link.vehicle.modeName})`, `Zaten uçan uçakla devam edildi (${link.vehicle.modeName})`));
  }
  const s = link.latest;
  if (s.latDeg === undefined || s.lonDeg === undefined) throw new Error(L('No position from the aircraft.', 'Uçaktan konum gelmiyor.'));
  return { link, point: { lat: s.latDeg, lon: s.lonDeg }, wpLoiterRadM: wp, altMslM: s.truth?.altMslM ?? null };
}

/** Flies one scenario on ArduPlane SITL; returns the measured window (t = 0 at its start). */
export async function flyPlaneScenarioOnSitl(
  session: PlaneSitlSession,
  sc: PlaneFidelityScenario,
  events: string[]
): Promise<PlaneTrackSample[]> {
  const { link, point } = session;
  const restore: Array<[string, number]> = [];
  const setSim = async (name: string, value: number) => {
    if (!restore.some(([n]) => n === name)) {
      const before = await link.getParam(name);
      if (before === null) throw new Error(L(`Parameter ${name} not found.`, `${name} parametresi bulunamadı.`));
      restore.push([name, before]);
    }
    await link.setParam(name, value);
  };
  const track: PlaneTrackSample[] = [];
  let t0Ms = 0;
  let recording = false;
  let altOffset: number | null = null;
  const onFrame = (f: { msgid: number }) => {
    const s = link.latest;
    const truth = s.truth;
    const useTruth = Boolean(truth && Number.isFinite(truth.latDeg) && truth.latDeg !== 0);
    if (useTruth ? f.msgid !== 108 : f.msgid !== 33) return;
    if (useTruth) session.altMslM = truth!.altMslM;
    if (!recording) return;
    const lat = useTruth ? truth!.latDeg : s.latDeg;
    const lon = useTruth ? truth!.lonDeg : s.lonDeg;
    if (lat === undefined || lon === undefined || s.relAltM === undefined) return;
    if (useTruth && altOffset === null) altOffset = truth!.altMslM - s.relAltM;
    const ne = toNE(point.lat, point.lon, lat, lon);
    track.push({
      t: (link.now() - t0Ms) / 1000,
      n: ne.n,
      e: ne.e,
      alt: useTruth ? truth!.altMslM - (altOffset as number) : s.relAltM,
      roll: useTruth ? truth!.rollDeg : (s.rollDeg ?? 0),
      speed: useTruth ? Math.hypot(truth!.vnMps, truth!.veMps) : (s.groundspeedMps ?? 0),
      throttlePct: s.throttlePct ?? null,
      mode: link.vehicle.modeName,
    });
  };
  link.on('frame', onFrame);
  const goTo = async (altM: number) => {
    if (link.vehicle.modeName !== 'GUIDED') await link.setMode('GUIDED');
    const r = await link.commandInt(MAV_CMD.DO_REPOSITION, [-1, 1, 0, 0], point.lat, point.lon, altM);
    if (r.result !== 0) throw new Error(L(`DO_REPOSITION was not accepted (${r.resultName}).`, `DO_REPOSITION kabul edilmedi (${r.resultName}).`));
  };
  const posNow = () => {
    const s = link.latest;
    const lat = s.truth?.latDeg || s.latDeg;
    const lon = s.truth?.lonDeg || s.lonDeg;
    return lat !== undefined && lon !== undefined ? toNE(point.lat, point.lon, lat, lon) : null;
  };

  try {
    const windSpd = Math.hypot(sc.windNorthMps, sc.windEastMps);
    await setSim('SIM_WIND_T', 1);
    await setSim('SIM_WIND_TURB', 0);
    await setSim('SIM_WIND_DIR', windFromDeg(sc.windNorthMps, sc.windEastMps));
    await setSim('SIM_WIND_SPD', Number(windSpd.toFixed(2)));
    // GUIDED first: ArduPlane refuses DO_CHANGE_SPEED while it is in RTL
    await goTo(sc.altM);
    const sp = await link.command(178 /* DO_CHANGE_SPEED */, [0, sc.airspeedMps, -1, 0]);
    if (sp.result !== 0) throw new Error(L(`DO_CHANGE_SPEED was not accepted (${sp.resultName}).`, `DO_CHANGE_SPEED kabul edilmedi (${sp.resultName}).`));
    events.push(
      L(
        `${sc.airspeedMps} m/s, ${sc.altM} m, wind ${windSpd.toFixed(1)} m/s from ${windFromDeg(sc.windNorthMps, sc.windEastMps)}°`,
        `${sc.airspeedMps} m/s, ${sc.altM} m, rüzgar ${windSpd.toFixed(1)} m/s, ${windFromDeg(sc.windNorthMps, sc.windEastMps)}° yönünden`
      )
    );
    // Settle: on the circle at the scenario altitude for 15 s (at most 100 s)
    const settleDeadline = Date.now() + 100_000;
    let stableSince: number | null = null;
    while (Date.now() < settleDeadline) {
      await sleep(500);
      const p = posNow();
      const alt = link.latest.relAltM ?? 0;
      const d = p ? Math.hypot(p.n, p.e) : 0;
      const ok = d > 0.7 * session.wpLoiterRadM && d < 1.5 * session.wpLoiterRadM + 25 && Math.abs(alt - sc.altM) < 3;
      stableSince = ok ? (stableSince ?? Date.now()) : null;
      if (stableSince && Date.now() - stableSince > 15_000) break;
    }
    if (!stableSince) events.push(L('WARNING: did not fully settle on the circle', 'UYARI: daireye tam oturmadı'));

    // Measured window
    t0Ms = link.now();
    recording = true;
    if (sc.kind === 'climb') await goTo(sc.altM + (sc.climbM ?? 0));
    await sleep(sc.measureS * 1000 + 500);
    recording = false;
    events.push(L(`Measured ${sc.measureS} s (${track.length} samples)`, `${sc.measureS} s ölçüldü (${track.length} örnek)`));
    if (sc.kind === 'climb') {
      // Back to the base altitude for the next scenario (not measured)
      await goTo(sc.altM);
      const downEnd = Date.now() + 45_000;
      while (Date.now() < downEnd && (link.latest.relAltM ?? 0) > sc.altM + 5) await sleep(500);
    }
  } finally {
    link.off('frame', onFrame);
    for (const [name, value] of [...restore].reverse()) {
      try {
        await link.setParam(name, value);
      } catch {
        events.push(L(`WARNING: could not restore ${name}`, `UYARI: ${name} geri yüklenemedi`));
      }
    }
  }
  return track;
}

/** After the benchmark: back to cruise speed and RTL (the aircraft keeps circling home). */
export async function finishPlaneSession(session: PlaneSitlSession, cruiseMps: number | null, events: string[]): Promise<void> {
  const { link } = session;
  try {
    if (cruiseMps && link.vehicle.modeName === 'GUIDED') await link.command(178, [0, cruiseMps, -1, 0]);
    await link.setMode('RTL');
    events.push(L('Aircraft left circling home in RTL.', 'Uçak RTL modunda evin üstünde daire çiziyor.'));
  } catch {
    /* best effort */
  }
}

export { fromNE as planeFromNE };
