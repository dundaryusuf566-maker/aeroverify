import React, { useMemo, useState } from 'react';
import {
  Archive,
  BarChart3,
  Bookmark,
  BookmarkPlus,
  Bot,
  CheckCircle2,
  ChevronDown,
  Download,
  GitBranch,
  Mountain,
  Play,
  Scale,
  Send,
  ShieldCheck,
  Terminal,
  Trash2,
  Users,
  Waves,
  Workflow,
} from 'lucide-react';
import type {
  AeroClosedLoopReport,
  ArchiveQueryResult,
  ArchivedReleaseDiffReport,
  AutonomousPipelineReport,
  FaultOverrides,
  FrequencyAnalysisReport,
  MonteCarloReport,
  SwarmVerificationReport,
  TerrainVerificationReport,
} from './aeroVerify';
import { AgentPipelinePanel } from './AgentPipelinePanel';
import { CiGatePanel } from './CiGatePanel';
import { FrequencyAnalysisPanel } from './FrequencyAnalysisPanel';
import { RegressionArchivePanel } from './RegressionArchivePanel';
import { SwarmCoordinationPanel } from './SwarmCoordinationPanel';
import { TerrainObstaclePanel } from './TerrainObstaclePanel';
import {
  AERO_SLASH_COMMANDS,
  buildVerificationCertificateMarkdown,
  createMemoryFromReport,
  evaluateGncCouncil,
  loadFlightMemories,
  parseAgentIntent,
  saveFlightMemories,
  verifyTelemetryClaims,
  type FlightMemoryEntry,
  type RegressionBenchmarkRow,
} from './aeroAgentTools';

interface AgentToolTrace {
  toolName: string;
  args: Record<string, unknown>;
  durationMs: number;
  ok: boolean;
  summary: string;
  rawOutput: unknown;
}

interface AgentTurn {
  id: string;
  role: 'user' | 'agent';
  text: string;
  intentSummary?: string;
  thinkingSteps?: string[];
  toolTrace?: AgentToolTrace;
  mode?: string;
}

interface AeroAgentWorkbenchProps {
  apiBase: string;
  selectedScenarioId: string;
  overrides: FaultOverrides;
  report: AeroClosedLoopReport | null;
  onApplyReport: (report: AeroClosedLoopReport, scenarioId: string, extractedOverrides?: Partial<FaultOverrides>) => void;
  onSelectScenario: (scenarioId: string) => void;
  onRefreshAudit: () => void;
  onSwarmReportReady?: (report: SwarmVerificationReport) => void;
  onOpenSwarmIn3D?: (report: SwarmVerificationReport) => void;
  onTerrainReportReady?: (report: TerrainVerificationReport) => void;
  onOpenTerrainIn3D?: (report: TerrainVerificationReport) => void;
}

type ToolSubPanel = 'pipeline' | 'swarm' | 'terrain' | 'frequency' | 'archive' | 'council' | 'montecarlo' | 'benchmark' | 'cigate' | 'memory';

