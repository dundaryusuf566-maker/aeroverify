/**
 * UI math & agent-tooling tests for the standalone operator console.
 *
 * Pure geometry/formatting helpers are tested directly; helpers that consume
 * verification reports are fed REAL reports produced by the C++20 kernel and the
 * Python agent through the MCP control plane (no hand-written fixtures).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpJsonRpc } from '../mcp/control_plane.ts';
import type { SwarmVerificationReport } from '../mcp/swarm_verifier.ts';
import type { TerrainVerificationReport } from '../mcp/terrain_obstacle.ts';
import {
  computeAirspace3DBounds,
  computeCameraPresetPose,
  formatTelemetry3DHud,
  interpolateTelemetrySample,
  lerpAngleDeg,
  nedToScene3D,
} from './flight3dMath.ts';
import { computeSwarm3DBounds, computeSwarmInstantSnapshot, interpolateSwarmSample } from './swarm3dMath.ts';
import {
  computeTerrain3DBounds,
  elevationToHypsometricRgb,
  interpolateTerrainSample,
  sampleGridElevationMsl,
  terrainNedMslToScene3D,
} from './terrain3dMath.ts';
import { ARCHIVE_TREND_METRICS, buildArchiveTrendSvgGeometry, computeTrendSlopePerRelease } from './archiveTrendMath.ts';
import { buildPx4ParamsFromReport, diffParamTexts, parseParamText } from './px4ParamsAndDiff.ts';
import {
  AIRFRAME_CATALOG,
  buildClientQgcWpl110,
  buildSvgPolyline,
  buildVerifyRequestPayload,
  computeTrajectoryBounds,
  DEFAULT_FAULT_OVERRIDES,
  formatEngineeringDelta,
  projectMissionNedToSvg,
  unprojectMissionSvgToNed,
  type AeroClosedLoopReport,
  type AeroTelemetrySample,
} from './aeroVerify.ts';
import {
  AERO_SLASH_COMMANDS,
  buildVerificationCertificateMarkdown,
  evaluateGncCouncil,
  parseAgentIntent,
  verifyTelemetryClaims,
} from './aeroAgentTools.ts';
import { isSameOriginApiUrl } from './apiToken.ts';

async function callTool<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const res = await handleMcpJsonRpc({ jsonrpc: '2.0', id: name, method: 'tools/call', params: { name, arguments: args } });
  assert.equal(res.error, undefined, res.error?.message);
  const result = res.result as { isError?: boolean; structuredContent: T; content?: Array<{ text: string }> };
  assert.notEqual(result.isError, true, result.content?.[0]?.text);
  return result.structuredContent;
}

function sample(t: number, overrides: Partial<AeroTelemetrySample> = {}): AeroTelemetrySample {
  return {
    t,
    n: 0,
    e: 0,
    alt: 10,
    tn: 0,
    te: 0,
    talt: 10,
    spd: 0,
    roll: 0,
    pitch: 0,
    yaw: 0,
    rcmd: 0,
    pcmd: 0,
    wind: 0,
    battV: 16,
    currA: 10,
    soc: 90,
    sat: 40,
    m: [0.5, 0.5, 0.5, 0.5],
    gps: 3,
    sats: 12,
    drift: 0.1,
    ekfVar: 0.2,
    mode: 'LOITER',
    ...overrides,
  } as AeroTelemetrySample;
}

// Real reports shared across tests (computed once)
let closedLoopReport: AeroClosedLoopReport;
let swarmReport: SwarmVerificationReport;
let terrainReport: TerrainVerificationReport;

test.before(async () => {
  closedLoopReport = await callTool<AeroClosedLoopReport>('run_closed_loop_verify', {
    scenarioId: 'pid_oscillation_step',
    maxIterations: 4,
  });
  swarmReport = await callTool<SwarmVerificationReport>('verify_swarm_coordination', {
    preset: 'crossing_corridor',
    vehicleCount: 3,
  });
  terrainReport = await callTool<TerrainVerificationReport>('verify_terrain_obstacles', { preset: 'urban_canyon' });
});

// ---------------------------------------------------------------- flight3dMath
test('nedToScene3D maps North→-Z, East→+X, Alt→+Y and sanitizes non-finite input', () => {
  assert.deepEqual(nedToScene3D(10, 5, 20), { x: 5, y: 20, z: -10 });
  assert.deepEqual(nedToScene3D(Number.NaN, Infinity, -Infinity), { x: 0, y: 0.15, z: 0 });
  assert.equal(nedToScene3D(0, 0, -5).y, 0.15, 'altitude clamps above ground plane');
});

test('lerpAngleDeg takes the shortest arc across the ±180° seam', () => {
  assert.equal(lerpAngleDeg(170, -170, 0.5), 180);
  assert.equal(lerpAngleDeg(-170, 170, 0.5), -180);
  assert.equal(lerpAngleDeg(10, 30, 0.5), 20);
  assert.equal(lerpAngleDeg(10, 30, 5), 30, 'alpha is clamped to [0,1]');
});

test('interpolateTelemetrySample bisects keyframes, clamps to ends and handles empty input', () => {
  const samples = [sample(0, { n: 0, yaw: 170 }), sample(1, { n: 10, yaw: -170 }), sample(2, { n: 30 })];
  assert.equal(interpolateTelemetrySample([], 1), null);
  assert.equal(interpolateTelemetrySample(samples, -5)?.n, 0);
  assert.equal(interpolateTelemetrySample(samples, 99)?.n, 30);
  const mid = interpolateTelemetrySample(samples, 0.5)!;
  assert.equal(mid.n, 5);
  assert.equal(Math.abs(mid.yaw), 180);
  assert.equal(interpolateTelemetrySample(samples, 1.5)?.n, 20);
});

test('computeAirspace3DBounds & camera presets enclose a real closed-loop trajectory', () => {
  const bounds = computeAirspace3DBounds(
    closedLoopReport.baselineTelemetry,
    closedLoopReport.bestRun.telemetry,
    closedLoopReport.mission
  );
  assert.ok(bounds.radiusM > 0 && Number.isFinite(bounds.radiusM));
  assert.ok(bounds.maxAltM > 0);
  for (const s of [...closedLoopReport.baselineTelemetry, ...closedLoopReport.bestRun.telemetry]) {
    const p = nedToScene3D(s.n, s.e, s.alt);
    assert.ok(p.x >= bounds.minX - 1e-6 && p.x <= bounds.maxX + 1e-6, 'east inside bounds');
    assert.ok(p.z >= bounds.minZ - 1e-6 && p.z <= bounds.maxZ + 1e-6, 'north inside bounds');
  }
  const s0 = closedLoopReport.bestRun.telemetry[Math.floor(closedLoopReport.bestRun.telemetry.length / 2)];
  for (const mode of ['orbit', 'chase', 'top'] as const) {
    const pose = computeCameraPresetPose(mode, s0, bounds);
    for (const v of [pose.position, pose.target]) {
      assert.ok(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z), `${mode} pose finite`);
    }
  }
});

test('formatTelemetry3DHud renders placeholders for null and units for real samples', () => {
  const empty = formatTelemetry3DHud(null);
  const filled = formatTelemetry3DHud(sample(1, { alt: 12.345, battV: 15.5 }));
  assert.ok(Object.keys(empty).length > 0);
  assert.notDeepEqual(empty, filled);
  assert.ok(Object.values(filled).some((v) => String(v).includes('12.3')));
});

// ---------------------------------------------------------------- swarm3dMath
test('interpolateSwarmSample & computeSwarmInstantSnapshot build sorted pairwise separation links', () => {
  const phase = swarmReport.deconflicted;
  const n = phase.vehicles.length;
  assert.equal(n, 3);
  const t = phase.vehicles[0].samples[Math.floor(phase.vehicles[0].samples.length / 2)].t;
  assert.ok(interpolateSwarmSample(phase.vehicles[0].samples, t));
  const snap = computeSwarmInstantSnapshot(phase, t, swarmReport.minSeparationM);
  assert.equal(snap.vehicles.length, n);
  assert.equal(snap.links.length, (n * (n - 1)) / 2);
  for (let i = 1; i < snap.links.length; i++) {
    assert.ok(snap.links[i - 1].dist3DM <= snap.links[i].dist3DM, 'links sorted by distance');
  }
  assert.equal(snap.closestPair, snap.links[0]);
  assert.equal(snap.activeBreachCount, snap.links.filter((l) => l.status === 'BREACH').length);
  const empty = computeSwarmInstantSnapshot(null, 0, 5);
  assert.equal(empty.vehicles.length, 0);
  assert.equal(empty.closestPair, null);
});

test('deconflicted swarm phase has no more active breaches than baseline at the closest-approach instants', () => {
  const minSep = swarmReport.minSeparationM;
  const times = swarmReport.baseline.vehicles[0].samples.map((s) => s.t);
  let baselineBreaches = 0;
  let deconflictedBreaches = 0;
  for (const t of times) {
    baselineBreaches += computeSwarmInstantSnapshot(swarmReport.baseline, t, minSep).activeBreachCount;
    deconflictedBreaches += computeSwarmInstantSnapshot(swarmReport.deconflicted, t, minSep).activeBreachCount;
  }
  assert.ok(deconflictedBreaches <= baselineBreaches);
  const bounds = computeSwarm3DBounds(swarmReport);
  assert.ok(bounds.radiusM >= 28 && bounds.radiusM <= 72);
  assert.deepEqual(computeSwarm3DBounds(null).center, { x: 0, y: 14, z: 0 });
});

// ---------------------------------------------------------------- terrain3dMath
test('terrain helpers: scene transform, bilinear DEM sampling and hypsometric tint stay physical', () => {
  assert.deepEqual(terrainNedMslToScene3D(10, 4, 150, 100), { x: 4, y: 50, z: -10 });
  const grid = terrainReport.grid;
  const center = sampleGridElevationMsl(grid, 0, 0);
  const minElev = Math.min(...grid.elevationsMsl);
  const maxElev = Math.max(...grid.elevationsMsl);
  assert.ok(center >= minElev - 1e-6 && center <= maxElev + 1e-6);
  // Outside the grid clamps to the edge instead of returning NaN
  assert.ok(Number.isFinite(sampleGridElevationMsl(grid, 1e6, -1e6)));
  for (const t of [-1, 0, 0.3, 0.7, 1, 2]) {
    const rgb = elevationToHypsometricRgb(t);
    assert.equal(rgb.length, 3);
    assert.ok(rgb.every((c) => c >= 0 && c <= 1));
  }
});

test('interpolateTerrainSample and computeTerrain3DBounds work on a real DEM verification report', () => {
  const samples = terrainReport.verified.samples;
  assert.ok(samples.length > 2);
  const midT = (samples[0].t + samples[samples.length - 1].t) / 2;
  const s = interpolateTerrainSample(samples, midT)!;
  assert.ok(s.altMsl >= s.groundMsl - 1e-6, 'verified flight stays above ground');
  assert.equal(interpolateTerrainSample([], 1), null);
  const b = computeTerrain3DBounds(terrainReport);
  assert.equal(b.baseMslM, terrainReport.baseMslM);
  assert.ok(b.maxRelAltM >= 38);
});

// ---------------------------------------------------------------- archiveTrendMath
test('computeTrendSlopePerRelease is an exact OLS slope', () => {
  assert.equal(computeTrendSlopePerRelease([]), 0);
  assert.equal(computeTrendSlopePerRelease([5]), 0);
  assert.equal(computeTrendSlopePerRelease([1, 2, 3, 4]), 1);
  assert.equal(computeTrendSlopePerRelease([10, 8, 6]), -2);
  assert.equal(computeTrendSlopePerRelease([3, 3, 3]), 0);
});

test('buildArchiveTrendSvgGeometry keeps every node inside the plot area and flags improvement direction', () => {
  const series = [80, 86, 91, 97].map((score, i) => ({
    id: `r${i}`,
    releaseTag: `v1.${i}`,
    recordedAt: `2026-0${i + 1}-01T00:00:00Z`,
    scenarioId: 'nominal_hover',
    airframeType: 'quadcopter_x',
    verdict: score >= 90 ? 'PASS' : 'WARN',
    score,
    rollOvershootPct: 40 - i * 10,
    minBatteryV: 14 + i * 0.2,
    maxMotorSaturationPct: 80 - i * 5,
    maxEkfDriftM: 3 - i * 0.5,
  }));
  for (const metric of ARCHIVE_TREND_METRICS) {
    const g = buildArchiveTrendSvgGeometry(series as never, metric.key, 480, 192);
    assert.equal(g.nodes.length, 4);
    for (const node of g.nodes) {
      assert.ok(node.x >= g.padL - 0.1 && node.x <= 480 - g.padR + 0.1);
      assert.ok(node.y >= g.padT - 0.1 && node.y <= 192 - g.padB + 0.1);
    }
    assert.equal(g.isImproving, true, `${metric.key} trend in this synthetic series improves`);
  }
  const single = buildArchiveTrendSvgGeometry(series.slice(0, 1) as never, 'score');
  assert.equal(single.areaPolygonPoints, '');
});

// ---------------------------------------------------------------- px4ParamsAndDiff
test('parseParamText understands both QGC TSV and ArduPilot CSV, diffParamTexts ranks changes first', () => {
  const tsv = '# comment\n1\t1\tMC_ROLL_P\t6.5\t9\n1\t1\tSYS_AUTOSTART\t4001\t6\n';
  const csv = 'ATC_RAT_RLL_P,0.135\nFENCE_ENABLE,1\n';
  const parsedTsv = parseParamText(tsv);
  assert.equal(parsedTsv.get('MC_ROLL_P')?.numericValue, 6.5);
  assert.equal(parsedTsv.get('MC_ROLL_P')?.typeCode, 9);
  assert.equal(parseParamText(csv).get('FENCE_ENABLE')?.value, '1');

  const rows = diffParamTexts('A,1\nB,2\nC,3\n', 'A,1.0000001\nB,2.5\nD,4\n');
  assert.deepEqual(
    rows.map((r) => [r.name, r.status]),
    [
      ['B', 'CHANGED'],
      ['D', 'ADDED'],
      ['C', 'REMOVED'],
      ['A', 'UNCHANGED'],
    ]
  );
  assert.equal(rows[0].numericDelta, 0.5);
});

test('buildPx4ParamsFromReport emits airframe-correct SYS_AUTOSTART / MAV_TYPE from a real report', () => {
  const quad = parseParamText(buildPx4ParamsFromReport(closedLoopReport, 'quadcopter_x'));
  const vtol = parseParamText(buildPx4ParamsFromReport(closedLoopReport, 'vtol_quadplane'));
  assert.equal(quad.get('SYS_AUTOSTART')?.numericValue, 4001);
  assert.equal(quad.get('MAV_TYPE')?.numericValue, 2);
  assert.equal(vtol.get('SYS_AUTOSTART')?.numericValue, 13000);
  assert.equal(vtol.get('MAV_TYPE')?.numericValue, 22);
});

// ---------------------------------------------------------------- aeroVerify
test('mission SVG projection round-trips within the 0.5 m snapping grid', () => {
  for (const [n, e] of [
    [0, 0],
    [12.5, -7],
    [-30, 22.5],
  ]) {
    const p = projectMissionNedToSvg(n, e, 40, 520, 420);
    const back = unprojectMissionSvgToNed(p.x, p.y, 40, 520, 420);
    assert.ok(Math.abs(back.northM - n) <= 0.5 && Math.abs(back.eastM - e) <= 0.5);
  }
  const clamped = unprojectMissionSvgToNed(-1e6, -1e6, 40, 520, 420);
  assert.equal(clamped.eastM, -40);
  assert.equal(clamped.northM, 40);
});

test('buildClientQgcWpl110 writes a valid QGC WPL 110 file capped at 12 waypoints plus RTL', () => {
  const wps = Array.from({ length: 15 }, (_, i) => ({ northM: i * 10, eastM: 0, altM: 20, holdS: 0 }));
  const lines = buildClientQgcWpl110(wps).trim().split('\n');
  assert.equal(lines[0], 'QGC WPL 110');
  assert.equal(lines.length, 1 + 1 + 12 + 1, 'header + home + 12 WPs + RTL');
  assert.ok(lines.slice(1).every((l) => l.split('\t').length === 12));
  assert.equal(lines[lines.length - 1].split('\t')[3], '20', 'last item is MAV_CMD_NAV_RETURN_TO_LAUNCH');
  const north100 = Number(lines[11].split('\t')[8]);
  assert.ok(Math.abs((north100 - 41.0082) * 111111 - 90) < 0.05, 'NED north offset converts to latitude');
});

test('buildSvgPolyline, computeTrajectoryBounds and formatEngineeringDelta behave at edges', () => {
  assert.equal(buildSvgPolyline([], 0, 1, 0, 1, 100, 100), '');
  assert.equal(buildSvgPolyline([{ x: 0, y: 0 }], 0, 0, 0, 0, 100, 100), '14.0,86.0');
  const b = computeTrajectoryBounds([], []);
  assert.deepEqual(b, { minE: -10, maxE: 10, minN: -10, maxN: 40 });
  const real = computeTrajectoryBounds(closedLoopReport.baselineTelemetry, closedLoopReport.bestRun.telemetry);
  assert.ok(real.maxE - real.minE > 0 && Math.abs(real.maxE - real.minE - (real.maxN - real.minN)) < 1e-6, 'square aspect');
  assert.deepEqual(formatEngineeringDelta(10, 10, ' V'), { text: '0 V', improved: false, neutral: true });
  assert.deepEqual(formatEngineeringDelta(10, 8, '%', 1), { text: '-2.0%', improved: true, neutral: false });
  assert.deepEqual(formatEngineeringDelta(10, 12, ' V', 1, false), { text: '+2.0 V', improved: true, neutral: false });
});

test('buildVerifyRequestPayload maps every default fault preset into kernel-safe ranges', () => {
  assert.ok(AIRFRAME_CATALOG.length === 4);
  for (const [scenarioId, overrides] of Object.entries(DEFAULT_FAULT_OVERRIDES)) {
    const payload = buildVerifyRequestPayload(scenarioId, overrides) as {
      scenario: Record<string, number | string>;
      maxIterations: number;
    };
    assert.equal(payload.scenario.scenarioId, scenarioId);
    const soc = payload.scenario.initialSoc as number;
    assert.ok(soc >= 0.15 && soc <= 1, `${scenarioId} initialSoc within bounds`);
    if (payload.scenario.motorEfficiency !== undefined) {
      const eff = payload.scenario.motorEfficiency as number;
      assert.ok(eff >= 0.55 && eff <= 1);
    }
  }
});

// ---------------------------------------------------------------- aeroAgentTools
test('parseAgentIntent routes Turkish and slash-command prompts to the right MCP tools', () => {
  const base = DEFAULT_FAULT_OVERRIDES.wind_energy_crisis ?? Object.values(DEFAULT_FAULT_OVERRIDES)[0];
  const kinds = (prompt: string) => parseAgentIntent(prompt, 'wind_energy_crisis', base).actions.map((a) => a.toolName);
  assert.ok(kinds('/swarm 4 iha çapraz koridor').includes('verify_swarm_coordination'));
  assert.ok(kinds('3 İHA sürü çarpışma önleme doğrula').includes('verify_swarm_coordination'));
  assert.ok(kinds('/verify wind_energy_crisis').length > 0);
  for (const cmd of AERO_SLASH_COMMANDS) {
    const plan = parseAgentIntent(cmd.template, 'wind_energy_crisis', base);
    assert.ok(plan.actions.length > 0, `${cmd.command} template yields at least one action`);
    assert.ok(plan.intentSummary.length > 0);
  }
});

test('verifyTelemetryClaims, evaluateGncCouncil and certificate are grounded in a real report', () => {
  const claims = verifyTelemetryClaims(closedLoopReport);
  assert.ok(claims.length > 0);
  const council = evaluateGncCouncil(closedLoopReport);
  assert.ok(['GO', 'CONDITIONAL_GO', 'NO_GO'].includes(council.overallSignoff));
  assert.ok(council.experts.length >= 3, 'three-specialist GNC council');
  // A converged PASS report must never be signed off as NO_GO
  if (closedLoopReport.converged && closedLoopReport.finalVerdict === 'PASS') {
    assert.notEqual(council.overallSignoff, 'NO_GO');
  }
  const md = buildVerificationCertificateMarkdown(closedLoopReport, council, claims);
  assert.match(md, /pid_oscillation_step/);
  assert.match(md, /#/);
});

// ---------------------------------------------------------------- apiToken
test('isSameOriginApiUrl only attaches tokens to this origin’s /api/aeroverify routes', () => {
  const origin = 'http://localhost:3001';
  assert.equal(isSameOriginApiUrl('/api/aeroverify/status', origin), true);
  assert.equal(isSameOriginApiUrl('http://localhost:3001/api/aeroverify/mcp', origin), true);
  assert.equal(isSameOriginApiUrl('https://evil.example/api/aeroverify/status', origin), false);
  assert.equal(isSameOriginApiUrl('/assets/index.js', origin), false);
  assert.equal(isSameOriginApiUrl('http://localhost:3002/api/aeroverify/status', origin), false);
});
