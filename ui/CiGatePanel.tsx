import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileCode2,
  GitBranch,
  Play,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  AIRFRAME_CATALOG,
  type AeroMcpAuditEntry,
  type AirframeType,
  type CiVerificationGateReport,
} from './aeroVerify';
import { t, pct } from './i18n';

interface CiGatePanelProps {
  apiBase?: string;
  onAuditUpdate?: (entries: AeroMcpAuditEntry[]) => void;
}

const SCENARIO_OPTIONS: Array<{ id: string; shortLabel: string; colLabel: string }> = [
  { id: 'wind_energy_crisis', shortLabel: 'Wind & energy', colLabel: 'Wind' },
  { id: 'pid_oscillation_step', shortLabel: 'PID oscillation', colLabel: 'PID' },
  { id: 'gps_denied_urban', shortLabel: 'GPS outage', colLabel: 'GPS' },
  { id: 'actuator_sensor_fault', shortLabel: 'Motor/baro/compass', colLabel: 'Fault' },
  { id: 'mission_geofence_rtl', shortLabel: 'Waypoint & Geofence', colLabel: 'Geofence' },
  { id: 'nominal_hover', shortLabel: 'Nominal', colLabel: 'Nominal' },
];

export const CiGatePanel: React.FC<CiGatePanelProps> = ({ apiBase = '', onAuditUpdate }) => {
  const [selectedAirframes, setSelectedAirframes] = useState<AirframeType[]>([
    'quadcopter_x',
    'hexacopter_heavy',
    'fixed_wing',
    'vtol_quadplane',
  ]);
  const [selectedScenarios, setSelectedScenarios] = useState<string[]>([
    'wind_energy_crisis',
    'actuator_sensor_fault',
    'mission_geofence_rtl',
  ]);
  const [minPassScore, setMinPassScore] = useState(85);
  const [includeMonteCarlo, setIncludeMonteCarlo] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<CiVerificationGateReport | null>(null);
  const [artifactView, setArtifactView] = useState<'none' | 'yaml' | 'junit'>('none');

  const toggleAirframe = (id: AirframeType) => {
    setSelectedAirframes((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((x) => x !== id) : prev;
      }
      return [...prev, id];
    });
  };

  const toggleScenario = (id: string) => {
    setSelectedScenarios((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((x) => x !== id) : prev;
      }
      return [...prev, id];
    });
  };

  const handleRunGate = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/api/aeroverify/ci-gate/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          airframes: selectedAirframes,
          scenarios: selectedScenarios,
          minPassScore,
          minPassRatePct: 100,
          requireZeroCrcErrors: true,
          requireZeroGeofenceBreaches: true,
          includeMonteCarlo,
          monteCarloRuns: 8,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        data?: CiVerificationGateReport;
        audit?: AeroMcpAuditEntry[];
        error?: string;
      };
      if (!res.ok || !json.ok || !json.data) {
        throw new Error(json.error || t('Could not run the CI/CD verification gate.'));
      }
      setReport(json.data);
      if (json.audit && onAuditUpdate) onAuditUpdate(json.audit);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Unknown CI/CD error.'));
    } finally {
      setRunning(false);
    }
  };

  const downloadText = (filename: string, content: string, mime: string) => {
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
    <div data-testid="aeroverify-cigate-panel" className="space-y-4 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-ink-200 dark:border-ink-800">
        <div>
          <h4 className="text-xs font-semibold text-ink-900 dark:text-ink-100 inline-flex items-center gap-1.5">
            <GitBranch className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
            <span>{t('Automatic CI/CD multi-airframe verification gate')}</span>
          </h4>
          <p className="text-[12px] text-ink-500 dark:text-ink-400 mt-0.5">
            {t('Runs real C++20/Python verification across the selected airframes × SITL scenarios and produces an exit code (0/1), JUnit XML and a GitHub Actions workflow.')}
          </p>
        </div>
        <button
          type="button"
          data-testid="aeroverify-cigate-run-btn"
          disabled={running}
          onClick={() => void handleRunGate()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Play className="w-3.5 h-3.5" />
          <span>
            {running
              ? t('Gate running ({0})…', { 0: selectedAirframes.length * selectedScenarios.length })
              : t('Run the CI/CD gate ({0}×{1})', { 0: selectedAirframes.length, 1: selectedScenarios.length })}
          </span>
        </button>
      </div>

      {/* Airframes + Scenarios + Threshold Configuration */}
      <div className="grid grid-cols-1 gap-2.5">
        <div className="p-2.5 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-50/70 dark:bg-ink-950/60 space-y-2">
          <div className="text-[12px] font-semibold text-ink-700 dark:text-ink-300">
            {t('Airframes (')}{selectedAirframes.length}/4)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {AIRFRAME_CATALOG.map((af) => {
              const checked = selectedAirframes.includes(af.id);
              return (
                <button
                  key={af.id}
                  type="button"
                  data-testid={`aeroverify-cigate-af-${af.id}`}
                  onClick={() => toggleAirframe(af.id)}
                  className={`px-2 py-1 rounded border text-[12px] font-medium transition-colors cursor-pointer ${
                    checked
                      ? 'border-brand-500 bg-brand-50 dark:bg-brand-950/50 text-brand-800 dark:text-brand-300'
                      : 'border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 text-ink-500 dark:text-ink-400'
                  }`}
                >
                  {af.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-2.5 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-50/70 dark:bg-ink-950/60 space-y-2">
          <div className="text-[12px] font-semibold text-ink-700 dark:text-ink-300">
            {t('SITL scenarios (')}{selectedScenarios.length}/6)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {SCENARIO_OPTIONS.map((sc) => {
              const checked = selectedScenarios.includes(sc.id);
              return (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => toggleScenario(sc.id)}
                  className={`px-2 py-1 rounded border text-[12px] font-medium transition-colors cursor-pointer ${
                    checked
                      ? 'border-brand-500 bg-brand-50 dark:bg-brand-950/50 text-brand-800 dark:text-brand-300'
                      : 'border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 text-ink-500 dark:text-ink-400'
                  }`}
                >
                  {t(sc.shortLabel)}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Threshold Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-md border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/60 text-[12px]">
        <label className="inline-flex items-center gap-2 text-ink-600 dark:text-ink-300">
          <span>{t('Min score threshold:')}</span>
          <input
            type="number"
            min={50}
            max={100}
            value={minPassScore}
            onChange={(e) => setMinPassScore(Math.max(50, Math.min(100, Number(e.target.value) || 85)))}
            className="w-14 px-1.5 py-0.5 rounded border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-950 font-mono tabular-nums"
          />
          <span className="font-mono text-ink-400">/100</span>
        </label>

        <label className="inline-flex items-center gap-1.5 text-ink-600 dark:text-ink-300 cursor-pointer">
          <input
            type="checkbox"
            checked={includeMonteCarlo}
            onChange={(e) => setIncludeMonteCarlo(e.target.checked)}
            className="accent-brand-600"
          />
          <span>{t('Include the Monte Carlo P95 gate (8 runs)')}</span>
        </label>
      </div>

      {error && (
        <div role="alert" className="px-3 py-2 rounded border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Certification Result */}
      {report && (
        <div data-testid="aeroverify-cigate-report" className="space-y-3">
          {/* Release Signoff Banner */}
          <div
            className={`p-3 rounded-md border flex flex-wrap items-center justify-between gap-2 ${
              report.gateStatus === 'PASS'
                ? 'border-emerald-300 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30'
                : 'border-rose-300 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30'
            }`}
          >
            <div className="flex items-center gap-2">
              {report.gateStatus === 'PASS' ? (
                <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              )}
              <div>
                <div
                  className={`font-mono text-xs font-bold ${
                    report.gateStatus === 'PASS'
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {report.gateStatus === 'PASS'
                    ? t('● PASS: ready to release (RELEASE_READY)')
                    : t('✖ FAIL: release blocked (BLOCKED)')}
                </div>
                <div className="font-mono tabular-nums text-[12px] text-ink-600 dark:text-ink-400">
                  Exit Code {report.exitCode} · {report.summary.passedCells}/{report.summary.totalCells} {t('cells passed · avg.')} {report.summary.avgScore}/100 · CRC {pct(report.summary.crcIntegrityPct.toFixed(0))} · {report.summary.totalDurationMs} ms
                </div>
              </div>
            </div>

            {/* Artifact Downloads */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="aeroverify-cigate-junit-btn"
                onClick={() => downloadText('aeroverify-junit.xml', report.junitXml, 'application/xml')}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-ink-300 dark:border-ink-700 bg-white dark:bg-ink-900 text-[12px] font-mono text-ink-700 dark:text-ink-200 hover:bg-ink-50 dark:hover:bg-ink-800 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                <span>JUnit .xml</span>
              </button>
              <button
                type="button"
                data-testid="aeroverify-cigate-yaml-btn"
                onClick={() =>
                  downloadText('aeroverify-sitl-gate.yml', report.githubActionsYaml, 'text/yaml')
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-ink-300 dark:border-ink-700 bg-white dark:bg-ink-900 text-[12px] font-mono text-ink-700 dark:text-ink-200 hover:bg-ink-50 dark:hover:bg-ink-800 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                <span>GitHub .yml</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setArtifactView((v) => (v === 'yaml' ? 'junit' : v === 'junit' ? 'none' : 'yaml'))
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-brand-500/60 bg-brand-50/70 dark:bg-brand-950/40 text-[12px] font-mono text-brand-800 dark:text-brand-300 cursor-pointer"
              >
                <FileCode2 className="w-3 h-3" />
                <span>{artifactView === 'none' ? t('Preview YAML / XML') : artifactView === 'yaml' ? t('Show JUnit') : t('Hide')}</span>
              </button>
            </div>
          </div>

          {/* Gate Rules Checklist */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {report.rules.map((rule) => (
              <div
                key={rule.id}
                className="px-2.5 py-2 rounded border border-ink-200 dark:border-ink-800 bg-ink-50/60 dark:bg-ink-950/60 flex items-start gap-2"
              >
                {rule.passed ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 leading-snug">
                  <div className="text-[12px] font-medium text-ink-800 dark:text-ink-200">
                    {rule.label}
                  </div>
                  <div className="font-mono tabular-nums text-[12px] text-ink-500 dark:text-ink-400 mt-0.5">
                    {rule.detail}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Airframe x Scenario Certification Matrix */}
          <div className="overflow-x-auto rounded-md border border-ink-200 dark:border-ink-800">
            <table className="w-full text-left border-collapse font-mono tabular-nums text-[12px]">
              <thead className="bg-ink-50 dark:bg-ink-950 text-ink-500 dark:text-ink-400 border-b border-ink-200 dark:border-ink-800">
                <tr>
                  <th className="px-2 py-1.5 font-semibold">{t('Airframe')}</th>
                  {report.summary.scenariosTested.map((sid) => {
                    const meta = SCENARIO_OPTIONS.find((s) => s.id === sid);
                    return (
                      <th key={sid} className="px-2 py-1.5 font-semibold whitespace-nowrap" title={meta ? t(meta.shortLabel) : sid}>
                        {meta ? t(meta.colLabel) : sid}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100 dark:divide-ink-800/80">
                {report.summary.airframesTested.map((afId) => {
                  const afMeta = AIRFRAME_CATALOG.find((a) => a.id === afId);
                  return (
                    <tr key={afId} className="bg-white dark:bg-ink-900/50">
                      <td className="px-2 py-1.5 font-sans font-semibold text-ink-800 dark:text-ink-200 whitespace-nowrap">
                        {afMeta?.shortLabel ?? afId}{' '}
                        <span className="font-mono text-[12px] font-normal text-ink-400">
                          #{afMeta?.mavType ?? 2}
                        </span>
                      </td>
                      {report.summary.scenariosTested.map((sid) => {
                        const cell = report.matrix.find(
                          (c) => c.airframeType === afId && c.scenarioId === sid
                        );
                        if (!cell) return <td key={sid} className="px-2 py-2 text-ink-400">—</td>;
                        return (
                          <td key={sid} className="px-2 py-2 whitespace-nowrap">
                            <div
                              className={`font-semibold ${
                                cell.passedGate
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {cell.passedGate ? 'PASS' : 'FAIL'} {cell.finalScore}
                            </div>
                            <div className="text-[12px] text-ink-500 dark:text-ink-400">
                              {cell.totalIterations}it · {cell.minBatteryV.toFixed(1)}V
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Optional YAML / JUnit Preview */}
          {artifactView !== 'none' && (
            <pre className="p-3 rounded-md bg-ink-950 text-ink-100 font-mono text-[12px] leading-relaxed overflow-x-auto max-h-[240px]">
              {artifactView === 'yaml' ? report.githubActionsYaml : report.junitXml}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};
