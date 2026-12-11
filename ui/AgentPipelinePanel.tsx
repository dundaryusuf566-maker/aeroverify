import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  FileCode2,
  Play,
  ShieldAlert,
  ShieldCheck,
  Workflow,
  XCircle,
} from 'lucide-react';
import type {
  AeroClosedLoopReport,
  AeroMcpAuditEntry,
  AirframeType,
  AutonomousPipelineReport,
  PipelinePresetId,
} from './aeroVerify';

interface AgentPipelinePanelProps {
  apiBase?: string;
  selectedScenarioId: string;
  activeAirframe: AirframeType;
  maxIterations: number;
  externalReport?: AutonomousPipelineReport | null;
  onReportReady?: (report: AutonomousPipelineReport) => void;
  onApplyVerifiedReport?: (report: AeroClosedLoopReport) => void;
  onAuditUpdate?: (entries: AeroMcpAuditEntry[]) => void;
}

const PIPELINE_PRESETS: Array<{
  id: PipelinePresetId;
  label: string;
  stepsCount: number;
  summary: string;
}> = [
  {
    id: 'log_to_release_chain',
    label: 'Kayıttan Sürüme',
    stepsCount: 5,
    summary: 'Log Analizi → SITL → Monte Carlo → Konsey → CI/CD',
  },
  {
    id: 'full_release_chain',
    label: 'Tam Sertifikasyon',
    stepsCount: 4,
    summary: 'SITL → Monte Carlo → GNC Konseyi → CI/CD Kapısı',
  },
  {
    id: 'rapid_tune_chain',
    label: 'Hızlı İyileştirme',
    stepsCount: 3,
    summary: 'Kapalı Döngü SITL → Monte Carlo → GNC Konseyi',
  },
];

