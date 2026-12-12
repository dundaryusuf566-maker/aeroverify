/**
 * Automated flight test against a REAL ArduPlane SITL (Mission Planner SIMULATION → Plane, sim_vehicle.py -v
 * ArduPlane) over loopback MAVLink: the fixed-wing counterpart of the ArduCopter test in ardupilot_flight_test.ts.
 *
 * A fixed-wing cannot hover or land on the spot, so the sequence is:
 *   connect → (optional) load gains → TAKEOFF mode (or continue an aircraft that is already circling)
 *   → loiter over a point (radius, altitude, airspeed, roll tracking) → altitude step (TECS)
 *   → 500 m reposition (turn entry, bank limit) → RTL.
 * The aircraft is left circling home in RTL; tuning parameters are restored in the air.
 */
import {
  assertSimulatorVehicle,
  type FlightTestCheck,
  type FlightTestPhase,
  type FlightTestReport,
  type ParamChange,
} from './ardupilot_flight_test.ts';
import { DEFAULT_MESSAGE_RATES_HZ, MAV_CMD, MavlinkLink } from './mavlink_link.ts';
import { fitCircle } from './plane_sitl_probe.ts';
import { acquireSitlLock, releaseSitlLock } from './sitl_lock.ts';
import { clampPlaneParam } from './plane_gains.ts';
export { ARDUPLANE_ROLL_DEFAULTS, planeGainRatiosFromPid } from './plane_gains.ts';
import { L } from './i18n.ts';

const LOCK_NAME = 'ArduPlane flight test';

export interface PlaneFlightTestOptions {
  transport?: 'tcp' | 'udp';
  host?: string;
  port?: number;
  /** Takeoff / loiter altitude above home, m (30–120, default 50). */
  takeoffAltM?: number;
  /** Measured loiter time, s (15–90, default 30). */
  loiterS?: number;
  /** Altitude step, m (0 = none, max 40, default 20). */
  stepAltM?: number;
  /** Absolute parameter values (NAME → value). */
  params?: Record<string, number>;
  /** Multipliers applied to the firmware's own current value (NAME → ratio), e.g. AeroVerify's tuned gain ratios. */
  gainRatios?: Record<string, number>;
  restoreParams?: boolean;
  armTimeoutS?: number;
}

export interface PlaneFlightMetrics {
  loiterRadiusM: number | null;
  expectedLoiterRadiusM: number | null;
  loiterRadiusStdM: number | null;
  loiterAltRmsErrM: number | null;
  meanAirspeedMps: number | null;
  airspeedTargetMps: number | null;
  minAirspeedMps: number | null;
  stallSpeedMps: number | null;
  maxBankDeg: number;
  rollLimitDeg: number | null;
  /** Steady-state roll tracking: actual − demanded bank where the demand has been steady for 2 s. */
  rollTrackingRmsDeg: number | null;
  /** Slowest response to a ≥ 30° step in demanded bank (e.g. a turn reversal): time to 90 %, s. */
  bankReversalS: number | null;
  meanThrottlePct: number | null;
  stepRiseTimeS: number | null;
  stepOvershootM: number | null;
  rtlEngaged: boolean;
  flightDurationS: number;
}

/** Only ArduPlane attitude / TECS / navigation tuning parameters may be changed by an automated test. */
const PLANE_TUNABLE_PREFIXES = ['RLL_RATE_', 'PTCH_RATE_', 'YAW_RATE_', 'RLL2SRV_', 'PTCH2SRV_', 'YAW2SRV_', 'TECS_', 'NAVL1_'];
const PLANE_TUNABLE_EXACT = new Set([
  'AIRSPEED_CRUISE',
  'ROLL_LIMIT_DEG',
  'PTCH_LIM_MAX_DEG',
  'PTCH_LIM_MIN_DEG',
  'WP_LOITER_RAD',
  'KFF_RDDRMIX',
  'TRIM_THROTTLE',
]);
const MAX_PARAMS = 32;

export function filterPlaneTunableParams(raw: Record<string, unknown> | undefined): {
  accepted: Record<string, number>;
  rejected: string[];
} {
  const accepted: Record<string, number> = {};
  const rejected: string[] = [];
  for (const [rawKey, rawVal] of Object.entries(raw ?? {})) {
    const key = String(rawKey)
      .toUpperCase()
      .replace(/[^A-Z0-9_]/g, '')
      .slice(0, 16);
    const val = Number(rawVal);
    const allowed = PLANE_TUNABLE_EXACT.has(key) || PLANE_TUNABLE_PREFIXES.some((p) => key.startsWith(p));
    if (!key || !allowed || !Number.isFinite(val) || Object.keys(accepted).length >= MAX_PARAMS) {
      rejected.push(String(rawKey));
      continue;
    }
    accepted[key] = val;
  }
  return { accepted, rejected };
}

