import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AIRFRAME_PROFILES,
  normalizeAirframeType,
  type AirframeType,
} from './ci_gate.ts';
import {
  compareFlightVersionSummaries,
  formatPx4Params,
  type FlightVersionDiffReport,
  type FlightVersionSummary,
} from './px4_diff.ts';
import { L } from './i18n.ts';

export type ArchiveVerdict = 'PASS' | 'WARN' | 'FAIL';

export interface ArchivedReleaseEntry {
  id: string;
  releaseTag: string;
  gitSha: string;
  recordedAt: string;
  notes: string;
  source: 'seed' | 'manual' | 'closed_loop' | 'ci_gate';
  scenarioId: string;
  airframeType: AirframeType;
  airframeLabel: string;
  verdict: ArchiveVerdict;
  score: number;
  iterations: number;
  minBatteryV: number;
  endSocPct: number;
  maxMotorSaturationPct: number;
  rollOvershootPct: number;
  settlingTimeS: number;
  maxEkfDriftM: number;
  maxAltitudeErrorM: number;
  nfzBreaches: number;
  geofenceBreaches: number;
  crcIntegrityPct: number;
  ardupilotParams: string;
  px4Params: string;
}

export interface RecordReleaseSnapshotInput {
  releaseTag?: string;
  gitSha?: string;
  notes?: string;
  source?: 'manual' | 'closed_loop' | 'ci_gate';
  scenarioId?: string;
  airframeType?: string;
  verdict?: string;
  score?: number;
  iterations?: number;
  minBatteryV?: number;
  endSocPct?: number;
  maxMotorSaturationPct?: number;
  rollOvershootPct?: number;
  settlingTimeS?: number;
  maxEkfDriftM?: number;
  maxAltitudeErrorM?: number;
  nfzBreaches?: number;
  geofenceBreaches?: number;
  crcIntegrityPct?: number;
  ardupilotParams?: string;
  px4Params?: string;
  pid?: Record<string, unknown>;
}

export interface ArchiveQueryFilter {
  scenarioId?: string;
  airframeType?: string;
  verdict?: string;
  limit?: number;
}

export interface ArchiveTrendPoint {
  id: string;
  releaseTag: string;
  recordedAt: string;
  scenarioId: string;
  airframeType: AirframeType;
  verdict: ArchiveVerdict;
  score: number;
  rollOvershootPct: number;
  minBatteryV: number;
  maxMotorSaturationPct: number;
  maxEkfDriftM: number;
}

export interface ArchiveRegressionAlert {
  detected: boolean;
  severity: 'NONE' | 'WARN' | 'CRITICAL';
  headline: string;
  reasons: string[];
  comparedFromTag?: string;
  comparedToTag?: string;
}

export interface ArchiveQueryResult {
  engine: string;
  storagePath: string;
  totalInStore: number;
  filteredCount: number;
  passRatePct: number;
  avgScore: number;
  latestScore: number | null;
  scoreTrendDelta: number;
  regressionAlert: ArchiveRegressionAlert;
  series: ArchiveTrendPoint[];
  entries: ArchivedReleaseEntry[];
}

export interface ArchivedReleaseDiffReport extends FlightVersionDiffReport {
  entryAId: string;
  entryBId: string;
  releaseTagA: string;
  releaseTagB: string;
  recordedAtA: string;
  recordedAtB: string;
}

export const MAX_ARCHIVE_ENTRIES = 120;
const MAX_PARAM_TEXT_BYTES = 32_768;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ARCHIVE_DIR = process.env.AEROVERIFY_DATA_DIR?.trim()
  ? path.resolve(process.env.AEROVERIFY_DATA_DIR.trim())
  : path.resolve(__dirname, '../data');
const DEFAULT_ARCHIVE_PATH = path.resolve(DEFAULT_ARCHIVE_DIR, 'regression_archive.json');
const ALLOWED_SOURCES = new Set<ArchivedReleaseEntry['source']>(['manual', 'closed_loop', 'ci_gate']);

