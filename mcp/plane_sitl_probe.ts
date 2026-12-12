/**
 * ArduPlane SITL flight probe: flies the REAL ArduPlane firmware through a fixed profile and records what a
 * fixed-wing aircraft actually does (cruise airspeed, climb, bank, loiter radius, wind crab, throttle).
 * These measurements are the reference the internal fixed-wing model is calibrated against.
 *
 * Profile (one flight, ≈ 4–5 min of real time):
 *   takeoff (TAKEOFF mode) → leg 1: 500 m north + climb to 60 m (calm) → loiter 45 s
 *   → leg 2: 500 m east in a steady 8 m/s west wind → loiter 45 s in wind → RTL.
 * SITL only (SIM_* parameters required), loopback only. Changed parameters are restored at the end;
 * the aircraft is left circling home in RTL because a fixed-wing cannot hover or land on the spot.
 */
import { assertSimulatorVehicle } from './ardupilot_flight_test.ts';
import { DEFAULT_MESSAGE_RATES_HZ, MAV_CMD, MavlinkLink } from './mavlink_link.ts';
import { acquireSitlLock, releaseSitlLock } from './sitl_lock.ts';
import { L } from './i18n.ts';

const LOCK_NAME = 'ArduPlane SITL probe';

export interface PlaneSample {
  t: number;
  phase: string;
  n: number;
  e: number;
  alt: number;
  rollDeg: number;
  pitchDeg: number;
  airspeedMps: number | null;
  groundspeedMps: number;
  climbMps: number | null;
  throttlePct: number | null;
  mode: string;
}

export interface PhaseSummary {
  phase: string;
  durationS: number;
  meanAirspeedMps: number | null;
  meanGroundspeedMps: number;
  meanAbsBankDeg: number;
  maxAbsBankDeg: number;
  meanPitchDeg: number;
  maxClimbMps: number | null;
  meanThrottlePct: number | null;
  altMeanM: number;
  altStdM: number;
  /** Loiter phases: mean distance from the circle's centre and its spread. */
  loiterRadiusM?: number;
  loiterRadiusStdM?: number;
  /** Leg phases: time until within the acceptance distance of the target. */
  reachedAfterS?: number | null;
}

export interface PlaneProbeReport {
  ok: boolean;
  connection: string;
  vehicle: { mavType: number | null; quadplane: boolean };
  params: Record<string, number | null>;
  phases: PhaseSummary[];
  events: string[];
  track: PlaneSample[];
  error?: string;
  finishedIso: string;
}

/** Parameters that define how ArduPlane flies (read-only snapshot for the report). */
const CONFIG_PARAMS = [
  'AIRSPEED_CRUISE',
  'AIRSPEED_MIN',
  'AIRSPEED_MAX',
  'ARSPD_USE',
  'TRIM_THROTTLE',
  'THR_MAX',
  'ROLL_LIMIT_DEG',
  'PTCH_LIM_MAX_DEG',
  'PTCH_LIM_MIN_DEG',
  'TECS_CLMB_MAX',
  'TECS_SINK_MIN',
  'TECS_SINK_MAX',
  'TECS_TIME_CONST',
  'NAVL1_PERIOD',
  'WP_LOITER_RAD',
  'WP_RADIUS',
  'TKOFF_ALT',
  'Q_ENABLE',
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const round = (v: number, d = 2) => Number(v.toFixed(d));
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const std = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};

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

