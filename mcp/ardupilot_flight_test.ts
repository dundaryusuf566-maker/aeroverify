/**
 * Automated flight test against a REAL ArduCopter SITL (Mission Planner SIMULATION
 * tab, sim_vehicle.py, or any ArduCopter build) over loopback MAVLink.
 *
 * Sequence: connect → stream rates → (optional) upload gains → GUIDED → ARM → TAKEOFF
 *           → hover → (optional) N-m position step → LAND → disarm → restore gains.
 *
 * The result is a physical, firmware-in-the-loop verdict for the same gains that the
 * internal C++20 kernel verified, i.e. "passed in our simulator AND in real ArduPilot".
 */

import { ARDUCOPTER_MODES, DEFAULT_MESSAGE_RATES_HZ, MAV_CMD, MavlinkLink, type TelemetrySample } from './mavlink_link.ts';
import { acquireSitlLock, currentSitlJob, releaseSitlLock } from './sitl_lock.ts';
import { L } from './i18n.ts';

export type ParamSource = 'none' | 'custom' | 'closed_loop';

export interface FlightTestOptions {
  transport?: 'tcp' | 'udp';
  host?: string;
  port?: number;
  takeoffAltM?: number;
  hoverS?: number;
  stepNorthM?: number;
  params?: Record<string, number>;
  restoreParams?: boolean;
  /** Extra ms to wait for EKF/GPS before giving up on arming. */
  armTimeoutS?: number;
}

export interface ParamChange {
  param: string;
  before: number | null;
  applied: number | null;
  status: 'APPLIED' | 'SKIPPED_NOT_IN_FIRMWARE' | 'REJECTED';
  note?: string;
}

export interface FlightTestMetrics {
  climbTimeS: number | null;
  altitudeOvershootM: number;
  hoverAltRmsErrM: number;
  hoverAltMaxErrM: number;
  hoverRollRmsDeg: number;
  hoverPitchRmsDeg: number;
  maxTiltDeg: number;
  hoverHorizontalDriftM: number;
  stepRiseTimeS: number | null;
  stepOvershootPct: number | null;
  stepSettlingTimeS: number | null;
  stepMaxTiltDeg: number | null;
  batteryDropV: number | null;
  motorPwmSpreadPct: number | null;
  landedAndDisarmed: boolean;
  flightDurationS: number;
}

export interface FlightTestCheck {
  id: string;
  label: string;
  value: number | boolean | null;
  limit: string;
  pass: boolean;
}

export interface FlightTestPhase {
  name: string;
  startS: number;
  endS: number;
  ok: boolean;
  detail: string;
}

export interface FlightTestReport {
  ok: boolean;
  verdict: 'PASS' | 'WARN' | 'FAIL' | 'ABORTED';
  score: number;
  autopilot: string;
  vehicleType: number | null;
  connection: string;
  firmwareMessages: string[];
  phases: FlightTestPhase[];
  params: ParamChange[];
  paramsRestored: boolean;
  metrics: FlightTestMetrics | null;
  /** 'copter' (ArduCopter hover test) or 'plane' (ArduPlane loiter test, see plane_flight_test.ts). */
  vehicleClass?: 'copter' | 'plane';
  /** Fixed-wing metrics (plane tests only). */
  planeMetrics?: import('./plane_flight_test.ts').PlaneFlightMetrics | null;
  checks: FlightTestCheck[];
  samples: Array<{ t: number; alt: number; n: number; e: number; roll: number; pitch: number; phase: string }>;
  abortReason?: string;
  summary: string;
  markdown: string;
}

/** Only flight-control tuning parameters may be changed by an automated test. */
const TUNABLE_PREFIXES = ['ATC_', 'PSC_', 'WPNAV_', 'WP_SPD', 'LOIT_', 'PILOT_', 'INS_HNTCH_', 'INS_GYRO_FILTER', 'MOT_THST_HOVER'];
const TUNABLE_EXACT = new Set(['ANGLE_MAX', 'ATC_ANGLE_MAX']);
const MAX_PARAMS = 32;

/**
 * ArduPilot 4.7+ renamed the position-controller gains (see AC_PosControl.cpp conversion
 * table). Old → new; the reverse map is used for older firmware.
 */