/** Minimal structural validation so one hand-edited/garbled entry cannot crash trend queries. */
function isValidArchiveEntry(value: unknown): value is ArchivedReleaseEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const e = value as Record<string, unknown>;
  return (
    typeof e.id === 'string' &&
    typeof e.releaseTag === 'string' &&
    typeof e.recordedAt === 'string' &&
    typeof e.scenarioId === 'string' &&
    typeof e.airframeType === 'string' &&
    typeof e.verdict === 'string' &&
    typeof e.score === 'number' &&
    Number.isFinite(e.score)
  );
}

/**
 * Moves an unreadable archive aside instead of silently overwriting it, so a
 * single bad write or manual edit never destroys the release history.
 */
function quarantineCorruptArchive(target: string): string | null {
  const backup = `${target}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  try {
    fs.renameSync(target, backup);
    console.error(L(`[aeroverify] Corrupt archive file backed up: ${backup}`, `[aeroverify] Bozuk arşiv dosyası yedeklendi: ${backup}`));
    return backup;
  } catch {
    return null;
  }
}

function renameWithRetry(from: string, to: string): void {
  // Windows: antivirus/indexers can briefly lock the target and cause EPERM/EBUSY.
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 5 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) {
        try {
          fs.rmSync(from, { force: true });
        } catch {
          /* ignore */
        }
        throw err;
      }
      const until = Date.now() + 25 * (attempt + 1);
      while (Date.now() < until) {
        /* short synchronous back-off; archive writes are rare and small */
      }
    }
  }
}

function getAirframeLabel(af: AirframeType): string {
  return AIRFRAME_PROFILES.find((p) => p.id === af)?.label ?? af;
}

function clampFinite(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeTag(raw: unknown, fallback: string): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^A-Za-z0-9._\- ]+/g, '')
    .slice(0, 48)
    .trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

function sanitizeGitSha(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^0-9a-fA-F]/g, '')
    .slice(0, 12)
    .toLowerCase();
  return cleaned.length >= 4 ? cleaned : Math.random().toString(16).slice(2, 9);
}

function sanitizeNotes(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 280);
}

function normalizeVerdict(raw: unknown, score: number): ArchiveVerdict {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (upper === 'PASS' || upper === 'WARN' || upper === 'FAIL') {
    return upper;
  }
  if (score >= 85) return 'PASS';
  if (score >= 65) return 'WARN';
  return 'FAIL';
}

function sanitizeParamBlob(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.slice(0, MAX_PARAM_TEXT_BYTES);
}

function buildSeedArdupilotParams(opts: {
  releaseTag: string;
  airframeType: AirframeType;
  rollP: number;
  rateP: number;
  rateD: number;
  maxTiltDeg: number;
  battFailV: number;
  optFlow: boolean;
  fenceEnable: boolean;
}): string {
  const frameClass = opts.airframeType === 'hexacopter_heavy' ? 2 : 1;
  const lines = [
    `# AeroVerify Archived Release ${opts.releaseTag}`,
    `FRAME_CLASS,${frameClass}`,
    `ATC_ANG_RLL_P,${opts.rollP.toFixed(4)}`,
    `ATC_ANG_PIT_P,${opts.rollP.toFixed(4)}`,
    `ATC_RAT_RLL_P,${opts.rateP.toFixed(4)}`,
    `ATC_RAT_RLL_D,${opts.rateD.toFixed(5)}`,
    `ANGLE_MAX,${Math.round(opts.maxTiltDeg * 100)}`,
    `BATT_LOW_VOLT,${opts.battFailV.toFixed(2)}`,
    `BATT_FS_LOW_ACT,${opts.battFailV >= 13.5 ? 2 : 1}`,
    `FLOW_TYPE,${opts.optFlow ? 1 : 0}`,
    `FENCE_ENABLE,${opts.fenceEnable ? 1 : 0}`,
  ];
  if (opts.airframeType === 'vtol_quadplane') {
    lines.push('Q_ENABLE,1', 'ARSPD_FBW_MIN,10.50');
  }
  return lines.join('\n');
}

