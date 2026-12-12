import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePlaneFlightMetrics,
  expectedLoiterRadius,
  filterPlaneTunableParams,
  planeFlightChecks,
  planeGainRatiosFromPid,
} from './plane_flight_test.ts';
import {
  comparePlaneMetrics,
  computePlaneMetrics,
  eas2tas,
  PLANE_FIDELITY_SCENARIOS,
  planeKernelInputFor,
  planeKernelTrack,
} from './plane_fidelity.ts';
import { formatArdupilotParamsTs } from './param_exporters.ts';
import { clampPlaneParam } from './plane_gains.ts';
import { runSingleSitlMission } from './control_plane.ts';

test('ArduPlane flight test: only plane tuning parameters pass, gains map to roll ratios', () => {
  const { accepted, rejected } = filterPlaneTunableParams({ RLL_RATE_P: 0.1, rll2srv_tconst: 0.6, ATC_RAT_RLL_P: 0.2, SIM_SPEEDUP: 5, ARMING_CHECK: 0 });
  assert.deepEqual(accepted, { RLL_RATE_P: 0.1, RLL2SRV_TCONST: 0.6 });
  assert.deepEqual(rejected.sort(), ['ARMING_CHECK', 'ATC_RAT_RLL_P', 'SIM_SPEEDUP']);

  const nominal = planeGainRatiosFromPid({ rollP: 5.2, rateD: 0.012 });
  assert.deepEqual(nominal, { RLL2SRV_TCONST: 1, RLL_RATE_P: 1 });
  // Lower angle gain → slower roll → longer time constant; more D → more damping → higher rate P
  const tuned = planeGainRatiosFromPid({ rollP: 4.0, rateD: 0.024 });
  assert.ok(tuned.RLL2SRV_TCONST > 1.1 && tuned.RLL2SRV_TCONST < 1.2, JSON.stringify(tuned));
  assert.ok(tuned.RLL_RATE_P > 1.25 && tuned.RLL_RATE_P < 1.3, JSON.stringify(tuned));

  // ArduPlane SITL ships RLL2SRV_TCONST 0.25: a 0.93× ratio must make it faster, never be pushed up to a floor
  assert.equal(Number(clampPlaneParam('RLL2SRV_TCONST', 0.25 * 0.9325).toFixed(4)), 0.2331);

  const params = formatArdupilotParamsTs({ pid: { rollP: 4.0, rateD: 0.024, batteryFailsafeAction: 'LAND' }, airframeType: 'fixed_wing' });
  assert.match(params, /^RLL2SRV_TCONST,0\.5701$/m);
  assert.match(params, /^RLL_RATE_P,0\.1020$/m);
  assert.match(params, /^BATT_FS_LOW_ACT,1$/m, 'a plane goes home (RTL) instead of landing on the spot');
  assert.doesNotMatch(params, /^(ATC_|PSC_|WPNAV_|MOT_|ANGLE_MAX|FS_EKF_ACTION|OA_TYPE)/m, 'no copter-only parameters');
});

