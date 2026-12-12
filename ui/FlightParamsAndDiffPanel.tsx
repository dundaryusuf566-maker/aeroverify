import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  FileCode2,
  GitCompare,
  Play,
  Sliders,
} from 'lucide-react';
import {
  AIRFRAME_CATALOG,
  type AeroClosedLoopReport,
  type AirframeType,
} from './aeroVerify';
import {
  buildPx4ParamsFromReport,
  compareFlightSnapshots,
  createSnapshotFromReport,
  type FlightVersionDiffReport,
  type FlightVersionSummary,
} from './px4ParamsAndDiff';
import { t } from './i18n';

interface FlightParamsAndDiffPanelProps {
  apiBase: string;
  report: AeroClosedLoopReport | null;
  selectedAirframe: AirframeType;
  selectedScenarioId: string;
  onRefreshAudit?: () => void;
}

type ParamsSubView = 'ardupilot' | 'px4' | 'diff';

export const FlightParamsAndDiffPanel: React.FC<FlightParamsAndDiffPanelProps> = ({
  apiBase,
  report,
  selectedAirframe,
  selectedScenarioId,
  onRefreshAudit,
}) => {
  const [subView, setSubView] = useState<ParamsSubView>('ardupilot');
  const [copiedKey, setCopiedKey] = useState<'ardupilot' | 'px4' | null>(null);

  // Live C++20 A/B comparison controls
  const [airframeA, setAirframeA] = useState<AirframeType>('quadcopter_x');
  const [modeA, setModeA] = useState<'baseline' | 'verified'>('baseline');
  const [airframeB, setAirframeB] = useState<AirframeType>('vtol_quadplane');
  const [modeB, setModeB] = useState<'baseline' | 'verified'>('verified');
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [diffReport, setDiffReport] = useState<FlightVersionDiffReport | null>(null);
  const [diffSource, setDiffSource] = useState<'local' | 'live'>('local');
  const [diffParamTab, setDiffParamTab] = useState<'px4' | 'ardupilot'>('px4');
  const [onlyChanged, setOnlyChanged] = useState(true);

  const px4ParamsText = useMemo(() => {
    if (!report) return '';
    return buildPx4ParamsFromReport(report, selectedAirframe);
  }, [report, selectedAirframe]);

  const px4MetaChips = useMemo(() => {
    if (!px4ParamsText) return [];
    const lines = px4ParamsText.split('\n').filter((l) => l && !l.startsWith('#'));
    const map = new Map<string, string>();
    for (const l of lines) {
      const cols = l.split('\t');
      if (cols.length >= 4) map.set(cols[2], cols[3]);
    }
    return [
      { label: 'SYS_AUTOSTART', value: map.get('SYS_AUTOSTART') ?? '4001' },
      { label: 'MAV_TYPE', value: map.get('MAV_TYPE') ?? '2' },
      { label: 'MC_ROLL_P', value: map.get('MC_ROLL_P') ?? '—' },
      { label: 'COM_LOW_BAT_ACT', value: map.get('COM_LOW_BAT_ACT') ?? '0' },
      { label: 'GF_ACTION', value: map.get('GF_ACTION') ?? '0' },
    ];
  }, [px4ParamsText]);

  const handleCopy = async (kind: 'ardupilot' | 'px4') => {
    const text = kind === 'px4' ? px4ParamsText : report?.ardupilotParams ?? '';
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopiedKey(kind);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleDownloadText = (content: string, filename: string, mime = 'text/plain;charset=utf-8') => {
    if (!content) return;
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCompareLocalBaselineVsVerified = () => {
    if (!report) return;
    const verifiedSnap = createSnapshotFromReport(
      report,
      selectedAirframe,
      t('{0} (verified)', { 0: AIRFRAME_CATALOG.find((a) => a.id === selectedAirframe)?.label ?? selectedAirframe })
    );

    const firstIterPid = (report.iterations?.[0]?.appliedPid ?? {}) as Record<string, unknown>;
    const baselineMockReport: AeroClosedLoopReport = {
      ...report,
      finalVerdict: report.initialVerdict,
      finalScore: report.initialScore,
      totalIterations: 1,
      bestRun: {
        ...report.bestRun,
        pid: Object.keys(firstIterPid).length > 0 ? firstIterPid : report.bestRun.pid,
        metrics: report.baselineMetrics,
      },
    };
    const baselineSnap: FlightVersionSummary = {
      ...createSnapshotFromReport(
        baselineMockReport,
        selectedAirframe,
        t('{0} (baseline)', { 0: AIRFRAME_CATALOG.find((a) => a.id === selectedAirframe)?.label ?? selectedAirframe })
      ),
      ardupilotParams: report.ardupilotParams
        .split('\n')
        .map((line) => {
          for (const d of report.overallParamDiffs) {
            if (d.param === 'maxTiltDeg' && line.startsWith('ANGLE_MAX,')) {
              return `ANGLE_MAX,${Math.round(Number(d.before) * 100)}`;
            }
            if (d.param === 'rollP' && line.startsWith('ATC_ANG_RLL_P,')) {
              return `ATC_ANG_RLL_P,${Number(d.before).toFixed(4)}`;
            }
            if (d.param === 'batteryFailsafeAction' && line.startsWith('BATT_FS_LOW_ACT,')) {
              return `BATT_FS_LOW_ACT,${String(d.before).toUpperCase() === 'NONE' ? 0 : 2}`;
            }
            if (d.param === 'geofenceAction' && line.startsWith('FENCE_ENABLE,')) {
              return `FENCE_ENABLE,${String(d.before).toUpperCase() === 'NONE' ? 0 : 1}`;
            }
          }
          return line;
        })
        .join('\n'),
    };

    setDiffError(null);
    setDiffSource('local');
    setDiffReport(compareFlightSnapshots(baselineSnap, verifiedSnap));
  };

  const handleRunLiveCompare = async () => {
    setDiffLoading(true);
    setDiffError(null);
    try {
      const res = await fetch(`${apiBase}/api/aeroverify/compare`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenarioId: selectedScenarioId,
          airframeA,
          airframeB,
          modeA,
          modeB,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        data?: FlightVersionDiffReport;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.data) {
        throw new Error(json.error || t('Could not run the version comparison.'));
      }
      setDiffSource('live');
      setDiffReport(json.data);
      onRefreshAudit?.();
    } catch (err) {
      setDiffError(err instanceof Error ? err.message : t('Version comparison failed.'));
    } finally {
      setDiffLoading(false);
    }
  };

  const activeDiffRows = useMemo(() => {
    if (!diffReport) return [];
    const list = diffParamTab === 'px4' ? diffReport.px4ParamDiffs : diffReport.ardupilotParamDiffs;
    return onlyChanged ? list.filter((r) => r.status !== 'UNCHANGED') : list;
  }, [diffReport, diffParamTab, onlyChanged]);

  return (
    <section className="p-4 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/70 space-y-4">
      {/* Top Format / Diff Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-ink-200 dark:border-ink-800">
        <div className="inline-flex items-center gap-1 p-1 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-50 dark:bg-ink-950/70">
          <button
            type="button"
            data-testid="aeroverify-format-ardupilot"
            onClick={() => setSubView('ardupilot')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              subView === 'ardupilot'
                ? 'bg-white dark:bg-ink-800 text-ink-900 dark:text-white border border-ink-200 dark:border-ink-700'
                : 'text-ink-600 dark:text-ink-400 hover:text-ink-900 dark:hover:text-ink-200'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>ArduPilot .param</span>
          </button>
          <button
            type="button"
            data-testid="aeroverify-format-px4"
            onClick={() => setSubView('px4')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              subView === 'px4'
                ? 'bg-white dark:bg-ink-800 text-ink-900 dark:text-white border border-ink-200 dark:border-ink-700'
                : 'text-ink-600 dark:text-ink-400 hover:text-ink-900 dark:hover:text-ink-200'
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5" />
            <span>PX4 .params (QGC)</span>
          </button>
          <button
            type="button"
            data-testid="aeroverify-format-diff"
            onClick={() => {
              setSubView('diff');
              if (!diffReport && report) {
                handleCompareLocalBaselineVsVerified();
              }
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              subView === 'diff'
                ? 'bg-white dark:bg-ink-800 text-ink-900 dark:text-white border border-ink-200 dark:border-ink-700'
                : 'text-ink-600 dark:text-ink-400 hover:text-ink-900 dark:hover:text-ink-200'
            }`}
          >
            <GitCompare className="w-3.5 h-3.5" />
            <span>{t('Version & flight diff')}</span>
          </button>
        </div>

        {subView === 'ardupilot' && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy('ardupilot')}
              disabled={!report?.ardupilotParams}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-900 hover:bg-ink-100 dark:hover:bg-ink-800 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {copiedKey === 'ardupilot' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedKey === 'ardupilot' ? t('Copied') : t('Copy')}</span>
            </button>
            <button
              type="button"
              onClick={() =>
                handleDownloadText(
                  report?.ardupilotParams ?? '',
                  `aeroverify_${selectedAirframe}_${report?.scenarioId ?? 'verified'}.param`
                )
              }
              disabled={!report?.ardupilotParams}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('Download .param')}</span>
            </button>
          </div>
        )}

        {subView === 'px4' && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy('px4')}
              disabled={!px4ParamsText}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-900 hover:bg-ink-100 dark:hover:bg-ink-800 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {copiedKey === 'px4' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedKey === 'px4' ? t('Copied') : t('Copy')}</span>
            </button>
            <button
              type="button"
              data-testid="aeroverify-download-px4"
              onClick={() =>
                handleDownloadText(
                  px4ParamsText,
                  `aeroverify_px4_${selectedAirframe}_${report?.scenarioId ?? 'verified'}.params`
                )
              }
              disabled={!px4ParamsText}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('Download PX4 .params')}</span>
            </button>
          </div>
        )}
      </div>

      {/* VIEW 1: ArduPilot .param */}
      {subView === 'ardupilot' && (
        <div className="space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-ink-900 dark:text-ink-100">
              {t('Verified ArduPilot / Mission Planner parameters (.param)')}
            </h3>
            <p className="text-xs text-ink-500 dark:text-ink-400">
              {t('Final PID, lean/speed, battery ECO_RTL, geofence and EKF/optical-flow parameters that passed closed-loop verification.')}
            </p>
          </div>
          <pre className="p-4 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-950 text-emerald-300 font-mono text-xs overflow-x-auto leading-relaxed">
            {report?.ardupilotParams || t('# No verification output yet.')}
          </pre>
        </div>
      )}

      {/* VIEW 2: PX4 .params (QGroundControl 5-column TSV) */}
      {subView === 'px4' && (
        <div className="space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-ink-900 dark:text-ink-100">
              {t('Verified PX4 Autopilot / QGroundControl parameters (.params)')}
            </h3>
            <p className="text-xs text-ink-500 dark:text-ink-400">
              {t('Official 5-column QGroundControl TSV format (Vehicle-Id, Component-Id, Name, Value, MAV_PARAM_TYPE 6=INT32 / 9=FLOAT32).')}
            </p>
          </div>

          {px4MetaChips.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {px4MetaChips.map((chip) => (
                <div
                  key={chip.label}
                  className="px-2.5 py-2 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-50/70 dark:bg-ink-950/50"
                >
                  <div className="text-[12px] font-mono text-ink-500 dark:text-ink-400">
                    {chip.label}
                  </div>
                  <div className="text-xs font-mono font-semibold text-brand-700 dark:text-brand-400 mt-0.5 tabular-nums">
                    {chip.value}
                  </div>
                </div>
              ))}
            </div>
          )}

          <pre
            data-testid="aeroverify-px4-preview"
            className="p-4 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-950 text-sky-300 font-mono text-xs overflow-x-auto leading-relaxed"
          >
            {px4ParamsText || t('# No verification output yet.')}
          </pre>
        </div>
      )}

      {/* VIEW 3: Flight & Release Version Diff Comparator */}
      {subView === 'diff' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-ink-900 dark:text-ink-100">
                {t('Version & flight diff comparison')}
              </h3>
              <p className="text-xs text-ink-500 dark:text-ink-400">
                {t('A/B-compare two airframe profiles, or the baseline vs the verified flight, on the C++20 SITL and review the KPI and ArduPilot/PX4 parameter differences.')}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="aeroverify-diff-local-baseline"
                disabled={!report}
                onClick={handleCompareLocalBaselineVsVerified}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-900 text-ink-700 dark:text-ink-200 hover:bg-ink-100 dark:hover:bg-ink-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <span>{t('Current baseline vs verified')}</span>
              </button>
              <button
                type="button"
                data-testid="aeroverify-diff-run-ab"
                disabled={diffLoading}
                onClick={() => void handleRunLiveCompare()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{diffLoading ? t('Comparing…') : t('Run C++20 A/B compare')}</span>
              </button>
            </div>
          </div>

          {/* A vs B Selectors */}
          <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-2.5 items-center p-3 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-50/70 dark:bg-ink-950/40">
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-[12px] min-w-0">
                <span className="text-[12px] font-medium uppercase tracking-wide text-ink-500 dark:text-ink-400">
                  {t('Version A (base airframe)')}
                </span>
                <select
                  aria-label={t('Version A airframe')}
                  value={airframeA}
                  onChange={(e) => setAirframeA(e.target.value as AirframeType)}
                  className="px-2 py-1.5 rounded border border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 font-mono text-xs text-ink-900 dark:text-ink-100 cursor-pointer"
                >
                  {AIRFRAME_CATALOG.map((af) => (
                    <option key={af.id} value={af.id}>
                      {af.shortLabel}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[12px] min-w-0">
                <span className="text-[12px] font-medium uppercase tracking-wide text-ink-500 dark:text-ink-400">
                  {t('Version A mode')}
                </span>
                <select
                  aria-label={t('Version A mode')}
                  value={modeA}
                  onChange={(e) => setModeA(e.target.value as 'baseline' | 'verified')}
                  className="px-2 py-1.5 rounded border border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 font-mono text-xs text-ink-900 dark:text-ink-100 cursor-pointer"
                >
                  <option value="baseline">{t('Baseline (before)')}</option>
                  <option value="verified">{t('Verified')}</option>
                </select>
              </label>
            </div>

            <div className="hidden md:flex items-center justify-center text-ink-400">
              <ArrowRight className="w-4 h-4" />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-[12px] min-w-0">
                <span className="text-[12px] font-medium uppercase tracking-wide text-ink-500 dark:text-ink-400">
                  {t('Version B (candidate airframe)')}
                </span>
                <select
                  aria-label={t('Version B airframe')}
                  value={airframeB}
                  onChange={(e) => setAirframeB(e.target.value as AirframeType)}
                  className="px-2 py-1.5 rounded border border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 font-mono text-xs text-ink-900 dark:text-ink-100 cursor-pointer"
                >
                  {AIRFRAME_CATALOG.map((af) => (
                    <option key={af.id} value={af.id}>
                      {af.shortLabel}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[12px] min-w-0">
                <span className="text-[12px] font-medium uppercase tracking-wide text-ink-500 dark:text-ink-400">
                  {t('Version B mode')}
                </span>
                <select
                  aria-label={t('Version B mode')}
                  value={modeB}
                  onChange={(e) => setModeB(e.target.value as 'baseline' | 'verified')}
                  className="px-2 py-1.5 rounded border border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 font-mono text-xs text-ink-900 dark:text-ink-100 cursor-pointer"
                >
                  <option value="verified">{t('Verified')}</option>
                  <option value="baseline">{t('Baseline (before)')}</option>
                </select>
              </label>
            </div>
          </div>

          {diffError && (
            <div className="p-3 rounded-md border border-rose-500/40 bg-rose-50/70 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300">
              {diffError}
            </div>
          )}

          {diffReport && (
            <div className="space-y-4">
              {/* Verdict & Export Banner */}
              <div className="p-3 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-50/70 dark:bg-ink-950/50 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      data-testid="aeroverify-diff-verdict"
                      data-diff-source={diffSource}
                      className={`font-mono text-xs font-bold ${
                        diffReport.overallStatus === 'IMPROVED'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : diffReport.overallStatus === 'REGRESSED'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-sky-600 dark:text-sky-400'
                      }`}
                    >
                      ● {diffReport.overallStatus}
                    </span>
                    <span className="font-mono text-[12px] text-ink-500 dark:text-ink-400">
                      {diffReport.versionA.label} → {diffReport.versionB.label}
                    </span>
                    <span className="font-mono text-[12px] px-1.5 py-0.5 rounded bg-ink-200/80 dark:bg-ink-800 text-ink-600 dark:text-ink-300">
                      {diffSource === 'live' ? t('Live C++20 A/B') : t('Local baseline → final')}
                    </span>
                  </div>
                  <p className="text-xs text-ink-600 dark:text-ink-300">{diffReport.summary}</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    handleDownloadText(
                      diffReport.markdownReport,
                      `aeroverify_diff_${diffReport.versionA.airframeType}_vs_${diffReport.versionB.airframeType}.md`,
                      'text/markdown;charset=utf-8'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 text-ink-800 dark:text-ink-200 hover:bg-ink-100 dark:hover:bg-ink-800 cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t('Diff report (.md)')}</span>
                </button>
              </div>

              {/* Physical KPI Delta Table */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-ink-800 dark:text-ink-200">
                    {t('Physical KPI diff table')}
                  </div>
                  <div className="rounded-md border border-ink-200 dark:border-ink-800 overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[12px] font-mono">
                      <thead className="bg-ink-50 dark:bg-ink-950/70 text-ink-500 dark:text-ink-400 border-b border-ink-200 dark:border-ink-800">
                        <tr>
                          <th className="px-2.5 py-1.5 font-medium">{t('Metric')}</th>
                          <th className="px-2.5 py-1.5 font-medium">{t('Version A')}</th>
                          <th className="px-2.5 py-1.5 font-medium">{t('Version B')}</th>
                          <th className="px-2.5 py-1.5 font-medium">{t('Diff (Δ)')}</th>
                          <th className="px-2.5 py-1.5 font-medium text-right">{t('Status')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-ink-100 dark:divide-ink-800/80">
                        {diffReport.metricDeltas.map((m) => (
                          <tr key={m.key} className="bg-white dark:bg-ink-900/40">
                            <td className="px-2.5 py-1.5 font-sans text-ink-800 dark:text-ink-200">
                              {m.label}
                            </td>
                            <td className="px-2.5 py-1.5 tabular-nums text-ink-500 dark:text-ink-400">
                              {m.before}
                              {m.unit}
                            </td>
                            <td className="px-2.5 py-1.5 tabular-nums font-semibold text-ink-900 dark:text-ink-100">
                              {m.after}
                              {m.unit}
                            </td>
                            <td className="px-2.5 py-1.5 tabular-nums">
                              <span
                                className={
                                  m.status === 'IMPROVED'
                                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                    : m.status === 'REGRESSED'
                                      ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                      : 'text-ink-400'
                                }
                              >
                                {m.delta > 0 ? '+' : ''}
                                {m.delta}
                                {m.unit}
                              </span>
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-semibold">
                              <span
                                className={
                                  m.status === 'IMPROVED'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : m.status === 'REGRESSED'
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-ink-400'
                                }
                              >
                                {m.status === 'IMPROVED' ? t('Improved') : m.status === 'REGRESSED' ? t('Regressed') : 'AYNI'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Parameter Diff Table (PX4 & ArduPilot) */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-ink-800 dark:text-ink-200">
                      {t('Parameter diff (')}{diffParamTab === 'px4' ? `PX4: ${diffReport.changedPx4Count}` : `ArduPilot: ${diffReport.changedArdupilotCount}`} {t('changes)')}
                    </div>
                    <div className="flex items-center gap-2 text-[12px]">
                      <div className="inline-flex rounded border border-ink-200 dark:border-ink-700 overflow-hidden font-mono">
                        <button
                          type="button"
                          onClick={() => setDiffParamTab('px4')}
                          className={`px-2 py-0.5 cursor-pointer ${
                            diffParamTab === 'px4'
                              ? 'bg-brand-600 text-white'
                              : 'bg-ink-50 dark:bg-ink-900 text-ink-600 dark:text-ink-400'
                          }`}
                        >
                          PX4
                        </button>
                        <button
                          type="button"
                          onClick={() => setDiffParamTab('ardupilot')}
                          className={`px-2 py-0.5 cursor-pointer ${
                            diffParamTab === 'ardupilot'
                              ? 'bg-brand-600 text-white'
                              : 'bg-ink-50 dark:bg-ink-900 text-ink-600 dark:text-ink-400'
                          }`}
                        >
                          ArduPilot
                        </button>
                      </div>
                      <label className="inline-flex items-center gap-1 text-ink-600 dark:text-ink-400 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={onlyChanged}
                          onChange={(e) => setOnlyChanged(e.target.checked)}
                          className="accent-brand-600"
                        />
                        <span>{t('Changes only')}</span>
                      </label>
                    </div>
                  </div>
                  <div className="rounded-md border border-ink-200 dark:border-ink-800 overflow-x-auto max-h-[340px] overflow-y-auto trim-scroll">
                    <table className="w-full text-left border-collapse text-[12px] font-mono">
                      <thead className="bg-ink-50 dark:bg-ink-950/70 text-ink-500 dark:text-ink-400 border-b border-ink-200 dark:border-ink-800 sticky top-0">
                        <tr>
                          <th className="px-2.5 py-1.5 font-medium">{t('Parameter')}</th>
                          <th className="px-2.5 py-1.5 font-medium">A</th>
                          <th className="px-2.5 py-1.5 font-medium">B</th>
                          <th className="px-2.5 py-1.5 font-medium text-right">{t('Status')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-ink-100 dark:divide-ink-800/80">
                        {activeDiffRows.length > 0 ? (
                          activeDiffRows.map((p) => (
                            <tr key={p.name} className="bg-white dark:bg-ink-900/40">
                              <td className="px-2.5 py-1.5 text-ink-900 dark:text-ink-100 font-semibold">
                                {p.name}
                              </td>
                              <td className="px-2.5 py-1.5 tabular-nums text-ink-500 dark:text-ink-400">
                                {p.before ?? '—'}
                              </td>
                              <td className="px-2.5 py-1.5 tabular-nums text-ink-900 dark:text-ink-100">
                                {p.after ?? '—'}
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-semibold">
                                <span
                                  className={
                                    p.status === 'ADDED'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : p.status === 'REMOVED'
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : p.status === 'CHANGED'
                                          ? 'text-amber-600 dark:text-amber-400'
                                          : 'text-ink-400'
                                  }
                                >
                                  {p.status === 'ADDED'
                                    ? t('+ Added')
                                    : p.status === 'REMOVED'
                                      ? t('− Removed')
                                      : p.status === 'CHANGED'
                                        ? t('Δ Changed')
                                        : 'AYNI'}
                                </span>
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={4} className="px-3 py-4 text-center text-ink-500 dark:text-ink-400 font-sans">
                              {t('No parameter differences between the two versions in this format.')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
