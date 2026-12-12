import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  GitCompare,
  PlusCircle,
  RefreshCw,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  AIRFRAME_CATALOG,
  type AeroClosedLoopReport,
  type AirframeType,
  type ArchiveQueryResult,
  type ArchivedReleaseDiffReport,
} from './aeroVerify';
import {
  ARCHIVE_TREND_METRICS,
  buildArchiveTrendSvgGeometry,
  type ArchiveTrendMetricKey,
} from './archiveTrendMath';
import { buildPx4ParamsFromReport } from './px4ParamsAndDiff';
import { t, pct } from './i18n';

interface RegressionArchivePanelProps {
  apiBase: string;
  activeAirframe: AirframeType;
  selectedScenarioId: string;
  activeReport: AeroClosedLoopReport | null;
  externalArchive?: ArchiveQueryResult | null;
  externalDiff?: ArchivedReleaseDiffReport | null;
  onArchiveUpdate?: (archive: ArchiveQueryResult) => void;
  onAuditUpdate?: () => void;
}

const SCENARIO_FILTER_OPTIONS = [
  { id: 'all', label: 'All scenarios' },
  { id: 'wind_energy_crisis', label: 'Wind & battery' },
  { id: 'pid_oscillation_step', label: 'PID oscillation' },
  { id: 'gps_denied_urban', label: 'GPS outage & EKF' },
  { id: 'mission_geofence_rtl', label: 'Mission & geofence/NFZ' },
  { id: 'actuator_sensor_fault', label: 'Motor/baro/compass fault' },
  { id: 'nominal_hover', label: 'Nominal hover' },
];