function buildInitialSeedEntries(): ArchivedReleaseEntry[] {
  const specs: Array<{
    id: string;
    releaseTag: string;
    gitSha: string;
    recordedAt: string;
    notes: string;
    scenarioId: string;
    airframeType: AirframeType;
    verdict: ArchiveVerdict;
    score: number;
    iterations: number;
    minBatteryV: number;
    endSocPct: number;
    maxMotorSaturationPct: number;
    rollOvershootPct: number;
    settlingTimeS: number;
    maxEkfDriftM: number;
    maxAltitudeErrorM: number;
    nfzBreaches: number;
    geofenceBreaches: number;
    rollP: number;
    rateP: number;
    rateD: number;
    maxTiltDeg: number;
    battFailV: number;
    optFlow: boolean;
    fenceEnable: boolean;
  }> = [
    {
      id: 'rel-v140-rc1',
      releaseTag: 'v1.4.0-rc1',
      gitSha: 'a1c94e2',
      recordedAt: '2026-11-10T09:15:00.000Z',
      notes: L('First wind & PID baseline; high roll overshoot and a battery sag to 13.05 V observed.', 'İlk rüzgar & PID baz hattı; yüksek roll aşımı ve 13.05V batarya düşümü gözlendi.'),
      scenarioId: 'wind_energy_crisis',
      airframeType: 'quadcopter_x',
      verdict: 'FAIL',
      score: 68,
      iterations: 4,
      minBatteryV: 13.05,
      endSocPct: 24.5,
      maxMotorSaturationPct: 91.2,
      rollOvershootPct: 24.8,
      settlingTimeS: 2.85,
      maxEkfDriftM: 4.9,
      maxAltitudeErrorM: 1.65,
      nfzBreaches: 1,
      geofenceBreaches: 0,
      rollP: 7.4,
      rateP: 0.24,
      rateD: 0.007,
      maxTiltDeg: 32,
      battFailV: 13.1,
      optFlow: false,
      fenceEnable: false,
    },
    {
      id: 'rel-v140',
      releaseTag: 'v1.4.0',
      gitSha: 'b4e72f9',
      recordedAt: '2026-11-14T11:40:00.000Z',
      notes: L('Lowered the outer-loop roll/pitch gains and set the ECO_RTL threshold to 13.45 V.', 'Dış döngü roll/pitch kazançları düşürüldü, ECO_RTL eşiği 13.45V yapıldı.'),
      scenarioId: 'wind_energy_crisis',
      airframeType: 'quadcopter_x',
      verdict: 'WARN',
      score: 79,
      iterations: 3,
      minBatteryV: 13.44,
      endSocPct: 33.8,
      maxMotorSaturationPct: 84.5,
      rollOvershootPct: 16.2,
      settlingTimeS: 1.92,
      maxEkfDriftM: 3.4,
      maxAltitudeErrorM: 1.12,
      nfzBreaches: 0,
      geofenceBreaches: 0,
      rollP: 6.1,
      rateP: 0.2,
      rateD: 0.01,
      maxTiltDeg: 27,
      battFailV: 13.45,
      optFlow: false,
      fenceEnable: true,
    },
    {
      id: 'rel-v150-beta',
      releaseTag: 'v1.5.0-beta',
      gitSha: 'c81d0a4',
      recordedAt: '2026-11-19T14:20:00.000Z',
      notes: L('Optical-flow fallback (FLOW_TYPE=1) and a tighter EKF gate during GPS outages.', 'Optik akış yedeklemesi (FLOW_TYPE=1) ve GPS kesintisinde EKF kapısı sıkılaştırıldı.'),
      scenarioId: 'gps_denied_urban',
      airframeType: 'quadcopter_x',
      verdict: 'PASS',
      score: 88,
      iterations: 2,
      minBatteryV: 13.72,
      endSocPct: 41.2,
      maxMotorSaturationPct: 77.4,
      rollOvershootPct: 11.4,
      settlingTimeS: 1.48,
      maxEkfDriftM: 2.1,
      maxAltitudeErrorM: 0.78,
      nfzBreaches: 0,
      geofenceBreaches: 0,
      rollP: 5.5,
      rateP: 0.185,
      rateD: 0.012,
      maxTiltDeg: 24,
      battFailV: 13.55,
      optFlow: true,
      fenceEnable: true,
    },
    {
      id: 'rel-v151',
      releaseTag: 'v1.5.1',
      gitSha: 'd92f5b1',
      recordedAt: '2026-11-23T16:05:00.000Z',
      notes: L('Applied a 400 Hz harmonic notch filter and D-term damping optimization.', '400 Hz harmonik çentik filtresi ve D-terimi sönümleme optimizasyonu uygulandı.'),
      scenarioId: 'pid_oscillation_step',
      airframeType: 'quadcopter_x',
      verdict: 'PASS',
      score: 94,
      iterations: 2,
      minBatteryV: 13.96,
      endSocPct: 47.6,
      maxMotorSaturationPct: 72.1,
      rollOvershootPct: 7.3,
      settlingTimeS: 1.12,
      maxEkfDriftM: 1.55,
      maxAltitudeErrorM: 0.52,
      nfzBreaches: 0,
      geofenceBreaches: 0,
      rollP: 4.9,
      rateP: 0.172,
      rateD: 0.0145,
      maxTiltDeg: 22,
      battFailV: 13.6,
      optFlow: true,
      fenceEnable: true,
    },
    {
      id: 'rel-v160-rc1',
      releaseTag: 'v1.6.0-rc1',
      gitSha: 'e34a8c7',
      recordedAt: '2026-11-27T10:30:00.000Z',
      notes: L('Verified the VTOL QuadPlane wing-lift transition and multi-waypoint NFZ avoidance.', 'VTOL QuadPlane kanat taşıma geçişi ve çoklu waypoint NFZ kaçınma doğrulandı.'),
      scenarioId: 'mission_geofence_rtl',
      airframeType: 'vtol_quadplane',
      verdict: 'PASS',
      score: 97,
      iterations: 2,
      minBatteryV: 14.18,
      endSocPct: 53.4,
      maxMotorSaturationPct: 68.5,
      rollOvershootPct: 5.6,
      settlingTimeS: 0.96,
      maxEkfDriftM: 1.18,
      maxAltitudeErrorM: 0.41,
      nfzBreaches: 0,
      geofenceBreaches: 0,
      rollP: 4.7,
      rateP: 0.168,
      rateD: 0.015,
      maxTiltDeg: 22,
      battFailV: 13.65,
      optFlow: true,
      fenceEnable: true,
    },
    {
      id: 'rel-v160',
      releaseTag: 'v1.6.0',
      gitSha: 'f7b29e0',
      recordedAt: '2026-12-01T15:00:00.000Z',
      notes: L('Full closed-loop certification: 0 violations, 100/100 score, 100% MAVLink v2 CRC.', 'Tam kapalı döngü sertifikasyonu: 0 ihlal, 100/100 skor, %100 MAVLink v2 CRC.'),
      scenarioId: 'wind_energy_crisis',
      airframeType: 'quadcopter_x',
      verdict: 'PASS',
      score: 100,
      iterations: 2,
      minBatteryV: 14.32,
      endSocPct: 56.8,
      maxMotorSaturationPct: 64.8,
      rollOvershootPct: 4.1,
      settlingTimeS: 0.84,
      maxEkfDriftM: 0.85,
      maxAltitudeErrorM: 0.31,
      nfzBreaches: 0,
      geofenceBreaches: 0,
      rollP: 4.6,
      rateP: 0.165,
      rateD: 0.0155,
      maxTiltDeg: 21,
      battFailV: 13.7,
      optFlow: true,
      fenceEnable: true,
    },
  ];

  return specs.map((s) => {
    const pid = {
      rollP: s.rollP,
      pitchP: s.rollP,
      rateP: s.rateP,
      rateI: 0.075,
      rateD: s.rateD,
      maxTiltDeg: s.maxTiltDeg,
      batteryFailsafeV: s.battFailV,
      batteryFailsafeAction: s.battFailV >= 13.5 ? 'ECO_RTL' : 'WARN',
      opticalFlowEnabled: s.optFlow,
      geofenceAction: s.fenceEnable ? 'AVOID_AND_CLAMP' : 'NONE',
    };
    const ardupilotParams = buildSeedArdupilotParams(s);
    const px4Params = formatPx4Params({
      pid,
      scenarioId: s.scenarioId,
      airframeType: s.airframeType,
      verdict: s.verdict,
      score: s.score,
      iterations: s.iterations,
    });
    return {
      id: s.id,
      releaseTag: s.releaseTag,
      gitSha: s.gitSha,
      recordedAt: s.recordedAt,
      notes: s.notes,
      source: 'seed',
      scenarioId: s.scenarioId,
      airframeType: s.airframeType,
      airframeLabel: getAirframeLabel(s.airframeType),
      verdict: s.verdict,
      score: s.score,
      iterations: s.iterations,
      minBatteryV: s.minBatteryV,
      endSocPct: s.endSocPct,
      maxMotorSaturationPct: s.maxMotorSaturationPct,
      rollOvershootPct: s.rollOvershootPct,
      settlingTimeS: s.settlingTimeS,
      maxEkfDriftM: s.maxEkfDriftM,
      maxAltitudeErrorM: s.maxAltitudeErrorM,
      nfzBreaches: s.nfzBreaches,
      geofenceBreaches: s.geofenceBreaches,
      crcIntegrityPct: 100,
      ardupilotParams,
      px4Params,
    };
  });
}