export const ARDUPILOT_PARAM_RENAMES: Record<string, string> = {
  PSC_POSZ_P: 'PSC_D_POS_P',
  PSC_POSXY_P: 'PSC_NE_POS_P',
  PSC_VELZ_P: 'PSC_D_VEL_P',
  PSC_VELZ_I: 'PSC_D_VEL_I',
  PSC_VELZ_D: 'PSC_D_VEL_D',
  PSC_VELZ_FF: 'PSC_D_VEL_FF',
  PSC_VELXY_P: 'PSC_NE_VEL_P',
  PSC_VELXY_I: 'PSC_NE_VEL_I',
  PSC_VELXY_D: 'PSC_NE_VEL_D',
  PSC_VELXY_FF: 'PSC_NE_VEL_FF',
  PSC_ACCZ_P: 'PSC_D_ACC_P',
  PSC_ACCZ_I: 'PSC_D_ACC_I',
  PSC_ACCZ_D: 'PSC_D_ACC_D',
  PSC_ACCZ_FF: 'PSC_D_ACC_FF',
};
/**
 * Renames that ALSO changed units (ArduPilot 4.7+): the value must be scaled, otherwise
 * e.g. ANGLE_MAX=2800 (centi-degrees) would be written as ATC_ANGLE_MAX=2800 (degrees).
 */
export const ARDUPILOT_SCALED_RENAMES: Record<string, Array<{ to: string; scale: number }>> = {
  ANGLE_MAX: [{ to: 'ATC_ANGLE_MAX', scale: 0.01 }], // cdeg → deg
  WPNAV_SPEED: [
    { to: 'WP_SPD', scale: 0.01 }, // 4.8: cm/s → m/s and WPNAV_ → WP_
    { to: 'WPNAV_SPD', scale: 0.01 },
  ],
  WPNAV_SPEED_UP: [
    { to: 'WP_SPD_UP', scale: 0.01 },
    { to: 'WPNAV_SPD_UP', scale: 0.01 },
  ],
  WPNAV_SPEED_DN: [
    { to: 'WP_SPD_DN', scale: 0.01 },
    { to: 'WPNAV_SPD_DN', scale: 0.01 },
  ],
};

const ALTERNATES: Record<string, Array<{ to: string; scale: number }>> = {};
const addAlt = (from: string, to: string, scale: number) => {
  (ALTERNATES[from] ??= []).push({ to, scale });
};
for (const [oldName, newName] of Object.entries(ARDUPILOT_PARAM_RENAMES)) {
  addAlt(oldName, newName, 1);
  addAlt(newName, oldName, 1);
}
for (const [oldName, targets] of Object.entries(ARDUPILOT_SCALED_RENAMES)) {
  for (const { to, scale } of targets) {
    addAlt(oldName, to, scale);
    addAlt(to, oldName, 1 / scale);
  }
}

/** Candidate names of the same parameter in other ArduPilot generations, with unit scale factors. */
export function alternateParams(name: string): Array<{ to: string; scale: number }> {
  return ALTERNATES[name] ?? [];
}

/**
 * Resolves `name` (or its renamed/rescaled equivalent) on the connected firmware and writes `value`.
 * Returns null when the parameter does not exist under any known name.
 */
export async function applyParamWithAlternates(
  link: MavlinkLink,
  name: string,
  value: number
): Promise<{ param: string; before: number; applied: number; target: number } | null> {
  let id = name;
  let target = value;
  let before = await link.getParam(id);
  for (const alt of before === null ? alternateParams(id) : []) {
    before = await link.getParam(alt.to);
    if (before !== null) {
      id = alt.to;
      target = Number((value * alt.scale).toPrecision(7));
      break;
    }
  }
  if (before === null) return null;
  const applied = await link.setParam(id, target);
  return { param: id, before, applied, target };
}

/**
 * Safety interlock: automated arming/flight is only allowed against a SIMULATOR.
 * Every ArduPilot SITL build exposes SIM_* parameters; real flight controllers never do,
 * so a real drone forwarded to localhost (e.g. through MAVProxy) is refused.
 */