test('ArduPlane flight test: metrics and checks from a recorded loiter, step and turn', () => {
  const track: Parameters<typeof computePlaneFlightMetrics>[0]['track'] = [];
  const R = 96;
  let t = 0;
  const push = (phase: string, n: number, e: number, alt: number, roll: number, navRoll: number, airspeed = 22) =>
    track.push({ t: (t += 0.1), phase, n, e, alt, roll, pitch: 0, navRoll, airspeed, groundspeed: 22.8, throttle: 45, mode: 'GUIDED' });
  for (let i = 0; i < 300; i++) {
    const a = (i / 270) * 2 * Math.PI;
    push('LOITER', R * Math.cos(a), R * Math.sin(a), 50 + 0.3 * Math.sin(a * 3), 36 + Math.sin(a), 36);
  }
  for (let i = 0; i < 250; i++) push('STEP_ALT', R, 0, 50 + Math.min(20, i * 0.12), 36, 36);
  // Turn reversal: the demand steps from +36° to -48°; the aircraft rolls at 90°/s (≈ 0.85 s to 90 %)
  for (let i = 0; i < 200; i++) push('TURN', R - i * 2, 0, 70, Math.max(-48, 36 - i * 9), -48);
  const m = computePlaneFlightMetrics({
    altM: 50,
    stepAltM: 20,
    track,
    firmware: { WP_LOITER_RAD: 80, AIRSPEED_CRUISE: 22, AIRSPEED_MIN: 10, ROLL_LIMIT_DEG: 65 },
    rtlOk: true,
  });
  assert.ok(m);
  assert.ok(Math.abs((m.loiterRadiusM ?? 0) - R) < 1, String(m.loiterRadiusM));
  assert.equal(m.expectedLoiterRadiusM, Number(expectedLoiterRadius(80, 22.8).toFixed(1)));
  assert.equal(m.maxBankDeg, 48);
  assert.ok((m.rollTrackingRmsDeg ?? 99) < 2, String(m.rollTrackingRmsDeg));
  assert.ok(m.bankReversalS !== null && m.bankReversalS > 0.7 && m.bankReversalS < 1.0, String(m.bankReversalS));
  assert.ok(m.stepRiseTimeS !== null && m.stepRiseTimeS > 14 && m.stepRiseTimeS < 16);
  const checks = planeFlightChecks(m, 20);
  assert.ok(checks.every((c) => c.pass), JSON.stringify(checks.filter((c) => !c.pass)));
  const stall = planeFlightChecks({ ...m, minAirspeedMps: 8 }, 20).find((c) => c.id === 'stall_margin');
  assert.equal(stall?.pass, false);
});

test('ArduPlane fidelity: kernel loiter reproduces the SITL calibration numbers through the shared metric function', async () => {
  assert.ok(Math.abs(eas2tas(664) - 1.033) < 0.003);
  const sc = PLANE_FIDELITY_SCENARIOS.plane_loiter_calm;
  const run = await runSingleSitlMission(planeKernelInputFor(sc, 22.82 / 22));
  const m = computePlaneMetrics(planeKernelTrack(run.telemetry as Array<Record<string, unknown>>), sc, sc.kernelSettleS);
  // ArduPlane SITL at AIRSPEED_CRUISE 22 (22.82 m/s true): radius 96.0 m, bank 36.7°, throttle 45.5 %
  const real = { loiterRadiusM: 96.0, meanBankDeg: 36.7, bankMinDeg: 36, bankMaxDeg: 37.5, groundSpeedMinMps: 22.6, groundSpeedMaxMps: 23, meanGroundSpeedMps: 22.82, meanThrottlePct: 45.5, altStdM: 0.48, finalMode: 'GUIDED' };
  // The kernel must really fly the requested TRUE airspeed (fixedWingCruiseMps must survive input sanitising)
  assert.ok(Math.abs((m.meanGroundSpeedMps ?? 0) - 22.82) < 0.3, JSON.stringify(m));
  assert.ok(Math.abs((m.meanThrottlePct ?? 0) - 45.5) < 2, JSON.stringify(m));
  const cmp = comparePlaneMetrics(m, real);
  assert.ok(cmp.length >= 8 && cmp.every((c) => c.agree), JSON.stringify(cmp.filter((c) => !c.agree)));

  const climb = PLANE_FIDELITY_SCENARIOS.plane_climb;
  const cr = await runSingleSitlMission(planeKernelInputFor(climb, 22.82 / 22));
  const cm = computePlaneMetrics(planeKernelTrack(cr.telemetry as Array<Record<string, unknown>>), climb, 0);
  assert.ok((cm.climbRateMps ?? 0) > 4.2 && (cm.climbRateMps ?? 0) < 5.0, JSON.stringify(cm));
  assert.ok((cm.timeTo90PctS ?? 99) < 20, JSON.stringify(cm));
});
