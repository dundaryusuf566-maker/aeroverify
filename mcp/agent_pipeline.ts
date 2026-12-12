import {
  AIRFRAME_PROFILES,
  normalizeAirframeType,
  type AirframeType,
  type CiGateRequestOptions,
  type CiVerificationGateReport,
} from './ci_gate.ts';
import {
  analyzeFlightLogBinary,
  buildSampleArdupilotBin,
  buildSamplePx4Ulog,
  type FlightLogAnalysisReport,
  type TelemetryExportSample,
} from './flight_log_analyzer.ts';
import { L } from './i18n.ts';

export type PipelinePresetId =
  | 'full_release_chain'
  | 'log_to_release_chain'
  | 'rapid_tune_chain';

export type PipelineStepKind =
  | 'analyze_log'
  | 'closed_loop_verify'
  | 'monte_carlo_stress'
  | 'gnc_council'
  | 'ci_release_gate';

export interface AutonomousPipelineRequest {
  preset?: PipelinePresetId | string;
  steps?: PipelineStepKind[] | string[];
  airframeType?: AirframeType | string;
  scenarioId?: string;
  logFormat?: 'bin' | 'ulg';
  logBase64?: string;
  logFilename?: string;
  monteCarloRuns?: number;
  ciAirframes?: Array<AirframeType | string>;
  minPassScore?: number;
  maxIterations?: number;
}

export interface PipelineStepResult {
  stepIndex: number;
  kind: PipelineStepKind;
  title: string;
  toolName: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  durationMs: number;
  inputSummary: string;
  outputSummary: string;
  handoffNote: string;
  metrics: Record<string, string | number | boolean>;
}

export interface AutonomousPipelineReport {
  engine: 'aeroverify-autonomous-pipeline-v1';
  preset: PipelinePresetId;
  executedAt: string;
  airframeType: AirframeType;
  airframeLabel: string;
  initialScenarioId: string;
  resolvedScenarioId: string;
  overallStatus: 'PASS' | 'WARN' | 'FAIL';
  releaseSignoff: 'RELEASE_READY' | 'CONDITIONAL' | 'BLOCKED';
  totalSteps: number;
  passedSteps: number;
  totalDurationMs: number;
  steps: PipelineStepResult[];
  artifacts: {
    hasLogAnalysis: boolean;
    hasVerifiedReport: boolean;
    hasMonteCarlo: boolean;
    hasCiGate: boolean;
    ardupilotParams: string;
    junitXml?: string;
    githubActionsYaml?: string;
    certificateMarkdown: string;
  };
  verifiedReport?: Record<string, unknown>;
}

export interface PipelineDependencies {
  runSingleSitlMission: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  runClosedLoopVerify: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  runMonteCarloStress: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  verifyEngineeringClaims: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  runCiGate: (opts: CiGateRequestOptions) => Promise<CiVerificationGateReport>;
}

const VALID_SCENARIOS = new Set([
  'pid_oscillation_step',
  'wind_energy_crisis',
  'gps_denied_urban',
  'actuator_sensor_fault',
  'mission_geofence_rtl',
  'nominal_hover',
]);

const VALID_STEPS = new Set<PipelineStepKind>([
  'analyze_log',
  'closed_loop_verify',
  'monte_carlo_stress',
  'gnc_council',
  'ci_release_gate',
]);

const PRESET_STEP_MAP: Record<PipelinePresetId, PipelineStepKind[]> = {
  full_release_chain: [
    'closed_loop_verify',
    'monte_carlo_stress',
    'gnc_council',
    'ci_release_gate',
  ],
  log_to_release_chain: [
    'analyze_log',
    'closed_loop_verify',
    'monte_carlo_stress',
    'gnc_council',
    'ci_release_gate',
  ],
  rapid_tune_chain: [
    'closed_loop_verify',
    'monte_carlo_stress',
    'gnc_council',
  ],
};

export interface SanitizedPipelineConfig {
  preset: PipelinePresetId;
  steps: PipelineStepKind[];
  airframeType: AirframeType;
  scenarioId: string;
  logFormat: 'bin' | 'ulg';
  logBase64?: string;
  logFilename?: string;
  monteCarloRuns: number;
  ciAirframes: AirframeType[];
  minPassScore: number;
  maxIterations: number;
}