/** Radius ArduPlane actually flies for WP_LOITER_RAD at ground speed V (fit to SITL, see fixed_wing.hpp). */
export function expectedLoiterRadius(wpLoiterRadM: number, groundSpeedMps: number): number {
  return 0.959 * wpLoiterRadM + 0.86 * groundSpeedMps;
}

interface Sample {
  t: number;
  phase: string;
  n: number;
  e: number;
  alt: number;
  roll: number;
  pitch: number;
  navRoll: number | null;
  airspeed: number | null;
  groundspeed: number;
  throttle: number | null;
  mode: string;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const round = (v: number, d = 2) => Number(v.toFixed(d));
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const rms = (xs: number[]) => (xs.length ? Math.sqrt(xs.reduce((s, x) => s + x * x, 0) / xs.length) : 0);
const finite = (xs: Array<number | null>) => xs.filter((v): v is number => v !== null && Number.isFinite(v));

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

const AIRBORNE_MODES = ['RTL', 'LOITER', 'GUIDED', 'AUTO', 'CRUISE', 'CIRCLE', 'FBWB'];

export async function runArduPlaneFlightTest(options: PlaneFlightTestOptions = {}): Promise<FlightTestReport> {
  acquireSitlLock(LOCK_NAME);

  const altM = clamp(Number(options.takeoffAltM ?? 50) || 50, 30, 120);
  const loiterS = clamp(Number(options.loiterS ?? 30) || 30, 15, 90);
  const stepAltM = clamp(Number(options.stepAltM ?? 20) || 0, 0, 40);
  const armTimeoutS = clamp(Number(options.armTimeoutS ?? 60) || 60, 5, 180);
  const restoreParams = options.restoreParams !== false;
  const { accepted: requested, rejected } = filterPlaneTunableParams(options.params);
  const { accepted: ratios, rejected: rejectedRatios } = filterPlaneTunableParams(options.gainRatios);

  const phases: FlightTestPhase[] = [];
  const params: ParamChange[] = [...rejected, ...rejectedRatios].map((p) => ({
    param: p,
    before: null,
    applied: null,
    status: 'REJECTED' as const,
    note: L(
      'Only ArduPlane attitude / TECS / navigation tuning parameters are allowed (RLL_RATE_, PTCH_RATE_, RLL2SRV_, TECS_, NAVL1_…).',
      'Yalnızca ArduPlane tutum / TECS / seyrüsefer ayar parametrelerine izin verilir (RLL_RATE_, PTCH_RATE_, RLL2SRV_, TECS_, NAVL1_…).'
    ),
  }));
  const restoreList: Array<[string, number]> = [];
  const track: Sample[] = [];
  const firmware: Record<string, number | null> = {};
  let phase = 'CONNECT';
  let link: MavlinkLink | null = null;
  let abortReason: string | undefined;
  let paramsRestored = false;
  let airborneStart = false;
  let tPhase = 0;
  let rtlOk = false;

  const startPhase = (name: string) => {
    phase = name;
    tPhase = link ? link.now() : 0;
  };
  const endPhase = (ok: boolean, detail: string) => {
    phases.push({ name: phase, startS: round(tPhase / 1000), endS: round((link?.now() ?? 0) / 1000), ok, detail });
  };

  try {
    // ------------------------------------------------------------ connect
    startPhase('CONNECT');
    link = await MavlinkLink.open({ transport: options.transport ?? 'tcp', host: options.host, port: options.port });
    const vehicle = await link.waitForHeartbeat(10_000);
    link.startHeartbeat();
    if (vehicle.autopilot !== 'ARDUPILOT' || !vehicle.isFixedWing) {
      throw new Error(
        L(
          `This test needs ArduPlane (fixed-wing ArduPilot); detected: ${vehicle.autopilot}, MAV_TYPE=${vehicle.mavType}.`,
          `Bu test ArduPlane (sabit kanat ArduPilot) gerektirir; algılanan: ${vehicle.autopilot}, MAV_TYPE=${vehicle.mavType}.`
        )
      );
    }
    await assertSimulatorVehicle(link);
    airborneStart = vehicle.armed && AIRBORNE_MODES.includes(vehicle.modeName);
    if (vehicle.armed && !airborneStart) {
      throw new Error(
        L(
          `The aircraft is armed in ${vehicle.modeName}; the test only continues an aircraft that is circling (RTL / LOITER / GUIDED / AUTO).`,
          `Uçak ${vehicle.modeName} modunda ARM durumda; test yalnızca daire çizen bir uçakla devam eder (RTL / LOITER / GUIDED / AUTO).`
        )
      );
    }
    for (const p of ['WP_LOITER_RAD', 'AIRSPEED_CRUISE', 'AIRSPEED_MIN', 'ROLL_LIMIT_DEG', 'TKOFF_ALT', 'Q_ENABLE']) {
      firmware[p] = await link.getParam(p, 800);
    }
    const ratesOk = await link.setMessageRates({ ...DEFAULT_MESSAGE_RATES_HZ, 62: 10, 74: 10, 108: 10 });
    endPhase(
      true,
      L(
        `${link.transport.toUpperCase()} ${link.host}:${link.port} · sysid ${vehicle.sysid} · mode ${vehicle.modeName} · ${ratesOk} stream rates accepted${airborneStart ? ' · already in the air' : ''}`,
        `${link.transport.toUpperCase()} ${link.host}:${link.port} · sysid ${vehicle.sysid} · mod ${vehicle.modeName} · ${ratesOk} akış hızı kabul edildi${airborneStart ? ' · uçak zaten havada' : ''}`
      )
    );

    // Recorder: simulator ground truth when available (SIM_STATE), EKF estimate otherwise
    let origin: { lat: number; lon: number } | null = null;
    let altOffset: number | null = null;
    const t0 = link.now();
    link.on('frame', (f) => {
      const s = link!.latest;
      const truth = s.truth;
      const useTruth = Boolean(truth && Number.isFinite(truth.latDeg) && truth.latDeg !== 0);
      if (useTruth ? f.msgid !== 108 : f.msgid !== 33) return;
      const lat = useTruth ? truth!.latDeg : s.latDeg;
      const lon = useTruth ? truth!.lonDeg : s.lonDeg;
      if (lat === undefined || lon === undefined || s.relAltM === undefined) return;
      if (!origin) origin = { lat, lon };
      if (useTruth && altOffset === null) altOffset = truth!.altMslM - s.relAltM;
      const ne = toNE(origin.lat, origin.lon, lat, lon);
      track.push({
        t: (link!.now() - t0) / 1000,
        phase,
        n: ne.n,
        e: ne.e,
        alt: useTruth ? truth!.altMslM - (altOffset as number) : s.relAltM,
        roll: useTruth ? truth!.rollDeg : (s.rollDeg ?? 0),
        pitch: useTruth ? truth!.pitchDeg : (s.pitchDeg ?? 0),
        navRoll: s.navRollDeg ?? null,
        airspeed: s.airspeedMps ?? null,
        groundspeed: useTruth ? Math.hypot(truth!.vnMps, truth!.veMps) : (s.groundspeedMps ?? 0),
        throttle: s.throttlePct ?? null,
        mode: link!.vehicle.modeName,
      });
      if (track.length > 30_000) track.splice(0, track.length - 30_000);
    });

    // ------------------------------------------------------------ params
    if (Object.keys(requested).length + Object.keys(ratios).length > 0) {
      startPhase('PARAMS');
      const apply = async (name: string, value: (before: number) => number | null, note?: (before: number, v: number) => string) => {
        try {
          const before = await link!.getParam(name);
          if (before === null) {
            params.push({ param: name, before: null, applied: null, status: 'SKIPPED_NOT_IN_FIRMWARE', note: L('This firmware version has no such parameter.', 'Bu firmware sürümünde parametre yok.') });
            return;
          }
          const target = value(before);
          if (target === null) {
            params.push({ param: name, before, applied: null, status: 'SKIPPED_NOT_IN_FIRMWARE', note: L('The firmware value is 0, so a ratio cannot be applied; left unchanged.', 'Firmware değeri 0 olduğu için oran uygulanamaz; değiştirilmedi.') });
            return;
          }
          const applied = await link!.setParam(name, target);
          restoreList.push([name, before]);
          params.push({ param: name, before, applied, status: 'APPLIED', note: note?.(before, target) });
        } catch (err) {
          params.push({ param: name, before: null, applied: null, status: 'REJECTED', note: err instanceof Error ? err.message : String(err) });
        }
      };
      for (const [name, v] of Object.entries(requested)) await apply(name, () => v);
      for (const [name, r] of Object.entries(ratios)) {
        if (name in requested) continue;
        await apply(
          name,
          (before) => (before === 0 ? null : Number(clampPlaneParam(name, before * r).toPrecision(5))),
          (before, v) => L(`firmware ${before} × ${r} → ${v}`, `firmware ${before} × ${r} → ${v}`)
        );
      }
      const appliedCount = params.filter((p) => p.status === 'APPLIED').length;
      endPhase(true, L(`${appliedCount} parameters loaded`, `${appliedCount} parametre yüklendi`));
    }

    // ------------------------------------------------------------ takeoff (or continue in the air)
    startPhase('TAKEOFF');
    let loiterPoint: { lat: number; lon: number };
    if (airborneStart) {
      const s = link.latest;
      if (s.latDeg === undefined || s.lonDeg === undefined) throw new Error(L('No position from the aircraft.', 'Uçaktan konum gelmiyor.'));
      loiterPoint = { lat: s.latDeg, lon: s.lonDeg };
      endPhase(true, L(`Continued an aircraft already flying (${vehicle.modeName}, ${round(s.relAltM ?? 0, 0)} m)`, `Zaten uçan uçakla devam edildi (${vehicle.modeName}, ${round(s.relAltM ?? 0, 0)} m)`));
    } else {
      const gpsDeadline = Date.now() + 90_000;
      while (Date.now() < gpsDeadline && !((link.latest.gpsFix ?? 0) >= 3 && link.latest.latDeg)) await sleep(500);
      if (!link.latest.latDeg || !link.latest.lonDeg) throw new Error(L('No 3D GPS fix within 90 s.', '90 s içinde 3B GPS konumu alınamadı.'));
      loiterPoint = { lat: link.latest.latDeg, lon: link.latest.lonDeg };
      if (firmware.TKOFF_ALT !== null && firmware.TKOFF_ALT !== undefined) {
        restoreList.push(['TKOFF_ALT', firmware.TKOFF_ALT]);
        await link.setParam('TKOFF_ALT', altM);
      }
      await link.setMode('TAKEOFF');
      const armDeadline = Date.now() + armTimeoutS * 1000;
      let armResult = '';
      while (Date.now() < armDeadline && !link.vehicle.armed) {
        const r = await link.command(MAV_CMD.COMPONENT_ARM_DISARM, [1, 0], 3000);
        armResult = r.resultName;
        if (r.result === 0) await link.waitFor((f) => f.msgid === 0 && Boolean(f.decodedFields.armed), 3000);
        if (!link.vehicle.armed) await sleep(2000);
      }
      if (!link.vehicle.armed) {
        const why = link.statusTexts.filter((s) => /prearm|arm/i.test(s.text)).slice(-3).map((s) => s.text);
        throw new Error(L(`Could not arm the aircraft within ${armTimeoutS} s (${armResult}). ${why.join(' | ')}`, `Uçak ${armTimeoutS} s içinde ARM edilemedi (${armResult}). ${why.join(' | ')}`));
      }
      const climbDeadline = Date.now() + 120_000;
      while (Date.now() < climbDeadline && (link.latest.relAltM ?? 0) < altM * 0.9) {
        if (!link.vehicle.armed) throw new Error(L('The aircraft disarmed during takeoff.', 'Kalkış sırasında uçak disarm oldu.'));
        await sleep(250);
      }
      const reached = (link.latest.relAltM ?? 0) >= altM * 0.9;
      endPhase(reached, reached ? L(`TAKEOFF mode climbed to ${altM} m`, `TAKEOFF modu ${altM} m'ye tırmandı`) : L('Takeoff did not reach the altitude', 'Kalkış hedef irtifaya ulaşmadı'));
      if (!reached) throw new Error(L('Takeoff timed out.', 'Kalkış zaman aşımı.'));
    }

    const goTo = async (n: number, e: number, alt: number) => {
      const p = fromNE(loiterPoint.lat, loiterPoint.lon, n, e);
      if (link!.vehicle.modeName !== 'GUIDED') await link!.setMode('GUIDED');
      const r = await link!.commandInt(MAV_CMD.DO_REPOSITION, [-1, 1, 0, 0], p.lat, p.lon, alt);
      if (r.result !== 0) throw new Error(L(`DO_REPOSITION was not accepted (${r.resultName}).`, `DO_REPOSITION kabul edilmedi (${r.resultName}).`));
    };
    // Loiter point in the recorder's frame (origin = first recorded fix)
    const pointNE = () => (origin ? toNE(origin.lat, origin.lon, loiterPoint.lat, loiterPoint.lon) : { n: 0, e: 0 });

    // ------------------------------------------------------------ loiter entry
    startPhase('LOITER_ENTRY');
    await goTo(0, 0, altM);
    const wpRad = firmware.WP_LOITER_RAD ?? 80;
    const entryDeadline = Date.now() + 90_000;
    let stableSince: number | null = null;
    while (Date.now() < entryDeadline) {
      await sleep(500);
      const last = track[track.length - 1];
      if (!last) continue;
      const c = pointNE();
      const d = Math.hypot(last.n - c.n, last.e - c.e);
      const ok = d > 0.6 * wpRad && d < 1.6 * wpRad + 20 && Math.abs(last.alt - altM) < 5;
      stableSince = ok ? (stableSince ?? Date.now()) : null;
      if (stableSince && Date.now() - stableSince > 10_000) break;
    }
    endPhase(stableSince !== null, stableSince !== null ? L('Circling the loiter point', 'Bekleme noktası etrafında daire çiziyor') : L('Did not settle into the circle within 90 s', '90 s içinde daireye oturmadı'));

    // ------------------------------------------------------------ loiter (measured)
    startPhase('LOITER');
    await sleep(loiterS * 1000);
    endPhase(true, L(`${loiterS} s loiter`, `${loiterS} s bekleme dairesi`));

    // ------------------------------------------------------------ altitude step
    if (stepAltM > 0) {
      startPhase('STEP_ALT');
      await goTo(0, 0, altM + stepAltM);
      const stepEnd = Date.now() + Math.max(25, stepAltM * 2) * 1000;
      while (Date.now() < stepEnd) await sleep(250);
      endPhase(true, L(`+${stepAltM} m altitude step`, `+${stepAltM} m irtifa basamağı`));
    }

    // ------------------------------------------------------------ reposition (turn entry, bank limit)
    startPhase('TURN');
    const legAlt = altM + stepAltM;
    await goTo(-500, 0, legAlt);
    const turnEnd = Date.now() + 40_000;
    while (Date.now() < turnEnd) {
      await sleep(250);
      const last = track[track.length - 1];
      const c = pointNE();
      if (last && Math.hypot(last.n - (c.n - 500), last.e - c.e) < wpRad + 40) break;
    }
    endPhase(true, L('500 m south reposition', '500 m güneye yeniden konumlanma'));

    // ------------------------------------------------------------ RTL
    startPhase('RTL');
    await link.setMode('RTL');
    await sleep(5000);
    rtlOk = link.vehicle.armed && link.vehicle.modeName === 'RTL' && (link.latest.relAltM ?? 0) > 20;
    endPhase(rtlOk, rtlOk ? L('RTL engaged, returning home and circling', 'RTL devrede, eve dönüp daire çizecek') : L(`RTL not confirmed (mode ${link.vehicle.modeName})`, `RTL doğrulanamadı (mod ${link.vehicle.modeName})`));
  } catch (err) {
    abortReason = err instanceof Error ? err.message : String(err);
    if (phases.length === 0 || phases[phases.length - 1].name !== phase) endPhase(false, abortReason);
    // Fail-safe: an aircraft we touched goes home
    if (link?.isOpen && link.vehicle.armed) {
      try {
        await link.setMode('RTL', 3000);
      } catch {
        /* best effort */
      }
    }
  } finally {
    // A fixed-wing restores its gains in the air (it is circling home in RTL)
    if (link?.isOpen && restoreParams) {
      let restored = 0;
      for (const [name, value] of [...restoreList].reverse()) {
        try {
          await link.setParam(name, value);
          restored++;
        } catch {
          /* reported below */
        }
      }
      paramsRestored = restored === restoreList.length;
    } else if (link?.isOpen) {
      // Never leave TKOFF_ALT changed, even when the gains stay
      const tk = restoreList.find(([n]) => n === 'TKOFF_ALT');
      if (tk) await link.setParam(tk[0], tk[1]).catch(() => undefined);
    }
    const firmwareMessages = link ? link.statusTexts.slice(-12).map((s) => s.text) : [];
    const autopilot = link?.vehicle.autopilot ?? 'UNKNOWN';
    const vehicleType = link?.vehicle.mavType ?? null;
    const connection = link ? `${link.transport.toUpperCase()} ${link.host}:${link.port}` : L('could not connect', 'bağlantı kurulamadı');
    link?.close();
    releaseSitlLock(LOCK_NAME);

    // eslint-disable-next-line no-unsafe-finally
    return buildPlaneReport({
      altM,
      stepAltM,
      phases,
      params,
      paramsRestored: restoreParams ? paramsRestored : false,
      track,
      firmware,
      rtlOk,
      abortReason,
      firmwareMessages,
      autopilot,
      vehicleType,
      connection,
    });
  }
}

export function computePlaneFlightMetrics(input: {
  altM: number;
  stepAltM: number;
  track: Sample[];
  firmware: Record<string, number | null>;
  rtlOk: boolean;
}): PlaneFlightMetrics | null {
  const { track, firmware, altM, stepAltM } = input;
  const loiter = track.filter((s) => s.phase === 'LOITER');
  if (loiter.length < 10) return null;
  const airborne = track.filter((s) => ['LOITER_ENTRY', 'LOITER', 'STEP_ALT', 'TURN', 'RTL'].includes(s.phase));
  const circle = fitCircle(loiter);
  const radii = loiter.map((s) => Math.hypot(s.n - circle.n, s.e - circle.e));
  const gs = mean(loiter.map((s) => s.groundspeed));
  const wp = firmware.WP_LOITER_RAD ?? null;
  const air = finite(airborne.map((s) => s.airspeed));
  const loiterAir = finite(loiter.map((s) => s.airspeed));
  // Roll tracking is split in two, because a turn reversal steps the demand by ~80° and the airframe needs about a
  // second at its roll-rate limit: lumping that transient into one RMS makes the number depend on how long the
  // straight part of the leg happens to be. Steady tracking = only samples whose demand has not moved > 5° in 2 s.
  const withNav = airborne.filter((s) => s.navRoll !== null && ['LOITER', 'STEP_ALT', 'TURN'].includes(s.phase));
  const tracking = withNav.filter((s, i) => {
    for (let j = i; j >= 0 && withNav[j].t >= s.t - 2; j--) {
      if (Math.abs((withNav[j].navRoll as number) - (s.navRoll as number)) > 5) return false;
    }
    return s.t - withNav[0].t >= 2;
  });
  let bankReversalS: number | null = null;
  for (let i = 1; i < withNav.length; i++) {
    const before = withNav.slice(0, i).filter((p) => p.t >= withNav[i].t - 0.5);
    if (!before.length) continue;
    const from = before[0].navRoll as number;
    const to = withNav[i].navRoll as number;
    if (Math.abs(to - from) < 30) continue;
    const startRoll = withNav[i].roll;
    const target = startRoll + 0.9 * (to - startRoll);
    const hit = withNav.slice(i).find((p) => (to > startRoll ? p.roll >= target : p.roll <= target));
    if (hit) bankReversalS = Math.max(bankReversalS ?? 0, round(hit.t - withNav[i].t, 2));
    // skip the rest of this step
    while (i + 1 < withNav.length && Math.abs((withNav[i + 1].navRoll as number) - to) < 10) i++;
  }

  let rise: number | null = null;
  let overshoot: number | null = null;
  const step = track.filter((s) => s.phase === 'STEP_ALT');
  if (stepAltM > 0 && step.length > 5) {
    const ts = step[0].t;
    const base = step[0].alt;
    const r90 = step.find((s) => s.alt - base >= 0.9 * stepAltM);
    rise = r90 ? round(r90.t - ts, 1) : null;
    const after = [...step, ...track.filter((s) => s.phase === 'TURN')];
    overshoot = round(Math.max(0, Math.max(...after.map((s) => s.alt)) - (altM + stepAltM)), 2);
  }
  const t0 = airborne[0]?.t ?? 0;
  return {
    loiterRadiusM: round(circle.r, 1),
    expectedLoiterRadiusM: wp !== null ? round(expectedLoiterRadius(wp, gs), 1) : null,
    loiterRadiusStdM: round(Math.sqrt(mean(radii.map((r) => (r - circle.r) ** 2))), 1),
    loiterAltRmsErrM: round(rms(loiter.map((s) => s.alt - altM)), 2),
    meanAirspeedMps: loiterAir.length ? round(mean(loiterAir)) : null,
    airspeedTargetMps: firmware.AIRSPEED_CRUISE ?? null,
    minAirspeedMps: air.length ? round(Math.min(...air)) : null,
    stallSpeedMps: firmware.AIRSPEED_MIN ?? null,
    maxBankDeg: round(Math.max(0, ...airborne.map((s) => Math.abs(s.roll))), 1),
    rollLimitDeg: firmware.ROLL_LIMIT_DEG ?? null,
    rollTrackingRmsDeg: tracking.length > 10 ? round(rms(tracking.map((s) => s.roll - (s.navRoll as number))), 2) : null,
    bankReversalS,
    meanThrottlePct: finite(loiter.map((s) => s.throttle)).length ? round(mean(finite(loiter.map((s) => s.throttle))), 1) : null,
    stepRiseTimeS: rise,
    stepOvershootM: overshoot,
    rtlEngaged: input.rtlOk,
    flightDurationS: round((airborne[airborne.length - 1]?.t ?? t0) - t0, 1),
  };
}

export function planeFlightChecks(m: PlaneFlightMetrics, stepAltM: number): FlightTestCheck[] {
  const checks: FlightTestCheck[] = [];
  const add = (id: string, label: string, value: number | boolean | null, limit: string, pass: boolean) =>
    checks.push({ id, label, value, limit, pass });
  if (m.loiterRadiusM !== null && m.expectedLoiterRadiusM !== null) {
    const tol = Math.max(15, 0.15 * m.expectedLoiterRadiusM);
    add('loiter_radius', L('Loiter radius vs. AeroVerify prediction', 'Bekleme yarıçapı / AeroVerify tahmini'), m.loiterRadiusM, `${m.expectedLoiterRadiusM} ± ${round(tol, 0)} m`, Math.abs(m.loiterRadiusM - m.expectedLoiterRadiusM) <= tol);
  }
  add('loiter_alt_rms', L('Loiter altitude RMS error', 'Bekleme irtifa RMS hatası'), m.loiterAltRmsErrM, '≤ 2.0 m', (m.loiterAltRmsErrM ?? 99) <= 2.0);
  if (m.meanAirspeedMps !== null && m.airspeedTargetMps !== null) {
    add('airspeed_hold', L('Cruise airspeed hold', 'Seyir hava hızını tutma'), m.meanAirspeedMps, `${m.airspeedTargetMps} ± 2 m/s`, Math.abs(m.meanAirspeedMps - m.airspeedTargetMps) <= 2);
  }
  if (m.minAirspeedMps !== null && m.stallSpeedMps !== null) {
    add('stall_margin', L('Stall margin (minimum airspeed)', 'Stall payı (en düşük hava hızı)'), m.minAirspeedMps, `≥ ${m.stallSpeedMps} m/s`, m.minAirspeedMps >= m.stallSpeedMps);
  }
  if (m.rollTrackingRmsDeg !== null) {
    add('roll_tracking', L('Steady roll tracking RMS (actual − demanded bank)', 'Kararlı yatış takibi RMS (gerçek − istenen yatış)'), m.rollTrackingRmsDeg, '≤ 3°', m.rollTrackingRmsDeg <= 3);
  }
  if (m.bankReversalS !== null) {
    add('bank_reversal', L('Bank step / reversal: 90 % reached', 'Yatış basamağı / ters dönüş: %90 ulaşma'), m.bankReversalS, '≤ 2.5 s', m.bankReversalS <= 2.5);
  }
  if (m.rollLimitDeg !== null) {
    add('max_bank', L('Maximum bank', 'En büyük yatış'), m.maxBankDeg, `≤ ${m.rollLimitDeg + 5}°`, m.maxBankDeg <= m.rollLimitDeg + 5);
  }
  if (stepAltM > 0) {
    add('step_rise', L('Altitude step: 90 % reached', 'İrtifa basamağı: %90 ulaşma'), m.stepRiseTimeS, L('must reach', 'ulaşmalı'), m.stepRiseTimeS !== null);
    add('step_overshoot', L('Altitude step overshoot', 'İrtifa basamağı aşımı'), m.stepOvershootM, '≤ 5 m', (m.stepOvershootM ?? 99) <= 5);
  }
  add('rtl', L('Safe return (RTL engaged)', 'Güvenli dönüş (RTL devrede)'), m.rtlEngaged, L('yes', 'evet'), m.rtlEngaged);
  return checks;
}

function buildPlaneReport(input: {
  altM: number;
  stepAltM: number;
  phases: FlightTestPhase[];
  params: ParamChange[];
  paramsRestored: boolean;
  track: Sample[];
  firmware: Record<string, number | null>;
  rtlOk: boolean;
  abortReason?: string;
  firmwareMessages: string[];
  autopilot: string;
  vehicleType: number | null;
  connection: string;
}): FlightTestReport {
  const planeMetrics = computePlaneFlightMetrics(input);
  const checks = planeMetrics ? planeFlightChecks(planeMetrics, input.stepAltM) : [];
  const failed = checks.filter((c) => !c.pass);
  const critical = failed.some((c) => ['rtl', 'max_bank', 'stall_margin'].includes(c.id));
  const flown = planeMetrics !== null;
  const verdict: FlightTestReport['verdict'] =
    input.abortReason && !flown ? 'ABORTED' : critical || failed.length >= 3 ? 'FAIL' : failed.length > 0 || input.abortReason ? 'WARN' : 'PASS';
  const score = checks.length ? Math.round((checks.filter((c) => c.pass).length / checks.length) * 100) : 0;
  const summary =
    verdict === 'ABORTED'
      ? L(`Could not start the flight test: ${input.abortReason}`, `Uçuş testi başlatılamadı: ${input.abortReason}`)
      : L(
          `Real ArduPlane SITL flight test ${verdict} (${score}/100): ${checks.length - failed.length}/${checks.length} checks passed`,
          `Gerçek ArduPlane SITL uçuş testi ${verdict} (${score}/100): ${checks.length - failed.length}/${checks.length} kontrol geçti`
        ) +
        (planeMetrics
          ? L(
              `, loiter radius ${planeMetrics.loiterRadiusM} m, max bank ${planeMetrics.maxBankDeg}°`,
              `, bekleme yarıçapı ${planeMetrics.loiterRadiusM} m, en büyük yatış ${planeMetrics.maxBankDeg}°`
            )
          : '') +
        (input.abortReason ? L(`. Warning: ${input.abortReason}`, `. Uyarı: ${input.abortReason}`) : '.');

  const airborne = input.track.filter((s) => s.phase !== 'CONNECT' && s.phase !== 'PARAMS');
  const stride = Math.max(1, Math.ceil(airborne.length / 400));
  const t0 = airborne[0]?.t ?? 0;
  const samples = airborne
    .filter((_, i) => i % stride === 0)
    .map((s) => ({
      t: round(s.t - t0),
      alt: round(s.alt),
      n: round(s.n),
      e: round(s.e),
      roll: round(s.roll, 1),
      pitch: round(s.pitch, 1),
      navRoll: s.navRoll === null ? null : round(s.navRoll, 1),
      phase: s.phase,
    }));

  const md: string[] = [
    L('# AeroVerify · real ArduPlane SITL flight test', '# AeroVerify · Gerçek ArduPlane SITL Uçuş Testi'),
    '',
    L(
      `**Result:** ${verdict} (${score}/100) · **Connection:** ${input.connection} · **Autopilot:** ${input.autopilot} (MAV_TYPE ${input.vehicleType ?? '-'})`,
      `**Sonuç:** ${verdict} (${score}/100) · **Bağlantı:** ${input.connection} · **Otopilot:** ${input.autopilot} (MAV_TYPE ${input.vehicleType ?? '-'})`
    ),
    '',
    L('## Phases', '## Aşamalar'),
    '',
    L('| Phase | Start (s) | End (s) | Status | Details |', '| Aşama | Başlangıç (s) | Bitiş (s) | Durum | Ayrıntı |'),
    '| :--- | ---: | ---: | :---: | :--- |',
    ...input.phases.map((p) => `| ${p.name} | ${p.startS} | ${p.endS} | ${p.ok ? '✓' : '✗'} | ${p.detail.replace(/\|/g, '/')} |`),
  ];
  if (checks.length) {
    md.push('', L('## Checks', '## Kontroller'), '', L('| Check | Value | Limit | Result |', '| Kontrol | Değer | Sınır | Sonuç |'), '| :--- | ---: | :---: | :---: |');
    for (const c of checks) md.push(`| ${c.label} | ${c.value ?? '-'} | ${c.limit} | ${c.pass ? 'PASS' : 'FAIL'} |`);
  }
  if (input.params.length) {
    md.push('', L('## Parameters', '## Parametreler'), '', L('| Parameter | Before | Applied | Status | Note |', '| Parametre | Önce | Uygulanan | Durum | Not |'), '| :--- | ---: | ---: | :--- | :--- |');
    for (const p of input.params) md.push(`| ${p.param} | ${p.before ?? '-'} | ${p.applied ?? '-'} | ${p.status} | ${p.note ?? ''} |`);
    md.push('', L(`Parameters restored in the air after the test: **${input.paramsRestored ? 'yes' : 'no'}**`, `Parametreler test sonrası havada geri yüklendi: **${input.paramsRestored ? 'evet' : 'hayır'}**`));
  }
  md.push('', L('The aircraft is left circling home in RTL (a fixed-wing cannot hover or land on the spot).', 'Uçak RTL modunda evin üstünde daire çiziyor (sabit kanat havada duramaz, olduğu yere inemez).'));
  if (input.firmwareMessages.length) {
    md.push('', L('## Autopilot messages (STATUSTEXT)', '## Otopilot mesajları (STATUSTEXT)'), '', ...input.firmwareMessages.map((m) => `- ${m}`));
  }

  return {
    ok: verdict === 'PASS' || verdict === 'WARN',
    verdict,
    score,
    autopilot: input.autopilot,
    vehicleType: input.vehicleType,
    connection: input.connection,
    firmwareMessages: input.firmwareMessages,
    phases: input.phases,
    params: input.params,
    paramsRestored: input.paramsRestored,
    metrics: null,
    vehicleClass: 'plane',
    planeMetrics,
    checks,
    samples,
    abortReason: input.abortReason,
    summary,
    markdown: md.join('\n'),
  };
}

/**
 * Reads one HEARTBEAT to tell ArduCopter from ArduPlane before a test is chosen. The connection is closed again
 * (a SITL TCP port accepts one client at a time).
 */
export async function detectArduPilotVehicleClass(options: {
  transport?: 'tcp' | 'udp';
  host?: string;
  port?: number;
}): Promise<'copter' | 'plane' | 'other'> {
  const link = await MavlinkLink.open({ transport: options.transport ?? 'tcp', host: options.host, port: options.port });
  try {
    const v = await link.waitForHeartbeat(10_000);
    return v.isFixedWing ? 'plane' : v.isMultirotor ? 'copter' : 'other';
  } finally {
    link.close();
  }
}