export async function assertSimulatorVehicle(link: MavlinkLink): Promise<void> {
  const speedup = await link.getParam('SIM_SPEEDUP', 1500);
  if (speedup === null) {
    throw new Error(
      L('Safety lock: the connected vehicle is not a simulator (no SIM_* parameters). Automatic ARM/flight only runs on ArduPilot SITL.', 'Güvenlik kilidi: bağlı araç bir simülatör değil (SIM_* parametreleri yok). Otomatik ARM/uçuş yalnızca ArduPilot SITL üzerinde yapılır.')
    );
  }
}

export function filterTunableParams(raw: Record<string, unknown> | undefined): {
  accepted: Record<string, number>;
  rejected: string[];
} {
  const accepted: Record<string, number> = {};
  const rejected: string[] = [];
  for (const [rawKey, rawVal] of Object.entries(raw ?? {})) {
    const key = String(rawKey).toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 16);
    const val = Number(rawVal);
    const allowed = TUNABLE_EXACT.has(key) || TUNABLE_PREFIXES.some((p) => key.startsWith(p));
    if (!key || !allowed || !Number.isFinite(val) || Object.keys(accepted).length >= MAX_PARAMS) {
      rejected.push(String(rawKey));
      continue;
    }
    accepted[key] = val;
  }
  return { accepted, rejected };
}

/** Parses an ArduPilot `.param` / Mission Planner `NAME,VALUE` (or `NAME VALUE`) text. */
export function parseArduPilotParamText(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const m = trimmed.match(/^([A-Za-z0-9_]{1,16})[\s,]+(-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)/);
    if (m) out[m[1].toUpperCase()] = Number(m[2]);
  }
  return out;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rms = (xs: number[]) => (xs.length ? Math.sqrt(xs.reduce((s, x) => s + x * x, 0) / xs.length) : 0);
const round = (v: number, d = 2) => Number(v.toFixed(d));

function toNorthEast(lat0: number, lon0: number, lat: number, lon: number): { n: number; e: number } {
  const R = 6378137;
  const dLat = ((lat - lat0) * Math.PI) / 180;
  const dLon = ((lon - lon0) * Math.PI) / 180;
  return { n: dLat * R, e: dLon * R * Math.cos((lat0 * Math.PI) / 180) };
}

const LOCK_NAME = 'ArduPilot flight test';

export function isFlightTestRunning(): boolean {
  return currentSitlJob() !== null;
}

interface Recorded extends TelemetrySample {
  phase: string;
  n: number;
  e: number;
}