export function sanitizePipelineRequest(
  raw: AutonomousPipelineRequest = {}
): SanitizedPipelineConfig {
  const presetRaw = String(raw.preset ?? 'full_release_chain').trim().toLowerCase();
  const preset: PipelinePresetId =
    presetRaw === 'log_to_release_chain' || presetRaw === 'rapid_tune_chain'
      ? presetRaw
      : 'full_release_chain';

  let steps: PipelineStepKind[];
  if (Array.isArray(raw.steps) && raw.steps.length > 0) {
    const dedup: PipelineStepKind[] = [];
    for (const s of raw.steps) {
      const k = String(s).trim() as PipelineStepKind;
      if (VALID_STEPS.has(k) && !dedup.includes(k)) {
        dedup.push(k);
      }
      if (dedup.length >= 5) break;
    }
    steps = dedup.length > 0 ? dedup : [...PRESET_STEP_MAP[preset]];
  } else {
    steps = [...PRESET_STEP_MAP[preset]];
  }

  const airframeType = normalizeAirframeType(raw.airframeType);
  const rawSid = String(raw.scenarioId ?? 'wind_energy_crisis').trim();
  const scenarioId = VALID_SCENARIOS.has(rawSid) ? rawSid : 'wind_energy_crisis';
  const logFormat: 'bin' | 'ulg' = raw.logFormat === 'ulg' ? 'ulg' : 'bin';
  const monteCarloRuns = Math.max(6, Math.min(20, Math.round(Number(raw.monteCarloRuns ?? 10) || 10)));
  const minPassScore = Math.max(50, Math.min(100, Math.round(Number(raw.minPassScore ?? 85) || 85)));
  const maxIterations = Math.max(1, Math.min(6, Math.round(Number(raw.maxIterations ?? 5) || 5)));

  let ciAirframes: AirframeType[];
  if (Array.isArray(raw.ciAirframes) && raw.ciAirframes.length > 0) {
    const unique: AirframeType[] = [];
    for (const af of raw.ciAirframes) {
      const norm = normalizeAirframeType(af);
      if (!unique.includes(norm)) unique.push(norm);
      if (unique.length >= 4) break;
    }
    ciAirframes = unique.length > 0 ? unique : [airframeType];
  } else {
    // Include active airframe + reference Quad X4 for multi-airframe CI gate check
    ciAirframes = airframeType === 'quadcopter_x'
      ? ['quadcopter_x', 'vtol_quadplane']
      : [airframeType, 'quadcopter_x'];
  }

  const logBase64 =
    typeof raw.logBase64 === 'string' && raw.logBase64.trim().length > 0
      ? raw.logBase64.trim()
      : undefined;
  const logFilename =
    typeof raw.logFilename === 'string' && raw.logFilename.trim().length > 0
      ? raw.logFilename.trim().slice(0, 120)
      : undefined;

  return {
    preset,
    steps,
    airframeType,
    scenarioId,
    logFormat,
    logBase64,
    logFilename,
    monteCarloRuns,
    ciAirframes,
    minPassScore,
    maxIterations,
  };
}