export const RegressionArchivePanel: React.FC<RegressionArchivePanelProps> = ({
  apiBase,
  activeAirframe,
  selectedScenarioId,
  activeReport,
  externalArchive,
  externalDiff,
  onArchiveUpdate,
  onAuditUpdate,
}) => {
  const [airframeFilter, setAirframeFilter] = useState<string>('all');
  const [scenarioFilter, setScenarioFilter] = useState<string>('all');
  const [metricKey, setMetricKey] = useState<ArchiveTrendMetricKey>('score');
  const [releaseTag, setReleaseTag] = useState<string>('v1.6.1');
  const [releaseNote, setReleaseNote] = useState<string>('');
  const [archive, setArchive] = useState<ArchiveQueryResult | null>(externalArchive ?? null);
  const [entryAId, setEntryAId] = useState<string>('');
  const [entryBId, setEntryBId] = useState<string>('');
  const [diffReport, setDiffReport] = useState<ArchivedReleaseDiffReport | null>(externalDiff ?? null);
  const [diffParamTab, setDiffParamTab] = useState<'ardupilot' | 'px4'>('ardupilot');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [diffLoading, setDiffLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  useEffect(() => {
    if (externalArchive) {
      setArchive(externalArchive);
    }
  }, [externalArchive]);

  useEffect(() => {
    if (externalDiff) {
      setDiffReport(externalDiff);
      setEntryAId(externalDiff.entryAId);
      setEntryBId(externalDiff.entryBId);
    }
  }, [externalDiff]);

  const fetchArchive = async (af = airframeFilter, sc = scenarioFilter) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (af && af !== 'all') params.set('airframeType', af);
      if (sc && sc !== 'all') params.set('scenarioId', sc);
      const res = await fetch(`${apiBase}/api/aeroverify/archive/list?${params.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.ok || !json.data) {
        throw new Error(json.error || t('Could not load the version archive.'));
      }
      const next = json.data as ArchiveQueryResult;
      setArchive(next);
      onArchiveUpdate?.(next);
      onAuditUpdate?.();

      // Default A (oldest) vs B (newest) for instant historical diff
      if (next.series.length >= 2) {
        const oldestId = next.series[0].id;
        const newestId = next.series[next.series.length - 1].id;
        setEntryAId((prev) => (prev && next.entries.some((e) => e.id === prev) ? prev : oldestId));
        setEntryBId((prev) => (prev && next.entries.some((e) => e.id === prev) ? prev : newestId));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Archive query error.'));
    } finally {
      setLoading(false);
    }
  };

  const runHistoricalDiff = async (idA: string, idB: string) => {
    if (!idA || !idB) return;
    setDiffLoading(true);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/api/aeroverify/archive/diff`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entryAId: idA, entryBId: idB }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok || !json.data) {
        throw new Error(json.error || t('Past-version comparison failed.'));
      }
      setDiffReport(json.data as ArchivedReleaseDiffReport);
      onAuditUpdate?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Diff error.'));
    } finally {
      setDiffLoading(false);
    }
  };

  // Auto-load archive on first open
  useEffect(() => {
    if (!archive && !loading) {
      void fetchArchive('all', 'all');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-run initial diff once default A & B are populated
  useEffect(() => {
    if (!diffReport && !diffLoading && entryAId && entryBId && entryAId !== entryBId) {
      void runHistoricalDiff(entryAId, entryBId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryAId, entryBId]);

  const handleRecordActiveFlight = async () => {
    setSaving(true);
    setError(null);
    setSaveNotice(null);
    try {
      const best = activeReport?.bestRun;
      const metrics = best?.metrics;
      const px4Params = activeReport ? buildPx4ParamsFromReport(activeReport) : undefined;
      const payload = {
        releaseTag: releaseTag.trim() || `v1.6.${(archive?.totalInStore ?? 6) + 1}`,
        notes:
          releaseNote.trim() ||
          (activeReport
            ? t('{0} closed-loop verification record ({1} {2}/100).', { 0: activeReport.scenarioName, 1: best?.summary.verdict ?? 'PASS', 2: best?.summary.score ?? 100 })
            : t('{0} manual version archive record.', { 0: selectedScenarioId })),
        source: activeReport ? 'closed_loop' : 'manual',
        scenarioId: activeReport?.scenarioId ?? selectedScenarioId,
        airframeType: activeReport?.airframeType ?? activeAirframe,
        verdict: best?.summary.verdict ?? 'PASS',
        score: best?.summary.score ?? 98,
        iterations: activeReport?.iterations.length ?? 2,
        minBatteryV: metrics?.minBatteryV ?? 14.24,
        endSocPct: metrics?.endSocPct ?? 55.2,
        maxMotorSaturationPct: metrics?.maxMotorSaturationPct ?? 66.5,
        rollOvershootPct: metrics?.rollOvershootPct ?? 4.6,
        settlingTimeS: metrics?.settlingTimeS ?? 0.88,
        maxEkfDriftM: metrics?.maxEkfDriftM ?? 0.92,
        maxAltitudeErrorM: metrics?.maxAltitudeErrorM ?? 0.34,
        nfzBreaches: metrics?.noFlyZoneBreached ? 1 : 0,
        geofenceBreaches: metrics?.geofenceBreachCount ?? (metrics?.geofenceBreached ? 1 : 0),
        crcIntegrityPct: activeReport?.mavlinkAudit.integrityPct ?? 100,
        ardupilotParams: activeReport?.ardupilotParams,
        px4Params,
        pid: activeReport?.iterations[activeReport.iterations.length - 1]?.appliedPid,
      };

      const res = await fetch(`${apiBase}/api/aeroverify/archive/record`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.ok || !json.data) {
        throw new Error(json.error || t('Could not save the version to the archive.'));
      }
      const recorded = json.data as { entry: { id: string; releaseTag: string }; archive: ArchiveQueryResult };
      setSaveNotice(t('{0} saved to the permanent archive.', { 0: recorded.entry.releaseTag }));
      setReleaseNote('');
      // Increment suggested tag cleanly
      const match = recorded.entry.releaseTag.match(/^(.*?)(\d+)$/);
      if (match) {
        setReleaseTag(`${match[1]}${Number(match[2]) + 1}`);
      }
      // Refresh with active filters
      await fetchArchive(airframeFilter, scenarioFilter);
      setEntryBId(recorded.entry.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Save error.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteEntry = async (id: string) => {
    setError(null);
    try {
      const res = await fetch(`${apiBase}/api/aeroverify/archive/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || t('Could not delete the archive record.'));
      }
      await fetchArchive(airframeFilter, scenarioFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Delete error.'));
    }
  };

  const handleDownloadDiffMarkdown = () => {
    if (!diffReport) return;
    const blob = new Blob([diffReport.markdownReport], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aeroverify_diff_${diffReport.releaseTagA}_vs_${diffReport.releaseTagB}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeMetricSpec = useMemo(
    () => ARCHIVE_TREND_METRICS.find((m) => m.key === metricKey) ?? ARCHIVE_TREND_METRICS[0],
    [metricKey]
  );

  const trendGeo = useMemo(
    () => buildArchiveTrendSvgGeometry(archive?.series ?? [], metricKey, 480, 192),
    [archive, metricKey]
  );

  const focusedNode = useMemo(() => {
    if (trendGeo.nodes.length === 0) return null;
    if (selectedNodeId) {
      const found = trendGeo.nodes.find((n) => n.id === selectedNodeId);
      if (found) return found;
    }
    return trendGeo.nodes[trendGeo.nodes.length - 1];
  }, [trendGeo.nodes, selectedNodeId]);

  const activeParamDiffRows = useMemo(() => {
    if (!diffReport) return [];
    const rows = diffParamTab === 'ardupilot' ? diffReport.ardupilotParamDiffs : diffReport.px4ParamDiffs;
    return rows.filter((r) => r.status !== 'UNCHANGED');
  }, [diffReport, diffParamTab]);

  return (
    <div className="space-y-3.5" data-testid="aeroverify-archive-panel">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="text-xs font-semibold text-ink-900 dark:text-ink-100 inline-flex items-center gap-1.5">
            <Archive className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
            <span>{t('Version & regression archive (trend + past diff)')}</span>
          </h4>
          <p className="text-[12px] text-ink-500 dark:text-ink-400 mt-0.5">
            {t('Permanent on-disk version log (')}<code className="font-mono text-[12px]">regression_archive.json</code>{t('), metric trend curves over time and a parameter/KPI diff check between any two past versions.')}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void fetchArchive(airframeFilter, scenarioFilter)}
          disabled={loading}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-ink-200 dark:border-ink-700 text-[12px] text-ink-700 dark:text-ink-200 hover:bg-ink-100 dark:hover:bg-ink-800 cursor-pointer whitespace-nowrap"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          <span>{t('Refresh')}</span>
        </button>
      </div>

      {/* Record New Release Snapshot Card */}
      <div className="p-3 rounded-lg border border-ink-200 dark:border-ink-800 bg-ink-50/70 dark:bg-ink-950/60 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
          <span className="font-semibold text-ink-800 dark:text-ink-200">
            {t('Save the current verification to the archive')}
          </span>
          <span className="font-mono text-[12px] text-ink-500 whitespace-nowrap">
            {activeReport
              ? `${activeReport.scenarioId} · ${activeReport.bestRun.summary.verdict} ${activeReport.bestRun.summary.score}/100`
              : `${selectedScenarioId} · ${activeAirframe}`}
          </span>
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <input
              type="text"
              data-testid="aeroverify-archive-tag-input"
              value={releaseTag}
              onChange={(e) => setReleaseTag(e.target.value)}
              placeholder={t('Version tag (e.g. v1.6.1)')}
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded border border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 font-mono text-xs text-ink-900 dark:text-ink-100"
            />
            <button
              type="button"
              data-testid="aeroverify-archive-record-btn"
              disabled={saving}
              onClick={() => void handleRecordActiveFlight()}
              className="shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <PlusCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{saving ? t('Saving…') : t('Archive version')}</span>
            </button>
          </div>
          <input
            type="text"
            data-testid="aeroverify-archive-note-input"
            value={releaseNote}
            onChange={(e) => setReleaseNote(e.target.value)}
            placeholder={t('Version note (optional, e.g. wind PID + notch filter sign-off)')}
            className="w-full px-2.5 py-1.5 rounded border border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 text-xs text-ink-900 dark:text-ink-100"
          />
        </div>

        {saveNotice && (
          <div
            data-testid="aeroverify-archive-save-notice"
            className="text-[12px] font-mono text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{saveNotice}</span>
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="px-3 py-2 rounded-md border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Filter Bar + 4 KPI Summary Cards */}
      {archive && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select
              aria-label={t('Airframe filter')}
              value={airframeFilter}
              onChange={(e) => {
                const next = e.target.value;
                setAirframeFilter(next);
                void fetchArchive(next, scenarioFilter);
              }}
              className="px-2.5 py-1.5 rounded border border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 text-xs text-ink-800 dark:text-ink-100"
            >
              <option value="all">{t('All airframes')}</option>
              {AIRFRAME_CATALOG.map((af) => (
                <option key={af.id} value={af.id}>
                  {af.shortLabel}
                </option>
              ))}
            </select>

            <select
              aria-label={t('Scenario filter')}
              value={scenarioFilter}
              onChange={(e) => {
                const next = e.target.value;
                setScenarioFilter(next);
                void fetchArchive(airframeFilter, next);
              }}
              className="px-2.5 py-1.5 rounded border border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 text-xs text-ink-800 dark:text-ink-100"
            >
              {SCENARIO_FILTER_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {t(opt.label)}
                </option>
              ))}
            </select>
          </div>

          <div
            data-testid="aeroverify-archive-kpis"
            className="grid grid-cols-2 gap-2"
          >
            <div className="p-2.5 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/60">
              <div className="text-[12px] text-ink-500 whitespace-nowrap">{t('Archived versions')}</div>
              <div className="font-mono tabular-nums text-sm font-bold text-ink-900 dark:text-ink-100 mt-0.5 whitespace-nowrap">
                {archive.filteredCount} / {archive.totalInStore}
              </div>
              <div className="font-mono text-[12px] text-ink-500 whitespace-nowrap">
                {t('Saved as JSON on disk')}
              </div>
            </div>

            <div className="p-2.5 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/60">
              <div className="text-[12px] text-ink-500 whitespace-nowrap">{t('PASS rate')}</div>
              <div className="font-mono tabular-nums text-sm font-bold text-emerald-600 dark:text-emerald-400 mt-0.5 whitespace-nowrap">
                {pct(archive.passRatePct.toFixed(0))}
              </div>
              <div className="font-mono text-[12px] text-ink-500 whitespace-nowrap">
                Ort: {archive.avgScore.toFixed(1)}/100
              </div>
            </div>

            <div className="p-2.5 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/60">
              <div className="text-[12px] text-ink-500 whitespace-nowrap">{t('Last score & trend')}</div>
              <div className="font-mono tabular-nums text-sm font-bold text-brand-600 dark:text-brand-400 mt-0.5 whitespace-nowrap">
                {archive.latestScore !== null ? `${archive.latestScore}/100` : '—'}
              </div>
              <div
                className={`font-mono text-[12px] whitespace-nowrap ${
                  archive.scoreTrendDelta >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                }`}
              >
                {archive.scoreTrendDelta >= 0 ? '+' : ''}
                {archive.scoreTrendDelta.toFixed(0)} {t('points total')}
              </div>
            </div>

            <div className="p-2.5 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/60">
              <div className="text-[12px] text-ink-500 whitespace-nowrap">{t('Regression status')}</div>
              <div
                className={`font-mono text-sm font-bold mt-0.5 whitespace-nowrap ${
                  archive.regressionAlert.detected
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {archive.regressionAlert.detected ? archive.regressionAlert.severity : t('Stable')}
              </div>
              <div className="font-mono text-[12px] text-ink-500 whitespace-nowrap">
                {archive.regressionAlert.detected
                  ? t('{0} warnings', { 0: archive.regressionAlert.reasons.length })
                  : t('No regressions')}
              </div>
            </div>
          </div>

          {archive.regressionAlert.detected && (
            <div className="p-2.5 rounded-lg border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>{archive.regressionAlert.headline}</span>
              </div>
              <ul className="list-disc pl-5 text-[12px] text-rose-700 dark:text-rose-300 space-y-0.5">
                {archive.regressionAlert.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Dark-Mode Multi-Metric Trend Chart SVG */}
          <div className="p-3 rounded-lg border border-ink-800 bg-ink-950 text-ink-100 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[12px] font-semibold text-brand-300 inline-flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5" />
                <span>{t('Version regression trend:')} {t(activeMetricSpec.label)}</span>
              </span>
              <span
                className={`font-mono text-[12px] whitespace-nowrap ${
                  trendGeo.isImproving ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {t('Slope:')} {trendGeo.slopePerRelease >= 0 ? '+' : ''}
                {trendGeo.slopePerRelease.toFixed(2)} {t(activeMetricSpec.unit)}{t('/version')}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {ARCHIVE_TREND_METRICS.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  data-testid={`aeroverify-trend-metric-${m.key}`}
                  onClick={() => setMetricKey(m.key)}
                  className={`px-2 py-1 rounded font-mono text-[12px] border cursor-pointer whitespace-nowrap ${
                    metricKey === m.key
                      ? 'border-brand-500 bg-brand-950/80 text-brand-200 font-semibold'
                      : 'border-ink-800 bg-ink-900 text-ink-400 hover:text-ink-200'
                  }`}
                >
                  {t(m.shortLabel)}
                </button>
              ))}
            </div>

            <svg
              data-testid="aeroverify-archive-trend-svg"
              viewBox={`0 0 ${trendGeo.width} ${trendGeo.height}`}
              className="w-full h-auto rounded bg-ink-950"
              role="img"
              aria-label={t('Version trend chart: {0}', { 0: t(activeMetricSpec.label) })}
            >
              <defs>
                <linearGradient id="archiveTrendFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={activeMetricSpec.strokeColor} stopOpacity="0.32" />
                  <stop offset="100%" stopColor={activeMetricSpec.strokeColor} stopOpacity="0.02" />
                </linearGradient>
              </defs>

              {/* Horizontal Gridlines */}
              {trendGeo.yTicks.map((tick, idx) => (
                <g key={idx}>
                  <line
                    x1={trendGeo.padL}
                    y1={tick.y}
                    x2={trendGeo.width - trendGeo.padR}
                    y2={tick.y}
                    stroke="#283030"
                    strokeWidth="1"
                  />
                  <text
                    x={trendGeo.padL - 5}
                    y={tick.y + 3}
                    textAnchor="end"
                    fill="#96A09A"
                    fontSize="8.5"
                    fontFamily="monospace"
                  >
                    {tick.value}
                  </text>
                </g>
              ))}

              {/* Target Threshold Reference Line */}
              <line
                x1={trendGeo.padL}
                y1={trendGeo.targetY}
                x2={trendGeo.width - trendGeo.padR}
                y2={trendGeo.targetY}
                stroke="#f59e0b"
                strokeWidth="1.1"
                strokeDasharray="4 3"
                strokeOpacity="0.85"
              />
              <text
                x={trendGeo.width - trendGeo.padR - 2}
                y={Math.max(trendGeo.padT + 8, trendGeo.targetY - 4)}
                textAnchor="end"
                fill="#fbbf24"
                fontSize="8"
                fontFamily="monospace"
              >
                {t(activeMetricSpec.targetLabel)}
              </text>

              {/* Area Fill */}
              {trendGeo.areaPolygonPoints && (
                <polygon points={trendGeo.areaPolygonPoints} fill="url(#archiveTrendFill)" />
              )}

              {/* Trend Polyline */}
              {trendGeo.polylinePoints && (
                <polyline
                  points={trendGeo.polylinePoints}
                  fill="none"
                  stroke={activeMetricSpec.strokeColor}
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}

              {/* Release Nodes */}
              {trendGeo.nodes.map((node) => {
                const isSelected = focusedNode?.id === node.id;
                const fill =
                  node.verdict === 'PASS' ? '#10b981' : node.verdict === 'WARN' ? '#f59e0b' : '#f43f5e';
                return (
                  <g
                    key={node.id}
                    onClick={() => setSelectedNodeId(node.id)}
                    style={{ cursor: 'pointer' }}
                  >
                    <circle
                      cx={node.x}
                      cy={node.y}
                      r={isSelected ? 5.2 : 3.8}
                      fill={fill}
                      stroke="#0F1517"
                      strokeWidth="1.4"
                    />
                    <text
                      x={node.x}
                      y={trendGeo.height - 9}
                      textAnchor="middle"
                      fill={isSelected ? '#DDE2DB' : '#6B7670'}
                      fontSize="8"
                      fontFamily="monospace"
                    >
                      {node.releaseTag.length > 10 ? `${node.releaseTag.slice(0, 9)}…` : node.releaseTag}
                    </text>
                  </g>
                );
              })}
            </svg>

            {focusedNode && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-ink-800/90 text-[11.5px] font-mono text-ink-300">
                <span>
                  {t('Selected version:')} <strong className="text-white">{focusedNode.releaseTag}</strong> ({focusedNode.scenarioId})
                </span>
                <span className="tabular-nums text-brand-300">
                  {t(activeMetricSpec.shortLabel)}: {focusedNode.value} {t(activeMetricSpec.unit)} · {focusedNode.verdict}
                </span>
              </div>
            )}
          </div>

          {/* Persistent Release Ledger Table */}
          <div className="rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/60 overflow-hidden">
            <div className="px-3 py-2 border-b border-ink-200 dark:border-ink-800 bg-ink-50/70 dark:bg-ink-950/60 flex items-center justify-between text-[12px]">
              <span className="font-semibold text-ink-800 dark:text-ink-200">
                {t('Saved version log (')}{archive.entries.length})
              </span>
              <span className="font-mono text-[12px] text-ink-500">
                {t('Pick A / B to diff two past versions')}
              </span>
            </div>

            <div className="divide-y divide-ink-100 dark:divide-ink-800/80 max-h-52 overflow-y-auto">
              {archive.entries.map((entry) => (
                <div
                  key={entry.id}
                  data-testid={`aeroverify-archive-row-${entry.releaseTag}`}
                  className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px] hover:bg-ink-50/80 dark:hover:bg-ink-800/40"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 font-mono">
                      <span
                        className={
                          entry.verdict === 'PASS'
                            ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                            : entry.verdict === 'WARN'
                              ? 'text-amber-600 dark:text-amber-400 font-bold'
                              : 'text-rose-600 dark:text-rose-400 font-bold'
                        }
                      >
                        {entry.verdict === 'PASS' ? '●' : entry.verdict === 'WARN' ? '▲' : '✖'}
                      </span>
                      <span className="font-semibold text-ink-900 dark:text-ink-100">
                        {entry.releaseTag}
                      </span>
                      <span className="text-[12px] text-ink-400">#{entry.gitSha}</span>
                      <span className="text-[12px] text-brand-700 dark:text-brand-400 tabular-nums">
                        {entry.score}/100
                      </span>
                      <span className="text-[12px] text-ink-500">
                        · {entry.scenarioId}
                      </span>
                    </div>
                    <div className="text-[11.5px] text-ink-500 dark:text-ink-400 truncate mt-0.5">
                      {entry.notes}
                    </div>
                  </div>

                  <div className="inline-flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setEntryAId(entry.id)}
                      className={`px-1.5 py-0.5 rounded font-mono text-[12px] border cursor-pointer ${
                        entryAId === entry.id
                          ? 'border-brand-600 bg-brand-600 text-white font-semibold'
                          : 'border-ink-200 dark:border-ink-700 text-ink-600 dark:text-ink-300'
                      }`}
                    >
                      A
                    </button>
                    <button
                      type="button"
                      onClick={() => setEntryBId(entry.id)}
                      className={`px-1.5 py-0.5 rounded font-mono text-[12px] border cursor-pointer ${
                        entryBId === entry.id
                          ? 'border-emerald-600 bg-emerald-600 text-white font-semibold'
                          : 'border-ink-200 dark:border-ink-700 text-ink-600 dark:text-ink-300'
                      }`}
                    >
                      B
                    </button>
                    {entry.source !== 'seed' && (
                      <button
                        type="button"
                        title={t('Delete archive record')}
                        onClick={() => void handleDeleteEntry(entry.id)}
                        className="p-1 rounded text-ink-400 hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Historical Release Diff Controls & Results (A vs B) */}
          <div className="p-3 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/60 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink-900 dark:text-ink-100 inline-flex items-center gap-1.5">
                <GitCompare className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400 shrink-0" />
                <span>{t('Past-version comparison (A → B regression diff)')}</span>
              </span>
            </div>

            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <select
                  data-testid="aeroverify-archive-select-a"
                  aria-label={t('Version A (reference)')}
                  value={entryAId}
                  onChange={(e) => setEntryAId(e.target.value)}
                  className="min-w-0 w-full px-2 py-1.5 rounded border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-950 font-mono text-[12px] text-ink-900 dark:text-ink-100"
                >
                  {archive.entries.map((e) => (
                    <option key={e.id} value={e.id}>
                      A: {e.releaseTag} ({e.score}/100)
                    </option>
                  ))}
                </select>

                <select
                  data-testid="aeroverify-archive-select-b"
                  aria-label={t('Version B (candidate)')}
                  value={entryBId}
                  onChange={(e) => setEntryBId(e.target.value)}
                  className="min-w-0 w-full px-2 py-1.5 rounded border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-950 font-mono text-[12px] text-ink-900 dark:text-ink-100"
                >
                  {archive.entries.map((e) => (
                    <option key={e.id} value={e.id}>
                      B: {e.releaseTag} ({e.score}/100)
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="aeroverify-archive-diff-btn"
                  disabled={diffLoading || !entryAId || !entryBId}
                  onClick={() => void runHistoricalDiff(entryAId, entryBId)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-ink-900 dark:bg-brand-600 hover:bg-ink-800 dark:hover:bg-brand-500 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <GitCompare className="w-3.5 h-3.5 shrink-0" />
                  <span>{diffLoading ? t('Comparing…') : t('Past-version diff')}</span>
                </button>
                {diffReport && (
                  <button
                    type="button"
                    onClick={handleDownloadDiffMarkdown}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-ink-200 dark:border-ink-700 text-[12px] font-medium text-ink-700 dark:text-ink-200 hover:bg-ink-100 dark:hover:bg-ink-800 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>{t('Diff report (.md)')}</span>
                  </button>
                )}
              </div>
            </div>

            {diffReport && (
              <div data-testid="aeroverify-archive-diff-result" className="space-y-2.5 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded bg-ink-50 dark:bg-ink-950 border border-ink-200 dark:border-ink-800 text-[12px]">
                  <span
                    className={`font-mono font-bold ${
                      diffReport.overallStatus === 'IMPROVED'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : diffReport.overallStatus === 'REGRESSED'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-ink-600 dark:text-ink-300'
                    }`}
                  >
                    {diffReport.overallStatus === 'IMPROVED'
                      ? t('▲ Improved')
                      : diffReport.overallStatus === 'REGRESSED'
                        ? t('▼ Regressed')
                        : t('● Equivalent')}
                  </span>
                  <span className="font-mono text-[11.5px] text-ink-600 dark:text-ink-400">
                    {diffReport.releaseTagA} → {diffReport.releaseTagB} · ArduPilot {diffReport.changedArdupilotCount} / PX4 {diffReport.changedPx4Count} {t('changes')}
                  </span>
                </div>

                {/* Metric Delta Table */}
                <div className="overflow-x-auto rounded border border-ink-200 dark:border-ink-800">
                  <table className="w-full text-left border-collapse font-mono text-[11.5px] tabular-nums">
                    <thead>
                      <tr className="bg-ink-50 dark:bg-ink-950 text-ink-500 border-b border-ink-200 dark:border-ink-800">
                        <th className="py-1.5 px-2 font-medium">{t('Metric')}</th>
                        <th className="py-1.5 px-2 font-medium">{diffReport.releaseTagA}</th>
                        <th className="py-1.5 px-2 font-medium">{diffReport.releaseTagB}</th>
                        <th className="py-1.5 px-2 font-medium text-right">Delta</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ink-100 dark:divide-ink-800/80">
                      {diffReport.metricDeltas.slice(0, 7).map((row) => (
                        <tr key={row.key}>
                          <td className="py-1 px-2 text-ink-700 dark:text-ink-300">{row.label}</td>
                          <td className="py-1 px-2 text-ink-500">
                            {row.before}
                            {row.unit}
                          </td>
                          <td className="py-1 px-2 text-ink-900 dark:text-ink-100 font-semibold">
                            {row.after}
                            {row.unit}
                          </td>
                          <td
                            className={`py-1 px-2 text-right font-semibold ${
                              row.status === 'IMPROVED'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : row.status === 'REGRESSED'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-ink-400'
                            }`}
                          >
                            {row.delta > 0 ? '+' : ''}
                            {row.delta}
                            {row.unit}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Parameter-Level Diff Toggle (ArduPilot vs PX4) */}
                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-1 p-0.5 rounded bg-ink-100 dark:bg-ink-950 border border-ink-200 dark:border-ink-800 text-[11.5px] font-mono">
                    <button
                      type="button"
                      data-testid="aeroverify-archive-diff-tab-ardupilot"
                      onClick={() => setDiffParamTab('ardupilot')}
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        diffParamTab === 'ardupilot'
                          ? 'bg-brand-600 text-white font-semibold'
                          : 'text-ink-600 dark:text-ink-400'
                      }`}
                    >
                      ArduPilot .param ({diffReport.changedArdupilotCount})
                    </button>
                    <button
                      type="button"
                      data-testid="aeroverify-archive-diff-tab-px4"
                      onClick={() => setDiffParamTab('px4')}
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        diffParamTab === 'px4'
                          ? 'bg-brand-600 text-white font-semibold'
                          : 'text-ink-600 dark:text-ink-400'
                      }`}
                    >
                      PX4 .params ({diffReport.changedPx4Count})
                    </button>
                  </div>

                  {activeParamDiffRows.length > 0 ? (
                    <div className="max-h-36 overflow-y-auto rounded border border-ink-200 dark:border-ink-800 bg-ink-50/70 dark:bg-ink-950 font-mono text-[11.5px] divide-y divide-ink-200/70 dark:divide-ink-800/80">
                      {activeParamDiffRows.map((p) => (
                        <div key={p.name} className="px-2.5 py-1 flex items-center justify-between gap-2">
                          <span className="font-semibold text-ink-800 dark:text-ink-200">{p.name}</span>
                          <span className="tabular-nums text-ink-600 dark:text-ink-300">
                            <span className="text-rose-500">{p.before ?? '—'}</span>
                            <span className="mx-1.5 text-ink-400">→</span>
                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{p.after ?? '—'}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[12px] font-mono text-ink-500 px-2 py-1.5">
                      {t('No parameter differences between the two selected versions.')}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
