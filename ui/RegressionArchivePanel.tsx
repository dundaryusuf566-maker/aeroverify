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
  { id: 'all', label: 'Tüm Senaryolar' },
  { id: 'wind_energy_crisis', label: 'Rüzgar & Batarya' },
  { id: 'pid_oscillation_step', label: 'PID Salınım' },
  { id: 'gps_denied_urban', label: 'GPS Kesintisi & EKF' },
  { id: 'mission_geofence_rtl', label: 'Görev & Geofence/NFZ' },
  { id: 'actuator_sensor_fault', label: 'Motor/Baro/Pusula Arıza' },
  { id: 'nominal_hover', label: 'Nominal Hover' },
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
        throw new Error(json.error || 'Sürüm arşivi yüklenemedi.');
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
      setError(err instanceof Error ? err.message : 'Arşiv sorgu hatası.');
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
        throw new Error(json.error || 'Geçmiş sürüm karşılaştırması başarısız oldu.');
      }
      setDiffReport(json.data as ArchivedReleaseDiffReport);
      onAuditUpdate?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Diff hatası.');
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
            ? `${activeReport.scenarioName} kapalı döngü doğrulama kaydı (${best?.summary.verdict ?? 'PASS'} ${best?.summary.score ?? 100}/100).`
            : `${selectedScenarioId} manuel sürüm arşivi kaydı.`),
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
        throw new Error(json.error || 'Sürüm arşive kaydedilemedi.');
      }
      const recorded = json.data as { entry: { id: string; releaseTag: string }; archive: ArchiveQueryResult };
      setSaveNotice(`${recorded.entry.releaseTag} kalıcı arşive kaydedildi.`);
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
      setError(err instanceof Error ? err.message : 'Kayıt hatası.');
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
        throw new Error(json.error || 'Arşiv kaydı silinemedi.');
      }
      await fetchArchive(airframeFilter, scenarioFilter);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Silme hatası.');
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
          <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
            <Archive className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
            <span>Kalıcı Sürüm & Regresyon Arşivi (Trend + Geçmiş Diff)</span>
          </h4>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Disk tabanlı kalıcı sürüm günlüğü (<code className="font-mono text-[10px]">regression_archive.json</code>),
            kronolojik telemetri trend eğrileri ve iki geçmiş sürüm arası parametre/KPI fark denetimi.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void fetchArchive(airframeFilter, scenarioFilter)}
          disabled={loading}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          <span>Yenile</span>
        </button>
      </div>

      {/* Record New Release Snapshot Card */}
      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="font-semibold text-slate-800 dark:text-slate-200">
            Aktif Doğrulamayı Kalıcı Arşive Kaydet
          </span>
          <span className="font-mono text-[10px] text-slate-500 whitespace-nowrap">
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
              placeholder="Sürüm etiketi (örn. v1.6.1)"
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              data-testid="aeroverify-archive-record-btn"
              disabled={saving}
              onClick={() => void handleRecordActiveFlight()}
              className="shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <PlusCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{saving ? 'Kaydediliyor…' : 'Sürümü Arşivle'}</span>
            </button>
          </div>
          <input
            type="text"
            data-testid="aeroverify-archive-note-input"
            value={releaseNote}
            onChange={(e) => setReleaseNote(e.target.value)}
            placeholder="Sürüm notu (opsiyonel — örn. rüzgar PID + çentik filtre onayı)"
            className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
          />
        </div>

        {saveNotice && (
          <div
            data-testid="aeroverify-archive-save-notice"
            className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5"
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
              aria-label="Hava aracı gövdesi filtresi"
              value={airframeFilter}
              onChange={(e) => {
                const next = e.target.value;
                setAirframeFilter(next);
                void fetchArchive(next, scenarioFilter);
              }}
              className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
            >
              <option value="all">Tüm Hava Aracı Gövdeleri</option>
              {AIRFRAME_CATALOG.map((af) => (
                <option key={af.id} value={af.id}>
                  {af.shortLabel}
                </option>
              ))}
            </select>

            <select
              aria-label="Senaryo filtresi"
              value={scenarioFilter}
              onChange={(e) => {
                const next = e.target.value;
                setScenarioFilter(next);
                void fetchArchive(airframeFilter, next);
              }}
              className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
            >
              {SCENARIO_FILTER_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div
            data-testid="aeroverify-archive-kpis"
            className="grid grid-cols-2 gap-2"
          >
            <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60">
              <div className="text-[10px] text-slate-500 whitespace-nowrap">Arşivlenen Sürüm</div>
              <div className="font-mono tabular-nums text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5 whitespace-nowrap">
                {archive.filteredCount} / {archive.totalInStore}
              </div>
              <div className="font-mono text-[10px] text-slate-500 whitespace-nowrap">
                Disk JSON kalıcı
              </div>
            </div>

            <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60">
              <div className="text-[10px] text-slate-500 whitespace-nowrap">PASS Oranı</div>
              <div className="font-mono tabular-nums text-sm font-bold text-emerald-600 dark:text-emerald-400 mt-0.5 whitespace-nowrap">
                %{archive.passRatePct.toFixed(0)}
              </div>
              <div className="font-mono text-[10px] text-slate-500 whitespace-nowrap">
                Ort: {archive.avgScore.toFixed(1)}/100
              </div>
            </div>

            <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60">
              <div className="text-[10px] text-slate-500 whitespace-nowrap">Son Skor & Trend</div>
              <div className="font-mono tabular-nums text-sm font-bold text-cyan-600 dark:text-cyan-400 mt-0.5 whitespace-nowrap">
                {archive.latestScore !== null ? `${archive.latestScore}/100` : '—'}
              </div>
              <div
                className={`font-mono text-[10px] whitespace-nowrap ${
                  archive.scoreTrendDelta >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                }`}
              >
                {archive.scoreTrendDelta >= 0 ? '+' : ''}
                {archive.scoreTrendDelta.toFixed(0)} puan toplam
              </div>
            </div>

            <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60">
              <div className="text-[10px] text-slate-500 whitespace-nowrap">Regresyon Durumu</div>
              <div
                className={`font-mono text-sm font-bold mt-0.5 whitespace-nowrap ${
                  archive.regressionAlert.detected
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {archive.regressionAlert.detected ? archive.regressionAlert.severity : 'STABİL'}
              </div>
              <div className="font-mono text-[10px] text-slate-500 whitespace-nowrap">
                {archive.regressionAlert.detected
                  ? `${archive.regressionAlert.reasons.length} uyarı`
                  : 'Gerileme yok'}
              </div>
            </div>
          </div>

          {archive.regressionAlert.detected && (
            <div className="p-2.5 rounded-lg border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>{archive.regressionAlert.headline}</span>
              </div>
              <ul className="list-disc pl-5 text-[11px] text-rose-700 dark:text-rose-300 space-y-0.5">
                {archive.regressionAlert.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Dark-Mode Multi-Metric Trend Chart SVG */}
          <div className="p-3 rounded-lg border border-slate-800 bg-slate-950 text-slate-100 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold text-cyan-300 inline-flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5" />
                <span>Sürüm Regresyon Trendi — {activeMetricSpec.label}</span>
              </span>
              <span
                className={`font-mono text-[10px] whitespace-nowrap ${
                  trendGeo.isImproving ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                Eğim: {trendGeo.slopePerRelease >= 0 ? '+' : ''}
                {trendGeo.slopePerRelease.toFixed(2)} {activeMetricSpec.unit}/sürüm
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {ARCHIVE_TREND_METRICS.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  data-testid={`aeroverify-trend-metric-${m.key}`}
                  onClick={() => setMetricKey(m.key)}
                  className={`px-2 py-1 rounded font-mono text-[10px] border cursor-pointer whitespace-nowrap ${
                    metricKey === m.key
                      ? 'border-cyan-500 bg-cyan-950/80 text-cyan-200 font-semibold'
                      : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {m.shortLabel}
                </button>
              ))}
            </div>

            <svg
              data-testid="aeroverify-archive-trend-svg"
              viewBox={`0 0 ${trendGeo.width} ${trendGeo.height}`}
              className="w-full h-auto rounded bg-slate-950"
              role="img"
              aria-label={`Sürüm trend grafiği: ${activeMetricSpec.label}`}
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
                    stroke="#1e293b"
                    strokeWidth="1"
                  />
                  <text
                    x={trendGeo.padL - 5}
                    y={tick.y + 3}
                    textAnchor="end"
                    fill="#94a3b8"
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
                {activeMetricSpec.targetLabel}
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
                      stroke="#020617"
                      strokeWidth="1.4"
                    />
                    <text
                      x={node.x}
                      y={trendGeo.height - 9}
                      textAnchor="middle"
                      fill={isSelected ? '#e2e8f0' : '#64748b'}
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
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/90 text-[10.5px] font-mono text-slate-300">
                <span>
                  Seçili Sürüm: <strong className="text-white">{focusedNode.releaseTag}</strong> ({focusedNode.scenarioId})
                </span>
                <span className="tabular-nums text-cyan-300">
                  {activeMetricSpec.shortLabel}: {focusedNode.value} {activeMetricSpec.unit} · {focusedNode.verdict}
                </span>
              </div>
            )}
          </div>

          {/* Persistent Release Ledger Table */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-hidden">
            <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                Kayıtlı Sürüm Günlüğü ({archive.entries.length})
              </span>
              <span className="font-mono text-[10px] text-slate-500">
                A / B seçerek geçmiş sürüm diff çalıştırın
              </span>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-52 overflow-y-auto">
              {archive.entries.map((entry) => (
                <div
                  key={entry.id}
                  data-testid={`aeroverify-archive-row-${entry.releaseTag}`}
                  className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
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
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {entry.releaseTag}
                      </span>
                      <span className="text-[10px] text-slate-400">#{entry.gitSha}</span>
                      <span className="text-[10px] text-cyan-700 dark:text-cyan-400 tabular-nums">
                        {entry.score}/100
                      </span>
                      <span className="text-[10px] text-slate-500">
                        · {entry.scenarioId}
                      </span>
                    </div>
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {entry.notes}
                    </div>
                  </div>

                  <div className="inline-flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setEntryAId(entry.id)}
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] border cursor-pointer ${
                        entryAId === entry.id
                          ? 'border-cyan-600 bg-cyan-600 text-white font-semibold'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      A
                    </button>
                    <button
                      type="button"
                      onClick={() => setEntryBId(entry.id)}
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] border cursor-pointer ${
                        entryBId === entry.id
                          ? 'border-emerald-600 bg-emerald-600 text-white font-semibold'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      B
                    </button>
                    {entry.source !== 'seed' && (
                      <button
                        type="button"
                        title="Arşiv kaydını sil"
                        onClick={() => void handleDeleteEntry(entry.id)}
                        className="p-1 rounded text-slate-400 hover:text-rose-500 cursor-pointer"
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
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                <GitCompare className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                <span>Geçmiş Sürüm Karşılaştırması (A → B Regresyon Diff)</span>
              </span>
            </div>

            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <select
                  data-testid="aeroverify-archive-select-a"
                  aria-label="Sürüm A (Referans)"
                  value={entryAId}
                  onChange={(e) => setEntryAId(e.target.value)}
                  className="min-w-0 w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] text-slate-900 dark:text-slate-100"
                >
                  {archive.entries.map((e) => (
                    <option key={e.id} value={e.id}>
                      A: {e.releaseTag} ({e.score}/100)
                    </option>
                  ))}
                </select>

                <select
                  data-testid="aeroverify-archive-select-b"
                  aria-label="Sürüm B (Aday)"
                  value={entryBId}
                  onChange={(e) => setEntryBId(e.target.value)}
                  className="min-w-0 w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] text-slate-900 dark:text-slate-100"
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
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 dark:bg-cyan-600 hover:bg-slate-800 dark:hover:bg-cyan-500 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <GitCompare className="w-3.5 h-3.5 shrink-0" />
                  <span>{diffLoading ? 'Karşılaştırılıyor…' : 'Geçmiş Sürüm Diff'}</span>
                </button>
                {diffReport && (
                  <button
                    type="button"
                    onClick={handleDownloadDiffMarkdown}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>Diff Raporu (.md)</span>
                  </button>
                )}
              </div>
            </div>

            {diffReport && (
              <div data-testid="aeroverify-archive-diff-result" className="space-y-2.5 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px]">
                  <span
                    className={`font-mono font-bold ${
                      diffReport.overallStatus === 'IMPROVED'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : diffReport.overallStatus === 'REGRESSED'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {diffReport.overallStatus === 'IMPROVED'
                      ? '▲ İYİLEŞME (IMPROVED)'
                      : diffReport.overallStatus === 'REGRESSED'
                        ? '▼ REGRESYON (REGRESSED)'
                        : '● EŞDEĞER (EQUIVALENT)'}
                  </span>
                  <span className="font-mono text-[10.5px] text-slate-600 dark:text-slate-400">
                    {diffReport.releaseTagA} → {diffReport.releaseTagB} · ArduPilot {diffReport.changedArdupilotCount} / PX4 {diffReport.changedPx4Count} fark
                  </span>
                </div>

                {/* Metric Delta Table */}
                <div className="overflow-x-auto rounded border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left border-collapse font-mono text-[10.5px] tabular-nums">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                        <th className="py-1.5 px-2 font-medium">Metrik</th>
                        <th className="py-1.5 px-2 font-medium">{diffReport.releaseTagA}</th>
                        <th className="py-1.5 px-2 font-medium">{diffReport.releaseTagB}</th>
                        <th className="py-1.5 px-2 font-medium text-right">Delta</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {diffReport.metricDeltas.slice(0, 7).map((row) => (
                        <tr key={row.key}>
                          <td className="py-1 px-2 text-slate-700 dark:text-slate-300">{row.label}</td>
                          <td className="py-1 px-2 text-slate-500">
                            {row.before}
                            {row.unit}
                          </td>
                          <td className="py-1 px-2 text-slate-900 dark:text-slate-100 font-semibold">
                            {row.after}
                            {row.unit}
                          </td>
                          <td
                            className={`py-1 px-2 text-right font-semibold ${
                              row.status === 'IMPROVED'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : row.status === 'REGRESSED'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-400'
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
                  <div className="inline-flex items-center gap-1 p-0.5 rounded bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[10.5px] font-mono">
                    <button
                      type="button"
                      data-testid="aeroverify-archive-diff-tab-ardupilot"
                      onClick={() => setDiffParamTab('ardupilot')}
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        diffParamTab === 'ardupilot'
                          ? 'bg-cyan-600 text-white font-semibold'
                          : 'text-slate-600 dark:text-slate-400'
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
                          ? 'bg-cyan-600 text-white font-semibold'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      PX4 .params ({diffReport.changedPx4Count})
                    </button>
                  </div>

                  {activeParamDiffRows.length > 0 ? (
                    <div className="max-h-36 overflow-y-auto rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 font-mono text-[10.5px] divide-y divide-slate-200/70 dark:divide-slate-800/80">
                      {activeParamDiffRows.map((p) => (
                        <div key={p.name} className="px-2.5 py-1 flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">{p.name}</span>
                          <span className="tabular-nums text-slate-600 dark:text-slate-300">
                            <span className="text-rose-500">{p.before ?? '—'}</span>
                            <span className="mx-1.5 text-slate-400">→</span>
                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{p.after ?? '—'}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[11px] font-mono text-slate-500 px-2 py-1.5">
                      Seçili iki sürüm arasında parametre farkı bulunmadı.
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