/** Least-squares circle fit (Kåsa) → centre and radius; falls back to the centroid for degenerate data. */
export function fitCircle(points: Array<{ n: number; e: number }>): {
  n: number;
  e: number;
  r: number;
} {
  if (points.length < 3) return { n: 0, e: 0, r: 0 };
  const mn = mean(points.map((p) => p.n));
  const me = mean(points.map((p) => p.e));
  let suu = 0,
    svv = 0,
    suv = 0,
    suuu = 0,
    svvv = 0,
    suvv = 0,
    svuu = 0;
  for (const p of points) {
    const u = p.n - mn;
    const v = p.e - me;
    suu += u * u;
    svv += v * v;
    suv += u * v;
    suuu += u * u * u;
    svvv += v * v * v;
    suvv += u * v * v;
    svuu += v * u * u;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-9) {
    const r = mean(points.map((p) => Math.hypot(p.n - mn, p.e - me)));
    return { n: mn, e: me, r };
  }
  const b1 = 0.5 * (suuu + suvv);
  const b2 = 0.5 * (svvv + svuu);
  const uc = (b1 * svv - b2 * suv) / det;
  const vc = (b2 * suu - b1 * suv) / det;
  const cn = mn + uc;
  const ce = me + vc;
  const r = mean(points.map((p) => Math.hypot(p.n - cn, p.e - ce)));
  return { n: cn, e: ce, r };
}

/** Summary of one phase of the recorded track (pure; shared with the internal-model comparison). */
export function summarizePhase(
  samples: PlaneSample[],
  phase: string,
  opts: {
    loiter?: boolean;
    target?: { n: number; e: number };
    acceptM?: number;
  } = {}
): PhaseSummary | null {
  const xs = samples.filter((s) => s.phase === phase);
  if (xs.length < 2) return null;
  const t0 = xs[0].t;
  const air = xs.map((s) => s.airspeedMps).filter((v): v is number => v !== null && Number.isFinite(v));
  const climb = xs.map((s) => s.climbMps).filter((v): v is number => v !== null && Number.isFinite(v));
  const thr = xs.map((s) => s.throttlePct).filter((v): v is number => v !== null && Number.isFinite(v));
  const summary: PhaseSummary = {
    phase,
    durationS: round(xs[xs.length - 1].t - t0, 1),
    meanAirspeedMps: air.length ? round(mean(air)) : null,
    meanGroundspeedMps: round(mean(xs.map((s) => s.groundspeedMps))),
    meanAbsBankDeg: round(mean(xs.map((s) => Math.abs(s.rollDeg))), 1),
    maxAbsBankDeg: round(Math.max(...xs.map((s) => Math.abs(s.rollDeg))), 1),
    meanPitchDeg: round(mean(xs.map((s) => s.pitchDeg)), 1),
    maxClimbMps: climb.length ? round(Math.max(...climb)) : null,
    meanThrottlePct: thr.length ? round(mean(thr), 1) : null,
    altMeanM: round(mean(xs.map((s) => s.alt)), 1),
    altStdM: round(std(xs.map((s) => s.alt)), 2),
  };
  if (opts.loiter) {
    // Skip the entry into the circle: use the last 70 % of the phase.
    const settled = xs.slice(Math.floor(xs.length * 0.3));
    const c = fitCircle(settled);
    summary.loiterRadiusM = round(c.r, 1);
    summary.loiterRadiusStdM = round(std(settled.map((s) => Math.hypot(s.n - c.n, s.e - c.e))), 1);
  }
  if (opts.target) {
    const accept = opts.acceptM ?? 100;
    const hit = xs.find((s) => Math.hypot(s.n - opts.target!.n, s.e - opts.target!.e) <= accept);
    summary.reachedAfterS = hit ? round(hit.t - t0, 1) : null;
  }
  return summary;
}

function downsample(xs: PlaneSample[], hz: number): PlaneSample[] {
  const out: PlaneSample[] = [];
  let next = -Infinity;
  for (const s of xs) {
    if (s.t >= next) {
      out.push(s);
      next = s.t + 1 / hz;
    }
  }
  return out;
}

export type PlaneProbeProfile = 'takeoff_wind' | 'performance';

/**
 * Profiles:
 * - takeoff_wind (default): takeoff → calm leg + climb → loiter → crosswind leg → loiter in wind → RTL.
 * - performance: starts from an aircraft already circling (or takes off first) and loiters around one point
 *   at 16 / 22 / 28 m/s, then climbs 80 m and descends 80 m — the data for the drag polar, the throttle
 *   curve and the climb/sink capability.
 */
