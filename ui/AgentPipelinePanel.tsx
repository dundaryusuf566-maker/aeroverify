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
import { t } from './i18n';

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
    label: 'Log to release',
    stepsCount: 5,
    summary: 'Log analysis → SITL → Monte Carlo → council → CI/CD',
  },
  {
    id: 'full_release_chain',
    label: 'Full certification',
    stepsCount: 4,
    summary: 'SITL → Monte Carlo → GNC council → CI/CD gate',
  },
  {
    id: 'rapid_tune_chain',
    label: 'Quick fix',
    stepsCount: 3,
    summary: 'Closed-loop SITL → Monte Carlo → GNC council',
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
        throw new Error(json.error || t('Could not run the autonomous verification chain.'));
      }
      setLocalReport(json.data);
      if (onReportReady) onReportReady(json.data);
      if (json.data.verifiedReport && onApplyVerifiedReport) {
        onApplyVerifiedReport(json.data.verifiedReport);
      }
      if (json.audit && onAuditUpdate) onAuditUpdate(json.audit);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Unknown chain execution error.'));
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
      <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-ink-200 dark:border-ink-800">
        <div>
          <h4 className="text-xs font-semibold text-ink-900 dark:text-ink-100 inline-flex items-center gap-1.5">
            <Workflow className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
            <span>{t('Multi-step autonomous agent chain (tool chaining)')}</span>
          </h4>
          <p className="text-[12px] text-ink-500 dark:text-ink-400 mt-0.5">
            {t('Passes data automatically from flight-log diagnosis to closed-loop SITL, Monte Carlo P05/P95 with the verified PID, and the CI/CD gate.')}
          </p>
        </div>
        <button
          type="button"
          data-testid="aeroverify-pipeline-run-btn"
          disabled={running}
          onClick={() => void handleRunPipeline()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Play className="w-3.5 h-3.5" />
          <span>{running ? t('Running chain…') : t('Start autonomous chain')}</span>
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
                  ? 'border-brand-500 bg-brand-50/70 dark:bg-brand-950/40'
                  : 'border-ink-200 dark:border-ink-800 bg-ink-50/60 dark:bg-ink-950/60 hover:border-ink-300 dark:hover:border-ink-700'
              }`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                <span className="font-semibold text-[12px] text-ink-900 dark:text-ink-100 leading-tight">
                  {t(item.label)}
                </span>
                <span className="font-mono text-[12px] text-brand-700 dark:text-brand-400 whitespace-nowrap shrink-0">
                  {item.stepsCount} {t('steps')}
                </span>
              </div>
              <div className="text-[12px] text-ink-500 dark:text-ink-400 mt-1 leading-snug">
                {t(item.summary)}
              </div>
            </button>
          );
        })}
      </div>

      {/* Compact Pipeline Options */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/60 text-[12px]">
        <div className="flex items-center gap-2">
          <span className="text-ink-500 dark:text-ink-400">{t('Airframe:')}</span>
          <span className="font-mono font-semibold text-brand-700 dark:text-brand-400">
            {activeAirframe}
          </span>
        </div>

        {preset === 'log_to_release_chain' && (
          <div className="flex items-center gap-1.5">
            <span className="text-ink-500 dark:text-ink-400">Log:</span>
            {(['bin', 'ulg'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => setLogFormat(fmt)}
                className={`px-2 py-0.5 rounded border font-mono text-[12px] cursor-pointer ${
                  logFormat === fmt
                    ? 'border-brand-500 bg-brand-50 dark:bg-brand-950/50 text-brand-700 dark:text-brand-300'
                    : 'border-ink-200 dark:border-ink-700 text-ink-500'
                }`}
              >
                .{fmt}
              </button>
            ))}
          </div>
        )}

        <label className="inline-flex items-center gap-1.5 text-ink-600 dark:text-ink-300">
          <span>Monte Carlo:</span>
          <select
            value={monteCarloRuns}
            onChange={(e) => setMonteCarloRuns(Number(e.target.value) || 8)}
            className="px-1.5 py-0.5 rounded border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-950 font-mono text-[12px]"
          >
            <option value={6}>{t('6 runs')}</option>
            <option value={8}>{t('8 runs')}</option>
            <option value={12}>{t('12 runs')}</option>
            <option value={16}>{t('16 runs')}</option>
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
                    ? t('● Chain complete: RELEASE_READY')
                    : `▲ ${report.overallStatus} — ${report.releaseSignoff}`}
                </div>
                <div className="font-mono tabular-nums text-[12px] text-ink-600 dark:text-ink-400">
                  {report.passedSteps}/{report.totalSteps} {t('steps passed ·')} {report.airframeLabel} · {report.resolvedScenarioId} · {report.totalDurationMs} ms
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
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-ink-300 dark:border-ink-700 bg-white dark:bg-ink-900 text-[12px] font-mono text-ink-700 dark:text-ink-200 hover:bg-ink-50 dark:hover:bg-ink-800 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                <span>{t('Certificate .md')}</span>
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
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-ink-300 dark:border-ink-700 bg-white dark:bg-ink-900 text-[12px] font-mono text-ink-700 dark:text-ink-200 hover:bg-ink-50 dark:hover:bg-ink-800 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>JUnit .xml</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowCertPreview((v) => !v)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-brand-500/60 bg-brand-50/70 dark:bg-brand-950/40 text-[12px] font-mono text-brand-800 dark:text-brand-300 cursor-pointer"
              >
                <FileCode2 className="w-3 h-3" />
                <span>{showCertPreview ? t('Hide preview') : t('Preview report')}</span>
              </button>
            </div>
          </div>

          {/* Step-by-Step Handoff Timeline */}
          <div className="space-y-2">
            {report.steps.map((step) => (
              <div
                key={step.stepIndex}
                data-testid={`aeroverify-pipeline-step-${step.kind}`}
                className="p-2.5 rounded-md border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/60 space-y-1"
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
                    <span className="font-mono text-[12px] text-ink-400">#{step.stepIndex}</span>
                    <span className="font-semibold text-ink-900 dark:text-ink-100">
                      {step.title}
                    </span>
                  </div>
                  <div className="inline-flex items-center gap-2 font-mono tabular-nums text-[12px] shrink-0">
                    <span className="text-brand-700 dark:text-brand-400">{step.toolName}</span>
                    <span className="text-ink-400">{step.durationMs} ms</span>
                  </div>
                </div>

                <div className="text-[12px] text-ink-700 dark:text-ink-300 leading-snug">
                  {step.outputSummary}
                </div>

                <div className="inline-flex items-center gap-1 text-[12px] font-mono text-ink-500 dark:text-ink-400">
                  <ArrowRight className="w-3 h-3 text-brand-600 dark:text-brand-400 shrink-0" />
                  <span>{step.handoffNote}</span>
                </div>
              </div>
            ))}
          </div>

          {showCertPreview && (
            <pre className="p-3 rounded-md bg-ink-950 text-ink-100 font-mono text-[12px] leading-relaxed overflow-x-auto max-h-[240px]">
              {report.artifacts.certificateMarkdown}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};