export async function runArduPilotFlightTest(options: FlightTestOptions = {}): Promise<FlightTestReport> {
  acquireSitlLock(LOCK_NAME);

  const takeoffAltM = clamp(Number(options.takeoffAltM ?? 10) || 10, 2, 30);
  const hoverS = clamp(Number(options.hoverS ?? 8) || 8, 3, 60);
  const stepNorthM = clamp(Number(options.stepNorthM ?? 5) || 0, 0, 20);
  const armTimeoutS = clamp(Number(options.armTimeoutS ?? 60) || 60, 5, 180);
  const restoreParams = options.restoreParams !== false;
  const { accepted: requestedParams, rejected: rejectedParams } = filterTunableParams(options.params);

  const phases: FlightTestPhase[] = [];
  const params: ParamChange[] = rejectedParams.map((p) => ({
    param: p,
    before: null,
    applied: null,
    status: 'REJECTED' as const,
    note: L('Only the ATC_/PSC_/WPNAV_/LOIT_/PILOT_/INS_HNTCH_ tuning parameters are allowed.', 'Yalnızca ATC_/PSC_/WPNAV_/LOIT_/PILOT_/INS_HNTCH_ ayar parametrelerine izin verilir.'),
  }));
  const recorded: Recorded[] = [];
  let phase = 'CONNECT';
  let link: MavlinkLink | null = null;
  let armedByUs = false;
  let abortReason: string | undefined;
  let paramsRestored = false;
  let origin: { lat: number; lon: number } | null = null;
  let tPhase = 0;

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
    if (vehicle.autopilot !== 'ARDUPILOT' || !vehicle.isMultirotor) {
      throw new Error(L(`This test needs ArduCopter (multirotor ArduPilot); detected: ${vehicle.autopilot}, MAV_TYPE=${vehicle.mavType}.`, `Bu test ArduCopter (çok rotorlu ArduPilot) gerektirir; algılanan: ${vehicle.autopilot}, MAV_TYPE=${vehicle.mavType}.`));
    }
    if (vehicle.armed) {
      throw new Error(L('The vehicle is already armed (another client may be flying it). The test was not started for safety.', 'Araç zaten ARM durumda (başka bir istemci uçuruyor olabilir). Güvenlik nedeniyle test başlatılmadı.'));
    }
    await assertSimulatorVehicle(link);
    const ratesOk = await link.setMessageRates(DEFAULT_MESSAGE_RATES_HZ);
    endPhase(true, L(`${link.transport.toUpperCase()} ${link.host}:${link.port} · sysid ${vehicle.sysid} · mode ${vehicle.modeName} · ${ratesOk}/${Object.keys(DEFAULT_MESSAGE_RATES_HZ).length} stream rates accepted`, `${link.transport.toUpperCase()} ${link.host}:${link.port} · sysid ${vehicle.sysid} · mod ${vehicle.modeName} · ${ratesOk}/${Object.keys(DEFAULT_MESSAGE_RATES_HZ).length} akış hızı kabul edildi`));

    // Record every relevant telemetry update
    link.on('frame', (f) => {
      if (f.msgid !== 33 && f.msgid !== 30) return;
      const s = link!.latest;
      if (s.latDeg === undefined || s.lonDeg === undefined || s.relAltM === undefined) return;
      if (!origin && (phase === 'ARM' || phase === 'TAKEOFF')) origin = { lat: s.latDeg, lon: s.lonDeg };
      const ne = origin ? toNorthEast(origin.lat, origin.lon, s.latDeg, s.lonDeg) : { n: 0, e: 0 };
      recorded.push({ ...s, servoPwm: s.servoPwm ? [...s.servoPwm] : undefined, tMs: link!.now(), phase, n: ne.n, e: ne.e });
      if (recorded.length > 20_000) recorded.splice(0, recorded.length - 20_000);
    });

    // ------------------------------------------------------------ params
    if (Object.keys(requestedParams).length > 0) {
      startPhase('PARAMS');
      for (const [requestedId, value] of Object.entries(requestedParams)) {
        try {
          const r = await applyParamWithAlternates(link, requestedId, value);
          if (!r) {
            params.push({ param: requestedId, before: null, applied: null, status: 'SKIPPED_NOT_IN_FIRMWARE', note: L('This firmware version has no such parameter.', 'Bu firmware sürümünde parametre yok.') });
            continue;
          }
          const renamed = r.param !== requestedId;
          params.push({
            param: r.param,
            before: r.before,
            applied: r.applied,
            status: 'APPLIED',
            note: renamed ? `${requestedId}=${value} → ${r.param}=${r.target}${r.target !== value ? L(' (unit converted)', ' (birim dönüştürüldü)') : ''}` : undefined,
          });
        } catch (err) {
          params.push({ param: requestedId, before: null, applied: null, status: 'REJECTED', note: err instanceof Error ? err.message : String(err) });
        }
      }
      const appliedCount = params.filter((p) => p.status === 'APPLIED').length;
      endPhase(true, L(`${appliedCount}/${Object.keys(requestedParams).length} parameters loaded`, `${appliedCount}/${Object.keys(requestedParams).length} parametre yüklendi`));
    }

    // ------------------------------------------------------------ guided + arm
    startPhase('ARM');
    await link.setMode('GUIDED');
    const armDeadline = Date.now() + armTimeoutS * 1000;
    let armResult = '';
    while (Date.now() < armDeadline) {
      const r = await link.command(MAV_CMD.COMPONENT_ARM_DISARM, [1, 0], 3000);
      armResult = r.resultName;
      if (r.result === 0) {
        const armedHb = await link.waitFor((f) => f.msgid === 0 && f.sysid === link!.vehicle.sysid && Boolean(f.decodedFields.armed), 3000);
        if (armedHb || link.vehicle.armed) break;
      }
      await sleep(2000); // EKF / GPS still initialising – PreArm checks will tell why
    }
    if (!link.vehicle.armed) {
      const preArm = link.statusTexts.filter((s) => /prearm|arm/i.test(s.text)).slice(-3).map((s) => s.text);
      throw new Error(L(`Could not arm the vehicle within ${armTimeoutS} s (${armResult}). ${preArm.join(' | ') || 'EKF/GPS hazırlığını bekleyin.'}`, `Araç ${armTimeoutS} s içinde ARM edilemedi (${armResult}). ${preArm.join(' | ') || 'EKF/GPS hazırlığını bekleyin.'}`));
    }
    armedByUs = true;
    endPhase(true, `GUIDED modunda ARM edildi`);

    // ------------------------------------------------------------ takeoff
    startPhase('TAKEOFF');
    const tk = await link.command(MAV_CMD.NAV_TAKEOFF, [0, 0, 0, 0, 0, 0, takeoffAltM], 3000);
    if (tk.result !== 0) throw new Error(L(`TAKEOFF command rejected (${tk.resultName}).`, `TAKEOFF komutu reddedildi (${tk.resultName}).`));
    const climbDeadline = link.now() + 30_000 + takeoffAltM * 2000;
    while (link.now() < climbDeadline && (link.latest.relAltM ?? 0) < takeoffAltM * 0.95) {
      if (!link.vehicle.armed) throw new Error(L('The vehicle disarmed during takeoff.', 'Kalkış sırasında araç disarm oldu.'));
      await sleep(100);
    }
    const reached = (link.latest.relAltM ?? 0) >= takeoffAltM * 0.95;
    endPhase(reached, reached ? L(`Reached the ${takeoffAltM} m target`, `${takeoffAltM} m hedefe ulaşıldı`) : L(`Did not reach the target altitude (${round(link.latest.relAltM ?? 0)} m)`, `Hedef irtifaya ulaşılamadı (${round(link.latest.relAltM ?? 0)} m)`));
    if (!reached) throw new Error(L('Takeoff timed out: the target altitude was not reached.', 'Kalkış zaman aşımı: hedef irtifaya ulaşılamadı.'));

    // ------------------------------------------------------------ hover
    startPhase('HOVER');
    await sleep(hoverS * 1000);
    endPhase(true, `${hoverS} s hover`);

    // ------------------------------------------------------------ position step
    if (stepNorthM > 0) {
      startPhase('STEP');
      const p = Buffer.alloc(53);
      p.writeUInt32LE(0, 0);
      p.writeFloatLE(stepNorthM, 4); // x (north offset)
      p.writeFloatLE(0, 8);
      p.writeFloatLE(0, 12);
      p.writeUInt16LE(0x0df8, 48); // position only
      p[50] = link.vehicle.sysid ?? 1;
      p[51] = link.vehicle.compid ?? 1;
      p[52] = 7; // MAV_FRAME_LOCAL_OFFSET_NED
      link.send(84, p, { stepNorthM });
      await sleep(Math.max(6, stepNorthM * 2) * 1000);
      endPhase(true, L(`${stepNorthM} m north position step`, `${stepNorthM} m kuzey konum basamağı`));
    }

    // ------------------------------------------------------------ land
    startPhase('LAND');
    await link.setMode('LAND');
    const landDeadline = link.now() + 30_000 + takeoffAltM * 4000;
    while (link.now() < landDeadline && link.vehicle.armed) await sleep(200);
    const landed = !link.vehicle.armed;
    armedByUs = !landed;
    endPhase(landed, landed ? L('Landed, motors disarmed', 'İniş tamamlandı, motorlar disarm') : L('Landing timed out', 'İniş zaman aşımı'));
  } catch (err) {
    abortReason = err instanceof Error ? err.message : String(err);
    if (phases.length === 0 || phases[phases.length - 1].name !== phase) endPhase(false, abortReason);
    // Fail-safe: never leave an armed vehicle in the air
    if (link?.isOpen && armedByUs) {
      try {
        await link.setMode('LAND', 3000);
      } catch {
        /* best effort */
      }
    }
  } finally {
    // ------------------------------------------------------------ restore params
    if (link?.isOpen && restoreParams) {
      // Wait (bounded) until we are on the ground before touching gains again
      const until = Date.now() + 60_000;
      while (link.vehicle.armed && Date.now() < until) await sleep(250);
      if (!link.vehicle.armed) {
        let restored = 0;
        const toRestore = params.filter((p) => p.status === 'APPLIED' && p.before !== null);
        for (const p of toRestore) {
          try {
            await link.setParam(p.param, p.before as number);
            restored++;
          } catch {
            /* reported below */
          }
        }
        paramsRestored = restored === toRestore.length;
      }
    }
    const firmwareMessages = link ? link.statusTexts.slice(-12).map((s) => s.text) : [];
    const autopilot = link?.vehicle.autopilot ?? 'UNKNOWN';
    const vehicleType = link?.vehicle.mavType ?? null;
    const connection = link ? `${link.transport.toUpperCase()} ${link.host}:${link.port}` : L('could not connect', 'bağlantı kurulamadı');
    link?.close();
    releaseSitlLock(LOCK_NAME);

    // eslint-disable-next-line no-unsafe-finally
    return buildReport({
      takeoffAltM,
      stepNorthM,
      phases,
      params,
      paramsRestored: restoreParams ? paramsRestored : false,
      recorded,
      abortReason,
      firmwareMessages,
      autopilot,
      vehicleType,
      connection,
    });
  }
}

