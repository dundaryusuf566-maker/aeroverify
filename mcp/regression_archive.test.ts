import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  deleteArchivedRelease,
  diffArchivedReleases,
  loadArchiveStore,
  queryRegressionArchive,
  recordReleaseSnapshot,
} from './regression_archive.ts';

function withTempArchivePath(): { dir: string; filePath: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeroverify-archive-test-'));
  const filePath = path.join(dir, 'regression_archive.json');
  return {
    dir,
    filePath,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test('regression_archive initializes seeded release cohort and persists newly recorded snapshots across reloads', () => {
  const tmp = withTempArchivePath();
  try {
    const initial = loadArchiveStore(tmp.filePath);
    assert.equal(initial.length, 6);
    assert.equal(initial[0].releaseTag, 'v1.4.0-rc1');
    assert.equal(initial[initial.length - 1].releaseTag, 'v1.6.0');
    assert.ok(fs.existsSync(tmp.filePath));

    const recorded = recordReleaseSnapshot(
      {
        releaseTag: 'v1.7.0-rc1',
        gitSha: '99ab12cd',
        notes: 'Yeni rüzgar PID optimizasyonu testi',
        scenarioId: 'wind_energy_crisis',
        airframeType: 'hexacopter_heavy',
        verdict: 'PASS',
        score: 99,
        minBatteryV: 14.42,
        rollOvershootPct: 3.8,
        maxMotorSaturationPct: 61.5,
        maxEkfDriftM: 0.72,
      },
      tmp.filePath
    );

    assert.equal(recorded.entry.releaseTag, 'v1.7.0-rc1');
    assert.equal(recorded.entry.airframeType, 'hexacopter_heavy');
    assert.equal(recorded.archive.totalInStore, 7);
    assert.equal(recorded.archive.regressionAlert.detected, false);

    // Reload freshly from disk to verify true persistence
    const reloaded = loadArchiveStore(tmp.filePath);
    assert.equal(reloaded.length, 7);
    assert.equal(reloaded[reloaded.length - 1].releaseTag, 'v1.7.0-rc1');
  } finally {
    tmp.cleanup();
  }
});

test('queryRegressionArchive computes trend metrics, filters accurately, and raises regression alert on degraded release', () => {
  const tmp = withTempArchivePath();
  try {
    const baseQuery = queryRegressionArchive({ airframeType: 'quadcopter_x' }, tmp.filePath);
    assert.equal(baseQuery.filteredCount, 5);
    assert.ok(baseQuery.scoreTrendDelta > 20, 'expected positive score improvement trend in seed cohort');
    assert.equal(baseQuery.regressionAlert.detected, false);

    // Record a regressed release to trigger regression detection
    recordReleaseSnapshot(
      {
        releaseTag: 'v1.6.1-broken',
        scenarioId: 'wind_energy_crisis',
        airframeType: 'quadcopter_x',
        verdict: 'FAIL',
        score: 62,
        minBatteryV: 12.85,
        rollOvershootPct: 23.4,
        maxMotorSaturationPct: 94.0,
        maxEkfDriftM: 3.9,
        nfzBreaches: 2,
      },
      tmp.filePath
    );

    const afterRegress = queryRegressionArchive({}, tmp.filePath);
    assert.equal(afterRegress.regressionAlert.detected, true);
    assert.equal(afterRegress.regressionAlert.severity, 'CRITICAL');
    assert.ok(afterRegress.regressionAlert.reasons.length >= 3);
  } finally {
    tmp.cleanup();
  }
});

test('diffArchivedReleases computes telemetry deltas + ArduPilot/PX4 param diffs and deleteArchivedRelease removes entry', () => {
  const tmp = withTempArchivePath();
  try {
    const diff = diffArchivedReleases('v1.4.0-rc1', 'v1.6.0', tmp.filePath);
    assert.equal(diff.overallStatus, 'IMPROVED');
    assert.equal(diff.releaseTagA, 'v1.4.0-rc1');
    assert.equal(diff.releaseTagB, 'v1.6.0');
    assert.ok(diff.changedArdupilotCount >= 5, 'expected >= 5 changed ArduPilot params');
    assert.ok(diff.changedPx4Count >= 5, 'expected >= 5 changed PX4 params');
    assert.ok(diff.markdownReport.includes('v1.4.0-rc1'));
    assert.ok(diff.markdownReport.includes('v1.6.0'));

    // Record and delete a temporary release
    const rec = recordReleaseSnapshot({ releaseTag: 'v1.6.9-tmp', score: 95 }, tmp.filePath);
    assert.equal(rec.archive.totalInStore, 7);
    const del = deleteArchivedRelease(rec.entry.id, tmp.filePath);
    assert.equal(del.deleted, true);
    assert.equal(del.archive.totalInStore, 6);
  } finally {
    tmp.cleanup();
  }
});

test('loadArchiveStore quarantines a corrupt archive instead of silently overwriting it and skips malformed entries', () => {
  const tmp = withTempArchivePath();
  try {
    fs.writeFileSync(tmp.filePath, '{ this is not json', 'utf-8');
    const reseeded = loadArchiveStore(tmp.filePath);
    assert.equal(reseeded.length, 6);
    const backups = fs.readdirSync(tmp.dir).filter((f) => f.includes('.corrupt-'));
    assert.equal(backups.length, 1, 'corrupt archive must be preserved as a backup');
    assert.equal(fs.readFileSync(path.join(tmp.dir, backups[0]), 'utf-8'), '{ this is not json');

    const valid = loadArchiveStore(tmp.filePath);
    fs.writeFileSync(tmp.filePath, JSON.stringify([...valid, { id: 42 }, null, 'oops', { id: 'x', recordedAt: 5 }]), 'utf-8');
    const filtered = loadArchiveStore(tmp.filePath);
    assert.equal(filtered.length, 6);
    const q = queryRegressionArchive({}, tmp.filePath);
    assert.equal(q.totalInStore, 6);
  } finally {
    tmp.cleanup();
  }
});

test('deleteArchivedRelease protects seed releases and recordReleaseSnapshot sanitizes source', () => {
  const tmp = withTempArchivePath();
  try {
    const seeded = loadArchiveStore(tmp.filePath);
    assert.throws(() => deleteArchivedRelease(seeded[0].id, tmp.filePath), /seed/);
    assert.equal(loadArchiveStore(tmp.filePath).length, 6);

    const rec = recordReleaseSnapshot(
      { releaseTag: 'v9.9.9', score: 90, source: 'seed' as unknown as 'manual' },
      tmp.filePath
    );
    assert.equal(rec.entry.source, 'manual');
    assert.equal(deleteArchivedRelease(rec.entry.id, tmp.filePath).deleted, true);
  } finally {
    tmp.cleanup();
  }
});
