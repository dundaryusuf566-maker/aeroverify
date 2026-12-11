import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPresetObstacles,
  computeObstacleClearanceM,
  evaluateTerrainElevationMsl,
  runTerrainObstacleVerification,
  sampleTerrainGrid,
} from './terrain_obstacle.ts';

test('evaluateTerrainElevationMsl & sampleTerrainGrid produce realistic MSL ranges for all 3 presets', () => {
  const urban = sampleTerrainGrid('urban_canyon', 31);
  const mountain = sampleTerrainGrid('mountain_ridge', 31);
  const coastal = sampleTerrainGrid('coastal_industrial', 31);

  assert.equal(urban.elevationsMsl.length, 31 * 31);
  assert.ok(urban.maxMslM - urban.minMslM >= 10, 'urban preset should have measurable elevation relief');
  assert.ok(mountain.baseMslM >= 800, 'mountain ridge should start at high MSL');
  assert.ok(mountain.maxMslM - mountain.minMslM >= 30, 'mountain ridge should have >= 30 m relief');
  assert.ok(coastal.baseMslM <= 20, 'coastal industrial should start near sea level');

  // Continuity check: adjacent points 1 m apart should differ by < 2 m
  const z1 = evaluateTerrainElevationMsl('mountain_ridge', 10, 0);
  const z2 = evaluateTerrainElevationMsl('mountain_ridge', 11, 0);
  assert.ok(Math.abs(z2 - z1) < 2.5, 'DEM elevation must be smooth and continuous');
});

test('computeObstacleClearanceM distinguishes penetration, roof clearance, and horizontal distance', () => {
  const obstacles = buildPresetObstacles('urban_canyon');
  const bld = obstacles.find((o) => o.kind === 'building');
  assert.ok(bld, 'urban preset must include building obstacle');

  // Center inside building -> negative clearance
  const inside = computeObstacleClearanceM(bld.northM, bld.eastM, bld.baseMslM + 5, bld);
  assert.ok(inside < 0, `expected negative clearance inside building, got ${inside}`);

  // 10 m above building roof -> +10 m clearance
  const above = computeObstacleClearanceM(bld.northM, bld.eastM, bld.topMslM + 10, bld);
  assert.ok(Math.abs(above - 10) < 0.05, `expected +10 m above roof, got ${above}`);

  // 12 m clear horizontally beside building -> +12 m clearance
  const beside = computeObstacleClearanceM(
    bld.northM,
    bld.eastM + bld.widthM * 0.5 + 12,
    bld.baseMslM + 10,
    bld
  );
  assert.ok(Math.abs(beside - 12) < 0.05, `expected +12 m horizontal clearance, got ${beside}`);
});

test('runTerrainObstacleVerification catches baseline hazards and converges to PASS with ArduPilot + PX4 params', () => {
  const mountainRep = runTerrainObstacleVerification({
    preset: 'mountain_ridge',
    airframeType: 'quadcopter_x',
    targetAglM: 18,
    minSafeAglM: 8,
    safetyBufferM: 7.5,
  });

  // Baseline constant-MSL should hit rising mountain ridge (CFIT or low AGL)
  assert.ok(
    mountainRep.baseline.metrics.cfitBreachCount > 0 ||
      mountainRep.baseline.metrics.lowAglCount > 0 ||
      mountainRep.baseline.metrics.obstacleBreachCount > 0,
    'baseline constant MSL flight should show terrain/obstacle hazard on mountain_ridge'
  );

  // Verified terrain-following + 3D avoidance must pass with zero breaches
  assert.equal(mountainRep.verdict, 'PASS');
  assert.equal(mountainRep.score, 100);
  assert.equal(mountainRep.verified.metrics.cfitBreachCount, 0);
  assert.equal(mountainRep.verified.metrics.obstacleBreachCount, 0);
  assert.ok(mountainRep.verified.metrics.minAglM >= 8.0);
  assert.ok(mountainRep.verified.metrics.minObstacleClearanceM >= 7.5);
  assert.ok(mountainRep.ardupilotTerrainParams.includes('TERRAIN_ENABLE,1'));
  assert.ok(mountainRep.ardupilotTerrainParams.includes('OA_TYPE,1'));
  assert.ok(mountainRep.px4TerrainParams.includes('MPC_ALT_MODE\t2'));
  assert.ok(mountainRep.px4TerrainParams.includes('CP_DIST'));

  // Urban canyon should also pass cleanly with obstacle clearance
  const urbanRep = runTerrainObstacleVerification({
    preset: 'urban_canyon',
    airframeType: 'hexacopter_heavy',
    targetAglM: 16,
    minSafeAglM: 7,
    safetyBufferM: 7,
  });
  assert.equal(urbanRep.verdict, 'PASS');
  assert.ok(urbanRep.baseline.metrics.obstacleBreachCount > 0, 'baseline should breach urban buildings');
  assert.equal(urbanRep.verified.metrics.obstacleBreachCount, 0);
  assert.ok(urbanRep.verified.metrics.minObstacleClearanceM >= 7.0);
});