export const AgentPipelinePanel: React.FC<AgentPipelinePanelProps> = ({
  apiBase = '',
  selectedScenarioId,
  activeAirframe,
  maxIterations,
  externalReport = null,
  onReportReady,
  onApplyVerifiedReport,
  onAuditUpdate,
}) => {
  const [preset, setPreset] = useState<PipelinePresetId>('log_to_release_chain');
  const [logFormat, setLogFormat] = useState<'bin' | 'ulg'>('bin');
  const [monteCarloRuns, setMonteCarloRuns] = useState<number>(8);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localReport, setLocalReport] = useState<AutonomousPipelineReport | null>(null);
  const [showCertPreview, setShowCertPreview] = useState(false);

  const report = localReport ?? externalReport;

  const handleRunPipeline = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/api/aeroverify/pipeline/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          preset,
          airframeType: activeAirframe,
          scenarioId: selectedScenarioId,
          logFormat,
          monteCarloRuns,
          maxIterations,
          minPassScore: 85,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        data?: AutonomousPipelineReport;
        audit?: AeroMcpAuditEntry[];
        error?: string;
      };
      if (!res.ok || !json.ok || !json.data) {
        throw new Error(json.error || 'Otonom doğrulama zinciri çalıştırılamadı.');
      }
      setLocalReport(json.data);
      if (onReportReady) onReportReady(json.data);
      if (json.data.verifiedReport && onApplyVerifiedReport) {
        onApplyVerifiedReport(json.data.verifiedReport);
      }
      if (json.audit && onAuditUpdate) onAuditUpdate(json.audit);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bilinmeyen zincir yürütme hatası.');
    } finally {
      setRunning(false);
    }
  };

  const downloadFile = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div data-testid="aeroverify-pipeline-panel" className="space-y-4 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
            <Workflow className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
            <span>Çok Adımlı Otonom Ajan Zinciri (Tool Chaining)</span>
          </h4>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Uçuş kaydı teşhisinden kapalı döngü SITL’e, doğrulanmış PID ile Monte Carlo P05/P95’e ve CI/CD kapısına otomatik veri aktarımı.
          </p>
        </div>
        <button
          type="button"
          data-testid="aeroverify-pipeline-run-btn"
          disabled={running}
          onClick={() => void handleRunPipeline()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Play className="w-3.5 h-3.5" />
          <span>{running ? 'Zincir Yürütülüyor…' : 'Otonom Zinciri Başlat'}</span>
        </button>
      </div>

      {/* Preset Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {PIPELINE_PRESETS.map((item) => {
          const active = preset === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`aeroverify-pipeline-preset-${item.id}`}
              onClick={() => setPreset(item.id)}
              className={`p-2.5 rounded-md border text-left transition-colors cursor-pointer ${
                active
                  ? 'border-cyan-500 bg-cyan-50/70 dark:bg-cyan-950/40'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                <span className="font-semibold text-[11px] text-slate-900 dark:text-slate-100 leading-tight">
                  {item.label}
                </span>
                <span className="font-mono text-[10px] text-cyan-700 dark:text-cyan-400 whitespace-nowrap shrink-0">
                  {item.stepsCount} adım
                </span>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                {item.summary}
              </div>
            </button>
          );
        })}
      </div>

      {/* Compact Pipeline Options */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 text-[11px]">
        <div className="flex items-center gap-2">
          <span className="text-slate-500 dark:text-slate-400">Gövde:</span>
          <span className="font-mono font-semibold text-cyan-700 dark:text-cyan-400">
            {activeAirframe}
          </span>
        </div>

        {preset === 'log_to_release_chain' && (
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 dark:text-slate-400">Log:</span>
            {(['bin', 'ulg'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => setLogFormat(fmt)}
                className={`px-2 py-0.5 rounded border font-mono text-[10px] cursor-pointer ${
                  logFormat === fmt
                    ? 'border-cyan-500 bg-cyan-50 dark:bg-cyan-950/50 text-cyan-700 dark:text-cyan-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-500'
                }`}
              >
                .{fmt}
              </button>
            ))}
          </div>
        )}

        <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
          <span>Monte Carlo:</span>
          <select
            value={monteCarloRuns}
            onChange={(e) => setMonteCarloRuns(Number(e.target.value) || 8)}
            className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
          >
            <option value={6}>6 koşu</option>
            <option value={8}>8 koşu</option>
            <option value={12}>12 koşu</option>
            <option value={16}>16 koşu</option>
          </select>
        </label>
      </div>

      {error && (
        <div role="alert" className="px-3 py-2 rounded border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Chained Execution Report */}
      {report && (
        <div data-testid="aeroverify-pipeline-report" className="space-y-3">
          {/* Overall Signoff Banner */}
          <div
            className={`p-3 rounded-md border flex flex-wrap items-center justify-between gap-2 ${
              report.overallStatus === 'PASS'
                ? 'border-emerald-300 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30'
                : report.overallStatus === 'WARN'
                  ? 'border-amber-300 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30'
                  : 'border-rose-300 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30'
            }`}
          >
            <div className="flex items-center gap-2">
              {report.overallStatus === 'PASS' ? (
                <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              )}
              <div>
                <div
                  className={`font-mono text-xs font-bold ${
                    report.overallStatus === 'PASS'
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : report.overallStatus === 'WARN'
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {report.overallStatus === 'PASS'
                    ? '● ZİNCİR TAMAMLANDI — RELEASE_READY'
                    : `▲ ${report.overallStatus} — ${report.releaseSignoff}`}
                </div>
                <div className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-400">
                  {report.passedSteps}/{report.totalSteps} adım geçti · {report.airframeLabel} · {report.resolvedScenarioId} · {report.totalDurationMs} ms
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="aeroverify-pipeline-cert-btn"
                onClick={() =>
                  downloadFile(
                    `aeroverify_chain_${report.airframeType}_${report.resolvedScenarioId}.md`,
                    report.artifacts.certificateMarkdown,
                    'text/markdown;charset=utf-8'
                  )
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-mono text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                <span>Sertifika .md</span>
              </button>
              {report.artifacts.junitXml && (
                <button
                  type="button"
                  onClick={() =>
                    downloadFile(
                      `aeroverify_chain_${report.airframeType}.xml`,
                      report.artifacts.junitXml!,
                      'application/xml'
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-mono text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>JUnit .xml</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowCertPreview((v) => !v)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-cyan-500/60 bg-cyan-50/70 dark:bg-cyan-950/40 text-[11px] font-mono text-cyan-800 dark:text-cyan-300 cursor-pointer"
              >
                <FileCode2 className="w-3 h-3" />
                <span>{showCertPreview ? 'Önizlemeyi Gizle' : 'Rapor Önizle'}</span>
              </button>
            </div>
          </div>

          {/* Step-by-Step Handoff Timeline */}
          <div className="space-y-2">
            {report.steps.map((step) => (
              <div
                key={step.stepIndex}
                data-testid={`aeroverify-pipeline-step-${step.kind}`}
                className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 min-w-0">
                    {step.status === 'PASS' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : step.status === 'WARN' ? (
                      <ShieldAlert className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    )}
                    <span className="font-mono text-[10px] text-slate-400">#{step.stepIndex}</span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {step.title}
                    </span>
                  </div>
                  <div className="inline-flex items-center gap-2 font-mono tabular-nums text-[10px] shrink-0">
                    <span className="text-cyan-700 dark:text-cyan-400">{step.toolName}</span>
                    <span className="text-slate-400">{step.durationMs} ms</span>
                  </div>
                </div>

                <div className="text-[11px] text-slate-700 dark:text-slate-300 leading-snug">
                  {step.outputSummary}
                </div>

                <div className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  <ArrowRight className="w-3 h-3 text-cyan-600 dark:text-cyan-400 shrink-0" />
                  <span>{step.handoffNote}</span>
                </div>
              </div>
            ))}
          </div>

          {showCertPreview && (
            <pre className="p-3 rounded-md bg-slate-950 text-slate-100 font-mono text-[11px] leading-relaxed overflow-x-auto max-h-[240px]">
              {report.artifacts.certificateMarkdown}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};