export async function runArduPlaneSitlProbe(
  options: {
    port?: number;
    host?: string;
    windMps?: number;
    profile?: PlaneProbeProfile;
  } = {}
): Promise<PlaneProbeReport> {
  const profile: PlaneProbeProfile = options.profile === 'performance' ? 'performance' : 'takeoff_wind';
  const events: string[] = [];
  const track: PlaneSample[] = [];
  const params: Record<string, number | null> = {};
  const phases: PhaseSummary[] = [];
  const restore: Array<[string, number]> = [];
  const windMps = Math.min(Math.max(options.windMps ?? 8, 0), 15);
  let connection = L('could not connect', 'bağlantı kurulamadı');
  let link: MavlinkLink | null = null;
  let error: string | undefined;
  let mavType: number | null = null;
  let quadplane = false;

  acquireSitlLock(LOCK_NAME);
  try {
    link = await MavlinkLink.open({
      transport: 'tcp',
      host: options.host,
      port: options.port ?? 5762,
    });
    connection = `TCP ${link.host}:${link.port}`;
    const vehicle = await link.waitForHeartbeat(10_000);
    link.startHeartbeat();
    mavType = vehicle.mavType;
    if (vehicle.autopilot !== 'ARDUPILOT' || !vehicle.isFixedWing) {
      throw new Error(
        L(
          `This probe needs ArduPlane SITL (detected MAV_TYPE=${vehicle.mavType}).`,
          `Bu ölçüm ArduPlane SITL gerektirir (algılanan MAV_TYPE=${vehicle.mavType}).`
        )
      );
    }
    // An aircraft already in the air (e.g. circling home after an earlier probe) may continue with the
    // performance profile; anything else armed is left alone.
    const airborneStart =
      vehicle.armed &&
      profile === 'performance' &&
      ['RTL', 'LOITER', 'GUIDED', 'AUTO', 'CRUISE'].includes(vehicle.modeName);
    if (vehicle.armed && !airborneStart)
      throw new Error(
        L(
          'The aircraft is already armed; not started for safety.',
          'Uçak zaten ARM durumda; güvenlik nedeniyle başlatılmadı.'
        )
      );
    await assertSimulatorVehicle(link);
    for (const p of CONFIG_PARAMS) params[p] = await link.getParam(p, 600);
    quadplane = (params.Q_ENABLE ?? 0) >= 1;
    if (quadplane)
      events.push(
        L(
          'QuadPlane detected: the fixed-wing profile is flown with a forward takeoff.',
          'QuadPlane algılandı: profil sabit kanat kalkışıyla uçuluyor.'
        )
      );

    const setSim = async (name: string, value: number) => {
      if (!restore.some(([n]) => n === name)) {
        const before = await link!.getParam(name);
        if (before === null) throw new Error(L(`Parameter ${name} not found.`, `${name} parametresi bulunamadı.`));
        restore.push([name, before]);
      }
      await link!.setParam(name, value);
    };
    await setSim('SIM_WIND_SPD', 0);
    await setSim('SIM_WIND_TURB', 0);
    await setSim('TKOFF_ALT', 40);

    await link.setMessageRates({
      ...DEFAULT_MESSAGE_RATES_HZ,
      74: 10,
      108: 10,
    });

    // Wait for a GPS fix / EKF origin, then take off.
    let origin: { lat: number; lon: number } | null = null;
    const gpsDeadline = Date.now() + 90_000;
    while (Date.now() < gpsDeadline) {
      const s = link.latest;
      if ((s.gpsFix ?? 0) >= 3 && s.latDeg && s.lonDeg) {
        origin = { lat: s.latDeg, lon: s.lonDeg };
        break;
      }
      await sleep(500);
    }
    if (!origin) throw new Error(L('No 3D GPS fix within 90 s.', '90 s içinde 3B GPS konumu alınamadı.'));

    let phase = 'takeoff';
    const t0 = link.now();
    let truthAltOffset: number | null = null;
    let truthOrigin: { lat: number; lon: number } | null = null;
    const onFrame = (f: { msgid: number }) => {
      const s = link!.latest;
      const truth = s.truth;
      const useTruth = Boolean(truth && Number.isFinite(truth.latDeg) && truth.latDeg !== 0);
      if (useTruth ? f.msgid !== 108 : f.msgid !== 33) return;
      const lat = useTruth ? truth!.latDeg : s.latDeg!;
      const lon = useTruth ? truth!.lonDeg : s.lonDeg!;
      if (!truthOrigin) truthOrigin = { lat, lon };
      if (useTruth && truthAltOffset === null) truthAltOffset = truth!.altMslM - (s.relAltM ?? 0);
      const ne = toNE(truthOrigin.lat, truthOrigin.lon, lat, lon);
      track.push({
        t: round((link!.now() - t0) / 1000, 2),
        phase,
        n: round(ne.n),
        e: round(ne.e),
        alt: round(useTruth ? truth!.altMslM - (truthAltOffset as number) : (s.relAltM ?? 0)),
        rollDeg: round(useTruth ? truth!.rollDeg : (s.rollDeg ?? 0), 1),
        pitchDeg: round(useTruth ? truth!.pitchDeg : (s.pitchDeg ?? 0), 1),
        airspeedMps: s.airspeedMps ?? null,
        groundspeedMps: round(useTruth ? Math.hypot(truth!.vnMps, truth!.veMps) : (s.groundspeedMps ?? 0)),
        climbMps: s.climbMps ?? null,
        throttlePct: s.throttlePct ?? null,
        mode: link!.vehicle.modeName,
      });
    };
    link.on('frame', onFrame);

    const goTo = async (n: number, e: number, altM: number) => {
      const p = fromNE(origin!.lat, origin!.lon, n, e);
      if (link!.vehicle.modeName !== 'GUIDED') await link!.setMode('GUIDED');
      const r = await link!.commandInt(MAV_CMD.DO_REPOSITION, [-1, 1, 0, 0], p.lat, p.lon, altM);
      if (r.result !== 0)
        throw new Error(
          L(`DO_REPOSITION was not accepted (${r.resultName}).`, `DO_REPOSITION kabul edilmedi (${r.resultName}).`)
        );
    };
    const setAirspeed = async (mps: number) => {
      const r = await link!.command(178 /* MAV_CMD_DO_CHANGE_SPEED */, [0, mps, -1, 0]);
      if (r.result !== 0)
        throw new Error(
          L(`DO_CHANGE_SPEED was not accepted (${r.resultName}).`, `DO_CHANGE_SPEED kabul edilmedi (${r.resultName}).`)
        );
    };
    const altNow = () => track[track.length - 1]?.alt ?? link!.latest.relAltM ?? 0;

    const runPerformance = async () => {
      phase = 'settle';
      await goTo(0, 0, 80);
      await sleep(35_000);
      const levels: Array<[string, number]> = [
        ['level_16', 16],
        ['level_22', 22],
        ['level_28', 28],
      ];
      for (const [name, v] of levels) {
        phase = `${name}_entry`;
        await setAirspeed(v);
        await sleep(12_000);
        phase = name;
        await sleep(30_000);
      }
      await setAirspeed(22);
      phase = 'speed_back';
      await sleep(10_000);
      phase = 'climb';
      await goTo(0, 0, 160);
      const climbEnd = Date.now() + 45_000;
      while (Date.now() < climbEnd && altNow() < 150) await sleep(250);
      phase = 'climb_level';
      await sleep(8_000);
      phase = 'descent';
      await goTo(0, 0, 80);
      const descEnd = Date.now() + 45_000;
      while (Date.now() < descEnd && altNow() > 90) await sleep(250);
      phase = 'rtl';
      await link!.setMode('RTL');
      await sleep(3000);
      link!.off('frame', onFrame);
      for (const name of ['level_16', 'level_22', 'level_28']) {
        const s = summarizePhase(track, name, { loiter: true });
        if (s) phases.push(s);
      }
      for (const name of ['climb', 'descent']) {
        const s = summarizePhase(track, name);
        if (s) phases.push(s);
      }
      events.push(L('Left circling home in RTL.', 'Uçak RTL modunda evin üstünde daire çiziyor.'));
    };

    if (airborneStart) {
      events.push(L(`Started in the air (${vehicle.modeName})`, `Havadan başlandı (${vehicle.modeName})`));
    } else {
      await link.setMode('TAKEOFF');
      let armed = false;
      const armDeadline = Date.now() + 60_000;
      while (Date.now() < armDeadline) {
        const r = await link.command(MAV_CMD.COMPONENT_ARM_DISARM, [1, 0], 3000);
        if (r.result === 0) {
          armed = true;
          break;
        }
        await sleep(2000);
      }
      if (!armed) {
        const why = link.statusTexts
          .slice(-3)
          .map((s) => s.text)
          .join(' · ');
        throw new Error(L(`Could not arm the aircraft. ${why}`, `Uçak ARM edilemedi. ${why}`));
      }
      events.push(L('Armed in TAKEOFF mode', 'TAKEOFF modunda ARM edildi'));
      const climbDeadline = Date.now() + 120_000;
      while (Date.now() < climbDeadline && (link.latest.relAltM ?? 0) < 36) await sleep(250);
      if ((link.latest.relAltM ?? 0) < 36)
        throw new Error(L('Takeoff did not reach 36 m within 120 s.', "Kalkış 120 s içinde 36 m'ye ulaşmadı."));
      events.push(
        L(
          `Takeoff done at ${round((link.now() - t0) / 1000, 1)} s`,
          `Kalkış ${round((link.now() - t0) / 1000, 1)} s'de tamamlandı`
        )
      );
    }

    if (profile === 'performance') {
      await runPerformance();
    } else {
      const flyLeg = async (name: string, n: number, e: number, altM: number, maxS: number) => {
        phase = name;
        await goTo(n, e, altM);
        const deadline = Date.now() + maxS * 1000;
        while (Date.now() < deadline) {
          const last = track[track.length - 1];
          if (last && Math.hypot(last.n - n, last.e - e) < 120) break;
          await sleep(250);
        }
      };
      const hold = async (name: string, seconds: number) => {
        phase = name;
        await sleep(seconds * 1000);
      };

      await flyLeg('leg_calm', 500, 0, 60, 90);
      await hold('loiter_calm', 45);
      await setSim('SIM_WIND_DIR', 270);
      await setSim('SIM_WIND_SPD', windMps);
      events.push(L(`Wind on: ${windMps} m/s from the west`, `Rüzgar açıldı: batıdan ${windMps} m/s`));
      await flyLeg('leg_wind', 500, 500, 60, 90);
      await hold('loiter_wind', 45);
      phase = 'rtl';
      await link.setMode('RTL');
      await sleep(3000);
      link.off('frame', onFrame);

      const legs: Array<[string, { loiter?: boolean; target?: { n: number; e: number } }]> = [
        ['takeoff', {}],
        ['leg_calm', { target: { n: 500, e: 0 } }],
        ['loiter_calm', { loiter: true }],
        ['leg_wind', { target: { n: 500, e: 500 } }],
        ['loiter_wind', { loiter: true }],
      ];
      for (const [name, opts] of legs) {
        const s = summarizePhase(track, name, opts);
        if (s) phases.push(s);
      }
      events.push(
        L(
          'Left circling home in RTL (a fixed-wing cannot hover). Close SITL or land it from Mission Planner.',
          "Uçak RTL modunda evin üstünde daire çiziyor (sabit kanat havada duramaz). SITL'i kapatın veya Mission Planner'dan indirin."
        )
      );
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    if (link?.isOpen) {
      for (const [name, value] of restore.reverse()) {
        try {
          await link.setParam(name, value);
        } catch {
          events.push(L(`WARNING: could not restore ${name}`, `UYARI: ${name} geri yüklenemedi`));
        }
      }
    }
    link?.close();
    releaseSitlLock(LOCK_NAME);
  }

  return {
    ok: !error,
    connection,
    vehicle: { mavType, quadplane },
    params,
    phases,
    events,
    track: downsample(track, 2),
    error,
    finishedIso: new Date().toISOString(),
  };
}
