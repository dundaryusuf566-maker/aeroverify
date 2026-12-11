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
      `${AIRFRAME_CATALOG.find((a) => a.id === selectedAirframe)?.label ?? selectedAirframe} (Doğrulanmış)`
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
        `${AIRFRAME_CATALOG.find((a) => a.id === selectedAirframe)?.label ?? selectedAirframe} (Taban)`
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
        throw new Error(json.error || 'Sürüm karşılaştırması çalıştırılamadı.');
      }
      setDiffSource('live');
      setDiffReport(json.data);
      onRefreshAudit?.();
    } catch (err) {
      setDiffError(err instanceof Error ? err.message : 'Sürüm karşılaştırması başarısız oldu.');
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
    <section className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 space-y-4">
      {/* Top Format / Diff Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div className="inline-flex items-center gap-1 p-1 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70">
          <button
            type="button"
            data-testid="aeroverify-format-ardupilot"
            onClick={() => setSubView('ardupilot')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              subView === 'ardupilot'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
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
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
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
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <GitCompare className="w-3.5 h-3.5" />
            <span>Sürüm & Uçuş Farkı (Diff)</span>
          </button>
        </div>

        {subView === 'ardupilot' && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy('ardupilot')}
              disabled={!report?.ardupilotParams}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {copiedKey === 'ardupilot' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedKey === 'ardupilot' ? 'Kopyalandı' : 'Kopyala'}</span>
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
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>.param İndir</span>
            </button>
          </div>
        )}

        {subView === 'px4' && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy('px4')}
              disabled={!px4ParamsText}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {copiedKey === 'px4' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedKey === 'px4' ? 'Kopyalandı' : 'Kopyala'}</span>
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
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>PX4 .params İndir</span>
            </button>
          </div>
        )}
      </div>

      {/* VIEW 1: ArduPilot .param */}
      {subView === 'ardupilot' && (
        <div className="space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Doğrulanmış ArduPilot / Mission Planner Parametreleri (.param)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Kapalı döngü doğrulamadan geçen nihai PID, yatış/hız, batarya ECO_RTL, Geofence ve EKF/Optik Akış parametreleri.
            </p>
          </div>
          <pre className="p-4 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-950 text-emerald-300 font-mono text-xs overflow-x-auto leading-relaxed">
            {report?.ardupilotParams || '# Henüz doğrulama çıktısı yok.'}
          </pre>
        </div>
      )}

      {/* VIEW 2: PX4 .params (QGroundControl 5-column TSV) */}
      {subView === 'px4' && (
        <div className="space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Doğrulanmış PX4 Autopilot / QGroundControl Parametreleri (.params)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Resmi 5-sütunlu QGroundControl TSV biçimi (Vehicle-Id, Component-Id, Name, Value, MAV_PARAM_TYPE 6=INT32 / 9=FLOAT32).
            </p>
          </div>

          {px4MetaChips.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {px4MetaChips.map((chip) => (
                <div
                  key={chip.label}
                  className="px-2.5 py-2 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50"
                >
                  <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                    {chip.label}
                  </div>
                  <div className="text-xs font-mono font-semibold text-cyan-700 dark:text-cyan-400 mt-0.5 tabular-nums">
                    {chip.value}
                  </div>
                </div>
              ))}
            </div>
          )}

          <pre
            data-testid="aeroverify-px4-preview"
            className="p-4 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-950 text-sky-300 font-mono text-xs overflow-x-auto leading-relaxed"
          >
            {px4ParamsText || '# Henüz doğrulama çıktısı yok.'}
          </pre>
        </div>
      )}

      {/* VIEW 3: Flight & Release Version Diff Comparator */}
      {subView === 'diff' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Sürüm & Uçuş Fark (Diff) Karşılaştırıcı
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                İki gövde profili veya Taban vs Doğrulanmış uçuşu C++20 SITL üzerinde A/B karşılaştırın; KPI ve ArduPilot/PX4 parametre farklarını inceleyin.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="aeroverify-diff-local-baseline"
                disabled={!report}
                onClick={handleCompareLocalBaselineVsVerified}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <span>Aktif Taban vs Doğrulanmış</span>
              </button>
              <button
                type="button"
                data-testid="aeroverify-diff-run-ab"
                disabled={diffLoading}
                onClick={() => void handleRunLiveCompare()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{diffLoading ? 'Karşılaştırılıyor…' : 'C++20 A/B Karşılaştır'}</span>
              </button>
            </div>
          </div>

          {/* A vs B Selectors */}
          <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-2.5 items-center p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-[11px] min-w-0">
                <span className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Sürüm A (Baz Gövde)
                </span>
                <select
                  aria-label="Sürüm A Gövde"
                  value={airframeA}
                  onChange={(e) => setAirframeA(e.target.value as AirframeType)}
                  className="px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100 cursor-pointer"
                >
                  {AIRFRAME_CATALOG.map((af) => (
                    <option key={af.id} value={af.id}>
                      {af.shortLabel}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[11px] min-w-0">
                <span className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Sürüm A Modu
                </span>
                <select
                  aria-label="Sürüm A Modu"
                  value={modeA}
                  onChange={(e) => setModeA(e.target.value as 'baseline' | 'verified')}
                  className="px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100 cursor-pointer"
                >
                  <option value="baseline">Taban (Önce)</option>
                  <option value="verified">Doğrulanmış</option>
                </select>
              </label>
            </div>

            <div className="hidden md:flex items-center justify-center text-slate-400">
              <ArrowRight className="w-4 h-4" />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-[11px] min-w-0">
                <span className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Sürüm B (Aday Gövde)
                </span>
                <select
                  aria-label="Sürüm B Gövde"
                  value={airframeB}
                  onChange={(e) => setAirframeB(e.target.value as AirframeType)}
                  className="px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100 cursor-pointer"
                >
                  {AIRFRAME_CATALOG.map((af) => (
                    <option key={af.id} value={af.id}>
                      {af.shortLabel}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[11px] min-w-0">
                <span className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Sürüm B Modu
                </span>
                <select
                  aria-label="Sürüm B Modu"
                  value={modeB}
                  onChange={(e) => setModeB(e.target.value as 'baseline' | 'verified')}
                  className="px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100 cursor-pointer"
                >
                  <option value="verified">Doğrulanmış</option>
                  <option value="baseline">Taban (Önce)</option>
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
              <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-2">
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
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {diffReport.versionA.label} → {diffReport.versionB.label}
                    </span>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      {diffSource === 'live' ? 'Canlı C++20 A/B' : 'Yerel Taban→Final'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{diffReport.summary}</p>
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
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Diff Raporu (.md)</span>
                </button>
              </div>

              {/* Physical KPI Delta Table */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Fiziksel KPI Fark Tablosu
                  </div>
                  <div className="rounded-md border border-slate-200 dark:border-slate-800 overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[11px] font-mono">
                      <thead className="bg-slate-50 dark:bg-slate-950/70 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="px-2.5 py-1.5 font-medium">Metrik</th>
                          <th className="px-2.5 py-1.5 font-medium">Sürüm A</th>
                          <th className="px-2.5 py-1.5 font-medium">Sürüm B</th>
                          <th className="px-2.5 py-1.5 font-medium">Fark (Δ)</th>
                          <th className="px-2.5 py-1.5 font-medium text-right">Durum</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {diffReport.metricDeltas.map((m) => (
                          <tr key={m.key} className="bg-white dark:bg-slate-900/40">
                            <td className="px-2.5 py-1.5 font-sans text-slate-800 dark:text-slate-200">
                              {m.label}
                            </td>
                            <td className="px-2.5 py-1.5 tabular-nums text-slate-500 dark:text-slate-400">
                              {m.before}
                              {m.unit}
                            </td>
                            <td className="px-2.5 py-1.5 tabular-nums font-semibold text-slate-900 dark:text-slate-100">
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
                                      : 'text-slate-400'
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
                                      : 'text-slate-400'
                                }
                              >
                                {m.status === 'IMPROVED' ? 'İYİLEŞTİ' : m.status === 'REGRESSED' ? 'GERİLEDİ' : 'AYNI'}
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
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Parametre Farkı ({diffParamTab === 'px4' ? `PX4: ${diffReport.changedPx4Count}` : `ArduPilot: ${diffReport.changedArdupilotCount}`} fark)
                    </div>
                    <div className="flex items-center gap-2 text-[11px]">
                      <div className="inline-flex rounded border border-slate-200 dark:border-slate-700 overflow-hidden font-mono">
                        <button
                          type="button"
                          onClick={() => setDiffParamTab('px4')}
                          className={`px-2 py-0.5 cursor-pointer ${
                            diffParamTab === 'px4'
                              ? 'bg-cyan-600 text-white'
                              : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          PX4
                        </button>
                        <button
                          type="button"
                          onClick={() => setDiffParamTab('ardupilot')}
                          className={`px-2 py-0.5 cursor-pointer ${
                            diffParamTab === 'ardupilot'
                              ? 'bg-cyan-600 text-white'
                              : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          ArduPilot
                        </button>
                      </div>
                      <label className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={onlyChanged}
                          onChange={(e) => setOnlyChanged(e.target.checked)}
                          className="accent-cyan-600"
                        />
                        <span>Sadece değişenler</span>
                      </label>
                    </div>
                  </div>
                  <div className="rounded-md border border-slate-200 dark:border-slate-800 overflow-x-auto max-h-[340px] overflow-y-auto trim-scroll">
                    <table className="w-full text-left border-collapse text-[11px] font-mono">
                      <thead className="bg-slate-50 dark:bg-slate-950/70 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                        <tr>
                          <th className="px-2.5 py-1.5 font-medium">Parametre</th>
                          <th className="px-2.5 py-1.5 font-medium">A</th>
                          <th className="px-2.5 py-1.5 font-medium">B</th>
                          <th className="px-2.5 py-1.5 font-medium text-right">Durum</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {activeDiffRows.length > 0 ? (
                          activeDiffRows.map((p) => (
                            <tr key={p.name} className="bg-white dark:bg-slate-900/40">
                              <td className="px-2.5 py-1.5 text-slate-900 dark:text-slate-100 font-semibold">
                                {p.name}
                              </td>
                              <td className="px-2.5 py-1.5 tabular-nums text-slate-500 dark:text-slate-400">
                                {p.before ?? '—'}
                              </td>
                              <td className="px-2.5 py-1.5 tabular-nums text-slate-900 dark:text-slate-100">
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
                                          : 'text-slate-400'
                                  }
                                >
                                  {p.status === 'ADDED'
                                    ? '+ EKLENDİ'
                                    : p.status === 'REMOVED'
                                      ? '− KALDIRILDI'
                                      : p.status === 'CHANGED'
                                        ? 'Δ DEĞİŞTİ'
                                        : 'AYNI'}
                                </span>
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={4} className="px-3 py-4 text-center text-slate-500 dark:text-slate-400 font-sans">
                              Bu formatta iki sürüm arasında parametre farkı bulunmadı.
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
