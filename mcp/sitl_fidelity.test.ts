/**
 * Unit tests for the sim-to-firmware fidelity benchmark (pure parts), plus an opt-in run
 * against a real ArduCopter SITL (AEROVERIFY_SITL_TCP_PORT=5762).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FIDELITY_SCENARIOS,
  compareMetrics,
  computeTrackMetrics,
  kernelTelemetryToTrack,
  runSitlFidelityBenchmark,
  windFromDirectionDeg,
  type TrackSample,
} from './sitl_fidelity.ts';
import { runSingleSitlMission } from './control_plane.ts';

test('windFromDirectionDeg follows ArduPilot SIM_WIND_DIR (direction the wind comes FROM)', () => {
  assert.equal(windFromDirectionDeg(-5, 0), 0); // air moving south → from north
  assert.equal(windFromDirectionDeg(5, 0), 180); // moving north → from south
  assert.equal(windFromDirectionDeg(0, -5), 90); // moving west → from east
  assert.equal(windFromDirectionDeg(0, 5), 270);
  assert.equal(windFromDirectionDeg(-9.5, -2.5), 14.7);
});

const sc = FIDELITY_SCENARIOS.nominal_hover;
const sample = (t: number, n: number, e: number, extra: Partial<TrackSample> = {}): TrackSample => ({
  t,
  n,
  e,
  alt: sc.targetAltM,
  roll: 0,
  pitch: 0,
  speed: 0,
  motorMaxPct: 50,
  mode: 'GUIDED',
  ...extra,
});

test('computeTrackMetrics: arrival time, final distance, combined tilt and window clipping', () => {
  const track = [
    sample(0, 0, 0, { alt: sc.startAltM, roll: 3, pitch: 4 }),
    sample(5, 20, 5, { speed: 6, roll: 12, pitch: 16 }),
    sample(8, 29, 7.5, { speed: 2 }),
    sample(18, 30, 8),
    sample(40, 999, 999, { roll: 80 }), // outside the scenario window: ignored
  ];
  const m = computeTrackMetrics(track, sc);
  assert.equal(m.timeToTargetS, 8);
  assert.equal(m.finalGoalDistM, 0);
  assert.equal(m.maxTiltDeg, 20); // hypot(12, 16)
  assert.equal(m.maxAltDeviationM, 2);
  assert.equal(m.maxGroundSpeedMps, 6);
  assert.equal(m.finalMode, 'GUIDED');
});

test('compareMetrics: absolute/relative tolerances and one-sided null values', () => {
  const base = computeTrackMetrics([sample(0, 0, 0), sample(10, 30, 8)], sc);
  const rows = compareMetrics({ ...base, maxTiltDeg: 34.4, timeToTargetS: null }, { ...base, maxTiltDeg: 22 });
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.equal(byKey.maxTiltDeg.agree, false);
  assert.equal(byKey.maxTiltDeg.delta, 12.4);
  assert.equal(byKey.timeToTargetS.agree, false, 'only one side reached the target');
  assert.equal(byKey.finalGoalDistM.agree, true);
});

test('internal kernel telemetry maps onto the shared track format for every benchmark scenario', async () => {
  for (const id of Object.keys(FIDELITY_SCENARIOS)) {
    const run = await runSingleSitlMission({ scenarioId: id, airframeType: 'quadcopter_x' });
    const track = kernelTelemetryToTrack(run.telemetry as Array<Record<string, unknown>>, FIDELITY_SCENARIOS[id]);
    assert.ok(track.length > 10, id);
    const m = computeTrackMetrics(track, FIDELITY_SCENARIOS[id]);
    assert.ok(Number.isFinite(m.finalGoalDistM) && m.maxMotorPct !== null, id);
  }
});

const SITL_PORT = Number(process.env.AEROVERIFY_SITL_TCP_PORT || 0);
test(
  'REAL ArduCopter SITL: nominal scenario fidelity run restores every touched parameter',
  { skip: SITL_PORT ? false : 'AEROVERIFY_SITL_TCP_PORT ayarlı değil (gerçek SITL testi atlandı)', timeout: 240_000 },
  async () => {
    // SERIAL2 (port + 1) so this file can run in parallel with mavlink_link.test.ts on SERIAL1
    const report = await runSitlFidelityBenchmark({ scenarios: ['nominal_hover'], port: SITL_PORT + 1, kernelRunner: runSingleSitlMission });
    const s = report.scenarios[0];
    assert.equal(s.ok, true, s.error);
    assert.ok((s.agreementPct ?? -1) >= 0);
    assert.ok(s.traces.real.length > 20 && s.traces.internal.length > 20);
    assert.equal(s.real?.maxTiltDeg !== undefined && s.real.maxTiltDeg <= FIDELITY_SCENARIOS.nominal_hover.maxTiltDeg + 2, true, 'ArduCopter respects the lean limit');
  }
);
