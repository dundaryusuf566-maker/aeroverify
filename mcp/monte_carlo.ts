/**
 * Monte Carlo stress testing (seeded domain randomisation, P05/P50/P95 envelopes).
 * Part of the MCP control plane (see mcp/control_plane.ts for the public facade).
 */
import { sanitizeScenarioInput } from './scenario_catalog.ts';
import { ensureKernelExecutable, runSingleSitlMission } from './kernel_runner.ts';

// Deterministic Mulberry32 PRNG for reproducible Monte Carlo domain randomization
function createPrng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(3));
}

export interface MonteCarloRunSample {
  runIndex: number;
  seed: number;
  passed: boolean;
  verdict: string;
  score: number;
  windNorthMps: number;
  initialSoc: number;
  payloadMassKg: number;
  motorEfficiency: number;
  minBatteryV: number;
  maxMotorSaturationPct: number;
  maxEkfDriftM: number;
  rollOvershootPct: number;
  maxAltitudeErrorM: number;
  maxYawErrorDeg: number;
  crashed: boolean;
}

export async function runMonteCarloStress(input: Record<string, unknown>): Promise<Record<string, unknown>> {
  ensureKernelExecutable();
  const baseScenario = sanitizeScenarioInput(
    input.scenario && typeof input.scenario === 'object' && !Array.isArray(input.scenario)
      ? {
          ...(typeof input.airframeType === 'string' ? { airframeType: input.airframeType } : {}),
          ...(input.scenario as Record<string, unknown>),
        }
      : input
  );
  const runs = Math.max(4, Math.min(40, Math.round(Number(input.runs ?? 16) || 16)));
  const baseSeed = Math.max(1, Math.round(Number(input.seed ?? 100) || 100));
  const rng = createPrng(baseSeed);
  const started = Date.now();

  const sid = String(baseScenario.scenarioId ?? 'wind_energy_crisis');
  const baseWind = typeof baseScenario.windNorthMps === 'number'
    ? baseScenario.windNorthMps
    : sid === 'wind_energy_crisis' ? -9.5 : sid === 'actuator_sensor_fault' ? -4.5 : sid === 'gps_denied_urban' ? -4.0 : -3.0;
  const baseSoc = typeof baseScenario.initialSoc === 'number'
    ? baseScenario.initialSoc
    : sid === 'wind_energy_crisis' ? 0.60 : 0.82;
  const basePayload = typeof baseScenario.payloadMassKg === 'number'
    ? baseScenario.payloadMassKg
    : sid === 'wind_energy_crisis' ? 0.25 : 0.05;
  const baseMotorEff = typeof baseScenario.motorEfficiency === 'number'
    ? baseScenario.motorEfficiency
    : sid === 'actuator_sensor_fault' ? 0.78 : 1.0;

  // Build randomized mission batch
  const tasks: Array<{ runIndex: number; seed: number; payload: Record<string, unknown>; params: { windNorthMps: number; initialSoc: number; payloadMassKg: number; motorEfficiency: number } }> = [];
  for (let i = 0; i < runs; i++) {
    const runSeed = baseSeed + i * 17;
    const windJitter = (rng() - 0.5) * 4.4;
    const eastJitter = (rng() - 0.5) * 3.0;
    const socJitter = (rng() - 0.5) * 0.14;
    const payloadJitter = rng() * 0.18;
    const effJitter = sid === 'actuator_sensor_fault' ? (rng() - 0.5) * 0.08 : -rng() * 0.04;

    const windNorthMps = Number(Math.max(-20, Math.min(20, baseWind + windJitter)).toFixed(2));
    const initialSoc = Number(Math.max(0.32, Math.min(0.98, baseSoc + socJitter)).toFixed(3));
    const payloadMassKg = Number(Math.max(0, Math.min(1.2, basePayload + payloadJitter)).toFixed(3));
    const motorEfficiency = Number(Math.max(0.68, Math.min(1.0, baseMotorEff + effJitter)).toFixed(3));

    const payload: Record<string, unknown> = {
      ...baseScenario,
      seed: runSeed,
      telemetryHz: 4, // compact sampling for high-throughput batching
      windNorthMps,
      windEastMps: Number(((typeof baseScenario.windEastMps === 'number' ? baseScenario.windEastMps : 1.5) + eastJitter).toFixed(2)),
      initialSoc,
      payloadMassKg,
      motorEfficiency,
    };
    if (sid === 'actuator_sensor_fault' && payload.motorFaultIdx === undefined) {
      payload.motorFaultIdx = 1;
      payload.motorFaultStartS = 2.5;
    }
    tasks.push({
      runIndex: i + 1,
      seed: runSeed,
      payload,
      params: { windNorthMps, initialSoc, payloadMassKg, motorEfficiency },
    });
  }

  // Execute C++20 SITL kernel in bounded parallel waves of 4
  const samples: MonteCarloRunSample[] = [];
  for (let i = 0; i < tasks.length; i += 4) {
    const batch = tasks.slice(i, i + 4);
    const results = await Promise.all(
      batch.map(async (t) => {
        const rep = await runSingleSitlMission(t.payload);
        const sum = (rep.summary ?? {}) as Record<string, unknown>;
        const m = (rep.metrics ?? {}) as Record<string, unknown>;
        return {
          runIndex: t.runIndex,
          seed: t.seed,
          passed: Boolean(sum.passed),
          verdict: String(sum.verdict ?? 'FAIL'),
          score: Number(sum.score ?? 0),
          windNorthMps: t.params.windNorthMps,
          initialSoc: t.params.initialSoc,
          payloadMassKg: t.params.payloadMassKg,
          motorEfficiency: t.params.motorEfficiency,
          minBatteryV: Number(m.minBatteryV ?? 0),
          maxMotorSaturationPct: Number(m.maxMotorSaturationPct ?? 0),
          maxEkfDriftM: Number(m.maxEkfDriftM ?? 0),
          rollOvershootPct: Number(m.rollOvershootPct ?? 0),
          maxAltitudeErrorM: Number(m.maxAltitudeErrorM ?? 0),
          maxYawErrorDeg: Number(m.maxYawErrorDeg ?? 0),
          crashed: Boolean(m.crashed),
        } satisfies MonteCarloRunSample;
      })
    );
    samples.push(...results);
  }

  const passedRuns = samples.filter((s) => s.passed).length;
  const crashedRuns = samples.filter((s) => s.crashed).length;
  const passRatePct = Number(((passedRuns / samples.length) * 100).toFixed(1));
  const avgScore = Number((samples.reduce((acc, s) => acc + s.score, 0) / samples.length).toFixed(1));

  // For battery voltage lower is worse, so P05 (worst 5% tail) & P50
  const sortedBatt = [...samples.map((s) => s.minBatteryV)].sort((a, b) => a - b);
  const sortedSat = [...samples.map((s) => s.maxMotorSaturationPct)].sort((a, b) => a - b);
  const sortedDrift = [...samples.map((s) => s.maxEkfDriftM)].sort((a, b) => a - b);
  const sortedOvershoot = [...samples.map((s) => s.rollOvershootPct)].sort((a, b) => a - b);
  const sortedYaw = [...samples.map((s) => s.maxYawErrorDeg)].sort((a, b) => a - b);
  const sortedAlt = [...samples.map((s) => s.maxAltitudeErrorM)].sort((a, b) => a - b);

  const worstRun = [...samples].sort((a, b) => a.score - b.score || a.minBatteryV - b.minBatteryV)[0];

  return {
    engine: 'aeroverify-monte-carlo-cpp20',
    scenarioId: sid,
    totalRuns: samples.length,
    passedRuns,
    failedRuns: samples.length - passedRuns,
    crashedRuns,
    passRatePct,
    avgScore,
    durationMs: Date.now() - started,
    envelope: {
      p05MinBatteryV: percentile(sortedBatt, 5),
      p50MinBatteryV: percentile(sortedBatt, 50),
      p95MotorSatPct: percentile(sortedSat, 95),
      p95EkfDriftM: percentile(sortedDrift, 95),
      p95RollOvershootPct: percentile(sortedOvershoot, 95),
      p95AltErrorM: percentile(sortedAlt, 95),
      p95YawErrorDeg: percentile(sortedYaw, 95),
    },
    worstRun,
    runs: samples,
  };
}
