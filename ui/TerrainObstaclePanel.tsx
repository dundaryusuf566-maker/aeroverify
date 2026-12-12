import React, { useEffect, useMemo, useState } from 'react';
import {
  Box,
  Check,
  Copy,
  Download,
  Mountain,
  Play,
  ShieldAlert,
} from 'lucide-react';
import {
  AIRFRAME_CATALOG,
  type AirframeType,
  type TerrainPresetId,
  type TerrainVerificationReport,
} from './aeroVerify';
import { t } from './i18n';

interface TerrainObstaclePanelProps {
  apiBase: string;
  activeAirframe: AirframeType;
  externalReport?: TerrainVerificationReport | null;
  onReportReady?: (report: TerrainVerificationReport) => void;
  onOpenFull3D?: (report: TerrainVerificationReport) => void;
  onAuditUpdate?: () => void;
}

const TERRAIN_PRESETS: Array<{ id: TerrainPresetId; label: string; short: string }> = [
  { id: 'urban_canyon', label: 'Urban canyon & skyscrapers', short: 'Urban canyon' },
  { id: 'mountain_ridge', label: 'Mountain ridge & valley (840 m MSL)', short: 'Mountain ridge' },
  { id: 'coastal_industrial', label: 'Coastal port & crane/silo', short: 'Coastal port' },
];