export function buildPipelineCertificateMarkdown(
  report: Omit<AutonomousPipelineReport, 'artifacts'> & {
    ardupilotParams: string;
    ciGate?: CiVerificationGateReport;
  }
): string {
  const lines: string[] = [
    L('# AeroVerify autonomous multi-step verification certificate', '# AeroVerify Otonom Çok Adımlı Doğrulama Sertifikası'),
    '',
    L(`- **Date:** ${report.executedAt}`, `- **Tarih:** ${report.executedAt}`),
    L(`- **Chain template:** \`${report.preset}\``, `- **Zincir Şablonu:** \`${report.preset}\``),
    L(`- **Airframe:** ${report.airframeLabel} (\`${report.airframeType}\`)`, `- **Hava Aracı Gövdesi:** ${report.airframeLabel} (\`${report.airframeType}\`)`),
    L(`- **Resolved scenario:** \`${report.resolvedScenarioId}\` (start: \`${report.initialScenarioId}\`)`, `- **Çözümlenen Senaryo:** \`${report.resolvedScenarioId}\` (Başlangıç: \`${report.initialScenarioId}\`)`),
    L(`- **Final verdict:** **${report.overallStatus} · ${report.releaseSignoff}** (${report.passedSteps}/${report.totalSteps} steps passed · ${report.totalDurationMs} ms)`, `- **Nihai Karar:** **${report.overallStatus} · ${report.releaseSignoff}** (${report.passedSteps}/${report.totalSteps} adım geçti · ${report.totalDurationMs} ms)`),
    '',
    L('## MCP tool chain that ran', '## Yürütülen MCP Araç Zinciri'),
    '',
    L('| # | Step | MCP tool | Status | Time | Summary | Hand-off to next step |', '| # | Adım | MCP Aracı | Durum | Süre | Özet | Sonraki Adıma Aktarım |'),
    '| :-: | :--- | :--- | :-: | :-: | :--- | :--- |',
    ...report.steps.map(
      (s) =>
        `| ${s.stepIndex} | ${s.title} | \`${s.toolName}\` | **${s.status}** | ${s.durationMs} ms | ${s.outputSummary} | ${s.handoffNote} |`
    ),
    '',
  ];

  if (report.ciGate) {
    lines.push(
      L('## CI/CD release gate summary', '## CI/CD Sürüm Kapısı Özeti'),
      '',
      L(`- **Gate status:** ${report.ciGate.gateStatus} (exit code \`${report.ciGate.exitCode}\`)`, `- **Kapı Durumu:** ${report.ciGate.gateStatus} (Exit Code \`${report.ciGate.exitCode}\`)`),
      L(`- **Matrix:** ${report.ciGate.summary.passedCells}/${report.ciGate.summary.totalCells} cells passed · avg. ${report.ciGate.summary.avgScore}/100 · MAVLink CRC ${report.ciGate.summary.crcIntegrityPct.toFixed(1)}%`, `- **Matris:** ${report.ciGate.summary.passedCells}/${report.ciGate.summary.totalCells} hücre geçti · Ort. ${report.ciGate.summary.avgScore}/100 · MAVLink CRC %${report.ciGate.summary.crcIntegrityPct.toFixed(1)}`),
      ''
    );
  }

  if (report.ardupilotParams.trim()) {
    lines.push(
      L('## Verified ArduPilot parameters (`.param`)', '## Doğrulanmış ArduPilot Parametreleri (`.param`)'),
      '',
      '```text',
      report.ardupilotParams.trim(),
      '```',
      ''
    );
  }

  return lines.join('\n');
}