function resolveArchivePath(overridePath?: string): string {
  if (!overridePath) {
    return DEFAULT_ARCHIVE_PATH;
  }
  return path.resolve(overridePath);
}

export function loadArchiveStore(archivePath?: string): ArchivedReleaseEntry[] {
  const target = resolveArchivePath(archivePath);
  if (!fs.existsSync(target)) {
    const seeded = buildInitialSeedEntries();
    saveArchiveStore(seeded, target);
    return seeded;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(target, 'utf-8'));
  } catch {
    parsed = undefined;
  }
  if (!Array.isArray(parsed)) {
    quarantineCorruptArchive(target);
    const seeded = buildInitialSeedEntries();
    saveArchiveStore(seeded, target);
    return seeded;
  }
  return parsed.filter(isValidArchiveEntry);
}

export function saveArchiveStore(entries: ArchivedReleaseEntry[], archivePath?: string): void {
  const target = resolveArchivePath(archivePath);
  const dir = path.dirname(target);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const bounded = entries.slice(-MAX_ARCHIVE_ENTRIES);
  const tmpPath = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(bounded, null, 2), 'utf-8');
  renameWithRetry(tmpPath, target);
}

export function evaluateRegressionAlert(orderedEntries: ArchivedReleaseEntry[]): ArchiveRegressionAlert {
  if (orderedEntries.length < 2) {
    return {
      detected: false,
      severity: 'NONE',
      headline: L('Trend analysis needs at least 2 archived versions.', 'Trend analizi için en az 2 arşivlenmiş sürüm gerekiyor.'),
      reasons: [],
    };
  }
  const prev = orderedEntries[orderedEntries.length - 2];
  const latest = orderedEntries[orderedEntries.length - 1];
  const reasons: string[] = [];
  let severity: 'NONE' | 'WARN' | 'CRITICAL' = 'NONE';

  const scoreDrop = prev.score - latest.score;
  if (scoreDrop >= 10 || (prev.verdict === 'PASS' && latest.verdict === 'FAIL')) {
    severity = 'CRITICAL';
    reasons.push(L(`Verification score dropped ${prev.score} → ${latest.score} (-${scoreDrop.toFixed(0)} points).`, `Doğrulama skoru ${prev.score} → ${latest.score} (-${scoreDrop.toFixed(0)} puan) düştü.`));
  } else if (scoreDrop >= 3 || (prev.verdict === 'PASS' && latest.verdict === 'WARN')) {
    severity = 'WARN';
    reasons.push(L(`Verification score regressed ${prev.score} → ${latest.score} (-${scoreDrop.toFixed(0)} points).`, `Doğrulama skoru ${prev.score} → ${latest.score} (-${scoreDrop.toFixed(0)} puan) geriledi.`));
  }

  const overshootJump = latest.rollOvershootPct - prev.rollOvershootPct;
  if (overshootJump >= 4) {
    if (severity === 'NONE') severity = 'WARN';
    reasons.push(L(`Roll overshoot rose by ${overshootJump.toFixed(1)}% (${prev.rollOvershootPct.toFixed(1)}% → ${latest.rollOvershootPct.toFixed(1)}%).`, `Roll aşımı +%${overshootJump.toFixed(1)} arttı (${prev.rollOvershootPct.toFixed(1)}% → ${latest.rollOvershootPct.toFixed(1)}%).`));
  }

  const battDrop = prev.minBatteryV - latest.minBatteryV;
  if (battDrop >= 0.35) {
    if (severity === 'NONE') severity = 'WARN';
    reasons.push(L(`Min battery voltage fell by ${battDrop.toFixed(2)} V (${prev.minBatteryV.toFixed(2)} V → ${latest.minBatteryV.toFixed(2)} V).`, `Min batarya voltajı -${battDrop.toFixed(2)}V düştü (${prev.minBatteryV.toFixed(2)}V → ${latest.minBatteryV.toFixed(2)}V).`));
  }

  const ekfJump = latest.maxEkfDriftM - prev.maxEkfDriftM;
  if (ekfJump >= 1.2) {
    if (severity === 'NONE') severity = 'WARN';
    reasons.push(L(`EKF drift rose by ${ekfJump.toFixed(2)} m.`, `EKF sapması +${ekfJump.toFixed(2)}m arttı.`));
  }

  if (latest.nfzBreaches > prev.nfzBreaches || latest.geofenceBreaches > prev.geofenceBreaches) {
    severity = 'CRITICAL';
    reasons.push(L(`An airspace/NFZ violation reappeared (${latest.nfzBreaches + latest.geofenceBreaches} violations).`, `Hava sahası/NFZ ihlali yeniden ortaya çıktı (${latest.nfzBreaches + latest.geofenceBreaches} ihlal).`));
  }

  if (reasons.length === 0) {
    return {
      detected: false,
      severity: 'NONE',
      headline: L(`${latest.releaseTag} is stable or better compared with the previous version (${prev.releaseTag}).`, `${latest.releaseTag}, bir önceki sürüm (${prev.releaseTag}) ile karşılaştırıldığında stabil veya daha iyi.`),
      reasons: [],
      comparedFromTag: prev.releaseTag,
      comparedToTag: latest.releaseTag,
    };
  }

  return {
    detected: true,
    severity,
    headline: L(`Regression detected: ${prev.releaseTag} → ${latest.releaseTag}`, `Regresyon tespit edildi: ${prev.releaseTag} → ${latest.releaseTag}`),
    reasons,
    comparedFromTag: prev.releaseTag,
    comparedToTag: latest.releaseTag,
  };
}