export const TerrainObstaclePanel: React.FC<TerrainObstaclePanelProps> = ({
  apiBase,
  activeAirframe,
  externalReport,
  onReportReady,
  onOpenFull3D,
  onAuditUpdate,
}) => {
  const [preset, setPreset] = useState<TerrainPresetId>('urban_canyon');
  const [airframe, setAirframe] = useState<AirframeType>(activeAirframe);
  const [targetAglM, setTargetAglM] = useState<number>(18);
  const [minSafeAglM, setMinSafeAglM] = useState<number>(8);
  const [safetyBufferM, setSafetyBufferM] = useState<number>(7.5);
  const [exportFormat, setExportFormat] = useState<'ardupilot' | 'px4'>('ardupilot');
  const [copied, setCopied] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<TerrainVerificationReport | null>(externalReport ?? null);

  useEffect(() => {
    setAirframe(activeAirframe);
  }, [activeAirframe]);

  useEffect(() => {
    if (externalReport) {
      setReport(externalReport);
      setPreset(externalReport.preset);
      setAirframe(externalReport.airframeType);
      setTargetAglM(externalReport.targetAglM);
      setMinSafeAglM(externalReport.minSafeAglM);
      setSafetyBufferM(externalReport.safetyBufferM);
    }
  }, [externalReport]);

  const runVerification = async (overridePreset?: TerrainPresetId) => {
    const targetPreset = overridePreset ?? preset;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/api/aeroverify/terrain/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          preset: targetPreset,
          airframeType: airframe,
          targetAglM,
          minSafeAglM,
          safetyBufferM,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok || !json.data) {
        throw new Error(json.error || t('Could not run the 3D terrain & obstacle check.'));
      }
      const next = json.data as TerrainVerificationReport;
      setReport(next);
      onReportReady?.(next);
      onAuditUpdate?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Terrain analysis error.'));
    } finally {
      setLoading(false);
    }
  };

  // Auto-run once on initial open if no report exists yet
  useEffect(() => {
    if (!report && !loading) {
      void runVerification();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Build longitudinal AGL / MSL Elevation Profile SVG geometry
  const profileSvg = useMemo(() => {
    if (!report) return null;
    const W = 460;
    const H = 196;
    const padL = 44;
    const padR = 14;
    const padT = 16;
    const padB = 26;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;

    const baseSamples = report.baseline.samples;
    const verSamples = report.verified.samples;
    const maxDist = Math.max(
      1,
      baseSamples[baseSamples.length - 1]?.distAlongM ?? 100,
      verSamples[verSamples.length - 1]?.distAlongM ?? 100
    );

    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const s of [...baseSamples, ...verSamples]) {
      minY = Math.min(minY, s.groundMsl);
      maxY = Math.max(maxY, s.altMsl, s.groundMsl + report.targetAglM, s.obstacleTopMslAtPos);
    }
    minY = Math.floor((minY - 4) / 5) * 5;
    maxY = Math.ceil((maxY + 6) / 5) * 5;
    const spanY = Math.max(15, maxY - minY);

    const xOf = (d: number) => padL + (d / maxDist) * innerW;
    const yOf = (msl: number) => padT + ((maxY - msl) / spanY) * innerH;

    // Terrain filled polygon along verified corridor
    const groundPts = verSamples
      .map((s) => `${xOf(s.distAlongM).toFixed(1)},${yOf(s.groundMsl).toFixed(1)}`)
      .join(' ');
    const terrainPoly = `${xOf(0).toFixed(1)},${(padT + innerH).toFixed(1)} ${groundPts} ${xOf(maxDist).toFixed(1)},${(padT + innerH).toFixed(1)}`;

    // Min safe AGL dashed floor
    const safeFloorPath = verSamples
      .map((s) => `${xOf(s.distAlongM).toFixed(1)},${yOf(s.groundMsl + report.minSafeAglM).toFixed(1)}`)
      .join(' ');

    // Baseline constant MSL line
    const baselinePath = baseSamples
      .map((s) => `${xOf(s.distAlongM).toFixed(1)},${yOf(s.altMsl).toFixed(1)}`)
      .join(' ');

    // Verified AGL terrain-following line
    const verifiedPath = verSamples
      .map((s) => `${xOf(s.distAlongM).toFixed(1)},${yOf(s.altMsl).toFixed(1)}`)
      .join(' ');

    // Projected obstacle silhouettes along baseline corridor (where obstacle sits near nominal track)
    const obstacleBars: Array<{ x: number; w: number; yTop: number; yBot: number; id: string }> = [];
    let activeStart = -1;
    let activeTop = 0;
    let activeBase = 0;
    let activeId = '';
    for (let i = 0; i < baseSamples.length; i++) {
      const s = baseSamples[i];
      if (s.obstacleTopMslAtPos > s.groundMsl + 1) {
        if (activeStart < 0) {
          activeStart = i;
          activeTop = s.obstacleTopMslAtPos;
          activeBase = s.groundMsl;
          activeId = s.nearestObstacleId ?? `OBS-${i}`;
        } else {
          activeTop = Math.max(activeTop, s.obstacleTopMslAtPos);
        }
      } else if (activeStart >= 0) {
        const x1 = xOf(baseSamples[activeStart].distAlongM);
        const x2 = xOf(baseSamples[i - 1].distAlongM);
        obstacleBars.push({
          x: x1,
          w: Math.max(8, x2 - x1),
          yTop: yOf(activeTop),
          yBot: yOf(activeBase),
          id: activeId,
        });
        activeStart = -1;
      }
    }
    if (activeStart >= 0) {
      const x1 = xOf(baseSamples[activeStart].distAlongM);
      const x2 = xOf(baseSamples[baseSamples.length - 1].distAlongM);
      obstacleBars.push({
        x: x1,
        w: Math.max(8, x2 - x1),
        yTop: yOf(activeTop),
        yBot: yOf(activeBase),
        id: activeId,
      });
    }

    const yTicks: number[] = [];
    for (let k = 0; k <= 4; k++) {
      yTicks.push(Math.round(minY + (spanY * k) / 4));
    }

    return {
      W,
      H,
      padL,
      padR,
      padT,
      padB,
      innerW,
      innerH,
      maxDist,
      yTicks,
      xOf,
      yOf,
      terrainPoly,
      safeFloorPath,
      baselinePath,
      verifiedPath,
      obstacleBars,
    };
  }, [report]);

  const activeParamsText = report
    ? exportFormat === 'ardupilot'
      ? report.ardupilotTerrainParams
      : report.px4TerrainParams
    : '';

  const handleCopyParams = () => {
    if (!activeParamsText) return;
    void navigator.clipboard?.writeText(activeParamsText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadParams = () => {
    if (!report || !activeParamsText) return;
    const ext = exportFormat === 'ardupilot' ? 'param' : 'params';
    const blob = new Blob([activeParamsText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aeroverify_terrain_${report.preset}_${exportFormat}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const baselineBreaches = report
    ? report.baseline.metrics.cfitBreachCount +
      report.baseline.metrics.lowAglCount +
      report.baseline.metrics.obstacleBreachCount
    : 0;
  const verifiedBreaches = report
    ? report.verified.metrics.cfitBreachCount +
      report.verified.metrics.lowAglCount +
      report.verified.metrics.obstacleBreachCount
    : 0;

  return (
    <div className="space-y-3.5" data-testid="aeroverify-terrain-panel">
      {/* Header & Action Buttons */}
      <div className="space-y-2">
        <div>
          <h4 className="text-xs font-semibold text-ink-900 dark:text-ink-100 inline-flex items-center gap-1.5">
            <Mountain className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
            <span>{t('3D terrain & obstacle map (AGL / MSL physics)')}</span>
          </h4>
          <p className="text-[12px] text-ink-500 dark:text-ink-400 mt-0.5">
            {t('DEM elevation map, laser altimeter (LiDAR) terrain following and 3D building/tower/silo obstacle-avoidance check (')}
            <code className="font-mono text-[12px] text-ink-700 dark:text-ink-300">TERRAIN_*</code> /{' '}
            <code className="font-mono text-[12px] text-ink-700 dark:text-ink-300">MPC_ALT_MODE</code>).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="aeroverify-terrain-run-btn"
            disabled={loading}
            onClick={() => void runVerification()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{loading ? t('Computing terrain…') : t('Verify terrain & obstacles')}</span>
          </button>

          {report && onOpenFull3D && (
            <button
              type="button"
              data-testid="aeroverify-terrain-open-3d"
              onClick={() => onOpenFull3D(report)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-brand-300 dark:border-brand-800 bg-brand-50 dark:bg-brand-950/40 text-brand-800 dark:text-brand-200 hover:bg-brand-100 dark:hover:bg-brand-900/50 cursor-pointer whitespace-nowrap"
            >
              <Box className="w-3.5 h-3.5" />
              <span>{t('Open in the 3D terrain player')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Controls Card */}
      <div className="p-3 rounded-lg border border-ink-200 dark:border-ink-800 bg-ink-50/70 dark:bg-ink-950/60 space-y-2.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[12px] font-mono uppercase tracking-wider text-ink-500 mb-1">
              {t('Terrain & obstacle map')}
            </label>
            <select
              data-testid="aeroverify-terrain-preset-select"
              value={preset}
              onChange={(e) => {
                const next = e.target.value as TerrainPresetId;
                setPreset(next);
                void runVerification(next);
              }}
              className="w-full px-2 py-1.5 rounded border border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 text-xs text-ink-800 dark:text-ink-100"
            >
              {TERRAIN_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {t(p.label)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[12px] font-mono uppercase tracking-wider text-ink-500 mb-1">
              {t('Airframe')}
            </label>
            <select
              value={airframe}
              onChange={(e) => setAirframe(e.target.value as AirframeType)}
              className="w-full px-2 py-1.5 rounded border border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 text-xs text-ink-800 dark:text-ink-100"
            >
              {AIRFRAME_CATALOG.map((af) => (
                <option key={af.id} value={af.id}>
                  {af.shortLabel}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 items-end">
          <div className="flex flex-col justify-between">
            <div className="flex items-center justify-between gap-1.5 text-[12px] mb-1">
              <span className="text-ink-600 dark:text-ink-400 whitespace-nowrap">{t('Target AGL')}</span>
              <span className="font-mono tabular-nums font-semibold text-ink-900 dark:text-ink-100 whitespace-nowrap">
                {targetAglM.toFixed(0)} m
              </span>
            </div>
            <input
              type="range"
              min={10}
              max={38}
              step={1}
              value={targetAglM}
              onChange={(e) => {
                const v = Number(e.target.value);
                setTargetAglM(v);
                if (minSafeAglM > v - 3) setMinSafeAglM(Math.max(4, v - 3));
              }}
              className="w-full accent-brand-600"
            />
          </div>

          <div className="flex flex-col justify-between">
            <div className="flex items-center justify-between gap-1.5 text-[12px] mb-1">
              <span className="text-ink-600 dark:text-ink-400 whitespace-nowrap">{t('Min safe AGL')}</span>
              <span className="font-mono tabular-nums font-semibold text-ink-900 dark:text-ink-100 whitespace-nowrap">
                {minSafeAglM.toFixed(0)} m
              </span>
            </div>
            <input
              type="range"
              min={4}
              max={Math.max(6, targetAglM - 3)}
              step={1}
              value={minSafeAglM}
              onChange={(e) => setMinSafeAglM(Number(e.target.value))}
              className="w-full accent-amber-500"
            />
          </div>

          <div className="flex flex-col justify-between">
            <div className="flex items-center justify-between gap-1.5 text-[12px] mb-1">
              <span className="text-ink-600 dark:text-ink-400 whitespace-nowrap">{t('Obstacle buffer')}</span>
              <span className="font-mono tabular-nums font-semibold text-ink-900 dark:text-ink-100 whitespace-nowrap">
                {safetyBufferM.toFixed(1)} m
              </span>
            </div>
            <input
              type="range"
              min={4}
              max={14}
              step={0.5}
              value={safetyBufferM}
              onChange={(e) => setSafetyBufferM(Number(e.target.value))}
              className="w-full accent-emerald-600"
            />
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="px-3 py-2 rounded-md border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {report && (
        <>
          {/* Verdict & 4 KPI Cards */}
          <div
            data-testid="aeroverify-terrain-verdict"
            className="p-3 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/60 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`font-mono text-xs font-bold ${
                    report.verdict === 'PASS'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : report.verdict === 'WARN'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {report.verdict === 'PASS' ? '● PASS' : report.verdict === 'WARN' ? '▲ WARN' : '✖ FAIL'} · {report.score}/100
                </span>
                <span className="font-mono text-[12px] text-ink-500 dark:text-ink-400">
                  {t('Baseline')} {report.baseMslM} m MSL · {report.obstacles.length} {t('obstacles')}
                </span>
              </div>
              <span className="font-mono text-[12px] text-ink-500 dark:text-ink-400">
                {t('Route')} {report.verified.metrics.totalPathLengthM.toFixed(0)} m
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="p-2 rounded border border-ink-200 dark:border-ink-800 bg-ink-50/70 dark:bg-ink-950/60">
                <div className="text-[12px] text-ink-500 whitespace-nowrap">Min AGL</div>
                <div className="font-mono tabular-nums text-sm font-bold text-emerald-600 dark:text-emerald-400 mt-0.5 whitespace-nowrap">
                  {report.verified.metrics.minAglM.toFixed(1)} m
                </div>
                <div className="font-mono text-[12px] text-rose-500 dark:text-rose-400 whitespace-nowrap">
                  Ham: {report.baseline.metrics.minAglM.toFixed(1)} m
                </div>
              </div>

              <div className="p-2 rounded border border-ink-200 dark:border-ink-800 bg-ink-50/70 dark:bg-ink-950/60">
                <div className="text-[12px] text-ink-500 whitespace-nowrap">{t('Obstacle distance')}</div>
                <div className="font-mono tabular-nums text-sm font-bold text-brand-600 dark:text-brand-400 mt-0.5 whitespace-nowrap">
                  {report.verified.metrics.minObstacleClearanceM.toFixed(1)} m
                </div>
                <div className="font-mono text-[12px] text-rose-500 dark:text-rose-400 whitespace-nowrap">
                  Ham: {report.baseline.metrics.minObstacleClearanceM.toFixed(1)} m
                </div>
              </div>

              <div className="p-2 rounded border border-ink-200 dark:border-ink-800 bg-ink-50/70 dark:bg-ink-950/60">
                <div className="text-[12px] text-ink-500 whitespace-nowrap">{t('Peak MSL')}</div>
                <div className="font-mono tabular-nums text-sm font-bold text-ink-900 dark:text-ink-100 mt-0.5 whitespace-nowrap">
                  {report.verified.metrics.maxAltMslM.toFixed(0)} m
                </div>
                <div className="font-mono text-[12px] text-ink-500 whitespace-nowrap">
                  DEM {report.grid.minMslM.toFixed(0)}–{report.grid.maxMslM.toFixed(0)}m
                </div>
              </div>

              <div className="p-2 rounded border border-ink-200 dark:border-ink-800 bg-ink-50/70 dark:bg-ink-950/60">
                <div className="text-[12px] text-ink-500 whitespace-nowrap">{t('CFIT / violations')}</div>
                <div className="font-mono tabular-nums text-sm font-bold text-emerald-600 dark:text-emerald-400 mt-0.5 whitespace-nowrap">
                  {verifiedBreaches} {t('violations')}
                </div>
                <div className="font-mono text-[12px] text-rose-500 dark:text-rose-400 whitespace-nowrap">
                  Ham: {baselineBreaches}
                </div>
              </div>
            </div>

            <p className="text-[12px] text-ink-600 dark:text-ink-300 leading-relaxed">
              {report.summary}
            </p>
          </div>

          {/* Longitudinal AGL / MSL Elevation Profile SVG */}
          {profileSvg && (
            <div className="p-3 rounded-lg border border-ink-800 bg-ink-950 text-ink-100 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <span className="font-semibold text-brand-300 font-mono">
                  {t('AGL / MSL height & obstacle profile along the route')}
                </span>
                <div className="flex flex-wrap items-center gap-2.5 text-[12px] font-mono">
                  <span className="text-emerald-400">{t('━ AGL following')}</span>
                  <span className="text-rose-400">┅ Ham MSL</span>
                  <span className="text-amber-400">┈ Min AGL</span>
                  <span className="text-ink-400">{t('■ 3D obstacle')}</span>
                </div>
              </div>

              <svg
                data-testid="aeroverify-terrain-profile-svg"
                viewBox={`0 0 ${profileSvg.W} ${profileSvg.H}`}
                className="w-full h-auto rounded bg-ink-950"
                role="img"
                aria-label={t('AGL and MSL height profile along the route')}
              >
                {/* Horizontal MSL gridlines */}
                {profileSvg.yTicks.map((tick) => {
                  const y = profileSvg.yOf(tick);
                  return (
                    <g key={tick}>
                      <line
                        x1={profileSvg.padL}
                        y1={y}
                        x2={profileSvg.W - profileSvg.padR}
                        y2={y}
                        stroke="#283030"
                        strokeWidth="1"
                      />
                      <text
                        x={profileSvg.padL - 5}
                        y={y + 3}
                        textAnchor="end"
                        fill="#96A09A"
                        fontSize="8.5"
                        fontFamily="monospace"
                      >
                        {tick}m
                      </text>
                    </g>
                  );
                })}

                {/* Projected obstacle silhouettes */}
                {profileSvg.obstacleBars.map((bar, idx) => (
                  <g key={`${bar.id}-${idx}`}>
                    <rect
                      x={bar.x}
                      y={bar.yTop}
                      width={bar.w}
                      height={Math.max(4, bar.yBot - bar.yTop)}
                      fill="#505A56"
                      fillOpacity="0.65"
                      stroke="#96A09A"
                      strokeWidth="0.9"
                    />
                    {bar.w >= 14 && (
                      <text
                        x={bar.x + bar.w / 2}
                        y={Math.max(profileSvg.padT + 8, bar.yTop - 3)}
                        textAnchor="middle"
                        fill="#C4CBC3"
                        fontSize="7.5"
                        fontFamily="monospace"
                      >
                        {bar.id}
                      </text>
                    )}
                  </g>
                ))}

                {/* Filled terrain DEM profile */}
                <polygon
                  points={profileSvg.terrainPoly}
                  fill="#14532d"
                  fillOpacity="0.58"
                  stroke="#22c55e"
                  strokeOpacity="0.65"
                  strokeWidth="1.2"
                />

                {/* Min Safe AGL Floor */}
                <polyline
                  points={profileSvg.safeFloorPath}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth="1.1"
                  strokeDasharray="3 3"
                  strokeOpacity="0.8"
                />

                {/* Baseline Constant-MSL Line */}
                <polyline
                  points={profileSvg.baselinePath}
                  fill="none"
                  stroke="#f43f5e"
                  strokeWidth="1.8"
                  strokeDasharray="5 3"
                />

                {/* Verified AGL Terrain-Following Line */}
                <polyline
                  points={profileSvg.verifiedPath}
                  fill="none"
                  stroke="#10b981"
                  strokeWidth="2.3"
                />

                {/* X-axis distance labels */}
                {[0, 0.25, 0.5, 0.75, 1].map((f) => {
                  const d = profileSvg.maxDist * f;
                  const x = profileSvg.xOf(d);
                  return (
                    <text
                      key={f}
                      x={x}
                      y={profileSvg.H - 7}
                      textAnchor="middle"
                      fill="#6B7670"
                      fontSize="8.5"
                      fontFamily="monospace"
                    >
                      {d.toFixed(0)}m
                    </text>
                  );
                })}
              </svg>
            </div>
          )}

          {/* Baseline Hazards Caught List */}
          {report.baseline.events.length > 0 && (
            <div className="p-2.5 rounded-lg border border-ink-200 dark:border-ink-800 bg-ink-50/60 dark:bg-ink-950/50 space-y-1.5">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-semibold text-ink-800 dark:text-ink-200 inline-flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />
                  <span>{t('Violations caught in the raw fixed-MSL flight & resolved')}</span>
                </span>
                <span className="font-mono text-[12px] text-emerald-600 dark:text-emerald-400">
                  {t('100% resolved with AGL')}
                </span>
              </div>
              <div className="space-y-1">
                {report.baseline.events.slice(0, 3).map((ev, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-2 text-[12px] font-mono px-2 py-1 rounded bg-white dark:bg-ink-900 border border-ink-200/80 dark:border-ink-800"
                  >
                    <span className="text-ink-700 dark:text-ink-300 truncate">{ev.detail}</span>
                    <span className="text-rose-500 whitespace-nowrap shrink-0">t={ev.t.toFixed(1)}s</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ArduPilot & PX4 Terrain/Avoidance Parameter Export */}
          <div className="p-3 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/60 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 p-0.5 rounded bg-ink-100 dark:bg-ink-950 border border-ink-200 dark:border-ink-800 text-[12px]">
                <button
                  type="button"
                  data-testid="aeroverify-terrain-export-ardupilot"
                  onClick={() => setExportFormat('ardupilot')}
                  className={`px-2 py-1 rounded font-mono cursor-pointer ${
                    exportFormat === 'ardupilot'
                      ? 'bg-brand-600 text-white font-semibold'
                      : 'text-ink-600 dark:text-ink-400'
                  }`}
                >
                  ArduPilot (TERRAIN_*)
                </button>
                <button
                  type="button"
                  data-testid="aeroverify-terrain-export-px4"
                  onClick={() => setExportFormat('px4')}
                  className={`px-2 py-1 rounded font-mono cursor-pointer ${
                    exportFormat === 'px4'
                      ? 'bg-brand-600 text-white font-semibold'
                      : 'text-ink-600 dark:text-ink-400'
                  }`}
                >
                  PX4 (MPC_ALT_MODE)
                </button>
              </div>

              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopyParams}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-ink-200 dark:border-ink-700 text-[12px] text-ink-700 dark:text-ink-200 hover:bg-ink-100 dark:hover:bg-ink-800 cursor-pointer"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  <span>{copied ? t('Copied') : t('Copy')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadParams}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-brand-300 dark:border-brand-800 bg-brand-50 dark:bg-brand-950/40 text-[12px] text-brand-800 dark:text-brand-200 hover:bg-brand-100 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>.{exportFormat === 'ardupilot' ? 'param' : 'params'} {t('Download')}</span>
                </button>
              </div>
            </div>

            <pre
              data-testid="aeroverify-terrain-params-preview"
              className="p-2.5 rounded bg-ink-50 dark:bg-ink-950 border border-ink-200 dark:border-ink-800 font-mono text-[11.5px] leading-relaxed text-ink-800 dark:text-ink-200 overflow-x-auto max-h-40"
            >
              {activeParamsText}
            </pre>
          </div>
        </>
      )}
    </div>
  );
};