function renderInlineAgentText(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-950 dark:text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 font-mono text-[11px] text-cyan-800 dark:text-cyan-300"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const AeroAgentWorkbench: React.FC<AeroAgentWorkbenchProps> = ({
  apiBase,
  selectedScenarioId,
  overrides,
  report,
  onApplyReport,
  onSelectScenario,
  onRefreshAudit,
  onSwarmReportReady,
  onOpenSwarmIn3D,
  onTerrainReportReady,
  onOpenTerrainIn3D,
}) => {
  const [subPanel, setSubPanel] = useState<ToolSubPanel>('council');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [benchmarkLoading, setBenchmarkLoading] = useState(false);
  const [benchmarkRows, setBenchmarkRows] = useState<RegressionBenchmarkRow[]>([]);
  const [benchmarkTotalMs, setBenchmarkTotalMs] = useState<number | null>(null);
  const [mcRunsCount, setMcRunsCount] = useState<number>(16);
  const [mcUseVerifiedPid, setMcUseVerifiedPid] = useState<boolean>(true);
  const [mcLoading, setMcLoading] = useState<boolean>(false);
  const [mcReport, setMcReport] = useState<MonteCarloReport | null>(null);
  const [mcError, setMcError] = useState<string | null>(null);
  const [pipelineReport, setPipelineReport] = useState<AutonomousPipelineReport | null>(null);
  const [swarmReport, setSwarmReport] = useState<SwarmVerificationReport | null>(null);
  const [terrainReport, setTerrainReport] = useState<TerrainVerificationReport | null>(null);
  const [frequencyReport, setFrequencyReport] = useState<FrequencyAnalysisReport | null>(null);
  const [archiveResult, setArchiveResult] = useState<ArchiveQueryResult | null>(null);
  const [archiveDiff, setArchiveDiff] = useState<ArchivedReleaseDiffReport | null>(null);
  const [memories, setMemories] = useState<FlightMemoryEntry[]>(() => loadFlightMemories());
  const [turns, setTurns] = useState<AgentTurn[]>([
    {
      id: 'welcome-agent',
      role: 'agent',
      text: 'Merhaba! Ben AeroVerify otonom doğrulama ajanıyım. Doğal dilde bir fiziksel test isteği yazabilir (örn. "14 m/s karşı rüzgar altında %45 batarya ile doğrula", "/chain log-to-release", "/swarm crossing", "/terrain mountain", "/bode", "/archive diff v1.4.0-rc1 v1.6.0" veya "/montecarlo 16") ya da `/` komutlarıyla C++20 SITL, Python kapalı döngü ajanı ve 27 MCP aracını doğrudan çalıştırabilirsiniz.',
    },
  ]);

  const council = useMemo(() => (report ? evaluateGncCouncil(report) : null), [report]);
  const claims = useMemo(() => (report ? verifyTelemetryClaims(report) : []), [report]);

  const matchingSlash = useMemo(() => {
    const trimmed = input.trim().toLowerCase();
    if (!trimmed.startsWith('/')) return [];
    const token = trimmed.split(/\s+/)[0];
    return AERO_SLASH_COMMANDS.filter((c) => c.command.startsWith(token));
  }, [input]);

  const callMcpTool = async (toolName: string, args: Record<string, unknown>) => {
    const t0 = performance.now();
    const res = await fetch(`${apiBase}/api/aeroverify/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: `agent-${Date.now()}`,
        method: 'tools/call',
        params: { name: toolName, arguments: args },
      }),
    });
    const json = await res.json();
    const durationMs = Math.round(performance.now() - t0);
    onRefreshAudit();
    if (json.error) {
      throw new Error(json.error.message || `MCP ${toolName} başarısız oldu`);
    }
    // MCP spec: tool execution failures arrive as a result with `isError: true`
    if (json.result?.isError) {
      throw new Error(json.result.content?.[0]?.text || `MCP ${toolName} başarısız oldu`);
    }
    const structured = json.result?.structuredContent ?? json.result;
    return { structured, durationMs };
  };

  const handleSaveCurrentToMemory = (): FlightMemoryEntry | null => {
    if (!report) return null;
    const entry = createMemoryFromReport(report);
    const next = [entry, ...memories.filter((m) => m.scenarioId !== entry.scenarioId || m.keyDiffs !== entry.keyDiffs)].slice(0, 20);
    setMemories(next);
    saveFlightMemories(next);
    return entry;
  };

  const handleDeleteMemory = (id: string) => {
    const next = memories.filter((m) => m.id !== id);
    setMemories(next);
    saveFlightMemories(next);
  };

  const handleRunRegressionSuite = async (): Promise<{
    rows: RegressionBenchmarkRow[];
    totalDurationMs: number;
    passedCount: number;
  }> => {
    setBenchmarkLoading(true);
    try {
      const { structured } = await callMcpTool('run_regression_suite', {
        maxIterations: overrides.maxIterations,
        airframeType: overrides.airframeType,
      });
      const data = structured as {
        rows?: RegressionBenchmarkRow[];
        totalDurationMs?: number;
        passedCount?: number;
      };
      const rows = Array.isArray(data.rows) ? data.rows : [];
      const totalDurationMs = Number(data.totalDurationMs ?? 0);
      const passedCount = Number(data.passedCount ?? rows.filter((r) => r.finalVerdict === 'PASS').length);
      setBenchmarkRows(rows);
      setBenchmarkTotalMs(totalDurationMs);
      setSubPanel('benchmark');
      return { rows, totalDurationMs, passedCount };
    } finally {
      setBenchmarkLoading(false);
    }
  };

  const handleRunMonteCarlo = async (
    scenarioIdOverride?: string,
    runsOverride?: number
  ): Promise<MonteCarloReport> => {
    const targetSid = scenarioIdOverride || selectedScenarioId;
    const runs = Math.max(6, Math.min(40, runsOverride ?? mcRunsCount));
    setMcLoading(true);
    setMcError(null);
    try {
      const pidArg =
        mcUseVerifiedPid && report && report.scenarioId === targetSid
          ? report.bestRun.pid
          : undefined;
      const { structured } = await callMcpTool('run_monte_carlo_stress', {
        scenarioId: targetSid,
        airframeType: overrides.airframeType,
        runs,
        ...(pidArg ? { pid: pidArg } : {}),
      });
      const mc = structured as unknown as MonteCarloReport;
      setMcReport(mc);
      setSubPanel('montecarlo');
      return mc;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Monte Carlo stres analizi çalıştırılamadı.';
      setMcError(msg);
      throw err;
    } finally {
      setMcLoading(false);
    }
  };

  const handleDownloadCertificate = () => {
    if (!report || !council) return;
    const md = buildVerificationCertificateMarkdown(report, council, claims, benchmarkRows);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aeroverify_certificate_${report.scenarioId}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const executeAgentPrompt = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || busy) return;

    setInput('');
    setBusy(true);
    const userTurn: AgentTurn = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
    };
    setTurns((prev) => [...prev, userTurn]);

    const plan = parseAgentIntent(trimmed, selectedScenarioId, overrides);
    const action = plan.actions[0];

    try {
      let toolTrace: AgentToolTrace;
      let fallbackAnswer = '';
      let compactToolSummary = '';

      if (action.kind === 'run_autonomous_pipeline') {
        const pipeArgs = {
          ...action.args,
          airframeType: overrides.airframeType,
          scenarioId: action.scenarioId,
          maxIterations: overrides.maxIterations,
        };
        const { structured, durationMs } = await callMcpTool('run_autonomous_pipeline', pipeArgs);
        const pipe = structured as unknown as AutonomousPipelineReport;
        setPipelineReport(pipe);
        setSubPanel('pipeline');
        if (pipe.verifiedReport) {
          onApplyReport(pipe.verifiedReport, pipe.resolvedScenarioId);
        }
        const stepLines = pipe.steps
          .map(
            (s, idx) =>
              `${idx + 1}. **${s.title}** (${s.toolName}): ${s.status} — ${s.outputSummary}${s.handoffNote ? ` → ${s.handoffNote}` : ''}`
          )
          .join('\n');
        toolTrace = {
          toolName: 'run_autonomous_pipeline',
          args: pipeArgs,
          durationMs,
          ok: pipe.overallStatus === 'PASS',
          summary: `${pipe.releaseSignoff} · ${pipe.passedSteps}/${pipe.totalSteps} adım PASS (${pipe.totalDurationMs} ms)`,
          rawOutput: {
            preset: pipe.preset,
            airframeType: pipe.airframeType,
            resolvedScenarioId: pipe.resolvedScenarioId,
            overallStatus: pipe.overallStatus,
            releaseSignoff: pipe.releaseSignoff,
            totalDurationMs: pipe.totalDurationMs,
            steps: pipe.steps,
          },
        };
        fallbackAnswer = `Çok Adımlı Otonom Ajan Zinciri tamamlandı (**${pipe.preset}** · ${pipe.airframeLabel} · ${pipe.resolvedScenarioId}): Nihai Karar **${pipe.releaseSignoff}** (${pipe.passedSteps}/${pipe.totalSteps} adım PASS, ${pipe.totalDurationMs} ms).\n${stepLines}\n\nSağdaki **Zincir** sekmesinden birleşik Markdown sertifikasını ve JUnit XML çıktısını indirebilirsiniz.`;
        compactToolSummary = JSON.stringify({
          preset: pipe.preset,
          airframeType: pipe.airframeType,
          resolvedScenarioId: pipe.resolvedScenarioId,
          overallStatus: pipe.overallStatus,
          releaseSignoff: pipe.releaseSignoff,
          totalDurationMs: pipe.totalDurationMs,
          steps: pipe.steps.map((s) => ({ kind: s.kind, status: s.status, outputSummary: s.outputSummary })),
        });
      } else if (action.kind === 'verify_swarm_coordination') {
        const swarmArgs = {
          ...action.args,
          airframeType: overrides.airframeType ?? 'quadcopter_x',
        };
        const { structured, durationMs } = await callMcpTool('verify_swarm_coordination', swarmArgs);
        const swarm = structured as unknown as SwarmVerificationReport;
        setSwarmReport(swarm);
        onSwarmReportReady?.(swarm);
        setSubPanel('swarm');
        toolTrace = {
          toolName: 'verify_swarm_coordination',
          args: swarmArgs,
          durationMs,
          ok: swarm.verdict === 'PASS',
          summary: `${swarm.verdict} (${swarm.score}/100) · ${swarm.vehicleCount} İHA · Min 3B ${swarm.baseline.minSeparation3DM.toFixed(1)}m → ${swarm.deconflicted.minSeparation3DM.toFixed(1)}m · İhlal ${swarm.baseline.breachCount} → ${swarm.deconflicted.breachCount}`,
          rawOutput: {
            preset: swarm.preset,
            strategy: swarm.strategy,
            vehicleCount: swarm.vehicleCount,
            minSeparationM: swarm.minSeparationM,
            verdict: swarm.verdict,
            score: swarm.score,
            baselineMinSepM: swarm.baseline.minSeparation3DM,
            baselineBreaches: swarm.baseline.breachCount,
            deconflictedMinSepM: swarm.deconflicted.minSeparation3DM,
            deconflictedBreaches: swarm.deconflicted.breachCount,
            fleetCrcIntegrityPct: swarm.deconflicted.fleetCrcIntegrityPct,
          },
        };
        fallbackAnswer = `Çoklu İHA Sürü Çarpışma Önleme Doğrulaması tamamlandı (**${swarm.presetLabel}** · ${swarm.vehicleCount} İHA · ${swarm.strategyLabel}): Karar **${swarm.verdict} (${swarm.score}/100)**.\n${swarm.resolutionSummary}\n\nSağdaki **Sürü** sekmesinde 2B NED taktik harita üzerinde Taban ve Doğrulanmış rotaları karşılaştırıp zaman çubuğuyla oynatabilirsiniz.`;
        compactToolSummary = JSON.stringify({
          preset: swarm.preset,
          strategy: swarm.strategy,
          vehicleCount: swarm.vehicleCount,
          verdict: swarm.verdict,
          score: swarm.score,
          baselineBreaches: swarm.baseline.breachCount,
          deconflictedBreaches: swarm.deconflicted.breachCount,
          minSeparation3DM: swarm.deconflicted.minSeparation3DM,
        });
      } else if (action.kind === 'export_px4_params') {
        const px4Args = {
          scenarioId: action.scenarioId,
          airframeType: overrides.airframeType ?? 'quadcopter_x',
          pid: report?.bestRun.pid ?? {},
          verdict: report?.finalVerdict ?? 'PASS',
          score: report?.finalScore ?? 100,
          iterations: report?.totalIterations ?? 1,
        };
        const { structured, durationMs } = await callMcpTool('export_px4_params', px4Args);
        const px4 = structured as { filename?: string; content?: string; format?: string; airframeType?: string };
        const previewLines = String(px4.content ?? '')
          .split('\n')
          .filter((l) => l && !l.startsWith('#'))
          .slice(0, 6)
          .join('\n');
        toolTrace = {
          toolName: 'export_px4_params',
          args: { scenarioId: px4Args.scenarioId, airframeType: px4Args.airframeType },
          durationMs,
          ok: Boolean(px4.content),
          summary: `${px4.filename ?? 'aeroverify.params'} · QGC 5-sütunlu TSV`,
          rawOutput: { filename: px4.filename, format: px4.format, sampleLines: previewLines },
        };
        fallbackAnswer = `PX4 QGroundControl parametre dosyası üretildi (**${px4.filename ?? 'aeroverify.params'}** · ${px4.airframeType ?? px4Args.airframeType}). İlk parametreler:\n${previewLines}\n\nTam listeyi indirmek için üstteki **.param / PX4** sekmesinden **PX4 .params (QGC)** görünümünü açabilirsiniz.`;
        compactToolSummary = JSON.stringify({ filename: px4.filename, airframeType: px4.airframeType, previewLines });
      } else if (action.kind === 'compare_flight_versions') {
        const { structured, durationMs } = await callMcpTool('compare_flight_versions', action.args);
        const diff = structured as {
          overallStatus?: string;
          summary?: string;
          changedArdupilotCount?: number;
          changedPx4Count?: number;
          versionA?: { label?: string; verdict?: string; score?: number };
          versionB?: { label?: string; verdict?: string; score?: number };
          metricDeltas?: Array<{ label: string; before: number; after: number; unit: string; status: string }>;
        };
        toolTrace = {
          toolName: 'compare_flight_versions',
          args: action.args,
          durationMs,
          ok: diff.overallStatus !== 'REGRESSED',
          summary: `${diff.overallStatus ?? 'EQUIVALENT'} · ${diff.versionA?.score ?? 0} → ${diff.versionB?.score ?? 0} · PX4 ${diff.changedPx4Count ?? 0} / ArduPilot ${diff.changedArdupilotCount ?? 0} fark`,
          rawOutput: {
            overallStatus: diff.overallStatus,
            summary: diff.summary,
            changedPx4Count: diff.changedPx4Count,
            changedArdupilotCount: diff.changedArdupilotCount,
            metricDeltas: diff.metricDeltas,
          },
        };
        const topDeltas = (diff.metricDeltas ?? [])
          .filter((m) => m.status !== 'UNCHANGED')
          .slice(0, 4)
          .map((m) => `• ${m.label}: ${m.before}${m.unit} → ${m.after}${m.unit} (${m.status})`)
          .join('\n');
        fallbackAnswer = `C++20 SITL A/B Sürüm Karşılaştırması tamamlandı — Karar: **${diff.overallStatus ?? 'EQUIVALENT'}**.\n${diff.summary ?? ''}${topDeltas ? `\n${topDeltas}` : ''}\n\nDetaylı parametre fark tablosu için üstteki **.param / PX4 → Sürüm & Uçuş Farkı (Diff)** görünümünü kullanabilirsiniz.`;
        compactToolSummary = JSON.stringify({
          overallStatus: diff.overallStatus,
          summary: diff.summary,
          changedPx4Count: diff.changedPx4Count,
          changedArdupilotCount: diff.changedArdupilotCount,
        });
      } else if (action.kind === 'analyze_frequency_and_notch') {
        const freqArgs = {
          ...action.args,
          pid: report?.bestRun?.pid ?? undefined,
        };
        const { structured, durationMs } = await callMcpTool('analyze_frequency_and_notch', freqArgs);
        const freq = structured as FrequencyAnalysisReport;
        setFrequencyReport(freq);
        setSubPanel('frequency');
        toolTrace = {
          toolName: 'analyze_frequency_and_notch',
          args: action.args,
          durationMs,
          ok: freq.verdict === 'PASS',
          summary: `${freq.verdict} (${freq.score}/100) · PM ${freq.filteredMargins.phaseMarginDeg}° · GM ${freq.filteredMargins.gainMarginDb} dB · -${freq.primaryPeakAttenuationDb} dB`,
          rawOutput: {
            verdict: freq.verdict,
            score: freq.score,
            phaseMarginDeg: freq.filteredMargins.phaseMarginDeg,
            gainMarginDb: freq.filteredMargins.gainMarginDb,
            notchCenterHz: freq.notchConfig.centerHz,
            primaryPeakAttenuationDb: freq.primaryPeakAttenuationDb,
            rmsReductionPct: freq.rmsReductionPct,
          },
        };
        fallbackAnswer = `Bode Kararlılık & 400 Hz FFT Çentik Filtre analizi tamamlandı — Karar: **${freq.verdict} (${freq.score}/100)**.\n${freq.summary}\n\nSağdaki **Bode & FFT** panelinden logaritmik Bode diyagramını, 400 Hz FFT spektrumunu ve hazır \`INS_HNTCH_*\` / \`IMU_GYRO_NF*\` parametre dosyalarını inceleyebilirsiniz.`;
        compactToolSummary = JSON.stringify({
          verdict: freq.verdict,
          score: freq.score,
          pmDeg: freq.filteredMargins.phaseMarginDeg,
          gmDb: freq.filteredMargins.gainMarginDb,
          notchCenterHz: freq.notchConfig.centerHz,
          peakAttenDb: freq.primaryPeakAttenuationDb,
          rmsReductionPct: freq.rmsReductionPct,
        });
      } else if (action.kind === 'verify_terrain_obstacles') {
        const { structured, durationMs } = await callMcpTool('verify_terrain_obstacles', action.args);
        const terr = structured as TerrainVerificationReport;
        setTerrainReport(terr);
        onTerrainReportReady?.(terr);
        setSubPanel('terrain');
        toolTrace = {
          toolName: 'verify_terrain_obstacles',
          args: action.args,
          durationMs,
          ok: terr.verdict === 'PASS',
          summary: `${terr.verdict} (${terr.score}/100) · Min AGL ${terr.verified.metrics.minAglM.toFixed(1)} m · Min Engel ${terr.verified.metrics.minObstacleClearanceM.toFixed(1)} m`,
          rawOutput: {
            preset: terr.preset,
            verdict: terr.verdict,
            score: terr.score,
            baseMslM: terr.baseMslM,
            obstacleCount: terr.obstacles.length,
            baselineMetrics: terr.baseline.metrics,
            verifiedMetrics: terr.verified.metrics,
          },
        };
        fallbackAnswer = `3B Arazi DEM & Engel Kaçınma doğrulaması tamamlandı — Karar: **${terr.verdict} (${terr.score}/100)**.\n${terr.summary}\n\nSağdaki **Arazi & Engel** panelinden AGL/MSL yükseklik profilini ve hazır \`TERRAIN_*\` / \`MPC_ALT_MODE\` parametrelerini inceleyebilir ya da tek tıkla **3B Arazi Oynatıcısında Aç**abilirsiniz.`;
        compactToolSummary = JSON.stringify({
          preset: terr.preset,
          verdict: terr.verdict,
          score: terr.score,
          minAglM: terr.verified.metrics.minAglM,
          minObstacleClearanceM: terr.verified.metrics.minObstacleClearanceM,
          cfitBreaches: terr.verified.metrics.cfitBreachCount,
        });
      } else if (action.kind === 'query_regression_archive') {
        const { structured, durationMs } = await callMcpTool('query_regression_archive', action.args);
        const arch = structured as ArchiveQueryResult;
        setArchiveResult(arch);
        setSubPanel('archive');
        toolTrace = {
          toolName: 'query_regression_archive',
          args: action.args,
          durationMs,
          ok: !arch.regressionAlert.detected,
          summary: `${arch.filteredCount}/${arch.totalInStore} sürüm · PASS %${arch.passRatePct.toFixed(0)} · Son skor ${arch.latestScore ?? '—'}/100 · Trend ${arch.scoreTrendDelta >= 0 ? '+' : ''}${arch.scoreTrendDelta}`,
          rawOutput: {
            totalInStore: arch.totalInStore,
            filteredCount: arch.filteredCount,
            passRatePct: arch.passRatePct,
            avgScore: arch.avgScore,
            latestScore: arch.latestScore,
            regressionAlert: arch.regressionAlert,
          },
        };
        fallbackAnswer = `Kalıcı Sürüm & Regresyon Arşivi sorgulandı (**${arch.filteredCount} sürüm**, PASS oranı **%${arch.passRatePct.toFixed(0)}**, ortalama skor **${arch.avgScore.toFixed(1)}/100**).\n${arch.regressionAlert.headline}\n\nSağdaki **Arşiv & Trend** panelinden kronolojik metrik eğrilerini inceleyebilir, aktif uçuşu yeni sürüm olarak arşivleyebilir ve geçmiş sürümler arası A → B diff çalıştırabilirsiniz.`;
        compactToolSummary = JSON.stringify({
          filteredCount: arch.filteredCount,
          passRatePct: arch.passRatePct,
          latestScore: arch.latestScore,
          regressionDetected: arch.regressionAlert.detected,
        });
      } else if (action.kind === 'diff_archived_releases') {
        const { structured, durationMs } = await callMcpTool('diff_archived_releases', action.args);
        const diff = structured as ArchivedReleaseDiffReport;
        setArchiveDiff(diff);
        setSubPanel('archive');
        toolTrace = {
          toolName: 'diff_archived_releases',
          args: action.args,
          durationMs,
          ok: diff.overallStatus !== 'REGRESSED',
          summary: `${diff.releaseTagA} → ${diff.releaseTagB}: ${diff.overallStatus} · ArduPilot ${diff.changedArdupilotCount} / PX4 ${diff.changedPx4Count} parametre farkı`,
          rawOutput: {
            overallStatus: diff.overallStatus,
            releaseTagA: diff.releaseTagA,
            releaseTagB: diff.releaseTagB,
            changedArdupilotCount: diff.changedArdupilotCount,
            changedPx4Count: diff.changedPx4Count,
            metricDeltas: diff.metricDeltas,
          },
        };
        fallbackAnswer = `Geçmiş sürüm karşılaştırması tamamlandı: **${diff.releaseTagA} → ${diff.releaseTagB}** (**${diff.overallStatus}**).\n${diff.summary}\n\nSağdaki **Arşiv & Trend** panelinden 10 metrikli fark tablosunu, ArduPilot/PX4 parametre satır farklarını ve Markdown denetim raporunu indirebilirsiniz.`;
        compactToolSummary = JSON.stringify({
          overallStatus: diff.overallStatus,
          releaseTagA: diff.releaseTagA,
          releaseTagB: diff.releaseTagB,
          changedArdupilotCount: diff.changedArdupilotCount,
          changedPx4Count: diff.changedPx4Count,
        });
      } else if (action.kind === 'save_memory') {
        const t0 = performance.now();
        const saved = handleSaveCurrentToMemory();
        const durationMs = Math.round(performance.now() - t0);
        setSubPanel('memory');
        toolTrace = {
          toolName: 'flight_memory_save',
          args: action.args,
          durationMs,
          ok: Boolean(saved),
          summary: saved
            ? `${saved.scenarioId} (${saved.finalVerdict} ${saved.finalScore}/100) hafızaya kaydedildi`
            : 'Kaydedilecek aktif doğrulama raporu yok',
          rawOutput: saved ?? { ok: false },
        };
        fallbackAnswer = saved
          ? `Doğrulanmış **${saved.scenarioName}** sonucu (${saved.initialVerdict} ${saved.initialScore} → ${saved.finalVerdict} ${saved.finalScore}) kalıcı uçuş hafızasına altın referans olarak eklendi. Ana farklar: ${saved.keyDiffs}.`
          : 'Hafızaya kaydetmek için önce bir doğrulama koşusu çalıştırın.';
        compactToolSummary = JSON.stringify(saved ?? { saved: false });
      } else if (action.kind === 'run_regression_suite') {
        const t0 = performance.now();
        const suite = await handleRunRegressionSuite();
        const durationMs = Math.round(performance.now() - t0);
        toolTrace = {
          toolName: 'run_regression_suite',
          args: action.args,
          durationMs,
          ok: suite.passedCount === suite.rows.length && suite.rows.length > 0,
          summary: `${suite.passedCount}/${suite.rows.length} senaryo PASS (${suite.totalDurationMs} ms)`,
          rawOutput: suite,
        };
        const rowLines = suite.rows
          .map(
            (r) =>
              `• ${r.scenarioId}: ${r.initialVerdict}(${r.initialScore}) → ${r.finalVerdict}(${r.finalScore}) [${r.iterations} iter, CRC %${r.crcIntegrityPct.toFixed(0)}]`
          )
          .join('\n');
        fallbackAnswer = `6-Senaryo Regresyon Benchmark Matrisi tamamlandı (${suite.passedCount}/${suite.rows.length} PASS, toplam ${suite.totalDurationMs} ms):\n${rowLines}`;
        compactToolSummary = JSON.stringify(suite);
      } else if (action.kind === 'run_monte_carlo_stress') {
        const t0 = performance.now();
        const runs = Number(action.args.runs ?? mcRunsCount);
        const mc = await handleRunMonteCarlo(action.scenarioId, runs);
        const durationMs = Math.round(performance.now() - t0);
        toolTrace = {
          toolName: 'run_monte_carlo_stress',
          args: { scenarioId: action.scenarioId, runs },
          durationMs,
          ok: mc.passRatePct >= 80,
          summary: `${mc.passedRuns}/${mc.totalRuns} PASS (%${mc.passRatePct.toFixed(1)}) · P05 ${mc.envelope.p05MinBatteryV.toFixed(2)}V · P95 Sat %${mc.envelope.p95MotorSatPct.toFixed(1)}`,
          rawOutput: {
            scenarioId: mc.scenarioId,
            passRatePct: mc.passRatePct,
            avgScore: mc.avgScore,
            envelope: mc.envelope,
            worstRun: mc.worstRun,
          },
        };
        fallbackAnswer = `Monte Carlo Stres & Domain Randomization tamamlandı (**${mc.scenarioId}**, ${mc.totalRuns} paralel C++20 SITL koşusu, ${mc.durationMs} ms): Geçme oranı **%${mc.passRatePct.toFixed(1)}** (${mc.passedRuns}/${mc.totalRuns} PASS), P05 Min Batarya **${mc.envelope.p05MinBatteryV.toFixed(2)}V**, P95 Motor Doyum **%${mc.envelope.p95MotorSatPct.toFixed(1)}**, P95 EKF Sapma **${mc.envelope.p95EkfDriftM.toFixed(2)}m**. En zorlu tohum: #${mc.worstRun.seed} (skor ${mc.worstRun.score}).`;
        compactToolSummary = JSON.stringify({
          scenarioId: mc.scenarioId,
          totalRuns: mc.totalRuns,
          passRatePct: mc.passRatePct,
          envelope: mc.envelope,
          worstRun: mc.worstRun,
        });
      } else if (action.kind === 'inspect_mavlink_frame') {
        const sampleHex = report?.bestRun.mavlinkFrames?.[0]?.hex ?? '';
        if (!sampleHex) {
          throw new Error('İncelenecek MAVLink v2 çerçevesi bulunamadı; önce bir doğrulama çalıştırın.');
        }
        const { structured, durationMs } = await callMcpTool('inspect_mavlink_frame', { hex: sampleHex });
        const d = structured as { msgName?: string; msgid?: number; crcValid?: boolean; wireCrcHex?: string; byteLength?: number };
        toolTrace = {
          toolName: 'inspect_mavlink_frame',
          args: { hex: `${sampleHex.slice(0, 24)}…` },
          durationMs,
          ok: Boolean(d.crcValid),
          summary: `${d.msgName ?? 'FRAME'} (#${d.msgid ?? 0}) · CRC ${d.wireCrcHex ?? ''} · ${d.crcValid ? 'GEÇERLİ' : 'BOZUK'}`,
          rawOutput: structured,
        };
        fallbackAnswer = `MAVLink v2 ikili çerçevesi bağımsız X.25 CRC-16/MCRF4XX ile doğrulandı: **${d.msgName ?? 'FRAME'}** (#${d.msgid ?? 0}, ${d.byteLength ?? 0} bayt, CRC ${d.wireCrcHex ?? ''}) — ${d.crcValid ? 'tüm bitler geçerli' : 'CRC uyuşmazlığı saptandı'}.`;
        compactToolSummary = JSON.stringify(structured);
      } else if (action.kind === 'verify_engineering_claims') {
        const { structured, durationMs } = await callMcpTool('verify_engineering_claims', {
          scenarioId: action.scenarioId,
          airframeType: overrides.airframeType,
          maxIterations: overrides.maxIterations,
        });
        setSubPanel('council');
        const d = structured as { overallSignoff?: string; finalVerdict?: string; finalScore?: number; claims?: Array<{ id: string; status: string; evidence: string }> };
        toolTrace = {
          toolName: 'verify_engineering_claims',
          args: { scenarioId: action.scenarioId, airframeType: overrides.airframeType },
          durationMs,
          ok: d.overallSignoff === 'GO',
          summary: `GNC Konsey Onayı: ${d.overallSignoff ?? 'UNKNOWN'} · ${d.finalVerdict ?? ''} ${d.finalScore ?? 0}/100`,
          rawOutput: structured,
        };
        const claimSummary = (d.claims ?? []).map((c) => `• ${c.id}: ${c.status} (${c.evidence})`).join('\n');
        fallbackAnswer = `3-Uzmanlı GNC Konseyi ve Fiziksel Kanıt Doğrulayıcı tamamlandı — Nihai Onay: **${d.overallSignoff ?? 'GO'}** (${d.finalScore ?? 100}/100).\n${claimSummary}`;
        compactToolSummary = JSON.stringify(structured);
      } else if (action.kind === 'tune_pid_gains') {
        const { structured, durationMs } = await callMcpTool('tune_pid_gains', {
          ...action.args,
          airframeType: overrides.airframeType,
        });
        const d = structured as {
          scenarioId?: string;
          baselineSummary?: { verdict?: string; score?: number };
          tunedSummary?: { verdict?: string; score?: number; passed?: boolean };
          baselineMetrics?: { rollOvershootPct?: number; minBatteryV?: number };
          tunedMetrics?: { rollOvershootPct?: number; minBatteryV?: number };
        };
        toolTrace = {
          toolName: 'tune_pid_gains',
          args: { ...action.args, airframeType: overrides.airframeType },
          durationMs,
          ok: Boolean(d.tunedSummary?.passed),
          summary: `${d.baselineSummary?.verdict ?? 'FAIL'}(${d.baselineSummary?.score ?? 0}) → ${d.tunedSummary?.verdict ?? 'PASS'}(${d.tunedSummary?.score ?? 0})`,
          rawOutput: structured,
        };
        fallbackAnswer = `Aday PID ayarları C++20 400 Hz SITL çekirdeğinde test edildi (${d.scenarioId ?? action.scenarioId}): Skor **${d.baselineSummary?.score ?? 0} → ${d.tunedSummary?.score ?? 0}** (${d.tunedSummary?.verdict ?? ''}), Roll aşımı **%${Number(d.baselineMetrics?.rollOvershootPct ?? 0).toFixed(1)} → %${Number(d.tunedMetrics?.rollOvershootPct ?? 0).toFixed(1)}**, min batarya **${Number(d.tunedMetrics?.minBatteryV ?? 0).toFixed(2)}V**.`;
        compactToolSummary = JSON.stringify({
          scenarioId: d.scenarioId,
          baselineSummary: d.baselineSummary,
          tunedSummary: d.tunedSummary,
          baselineMetrics: d.baselineMetrics,
          tunedMetrics: d.tunedMetrics,
        });
      } else {
        // Default: run_closed_loop_verify
        const mcpPayload: Record<string, unknown> = {
          scenarioId: action.scenarioId,
          airframeType: overrides.airframeType,
          maxIterations: Number(action.args.maxIterations ?? overrides.maxIterations),
          scenario: {
            scenarioId: action.scenarioId,
            airframeType: overrides.airframeType,
            windNorthMps: action.args.windNorthMps,
            gustNorthMps: action.args.gustNorthMps,
            initialSocPct: action.args.initialSocPct,
            gpsDropoutDurationS: action.args.gpsDropoutDurationS,
            stepRollDeg: action.args.stepRollDeg,
          },
        };
        const { structured, durationMs } = await callMcpTool('run_closed_loop_verify', mcpPayload);
        const rep = structured as unknown as AeroClosedLoopReport;
        onApplyReport(rep, action.scenarioId, action.extractedOverrides);
        setSubPanel('council');
        toolTrace = {
          toolName: 'run_closed_loop_verify',
          args: {
            scenarioId: action.scenarioId,
            ...(action.extractedOverrides ?? {}),
          },
          durationMs,
          ok: rep.finalVerdict === 'PASS',
          summary: `${rep.initialVerdict}(${rep.initialScore}) → ${rep.finalVerdict}(${rep.finalScore}) · ${rep.totalIterations} iter · CRC %${rep.mavlinkAudit.integrityPct.toFixed(0)}`,
          rawOutput: {
            scenarioId: rep.scenarioId,
            initialScore: rep.initialScore,
            finalScore: rep.finalScore,
            totalIterations: rep.totalIterations,
            overallParamDiffs: rep.overallParamDiffs,
            finalMetrics: rep.bestRun.metrics,
          },
        };
        fallbackAnswer = `Kapalı döngü doğrulama tamamlandı (**${rep.scenarioName}**): **${rep.initialVerdict} (${rep.initialScore}/100) → ${rep.finalVerdict} (${rep.finalScore}/100)** (${rep.totalIterations} iterasyon). Min batarya ${rep.bestRun.metrics.minBatteryV.toFixed(2)}V, roll aşımı %${rep.bestRun.metrics.rollOvershootPct.toFixed(1)}, maks EKF sapması ${rep.bestRun.metrics.maxEkfDriftM.toFixed(2)}m, MAVLink CRC %${rep.mavlinkAudit.integrityPct.toFixed(0)}. HUD ve grafikler güncellendi.`;
        compactToolSummary = JSON.stringify({
          scenario: rep.scenarioName,
          initialVerdict: rep.initialVerdict,
          initialScore: rep.initialScore,
          finalVerdict: rep.finalVerdict,
          finalScore: rep.finalScore,
          iterations: rep.totalIterations,
          metrics: rep.bestRun.metrics,
          diffs: rep.overallParamDiffs,
          crcPct: rep.mavlinkAudit.integrityPct,
        });
      }

      // Optional server-side Gemini synthesis grounded strictly in real tool outputs (graceful local fallback)
      let replyText = fallbackAnswer;
      let mode = 'deterministic-local';
      const synthCtrl = new AbortController();
      const synthTimer = window.setTimeout(() => synthCtrl.abort(), 4500);
      try {
        const memoryContext = memories
          .slice(0, 3)
          .map((m) => `${m.scenarioId}: ${m.finalVerdict}(${m.finalScore}) — ${m.keyDiffs}`)
          .join('\n');
        const synthRes = await fetch(`${apiBase}/api/aeroverify/agent-turn`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: synthCtrl.signal,
          body: JSON.stringify({
            prompt: trimmed,
            toolName: toolTrace.toolName,
            toolSummary: compactToolSummary,
            memoryContext,
            fallbackAnswer,
          }),
        });
        if (synthRes.ok) {
          const synthJson = (await synthRes.json()) as { reply?: string; mode?: string };
          if (synthJson.reply) replyText = synthJson.reply;
          if (synthJson.mode) mode = synthJson.mode;
        }
      } catch {
        // Keep deterministic local answer
      } finally {
        window.clearTimeout(synthTimer);
      }

      setTurns((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'agent',
          text: replyText,
          intentSummary: plan.intentSummary,
          thinkingSteps: plan.thinkingSteps,
          toolTrace,
          mode,
        },
      ]);
    } catch (err) {
      setTurns((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'agent',
          text: `Araç yürütme hatası: ${err instanceof Error ? err.message : 'Bilinmeyen hata'}`,
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[0.9fr_1.15fr] gap-5 items-start">
      {/* LEFT: Claude-Style Autonomous Verification Agent with Slash Commands & MCP Tool Cards */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 flex flex-col overflow-hidden min-h-[560px] max-h-[720px]">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Bot className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                Otonom Doğrulama Ajanı (MCP Tool-Calling)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Doğal dil veya `/` komutlarıyla C++20 SITL, Python ajanı ve 27 MCP aracını doğrudan yönetin.
              </p>
            </div>
          </div>
          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
            {memories.length} hafıza
          </span>
        </div>

        {/* Quick Claude-Style Action Shortcuts */}
        <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap items-center gap-1 shrink-0">
          {[
            { label: '/chain', cmd: '/chain log-to-release' },
            { label: '/swarm', cmd: '/swarm crossing' },
            { label: '/terrain', cmd: '/terrain mountain' },
            { label: '/bode', cmd: '/bode' },
            { label: '/archive', cmd: '/archive diff v1.4.0-rc1 v1.6.0' },
            { label: '/diff', cmd: '/diff quad vtol' },
            { label: '/px4', cmd: '/px4' },
            { label: '/montecarlo', cmd: '/montecarlo 16' },
            { label: '/benchmark', cmd: '/benchmark' },
            { label: '/council', cmd: '/council' },
            { label: '/crc', cmd: '/crc' },
          ].map((item) => (
            <button
              key={item.label}
              type="button"
              disabled={busy}
              onClick={() => void executeAgentPrompt(item.cmd)}
              className="px-2 py-0.5 rounded text-[10.5px] font-mono border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-cyan-500/70 hover:text-cyan-700 dark:hover:text-cyan-300 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Conversation & Tool-Execution Transcript */}
        <div className="flex-1 overflow-y-auto trim-scroll p-4 space-y-3.5">
          {turns.map((turn) => (
            <div
              key={turn.id}
              className={
                turn.role === 'user'
                  ? 'ml-8 p-3 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-xs leading-relaxed'
                  : 'space-y-2'
              }
            >
              {turn.role === 'agent' && turn.thinkingSteps && turn.thinkingSteps.length > 0 && (
                <details className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-xs">
                  <summary className="px-3 py-1.5 cursor-pointer flex items-center justify-between text-[11px] font-medium text-slate-600 dark:text-slate-400 select-none">
                    <span>Düşünme & Araç Planı · {turn.intentSummary}</span>
                    <ChevronDown className="w-3.5 h-3.5" />
                  </summary>
                  <ul className="px-3 pb-2.5 pt-1 space-y-1 text-[11px] text-slate-600 dark:text-slate-400 border-t border-slate-200/70 dark:border-slate-800/80">
                    {turn.thinkingSteps.map((s, idx) => (
                      <li key={idx} className="font-mono">
                        {idx + 1}. {s}
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              {turn.role === 'agent' && turn.toolTrace && (
                <details className="rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs">
                  <summary className="px-3 py-2 cursor-pointer flex items-center justify-between gap-2 select-none">
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <Terminal className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {turn.toolTrace.toolName}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {turn.toolTrace.summary}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-2 shrink-0 font-mono text-[11px] tabular-nums">
                      <span className={turn.toolTrace.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                        {turn.toolTrace.ok ? '● OK' : '▲ CHECK'}
                      </span>
                      <span className="text-slate-400">{turn.toolTrace.durationMs}ms</span>
                    </span>
                  </summary>
                  <pre className="px-3 pb-2.5 pt-1.5 border-t border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-600 dark:text-slate-300 overflow-x-auto max-h-40">
                    {JSON.stringify({ args: turn.toolTrace.args, output: turn.toolTrace.rawOutput }, null, 2)}
                  </pre>
                </details>
              )}

              {turn.role === 'agent' ? (
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                  {renderInlineAgentText(turn.text)}
                </div>
              ) : (
                <div>{turn.text}</div>
              )}
            </div>
          ))}

          {busy && (
            <div className="px-3 py-2 rounded-md border border-cyan-500/40 bg-cyan-50/60 dark:bg-cyan-950/30 text-xs font-mono text-cyan-800 dark:text-cyan-300">
              MCP aracı ve fizik çekirdeği yürütülüyor…
            </div>
          )}
        </div>

        {/* Slash Command Autocomplete + Prompt Input */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 shrink-0 relative">
          {matchingSlash.length > 0 && (
            <div className="mb-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 max-h-40 overflow-y-auto">
              {matchingSlash.map((cmd) => (
                <button
                  key={cmd.command}
                  type="button"
                  onClick={() => setInput(cmd.template)}
                  className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-2 text-xs cursor-pointer"
                >
                  <span className="font-mono font-semibold text-cyan-700 dark:text-cyan-400">
                    {cmd.command}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {cmd.description}
                  </span>
                </button>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void executeAgentPrompt(input);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              data-testid="aeroverify-agent-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder='Komut yazın (örn. /benchmark veya "13 m/s rüzgar %50 batarya doğrula")'
              className="flex-1 px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-cyan-500"
            />
            <button
              type="submit"
              data-testid="aeroverify-agent-send"
              disabled={busy || !input.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-50 transition-colors cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Gönder</span>
            </button>
          </form>
        </div>
      </section>

      {/* RIGHT: Engineering Tools Panel (3-Expert GNC Council + Claim Verifier / 4-Scenario Benchmark / Flight Memory) */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 overflow-hidden">
        <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'pipeline', label: 'Zincir', icon: Workflow },
                { id: 'swarm', label: 'Sürü', icon: Users },
                { id: 'terrain', label: 'Arazi & Engel', icon: Mountain },
                { id: 'frequency', label: 'Bode & FFT', icon: Waves },
                { id: 'archive', label: 'Arşiv & Trend', icon: Archive },
                { id: 'council', label: 'Konsey', icon: ShieldCheck },
                { id: 'montecarlo', label: 'Monte Carlo', icon: BarChart3 },
                { id: 'benchmark', label: 'Regresyon', icon: Scale },
                { id: 'cigate', label: 'CI/CD Kapısı', icon: GitBranch },
                { id: 'memory', label: `Hafıza (${memories.length})`, icon: Bookmark },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = subPanel === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`aeroverify-tool-${tab.id}`}
                  onClick={() => setSubPanel(tab.id)}
                  className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-4 space-y-4">
          {/* SUB-PANEL 0: Autonomous Multi-Step Agent Workflow Chain */}
          {subPanel === 'pipeline' && (
            <AgentPipelinePanel
              apiBase={apiBase}
              selectedScenarioId={selectedScenarioId}
              activeAirframe={overrides.airframeType ?? 'quadcopter_x'}
              maxIterations={overrides.maxIterations}
              externalReport={pipelineReport}
              onReportReady={(rep) => setPipelineReport(rep)}
              onApplyVerifiedReport={(verified) => onApplyReport(verified, verified.scenarioId)}
              onAuditUpdate={() => onRefreshAudit()}
            />
          )}

          {/* SUB-PANEL 0B: Multi-UAV Swarm Collision Avoidance & 3D Coordination */}
          {subPanel === 'swarm' && (
            <SwarmCoordinationPanel
              apiBase={apiBase}
              activeAirframe={overrides.airframeType ?? 'quadcopter_x'}
              externalReport={swarmReport}
              onReportReady={(rep) => {
                setSwarmReport(rep);
                onSwarmReportReady?.(rep);
              }}
              onOpenFull3D={(rep) => {
                setSwarmReport(rep);
                onOpenSwarmIn3D?.(rep);
              }}
              onAuditUpdate={() => onRefreshAudit()}
            />
          )}

          {/* SUB-PANEL 0C: 3D Terrain DEM & Obstacle Avoidance (AGL/MSL) */}
          {subPanel === 'terrain' && (
            <TerrainObstaclePanel
              apiBase={apiBase}
              activeAirframe={overrides.airframeType ?? 'quadcopter_x'}
              externalReport={terrainReport}
              onReportReady={(rep) => {
                setTerrainReport(rep);
                onTerrainReportReady?.(rep);
              }}
              onOpenFull3D={(rep) => {
                setTerrainReport(rep);
                onOpenTerrainIn3D?.(rep);
              }}
              onAuditUpdate={() => onRefreshAudit()}
            />
          )}

          {/* SUB-PANEL 0D: Frequency Response (Bode PM/GM) & 400 Hz FFT Harmonic Notch Analyzer */}
          {subPanel === 'frequency' && (
            <FrequencyAnalysisPanel
              apiBase={apiBase}
              activeAirframe={overrides.airframeType ?? 'quadcopter_x'}
              selectedScenarioId={selectedScenarioId}
              activeReport={report}
              externalReport={frequencyReport}
              onReportReady={(rep) => setFrequencyReport(rep)}
              onAuditUpdate={() => onRefreshAudit()}
            />
          )}

          {/* SUB-PANEL 0E: Persistent Release & Regression Archive + Trend Charts + Historical Diff */}
          {subPanel === 'archive' && (
            <RegressionArchivePanel
              apiBase={apiBase}
              activeAirframe={overrides.airframeType ?? 'quadcopter_x'}
              selectedScenarioId={selectedScenarioId}
              activeReport={report}
              externalArchive={archiveResult}
              externalDiff={archiveDiff}
              onArchiveUpdate={(arch) => setArchiveResult(arch)}
              onAuditUpdate={() => onRefreshAudit()}
            />
          )}

          {/* SUB-PANEL 1: 3-Expert GNC Council + Telemetry Claim Verifier */}
          {subPanel === 'council' && (
            <>
              {report && council ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        3-Uzmanlı GNC Uçuşa Elverişlilik Onayı
                      </div>
                      <div className="mt-0.5 flex items-baseline gap-2">
                        <span
                          className={`font-mono text-base font-bold ${
                            council.overallSignoff === 'GO'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : council.overallSignoff === 'CONDITIONAL_GO'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {council.overallSignoff === 'GO'
                            ? '● GO — UÇUŞA HAZIR'
                            : council.overallSignoff === 'CONDITIONAL_GO'
                              ? '▲ KOŞULLU GO'
                              : '✖ NO-GO'}
                        </span>
                        <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                          Konsensüs {council.consensusScore}/100
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleDownloadCertificate}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Sertifika (.md)</span>
                    </button>
                  </div>

                  {/* 3 Experts */}
                  <div className="space-y-2">
                    {council.experts.map((ex) => (
                      <div
                        key={ex.role}
                        className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {ex.role}
                            <span className="font-normal text-slate-500 dark:text-slate-400 ml-1.5">
                              · {ex.domain}
                            </span>
                          </span>
                          <span
                            className={`font-mono tabular-nums font-semibold shrink-0 ${
                              ex.verdict === 'GO'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : ex.verdict === 'WARN'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {ex.verdict} {ex.score}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {ex.summary}
                        </p>
                      </div>
                    ))}
                  </div>

                  {/* Evidence-Backed Claim Verifier */}
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                        <span>Fiziksel Kanıt Doğrulayıcı (Claim Verifier)</span>
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {claims.filter((c) => c.status === 'VERIFIED').length}/{claims.length} kanıtlandı
                      </span>
                    </div>

                    <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border border-slate-200 dark:border-slate-800 rounded-md">
                      {claims.map((c) => (
                        <div key={c.id} className="px-3 py-2 text-xs space-y-0.5">
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-slate-800 dark:text-slate-200 leading-snug">
                              {c.claim}
                            </span>
                            <span
                              className={`font-mono text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                                c.status === 'VERIFIED'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : c.status === 'PARTIAL'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {c.status === 'VERIFIED'
                                ? '● KANIT'
                                : c.status === 'PARTIAL'
                                  ? '▲ KISMİ'
                                  : '✖ HATA'}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {c.evidence} · Eşik: {c.threshold}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Konsey ve kanıt incelemesi için önce bir doğrulama koşusu çalıştırın.
                </p>
              )}
            </>
          )}

          {/* SUB-PANEL 2: Monte Carlo Stress & Domain Randomization */}
          {subPanel === 'montecarlo' && (
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Monte Carlo Stres & Domain Randomization
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Rüzgar, batarya SoC, yük ve motor verimini rastgeleleştirerek P05/P50/P95 istatistiksel zarf çıkarır.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="aeroverify-run-mc-btn"
                  disabled={mcLoading}
                  onClick={() => void handleRunMonteCarlo()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{mcLoading ? 'Stres Koşuluyor…' : 'Monte Carlo Başlat'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="inline-flex items-center gap-1 p-0.5 rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  {[12, 16, 24].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setMcRunsCount(n)}
                      className={`px-2 py-1 rounded text-[11px] font-mono cursor-pointer ${
                        mcRunsCount === n
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {n} koşu
                    </button>
                  ))}
                </div>

                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={mcUseVerifiedPid}
                    onChange={(e) => setMcUseVerifiedPid(e.target.checked)}
                    className="accent-cyan-600"
                  />
                  <span>Doğrulanmış PID ile test et</span>
                </label>
              </div>

              {mcError && (
                <div role="alert" className="px-3 py-2 rounded-md border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
                  {mcError}
                </div>
              )}

              {mcReport ? (
                <div data-testid="aeroverify-mc-report" className="space-y-3">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                      <div className="text-[11px] text-slate-500">Geçme Oranı</div>
                      <div className={`font-mono tabular-nums text-lg font-bold ${mcReport.passRatePct >= 80 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                        %{mcReport.passRatePct.toFixed(1)}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {mcReport.passedRuns}/{mcReport.totalRuns} PASS
                      </div>
                    </div>
                    <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                      <div className="text-[11px] text-slate-500">P05 Min Voltaj</div>
                      <div className="font-mono tabular-nums text-lg font-bold text-slate-900 dark:text-slate-100">
                        {mcReport.envelope.p05MinBatteryV.toFixed(2)}V
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        P50 {mcReport.envelope.p50MinBatteryV.toFixed(2)}V
                      </div>
                    </div>
                    <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                      <div className="text-[11px] text-slate-500">P95 Motor Doyum</div>
                      <div className="font-mono tabular-nums text-lg font-bold text-slate-900 dark:text-slate-100">
                        %{mcReport.envelope.p95MotorSatPct.toFixed(1)}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        Ort. {mcReport.avgScore}/100
                      </div>
                    </div>
                    <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                      <div className="text-[11px] text-slate-500">P95 EKF Sapma</div>
                      <div className="font-mono tabular-nums text-lg font-bold text-slate-900 dark:text-slate-100">
                        {mcReport.envelope.p95EkfDriftM.toFixed(2)}m
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {mcReport.durationMs} ms
                      </div>
                    </div>
                  </div>

                  {/* Scatter Plot: Wind (m/s) vs Min Battery Voltage (V) */}
                  {(() => {
                    const w = 420;
                    const h = 165;
                    const pad = 24;
                    const winds = mcReport.runs.map((r) => r.windNorthMps);
                    const batts = mcReport.runs.map((r) => r.minBatteryV);
                    const minX = Math.min(...winds) - 0.8;
                    const maxX = Math.max(...winds) + 0.8;
                    const minY = Math.min(12.2, ...batts) - 0.2;
                    const maxY = Math.max(14.0, ...batts) + 0.2;
                    const sx = (v: number) => pad + ((v - minX) / Math.max(1e-6, maxX - minX)) * (w - pad * 2);
                    const sy = (v: number) => h - pad - ((v - minY) / Math.max(1e-6, maxY - minY)) * (h - pad * 2);
                    const limitY = sy(12.8);
                    return (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                          <span>Rüzgar (m/s) vs Min Batarya (V) Dağılımı</span>
                          <span>
                            <span className="text-emerald-600 dark:text-emerald-400">● PASS</span>
                            {' · '}
                            <span className="text-rose-500">● FAIL</span>
                          </span>
                        </div>
                        <svg
                          viewBox={`0 0 ${w} ${h}`}
                          role="img"
                          aria-label="Monte Carlo rüzgar ve batarya dağılım grafiği"
                          className="w-full h-[165px] rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                        >
                          <line x1={pad} y1={limitY} x2={w - pad} y2={limitY} stroke="#F59E0B" strokeDasharray="4 3" strokeWidth="1.2" />
                          <text x={w - pad - 62} y={Math.max(14, limitY - 4)} fontSize="8.5" fontFamily="monospace" fill="#D97706">
                            12.8V Eşik
                          </text>
                          {mcReport.runs.map((r) => {
                            const cx = sx(r.windNorthMps);
                            const cy = sy(r.minBatteryV);
                            const isWorst = r.seed === mcReport.worstRun.seed;
                            return (
                              <g key={r.seed}>
                                {isWorst && (
                                  <circle cx={cx} cy={cy} r="7" fill="none" stroke="#F59E0B" strokeWidth="1.5" />
                                )}
                                <circle
                                  cx={cx}
                                  cy={cy}
                                  r="3.8"
                                  fill={r.passed ? '#10B981' : '#F43F5E'}
                                  fillOpacity="0.88"
                                />
                              </g>
                            );
                          })}
                          <text x="6" y="13" fontSize="8.5" fontFamily="monospace" fill="#64748B">
                            {maxY.toFixed(1)}V
                          </text>
                          <text x="6" y={h - 6} fontSize="8.5" fontFamily="monospace" fill="#64748B">
                            {minY.toFixed(1)}V · Rüzgar [{minX.toFixed(1)}..{maxX.toFixed(1)} m/s]
                          </text>
                        </svg>
                      </div>
                    );
                  })()}

                  {/* Worst-Case Seed Diagnostic */}
                  <div className="p-2.5 rounded-md border border-amber-200 dark:border-amber-900/70 bg-amber-50/50 dark:bg-amber-950/20 text-[11px] font-mono tabular-nums space-y-0.5">
                    <div className="font-semibold text-amber-800 dark:text-amber-300">
                      En Zorlu Senaryo (Worst-Case Seed #{mcReport.worstRun.seed}) · {mcReport.worstRun.verdict} {mcReport.worstRun.score}/100
                    </div>
                    <div className="text-slate-600 dark:text-slate-400">
                      Rüzgar {mcReport.worstRun.windNorthMps} m/s · SoC %{(mcReport.worstRun.initialSoc * 100).toFixed(0)} · Motor %{(mcReport.worstRun.motorEfficiency * 100).toFixed(0)} · MinV {mcReport.worstRun.minBatteryV.toFixed(2)}V · EKF {mcReport.worstRun.maxEkfDriftM.toFixed(2)}m
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-6 text-center rounded-md border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  Henüz Monte Carlo stres analizi çalıştırılmadı. Yukarıdaki düğmeyle veya <code className="font-mono">/montecarlo 16</code> komutuyla C++20 SITL üzerinde çoklu dağılım testi başlatın.
                </div>
              )}
            </div>
          )}

          {/* SUB-PANEL 3: 6-Scenario Regression Benchmark Suite */}
          {subPanel === 'benchmark' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    6-Senaryo Otomatik Regresyon Benchmark Matrisi
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    MCP <code className="font-mono">run_regression_suite</code> ile tüm 6 senaryoyu tek seferde doğrular.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="aeroverify-run-benchmark-btn"
                  disabled={benchmarkLoading}
                  onClick={() => void handleRunRegressionSuite()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{benchmarkLoading ? 'Koşuluyor…' : 'Tüm 6 Senaryoyu Doğrula'}</span>
                </button>
              </div>

              {benchmarkRows.length > 0 ? (
                <div className="space-y-2">
                  <div className="text-xs font-mono text-slate-600 dark:text-slate-300 flex items-center justify-between">
                    <span>
                      Sonuç:{' '}
                      <strong className="text-emerald-600 dark:text-emerald-400">
                        {benchmarkRows.filter((r) => r.finalVerdict === 'PASS').length}/{benchmarkRows.length} PASS
                      </strong>
                    </span>
                    {benchmarkTotalMs !== null && <span>Toplam süre: {benchmarkTotalMs} ms</span>}
                  </div>
                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-md">
                    <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400">
                          <th className="py-2 px-2.5">Senaryo</th>
                          <th className="py-2 px-2">Taban → Final</th>
                          <th className="py-2 px-2">İter</th>
                          <th className="py-2 px-2">Min V</th>
                          <th className="py-2 px-2">EKF</th>
                          <th className="py-2 px-2">CRC</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {benchmarkRows.map((row) => (
                          <tr
                            key={row.scenarioId}
                            onClick={() => onSelectScenario(row.scenarioId)}
                            className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                          >
                            <td className="py-2 px-2.5 text-slate-800 dark:text-slate-200 font-semibold">
                              {row.scenarioId}
                            </td>
                            <td className="py-2 px-2 whitespace-nowrap">
                              <span className="text-slate-500">{row.initialScore}</span>
                              {' → '}
                              <span
                                className={
                                  row.finalVerdict === 'PASS'
                                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                    : 'text-amber-600 dark:text-amber-400 font-semibold'
                                }
                              >
                                {row.finalVerdict} {row.finalScore}
                              </span>
                            </td>
                            <td className="py-2 px-2 text-slate-600 dark:text-slate-400">{row.iterations}</td>
                            <td className="py-2 px-2 text-slate-700 dark:text-slate-300">{row.minBatteryV.toFixed(2)}V</td>
                            <td className="py-2 px-2 text-slate-700 dark:text-slate-300">{row.maxEkfDriftM.toFixed(2)}m</td>
                            <td className="py-2 px-2 text-emerald-600 dark:text-emerald-400">
                              %{row.crcIntegrityPct.toFixed(0)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="p-6 text-center rounded-md border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  Henüz regresyon matrisi çalıştırılmadı. Yukarıdaki düğmeye basarak veya solda <code className="font-mono">/benchmark</code> yazarak tüm 6 senaryoyu gerçek C++20/Python çekirdeğinde test edin.
                </div>
              )}
            </div>
          )}

          {/* SUB-PANEL 3: Persistent Verified Flight Memory */}
          {subPanel === 'memory' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Kalıcı Uçuş Hafızası (Verified Flight Memory)
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Başarılı parametre setlerini oturumlar arasında saklayın ve ajan bağlamına dahil edin.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="aeroverify-save-memory-btn"
                  disabled={!report}
                  onClick={() => handleSaveCurrentToMemory()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                  <span>Mevcut Raporu Kaydet</span>
                </button>
              </div>

              {memories.length > 0 ? (
                <div className="space-y-2 max-h-[460px] overflow-y-auto trim-scroll">
                  {memories.map((mem) => (
                    <div
                      key={mem.id}
                      className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => onSelectScenario(mem.scenarioId)}
                          className="font-semibold text-slate-900 dark:text-slate-100 hover:text-cyan-600 dark:hover:text-cyan-400 text-left cursor-pointer"
                        >
                          {mem.scenarioName}
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                            {mem.initialScore} → {mem.finalVerdict} {mem.finalScore}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDeleteMemory(mem.id)}
                            aria-label="Hafıza kaydını sil"
                            className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                        {mem.lesson}
                      </p>
                      <div className="font-mono text-[11px] text-cyan-700 dark:text-cyan-400">
                        {mem.keyDiffs}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-6 text-center rounded-md border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  Henüz kayıtlı uçuş hafızası yok. Doğrulanmış bir raporu altın referans olarak kaydetmek için yukarıdaki düğmeyi kullanın.
                </div>
              )}
            </div>
          )}

          {/* SUB-PANEL 5: Multi-Airframe Automated CI/CD Verification Gate */}
          {subPanel === 'cigate' && (
            <CiGatePanel
              apiBase={apiBase}
              onAuditUpdate={() => onRefreshAudit()}
            />
          )}
        </div>
      </section>
    </div>
  );
};