export function recordReleaseSnapshot(
  input: RecordReleaseSnapshotInput,
  archivePath?: string
): { entry: ArchivedReleaseEntry; archive: ArchiveQueryResult } {
  const existing = loadArchiveStore(archivePath);
  const airframeType = normalizeAirframeType(input.airframeType);
  const scenarioId = sanitizeTag(input.scenarioId, 'wind_energy_crisis').replace(/\s+/g, '_');
  const score = Math.round(clampFinite(input.score, 96, 0, 100));
  const verdict = normalizeVerdict(input.verdict, score);
  const nextMinor = existing.length + 1;
  const releaseTag = sanitizeTag(input.releaseTag, `v1.6.${nextMinor}`);
  const gitSha = sanitizeGitSha(input.gitSha);
  const notes = sanitizeNotes(input.notes) || L(`${scenarioId} (${getAirframeLabel(airframeType)}) verification record.`, `${scenarioId} (${getAirframeLabel(airframeType)}) doğrulama kaydı.`);

  let ardupilotParams = sanitizeParamBlob(input.ardupilotParams);
  let px4Params = sanitizeParamBlob(input.px4Params);

  const pid = input.pid && typeof input.pid === 'object' ? input.pid : {};
  if (!ardupilotParams) {
    ardupilotParams = buildSeedArdupilotParams({
      releaseTag,
      airframeType,
      rollP: clampFinite(pid.rollP, 4.8, 1, 15),
      rateP: clampFinite(pid.rateP, 0.17, 0.02, 1),
      rateD: clampFinite(pid.rateD, 0.014, 0, 0.2),
      maxTiltDeg: clampFinite(pid.maxTiltDeg, 22, 10, 55),
      battFailV: clampFinite(pid.batteryFailsafeV, 13.6, 11.5, 16.5),
      optFlow: Boolean(pid.opticalFlowEnabled ?? true),
      fenceEnable: String(pid.geofenceAction ?? 'AVOID_AND_CLAMP') !== 'NONE',
    });
  }
  if (!px4Params) {
    px4Params = formatPx4Params({
      pid,
      scenarioId,
      airframeType,
      verdict,
      score,
      iterations: Math.round(clampFinite(input.iterations, 2, 1, 10)),
    });
  }

  const entry: ArchivedReleaseEntry = {
    id: `rel-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    releaseTag,
    gitSha,
    recordedAt: new Date().toISOString(),
    notes,
    source: input.source && ALLOWED_SOURCES.has(input.source) ? input.source : 'manual',
    scenarioId,
    airframeType,
    airframeLabel: getAirframeLabel(airframeType),
    verdict,
    score,
    iterations: Math.round(clampFinite(input.iterations, 2, 1, 10)),
    minBatteryV: Number(clampFinite(input.minBatteryV, 14.1, 10, 26).toFixed(2)),
    endSocPct: Number(clampFinite(input.endSocPct, 52.0, 0, 100).toFixed(1)),
    maxMotorSaturationPct: Number(clampFinite(input.maxMotorSaturationPct, 68.0, 0, 100).toFixed(1)),
    rollOvershootPct: Number(clampFinite(input.rollOvershootPct, 5.2, 0, 300).toFixed(1)),
    settlingTimeS: Number(clampFinite(input.settlingTimeS, 0.95, 0.05, 30).toFixed(2)),
    maxEkfDriftM: Number(clampFinite(input.maxEkfDriftM, 1.1, 0, 100).toFixed(2)),
    maxAltitudeErrorM: Number(clampFinite(input.maxAltitudeErrorM, 0.38, 0, 50).toFixed(2)),
    nfzBreaches: Math.round(clampFinite(input.nfzBreaches, 0, 0, 100)),
    geofenceBreaches: Math.round(clampFinite(input.geofenceBreaches, 0, 0, 100)),
    crcIntegrityPct: Number(clampFinite(input.crcIntegrityPct, 100, 0, 100).toFixed(1)),
    ardupilotParams,
    px4Params,
  };

  const nextEntries = [...existing, entry].slice(-MAX_ARCHIVE_ENTRIES);
  saveArchiveStore(nextEntries, archivePath);
  const archive = queryRegressionArchive({}, archivePath);
  return { entry, archive };
}

export function queryRegressionArchive(
  filter: ArchiveQueryFilter = {},
  archivePath?: string
): ArchiveQueryResult {
  const target = resolveArchivePath(archivePath);
  const all = loadArchiveStore(target);

  const scenarioFilter = typeof filter.scenarioId === 'string' && filter.scenarioId !== 'all' ? filter.scenarioId.trim() : '';
  const airframeFilter = typeof filter.airframeType === 'string' && filter.airframeType !== 'all' ? filter.airframeType.trim() : '';
  const verdictFilter = typeof filter.verdict === 'string' && filter.verdict !== 'all' ? filter.verdict.trim().toUpperCase() : '';
  const limit = Math.max(1, Math.min(MAX_ARCHIVE_ENTRIES, Math.round(Number(filter.limit ?? MAX_ARCHIVE_ENTRIES) || MAX_ARCHIVE_ENTRIES)));

  let filtered = all.filter((item) => {
    if (scenarioFilter && item.scenarioId !== scenarioFilter) return false;
    if (airframeFilter && item.airframeType !== airframeFilter) return false;
    if (verdictFilter && item.verdict !== verdictFilter) return false;
    return true;
  });

  // Sort chronologically ascending for trend curves
  filtered = [...filtered].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
  if (filtered.length > limit) {
    filtered = filtered.slice(-limit);
  }

  const passCount = filtered.filter((e) => e.verdict === 'PASS').length;
  const passRatePct = filtered.length > 0 ? Number(((passCount / filtered.length) * 100).toFixed(1)) : 0;
  const avgScore =
    filtered.length > 0
      ? Number((filtered.reduce((acc, e) => acc + e.score, 0) / filtered.length).toFixed(1))
      : 0;
  const latestScore = filtered.length > 0 ? filtered[filtered.length - 1].score : null;
  const scoreTrendDelta =
    filtered.length >= 2 ? Number((filtered[filtered.length - 1].score - filtered[0].score).toFixed(1)) : 0;

  const series: ArchiveTrendPoint[] = filtered.map((e) => ({
    id: e.id,
    releaseTag: e.releaseTag,
    recordedAt: e.recordedAt,
    scenarioId: e.scenarioId,
    airframeType: e.airframeType,
    verdict: e.verdict,
    score: e.score,
    rollOvershootPct: e.rollOvershootPct,
    minBatteryV: e.minBatteryV,
    maxMotorSaturationPct: e.maxMotorSaturationPct,
    maxEkfDriftM: e.maxEkfDriftM,
  }));

  return {
    engine: 'AeroVerify Persistent Regression Archive v1.0 (Disk JSON Store)',
    storagePath: path.basename(target),
    totalInStore: all.length,
    filteredCount: filtered.length,
    passRatePct,
    avgScore,
    latestScore,
    scoreTrendDelta,
    regressionAlert: evaluateRegressionAlert(filtered),
    series,
    // Return newest-first for ledger display while `series` stays chronological
    entries: [...filtered].reverse(),
  };
}

function toFlightVersionSummary(entry: ArchivedReleaseEntry): FlightVersionSummary {
  return {
    label: `${entry.releaseTag} (${entry.gitSha})`,
    scenarioId: entry.scenarioId,
    airframeType: entry.airframeType,
    airframeLabel: entry.airframeLabel,
    verdict: entry.verdict,
    score: entry.score,
    iterations: entry.iterations,
    minBatteryV: entry.minBatteryV,
    endSocPct: entry.endSocPct,
    maxMotorSaturationPct: entry.maxMotorSaturationPct,
    rollOvershootPct: entry.rollOvershootPct,
    settlingTimeS: entry.settlingTimeS,
    maxEkfDriftM: entry.maxEkfDriftM,
    maxAltitudeErrorM: entry.maxAltitudeErrorM,
    nfzBreaches: entry.nfzBreaches,
    geofenceBreaches: entry.geofenceBreaches,
    crcIntegrityPct: entry.crcIntegrityPct,
    ardupilotParams: entry.ardupilotParams,
    px4Params: entry.px4Params,
  };
}

export function diffArchivedReleases(
  entryAId: string,
  entryBId: string,
  archivePath?: string
): ArchivedReleaseDiffReport {
  const entries = loadArchiveStore(archivePath);
  const a = entries.find((e) => e.id === entryAId || e.releaseTag === entryAId);
  const b = entries.find((e) => e.id === entryBId || e.releaseTag === entryBId);

  if (!a) {
    throw new Error(L(`Version A not found in the archive: ${entryAId}`, `Arşivde Sürüm A bulunamadı: ${entryAId}`));
  }
  if (!b) {
    throw new Error(L(`Version B not found in the archive: ${entryBId}`, `Arşivde Sürüm B bulunamadı: ${entryBId}`));
  }

  const baseDiff = compareFlightVersionSummaries(toFlightVersionSummary(a), toFlightVersionSummary(b));
  return {
    ...baseDiff,
    engine: 'AeroVerify Historical Release Diff Engine v1.0',
    entryAId: a.id,
    entryBId: b.id,
    releaseTagA: a.releaseTag,
    releaseTagB: b.releaseTag,
    recordedAtA: a.recordedAt,
    recordedAtB: b.recordedAt,
  };
}

export function deleteArchivedRelease(
  id: string,
  archivePath?: string
): { deleted: boolean; deletedId: string; archive: ArchiveQueryResult } {
  const cleanId = String(id ?? '').trim();
  if (!cleanId) {
    throw new Error(L('The version id to delete cannot be empty.', 'Silinecek sürüm kimliği boş olamaz.'));
  }
  const existing = loadArchiveStore(archivePath);
  const target = existing.find((e) => e.id === cleanId);
  if (target?.source === 'seed') {
    throw new Error(L('Reference (seed) versions cannot be deleted; only user/CI records can.', 'Referans (seed) sürüm kayıtları silinemez; yalnızca kullanıcı/CI kayıtları silinebilir.'));
  }
  const next = existing.filter((e) => e.id !== cleanId);
  if (next.length === existing.length) {
    return { deleted: false, deletedId: cleanId, archive: queryRegressionArchive({}, archivePath) };
  }
  saveArchiveStore(next, archivePath);
  return { deleted: true, deletedId: cleanId, archive: queryRegressionArchive({}, archivePath) };
}