function buildReport(input: {
  takeoffAltM: number;
  stepNorthM: number;
  phases: FlightTestPhase[];
  params: ParamChange[];
  paramsRestored: boolean;
  recorded: Recorded[];
  abortReason?: string;
  firmwareMessages: string[];
  autopilot: string;
  vehicleType: number | null;
  connection: string;
}): FlightTestReport {
  const { recorded, takeoffAltM, stepNorthM, phases } = input;
  const landPhase = phases.find((p) => p.name === 'LAND');
  const flown = recorded.some((s) => s.phase === 'HOVER');
  let metrics: FlightTestMetrics | null = null;
  const checks: FlightTestCheck[] = [];

  if (flown) {
    const takeoff = recorded.filter((s) => s.phase === 'TAKEOFF');
    // Hover metrics ignore the first 1.5 s while the climb transient settles
    const hoverAll = recorded.filter((s) => s.phase === 'HOVER');
    const hover = hoverAll.length ? hoverAll.filter((s) => s.tMs - hoverAll[0].tMs >= 1500) : hoverAll;
    const step = recorded.filter((s) => s.phase === 'STEP');
    const airborne = recorded.filter((s) => s.phase === 'TAKEOFF' || s.phase === 'HOVER' || s.phase === 'STEP');
    const t0 = takeoff[0]?.tMs ?? hover[0]?.tMs ?? 0;
    const reach = takeoff.find((s) => (s.relAltM ?? 0) >= takeoffAltM * 0.95);
    const altErr = hover.map((s) => (s.relAltM ?? 0) - takeoffAltM);
    const tilt = (s: Recorded) => Math.max(Math.abs(s.rollDeg ?? 0), Math.abs(s.pitchDeg ?? 0));
    const hoverStart = hover[0];
    const drift = hoverStart ? Math.max(0, ...hover.map((s) => Math.hypot(s.n - hoverStart.n, s.e - hoverStart.e))) : 0;

    let stepRise: number | null = null;
    let stepOvershoot: number | null = null;
    let stepSettle: number | null = null;
    let stepTilt: number | null = null;
    if (stepNorthM > 0 && step.length > 5) {
      const n0 = step[0].n;
      const ts = step[0].tMs;
      const prog = step.map((s) => ({ t: (s.tMs - ts) / 1000, x: s.n - n0 }));
      const r10 = prog.find((p) => p.x >= 0.1 * stepNorthM);
      const r90 = prog.find((p) => p.x >= 0.9 * stepNorthM);
      stepRise = r10 && r90 ? round(r90.t - r10.t) : null;
      const peak = Math.max(...prog.map((p) => p.x));
      stepOvershoot = round(Math.max(0, ((peak - stepNorthM) / stepNorthM) * 100), 1);
      const band = Math.max(0.3, stepNorthM * 0.05);
      let lastOut = -1;
      prog.forEach((p, i) => {
        if (Math.abs(p.x - stepNorthM) > band) lastOut = i;
      });
      stepSettle = lastOut < prog.length - 1 ? round(prog[Math.min(prog.length - 1, lastOut + 1)].t) : null;
      stepTilt = round(Math.max(...step.map(tilt)), 1);
    }

    const batt = recorded.map((s) => s.batteryV).filter((v): v is number => typeof v === 'number' && v > 0);
    const pwmSamples = hover.map((s) => s.servoPwm?.slice(0, 4)).filter((p): p is number[] => Array.isArray(p) && p.every((v) => v > 900));
    let pwmSpread: number | null = null;
    if (pwmSamples.length > 0) {
      const means = [0, 1, 2, 3].map((i) => pwmSamples.reduce((s, p) => s + p[i], 0) / pwmSamples.length);
      const avg = means.reduce((s, m) => s + m, 0) / 4;
      pwmSpread = round(((Math.max(...means) - Math.min(...means)) / Math.max(1, avg - 1000)) * 100, 1);
    }

    metrics = {
      climbTimeS: reach ? round((reach.tMs - t0) / 1000) : null,
      altitudeOvershootM: round(Math.max(0, ...airborne.filter((s) => s.phase !== 'STEP').map((s) => (s.relAltM ?? 0) - takeoffAltM))),
      hoverAltRmsErrM: round(rms(altErr), 3),
      hoverAltMaxErrM: round(Math.max(0, ...altErr.map(Math.abs)), 3),
      hoverRollRmsDeg: round(rms(hover.map((s) => s.rollDeg ?? 0)), 2),
      hoverPitchRmsDeg: round(rms(hover.map((s) => s.pitchDeg ?? 0)), 2),
      maxTiltDeg: round(Math.max(0, ...airborne.map(tilt)), 1),
      hoverHorizontalDriftM: round(drift, 2),
      stepRiseTimeS: stepRise,
      stepOvershootPct: stepOvershoot,
      stepSettlingTimeS: stepSettle,
      stepMaxTiltDeg: stepTilt,
      batteryDropV: batt.length > 1 ? round(Math.max(...batt) - Math.min(...batt)) : null,
      motorPwmSpreadPct: pwmSpread,
      landedAndDisarmed: Boolean(landPhase?.ok),
      flightDurationS: round(((recorded[recorded.length - 1]?.tMs ?? t0) - t0) / 1000, 1),
    };

    const add = (id: string, label: string, value: number | boolean | null, limit: string, pass: boolean) =>
      checks.push({ id, label, value, limit, pass });
    add('alt_overshoot', L('Takeoff altitude overshoot', 'Kalkış irtifa aşımı'), metrics.altitudeOvershootM, '≤ 1.0 m', metrics.altitudeOvershootM <= 1.0);
    add('hover_alt_rms', L('Hover altitude RMS error', 'Hover irtifa RMS hatası'), metrics.hoverAltRmsErrM, '≤ 0.5 m', metrics.hoverAltRmsErrM <= 0.5);
    add('hover_attitude', 'Hover tutum RMS (roll/pitch)', Math.max(metrics.hoverRollRmsDeg, metrics.hoverPitchRmsDeg), '≤ 3°', Math.max(metrics.hoverRollRmsDeg, metrics.hoverPitchRmsDeg) <= 3);
    add('hover_drift', L('Hover horizontal drift', 'Hover yatay kayma'), metrics.hoverHorizontalDriftM, '≤ 1.5 m', metrics.hoverHorizontalDriftM <= 1.5);
    add('max_tilt', L('Maximum tilt', 'Maksimum eğim'), metrics.maxTiltDeg, '≤ 30°', metrics.maxTiltDeg <= 30);
    if (stepNorthM > 0) {
      add('step_overshoot', L('Position step overshoot', 'Konum basamağı aşımı'), metrics.stepOvershootPct, '≤ 20 %', (metrics.stepOvershootPct ?? 999) <= 20);
      add('step_settled', L('Step settling', 'Basamak oturma'), metrics.stepSettlingTimeS, L('must settle', 'oturmalı'), metrics.stepSettlingTimeS !== null);
    }
    add('landed', L('Safe landing + disarm', 'Güvenli iniş + disarm'), metrics.landedAndDisarmed, L('yes', 'evet'), metrics.landedAndDisarmed);
  }

  const failed = checks.filter((c) => !c.pass);
  const critical = failed.some((c) => c.id === 'landed' || c.id === 'max_tilt');
  const verdict: FlightTestReport['verdict'] =
    input.abortReason && !flown ? 'ABORTED' : critical || failed.length >= 3 ? 'FAIL' : failed.length > 0 || input.abortReason ? 'WARN' : 'PASS';
  const score = checks.length ? Math.round((checks.filter((c) => c.pass).length / checks.length) * 100) : 0;

  const summary =
    verdict === 'ABORTED'
      ? L(`Could not start the flight test: ${input.abortReason}`, `Uçuş testi başlatılamadı: ${input.abortReason}`)
      : L(`Real ArduCopter SITL flight test ${verdict} (${score}/100): ${checks.filter((c) => c.pass).length}/${checks.length} checks passed`, `Gerçek ArduCopter SITL uçuş testi ${verdict} (${score}/100): ${checks.filter((c) => c.pass).length}/${checks.length} kontrol geçti`) +
        (metrics ? L(`, hover altitude RMS ${metrics.hoverAltRmsErrM} m, max tilt ${metrics.maxTiltDeg}°`, `, hover irtifa RMS ${metrics.hoverAltRmsErrM} m, maks. eğim ${metrics.maxTiltDeg}°`) : '') +
        (input.abortReason ? L(`. Warning: ${input.abortReason}`, `. Uyarı: ${input.abortReason}`) : '.');

  // Down-sample the trace for UI/plots (max ~400 points)
  const stride = Math.max(1, Math.ceil(recorded.length / 400));
  const t0 = recorded[0]?.tMs ?? 0;
  const samples = recorded
    .filter((_, i) => i % stride === 0)
    .map((s) => ({
      t: round((s.tMs - t0) / 1000),
      alt: round(s.relAltM ?? 0),
      n: round(s.n),
      e: round(s.e),
      roll: round(s.rollDeg ?? 0, 1),
      pitch: round(s.pitchDeg ?? 0, 1),
      phase: s.phase,
    }));

  const md: string[] = [
    L('# AeroVerify · real ArduCopter SITL flight test', '# AeroVerify · Gerçek ArduCopter SITL Uçuş Testi'),
    '',
    L(`**Result:** ${verdict} (${score}/100) · **Connection:** ${input.connection} · **Autopilot:** ${input.autopilot} (MAV_TYPE ${input.vehicleType ?? '-'})`, `**Sonuç:** ${verdict} (${score}/100) · **Bağlantı:** ${input.connection} · **Otopilot:** ${input.autopilot} (MAV_TYPE ${input.vehicleType ?? '-'})`),
    '',
    L('## Phases', '## Aşamalar'),
    '',
    L('| Phase | Start (s) | End (s) | Status | Details |', '| Aşama | Başlangıç (s) | Bitiş (s) | Durum | Ayrıntı |'),
    '| :--- | ---: | ---: | :---: | :--- |',
    ...phases.map((p) => `| ${p.name} | ${p.startS} | ${p.endS} | ${p.ok ? '✓' : '✗'} | ${p.detail.replace(/\|/g, '/')} |`),
  ];
  if (checks.length) {
    md.push('', L('## Checks', '## Kontroller'), '', L('| Check | Value | Limit | Result |', '| Kontrol | Değer | Sınır | Sonuç |'), '| :--- | ---: | :---: | :---: |');
    for (const c of checks) md.push(`| ${c.label} | ${c.value ?? '-'} | ${c.limit} | ${c.pass ? 'PASS' : 'FAIL'} |`);
  }
  if (input.params.length) {
    md.push('', L('## Parameters', '## Parametreler'), '', L('| Parameter | Before | Applied | Status |', '| Parametre | Önce | Uygulanan | Durum |'), '| :--- | ---: | ---: | :--- |');
    for (const p of input.params) md.push(`| ${p.param} | ${p.before ?? '-'} | ${p.applied ?? '-'} | ${p.status} |`);
    md.push('', L(`Parameters restored after the test: **${input.paramsRestored ? 'yes' : 'no'}**`, `Parametreler test sonrası geri yüklendi: **${input.paramsRestored ? 'evet' : 'hayır'}**`));
  }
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
    phases,
    params: input.params,
    paramsRestored: input.paramsRestored,
    metrics,
    vehicleClass: 'copter',
    checks,
    samples,
    abortReason: input.abortReason,
    summary,
    markdown: md.join('\n'),
  };
}

export { ARDUCOPTER_MODES };
