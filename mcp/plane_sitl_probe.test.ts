import test from 'node:test';
import assert from 'node:assert/strict';
import { fitCircle, summarizePhase, type PlaneSample } from './plane_sitl_probe.ts';
import { ARDUPLANE_MODES, ARDUPLANE_MODE_IDS } from './mavlink_link.ts';

const sample = (t: number, phase: string, n: number, e: number, extra: Partial<PlaneSample> = {}): PlaneSample => ({
  t, phase, n, e, alt: 60, rollDeg: 0, pitchDeg: 2, airspeedMps: 22, groundspeedMps: 22, climbMps: 0, throttlePct: 50, mode: 'GUIDED', ...extra,
});

test('fitCircle recovers centre and radius of a loiter', () => {
  const pts = Array.from({ length: 40 }, (_, i) => {
    const a = (i / 40) * 2 * Math.PI;
    return { n: 500 + 80 * Math.cos(a), e: -20 + 80 * Math.sin(a) };
  });
  const c = fitCircle(pts);
  assert.ok(Math.abs(c.n - 500) < 0.01 && Math.abs(c.e + 20) < 0.01, JSON.stringify(c));
  assert.ok(Math.abs(c.r - 80) < 0.01);
});

test('summarizePhase: loiter radius, bank and time to reach a target', () => {
  const loiter = Array.from({ length: 60 }, (_, i) => {
    const a = (i / 30) * 2 * Math.PI;
    return sample(i, 'loiter', 80 * Math.cos(a), 80 * Math.sin(a), { rollDeg: 31 });
  });
  const s = summarizePhase(loiter, 'loiter', { loiter: true })!;
  assert.equal(s.loiterRadiusM, 80);
  assert.equal(s.meanAbsBankDeg, 31);
  assert.equal(s.meanAirspeedMps, 22);

  const leg = Array.from({ length: 30 }, (_, i) => sample(i, 'leg', i * 20, 0));
  const l = summarizePhase(leg, 'leg', { target: { n: 500, e: 0 }, acceptM: 100 })!;
  assert.equal(l.reachedAfterS, 20);
  assert.equal(summarizePhase(leg, 'missing'), null);
});

test('ArduPlane flight mode table', () => {
  assert.equal(ARDUPLANE_MODES[15], 'GUIDED');
  assert.equal(ARDUPLANE_MODE_IDS.TAKEOFF, 13);
  assert.equal(ARDUPLANE_MODE_IDS.RTL, 11);
});