export async function runAutonomousPipeline(
  rawRequest: AutonomousPipelineRequest,
  deps: PipelineDependencies
): Promise<AutonomousPipelineReport> {
  const cfg = sanitizePipelineRequest(rawRequest);
  const startedAt = Date.now();
  const afMeta =
    AIRFRAME_PROFILES.find((a) => a.id === cfg.airframeType) ?? AIRFRAME_PROFILES[0];

  const steps: PipelineStepResult[] = [];
  let activeScenarioId = cfg.scenarioId;
  let verifiedPid: Record<string, unknown> | undefined;
  let ardupilotParams = '';
  let logAnalysis: FlightLogAnalysisReport | undefined;
  let verifiedReport: Record<string, unknown> | undefined;
  let ciGateReport: CiVerificationGateReport | undefined;
  let hasMonteCarlo = false;

  for (let i = 0; i < cfg.steps.length; i++) {
    const stepKind = cfg.steps[i];
    const stepIndex = i + 1;
    const t0 = Date.now();

    if (stepKind === 'analyze_log') {
      let rawBuf: Buffer;
      let fname: string;
      if (cfg.logBase64) {
        rawBuf = Buffer.from(cfg.logBase64, 'base64');
        if (rawBuf.length > 4 * 1024 * 1024) {
          throw new Error(L('The flight log is larger than the 4 MB safety limit.', 'Uçuş kaydı 4 MB güvenlik sınırını aşıyor.'));
        }
        fname = cfg.logFilename ?? `uploaded.${cfg.logFormat}`;
      } else {
        const baselineMission = await deps.runSingleSitlMission({
          scenarioId: activeScenarioId,
          airframeType: cfg.airframeType,
        });
        const telemetry = Array.isArray(baselineMission.telemetry)
          ? (baselineMission.telemetry as TelemetryExportSample[])
          : [];
        const events = Array.isArray(baselineMission.events)
          ? (baselineMission.events as Array<{ message?: string; code?: string }>)
          : [];
        if (cfg.logFormat === 'ulg') {
          rawBuf = buildSamplePx4Ulog(telemetry, events, `PX4-${cfg.airframeType}`);
          fname = `aeroverify_${activeScenarioId}_${cfg.airframeType}.ulg`;
        } else {
          rawBuf = buildSampleArdupilotBin(telemetry, events, `ArduPilot V4.5 ${cfg.airframeType}`);
          fname = `aeroverify_${activeScenarioId}_${cfg.airframeType}.bin`;
        }
      }

      logAnalysis = analyzeFlightLogBinary(rawBuf, fname);
      const recommended = logAnalysis.recommendedScenarioId;
      if (recommended && VALID_SCENARIOS.has(recommended)) {
        activeScenarioId = recommended;
      }

      const criticalCount = logAnalysis.criticalMessages.length;
      const anomalyCount = logAnalysis.detectedAnomalies.length;
      steps.push({
        stepIndex,
        kind: 'analyze_log',
        title: L('Binary flight-log diagnosis', 'İkili Uçuş Kaydı Teşhisi'),
        toolName: 'analyze_flight_log_binary',
        status: logAnalysis.totalRecords > 0 ? 'PASS' : 'FAIL',
        durationMs: Date.now() - t0,
        inputSummary: L(`${fname} (${rawBuf.length} bytes, ${cfg.logFormat.toUpperCase()})`, `${fname} (${rawBuf.length} bayt, ${cfg.logFormat.toUpperCase()})`),
        outputSummary: L(`${logAnalysis.format} parsed · ${logAnalysis.totalRecords} records · ${anomalyCount} anomalies (${criticalCount} critical)`, `${logAnalysis.format} ayrıştırıldı · ${logAnalysis.totalRecords} kayıt · ${anomalyCount} anomali (${criticalCount} kritik)`),
        handoffNote: L(`Diagnosed scenario (${activeScenarioId}) handed to the closed-loop SITL step`, `Teşhis edilen senaryo (${activeScenarioId}) kapalı döngü SITL adımına aktarıldı`),
        metrics: {
          format: logAnalysis.format,
          totalRecords: logAnalysis.totalRecords,
          anomalies: anomalyCount,
          recommendedScenarioId: activeScenarioId,
          minBatteryV: logAnalysis.telemetrySummary.minBatteryV ?? 0,
        },
      });
      continue;
    }

    if (stepKind === 'closed_loop_verify') {
      const rep = await deps.runClosedLoopVerify({
        scenarioId: activeScenarioId,
        airframeType: cfg.airframeType,
        maxIterations: cfg.maxIterations,
        scenario: {
          scenarioId: activeScenarioId,
          airframeType: cfg.airframeType,
        },
      });
      verifiedReport = rep;
      const bestRun = (rep.bestRun ?? {}) as Record<string, unknown>;
      const metrics = (bestRun.metrics ?? {}) as Record<string, unknown>;
      const mavAudit = (rep.mavlinkAudit ?? {}) as Record<string, unknown>;
      const finalVerdict = String(rep.finalVerdict ?? 'FAIL');
      const finalScore = Number(rep.finalScore ?? 0);
      const initialVerdict = String(rep.initialVerdict ?? 'FAIL');
      const initialScore = Number(rep.initialScore ?? 0);
      const totalIterations = Number(rep.totalIterations ?? 1);
      const crcPct = Number(mavAudit.integrityPct ?? 100);

      if (bestRun.pid && typeof bestRun.pid === 'object') {
        verifiedPid = bestRun.pid as Record<string, unknown>;
      }
      if (typeof rep.ardupilotParams === 'string') {
        ardupilotParams = rep.ardupilotParams;
      }

      const status: 'PASS' | 'WARN' | 'FAIL' =
        finalVerdict === 'PASS' && finalScore >= cfg.minPassScore
          ? 'PASS'
          : finalScore >= 70
            ? 'WARN'
            : 'FAIL';

      steps.push({
        stepIndex,
        kind: 'closed_loop_verify',
        title: L('Closed-loop SITL verification', 'Kapalı Döngü SITL Doğrulaması'),
        toolName: 'run_closed_loop_verify',
        status,
        durationMs: Date.now() - t0,
        inputSummary: L(`${afMeta.shortLabel} · ${activeScenarioId} (max ${cfg.maxIterations} iter)`, `${afMeta.shortLabel} · ${activeScenarioId} (maks ${cfg.maxIterations} iter)`),
        outputSummary: L(`${initialVerdict}(${initialScore}) → ${finalVerdict}(${finalScore}/100) · ${totalIterations} iter · min ${Number(metrics.minBatteryV ?? 0).toFixed(2)} V · CRC ${crcPct.toFixed(0)}%`, `${initialVerdict}(${initialScore}) → ${finalVerdict}(${finalScore}/100) · ${totalIterations} iter · Min ${Number(metrics.minBatteryV ?? 0).toFixed(2)}V · CRC %${crcPct.toFixed(0)}`),
        handoffNote: L('Verified PID/failsafe gains handed to the Monte Carlo stress envelope', 'Doğrulanmış PID/failsafe kazançları Monte Carlo stres zarfına aktarıldı'),
        metrics: {
          initialScore,
          finalScore,
          finalVerdict,
          iterations: totalIterations,
          minBatteryV: Number(metrics.minBatteryV ?? 0),
          crcIntegrityPct: crcPct,
        },
      });
      continue;
    }

    if (stepKind === 'monte_carlo_stress') {
      const mc = await deps.runMonteCarloStress({
        scenarioId: activeScenarioId,
        airframeType: cfg.airframeType,
        runs: cfg.monteCarloRuns,
        ...(verifiedPid ? { pid: verifiedPid } : {}),
      });
      hasMonteCarlo = true;
      const passRatePct = Number(mc.passRatePct ?? 0);
      const passedRuns = Number(mc.passedRuns ?? 0);
      const totalRuns = Number(mc.totalRuns ?? cfg.monteCarloRuns);
      const env = (mc.envelope ?? {}) as Record<string, number>;
      const p05Batt = Number(env.p05MinBatteryV ?? 0);
      const p95Sat = Number(env.p95MotorSatPct ?? 0);
      const p95Ekf = Number(env.p95EkfDriftM ?? 0);

      const status: 'PASS' | 'WARN' | 'FAIL' =
        passRatePct >= 80 && p05Batt >= 12.6
          ? 'PASS'
          : passRatePct >= 60
            ? 'WARN'
            : 'FAIL';

      steps.push({
        stepIndex,
        kind: 'monte_carlo_stress',
        title: L('Monte Carlo P05/P95 stress envelope', 'Monte Carlo P05/P95 Stres Zarfı'),
        toolName: 'run_monte_carlo_stress',
        status,
        durationMs: Date.now() - t0,
        inputSummary: L(`${totalRuns} parallel C++20 runs (${verifiedPid ? L('with the verified PID', 'doğrulanmış PID ile') : L('default PID', 'varsayılan PID')})`, `${totalRuns} paralel C++20 koşusu (${verifiedPid ? L('with the verified PID', 'doğrulanmış PID ile') : L('default PID', 'varsayılan PID')})`),
        outputSummary: L(`${passRatePct.toFixed(1)}% pass (${passedRuns}/${totalRuns}) · P05 ${p05Batt.toFixed(2)} V · P95 sat. ${p95Sat.toFixed(1)}% · P95 EKF ${p95Ekf.toFixed(2)} m`, `%${passRatePct.toFixed(1)} geçiş (${passedRuns}/${totalRuns}) · P05 ${p05Batt.toFixed(2)}V · P95 Sat %${p95Sat.toFixed(1)} · P95 EKF ${p95Ekf.toFixed(2)}m`),
        handoffNote: L('Statistical safety envelope reported to the GNC council and the CI/CD gate', 'İstatistiksel güvenlik zarfı GNC Konseyi ve CI/CD kapısına raporlandı'),
        metrics: {
          totalRuns,
          passedRuns,
          passRatePct,
          p05MinBatteryV: p05Batt,
          p95MotorSatPct: p95Sat,
          p95EkfDriftM: p95Ekf,
        },
      });
      continue;
    }

    if (stepKind === 'gnc_council') {
      const councilRes = await deps.verifyEngineeringClaims({
        scenarioId: activeScenarioId,
        airframeType: cfg.airframeType,
        maxIterations: cfg.maxIterations,
      });
      const signoff = String(councilRes.overallSignoff ?? 'NO_GO');
      const finalScore = Number(councilRes.finalScore ?? 0);
      const claims = Array.isArray(councilRes.claims)
        ? (councilRes.claims as Array<{ id: string; status: string }>)
        : [];
      const verifiedClaims = claims.filter((c) => c.status === 'VERIFIED').length;

      const status: 'PASS' | 'WARN' | 'FAIL' =
        signoff === 'GO' ? 'PASS' : signoff === 'CONDITIONAL_GO' ? 'WARN' : 'FAIL';

      steps.push({
        stepIndex,
        kind: 'gnc_council',
        title: L('3-expert GNC council & evidence check', '3-Uzmanlı GNC Konseyi & Kanıt Denetimi'),
        toolName: 'verify_engineering_claims',
        status,
        durationMs: Date.now() - t0,
        inputSummary: L(`${afMeta.shortLabel} · ${activeScenarioId} · 5 physical evidence rules`, `${afMeta.shortLabel} · ${activeScenarioId} · 5 fiziksel kanıt kuralı`),
        outputSummary: L(`Council sign-off: ${signoff} · ${verifiedClaims}/${claims.length} physical claims proven · score ${finalScore}/100`, `Konsey Onayı: ${signoff} · ${verifiedClaims}/${claims.length} fiziksel kanıt doğrulandı · Skor ${finalScore}/100`),
        handoffNote: L('Council evidence added to the final CI/CD release-gate certificate', 'Konsey kanıtları son CI/CD sürüm kapısı sertifikasına eklendi'),
        metrics: {
          overallSignoff: signoff,
          verifiedClaims,
          totalClaims: claims.length,
          finalScore,
        },
      });
      continue;
    }

    if (stepKind === 'ci_release_gate') {
      ciGateReport = await deps.runCiGate({
        airframes: cfg.ciAirframes,
        scenarios: [activeScenarioId],
        minPassScore: cfg.minPassScore,
        minPassRatePct: 100,
        requireZeroCrcErrors: true,
        requireZeroGeofenceBreaches: true,
        includeMonteCarlo: false,
      });

      const status: 'PASS' | 'WARN' | 'FAIL' =
        ciGateReport.gateStatus === 'PASS' ? 'PASS' : 'FAIL';

      steps.push({
        stepIndex,
        kind: 'ci_release_gate',
        title: L('Automatic CI/CD release gate', 'Otomatik CI/CD Sürüm Kapısı'),
        toolName: 'run_ci_verification_gate',
        status,
        durationMs: Date.now() - t0,
        inputSummary: L(`${cfg.ciAirframes.length} airframes × ${activeScenarioId} (min ${cfg.minPassScore}/100)`, `${cfg.ciAirframes.length} gövde × ${activeScenarioId} (min ${cfg.minPassScore}/100)`),
        outputSummary: L(`${ciGateReport.gateStatus} (exit code ${ciGateReport.exitCode}) · ${ciGateReport.summary.passedCells}/${ciGateReport.summary.totalCells} cells passed · JUnit XML + GitHub YAML ready`, `${ciGateReport.gateStatus} (Exit Code ${ciGateReport.exitCode}) · ${ciGateReport.summary.passedCells}/${ciGateReport.summary.totalCells} hücre geçti · JUnit XML + GitHub YAML hazır`),
        handoffNote: L('Final airworthiness certificate (.md) generated', 'Nihai uçuşa elverişlilik sertifikası (.md) üretildi'),
        metrics: {
          gateStatus: ciGateReport.gateStatus,
          exitCode: ciGateReport.exitCode,
          passedCells: ciGateReport.summary.passedCells,
          totalCells: ciGateReport.summary.totalCells,
          avgScore: ciGateReport.summary.avgScore,
        },
      });
    }
  }

  const totalDurationMs = Date.now() - startedAt;
  const passedSteps = steps.filter((s) => s.status === 'PASS').length;
  const anyFail = steps.some((s) => s.status === 'FAIL');
  const anyWarn = steps.some((s) => s.status === 'WARN');

  const overallStatus: 'PASS' | 'WARN' | 'FAIL' = anyFail
    ? 'FAIL'
    : anyWarn
      ? 'WARN'
      : 'PASS';
  const releaseSignoff: 'RELEASE_READY' | 'CONDITIONAL' | 'BLOCKED' = anyFail
    ? 'BLOCKED'
    : anyWarn
      ? 'CONDITIONAL'
      : 'RELEASE_READY';

  const executedAt = new Date().toISOString();
  const baseSummary = {
    engine: 'aeroverify-autonomous-pipeline-v1' as const,
    preset: cfg.preset,
    executedAt,
    airframeType: cfg.airframeType,
    airframeLabel: afMeta.label,
    initialScenarioId: cfg.scenarioId,
    resolvedScenarioId: activeScenarioId,
    overallStatus,
    releaseSignoff,
    totalSteps: steps.length,
    passedSteps,
    totalDurationMs,
    steps,
  };

  const certificateMarkdown = buildPipelineCertificateMarkdown({
    ...baseSummary,
    ardupilotParams,
    ciGate: ciGateReport,
  });

  return {
    ...baseSummary,
    artifacts: {
      hasLogAnalysis: Boolean(logAnalysis),
      hasVerifiedReport: Boolean(verifiedReport),
      hasMonteCarlo,
      hasCiGate: Boolean(ciGateReport),
      ardupilotParams,
      junitXml: ciGateReport?.junitXml,
      githubActionsYaml: ciGateReport?.githubActionsYaml,
      certificateMarkdown,
    },
    verifiedReport,
  };
}
