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

interface TerrainObstaclePanelProps {
  apiBase: string;
  activeAirframe: AirframeType;
  externalReport?: TerrainVerificationReport | null;
  onReportReady?: (report: TerrainVerificationReport) => void;
  onOpenFull3D?: (report: TerrainVerificationReport) => void;
  onAuditUpdate?: () => void;
}

const TERRAIN_PRESETS: Array<{ id: TerrainPresetId; label: string; short: string }> = [
  { id: 'urban_canyon', label: 'Kentsel Kanyon & Gökdelen', short: 'Kentsel Kanyon' },
  { id: 'mountain_ridge', label: 'Dağ Sırtı & Vadi (840m MSL)', short: 'Dağ Sırtı' },
  { id: 'coastal_industrial', label: 'Kıyı Limanı & Vinç/Silo', short: 'Kıyı Limanı' },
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
        throw new Error(json.error || '3B Arazi & Engel doğrulaması çalıştırılamadı.');
      }
      const next = json.data as TerrainVerificationReport;
      setReport(next);
      onReportReady?.(next);
      onAuditUpdate?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Arazi analizi hatası.');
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
          <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
            <Mountain className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
            <span>3B Arazi & Engel Haritası (AGL / MSL Fiziği)</span>
          </h4>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            DEM yükselti haritası, lazer altimetre (LiDAR) arazi takibi ve 3B bina/kule/silo engel kaçınma doğrulaması (
            <code className="font-mono text-[10px] text-slate-700 dark:text-slate-300">TERRAIN_*</code> /{' '}
            <code className="font-mono text-[10px] text-slate-700 dark:text-slate-300">MPC_ALT_MODE</code>).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="aeroverify-terrain-run-btn"
            disabled={loading}
            onClick={() => void runVerification()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{loading ? 'Arazi Hesaplanıyor…' : 'Arazi & Engel Doğrula'}</span>
          </button>

          {report && onOpenFull3D && (
            <button
              type="button"
              data-testid="aeroverify-terrain-open-3d"
              onClick={() => onOpenFull3D(report)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-cyan-300 dark:border-cyan-800 bg-cyan-50 dark:bg-cyan-950/40 text-cyan-800 dark:text-cyan-200 hover:bg-cyan-100 dark:hover:bg-cyan-900/50 cursor-pointer whitespace-nowrap"
            >
              <Box className="w-3.5 h-3.5" />
              <span>3B Arazi Oynatıcısında Aç</span>
            </button>
          )}
        </div>
      </div>

      {/* Controls Card */}
      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-1">
              Arazi & Engel Haritası
            </label>
            <select
              data-testid="aeroverify-terrain-preset-select"
              value={preset}
              onChange={(e) => {
                const next = e.target.value as TerrainPresetId;
                setPreset(next);
                void runVerification(next);
              }}
              className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
            >
              {TERRAIN_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-1">
              Hava Aracı Gövdesi
            </label>
            <select
              value={airframe}
              onChange={(e) => setAirframe(e.target.value as AirframeType)}
              className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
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
            <div className="flex items-center justify-between gap-1.5 text-[11px] mb-1">
              <span className="text-slate-600 dark:text-slate-400 whitespace-nowrap">Hedef AGL</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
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
              className="w-full accent-cyan-600"
            />
          </div>

          <div className="flex flex-col justify-between">
            <div className="flex items-center justify-between gap-1.5 text-[11px] mb-1">
              <span className="text-slate-600 dark:text-slate-400 whitespace-nowrap">Min Güvenli AGL</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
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
            <div className="flex items-center justify-between gap-1.5 text-[11px] mb-1">
              <span className="text-slate-600 dark:text-slate-400 whitespace-nowrap">Engel Tamponu</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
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
            className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 space-y-2.5"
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
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  Taban {report.baseMslM} m MSL · {report.obstacles.length} engel
                </span>
              </div>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                Rota {report.verified.metrics.totalPathLengthM.toFixed(0)} m
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="text-[10px] text-slate-500 whitespace-nowrap">Min AGL</div>
                <div className="font-mono tabular-nums text-sm font-bold text-emerald-600 dark:text-emerald-400 mt-0.5 whitespace-nowrap">
                  {report.verified.metrics.minAglM.toFixed(1)} m
                </div>
                <div className="font-mono text-[10px] text-rose-500 dark:text-rose-400 whitespace-nowrap">
                  Ham: {report.baseline.metrics.minAglM.toFixed(1)} m
                </div>
              </div>

              <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="text-[10px] text-slate-500 whitespace-nowrap">Engel Mesafesi</div>
                <div className="font-mono tabular-nums text-sm font-bold text-cyan-600 dark:text-cyan-400 mt-0.5 whitespace-nowrap">
                  {report.verified.metrics.minObstacleClearanceM.toFixed(1)} m
                </div>
                <div className="font-mono text-[10px] text-rose-500 dark:text-rose-400 whitespace-nowrap">
                  Ham: {report.baseline.metrics.minObstacleClearanceM.toFixed(1)} m
                </div>
              </div>

              <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="text-[10px] text-slate-500 whitespace-nowrap">Tepe MSL</div>
                <div className="font-mono tabular-nums text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5 whitespace-nowrap">
                  {report.verified.metrics.maxAltMslM.toFixed(0)} m
                </div>
                <div className="font-mono text-[10px] text-slate-500 whitespace-nowrap">
                  DEM {report.grid.minMslM.toFixed(0)}–{report.grid.maxMslM.toFixed(0)}m
                </div>
              </div>

              <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="text-[10px] text-slate-500 whitespace-nowrap">CFIT / İhlal</div>
                <div className="font-mono tabular-nums text-sm font-bold text-emerald-600 dark:text-emerald-400 mt-0.5 whitespace-nowrap">
                  {verifiedBreaches} ihlal
                </div>
                <div className="font-mono text-[10px] text-rose-500 dark:text-rose-400 whitespace-nowrap">
                  Ham: {baselineBreaches}
                </div>
              </div>
            </div>

            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              {report.summary}
            </p>
          </div>

          {/* Longitudinal AGL / MSL Elevation Profile SVG */}
          {profileSvg && (
            <div className="p-3 rounded-lg border border-slate-800 bg-slate-950 text-slate-100 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-semibold text-cyan-300 font-mono">
                  AGL / MSL Boylamasına Yükseklik & Engel Profili
                </span>
                <div className="flex flex-wrap items-center gap-2.5 text-[10px] font-mono">
                  <span className="text-emerald-400">━ AGL Takibi</span>
                  <span className="text-rose-400">┅ Ham MSL</span>
                  <span className="text-amber-400">┈ Min AGL</span>
                  <span className="text-slate-400">■ 3B Engel</span>
                </div>
              </div>

              <svg
                data-testid="aeroverify-terrain-profile-svg"
                viewBox={`0 0 ${profileSvg.W} ${profileSvg.H}`}
                className="w-full h-auto rounded bg-slate-950"
                role="img"
                aria-label="AGL ve MSL boylamasına yükseklik profili"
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
                        stroke="#1e293b"
                        strokeWidth="1"
                      />
                      <text
                        x={profileSvg.padL - 5}
                        y={y + 3}
                        textAnchor="end"
                        fill="#94a3b8"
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
                      fill="#475569"
                      fillOpacity="0.65"
                      stroke="#94a3b8"
                      strokeWidth="0.9"
                    />
                    {bar.w >= 14 && (
                      <text
                        x={bar.x + bar.w / 2}
                        y={Math.max(profileSvg.padT + 8, bar.yTop - 3)}
                        textAnchor="middle"
                        fill="#cbd5e1"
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
                      fill="#64748b"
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
            <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />
                  <span>Ham Sabit MSL Uçuşunda Yakalanan & Çözülen İhlaller</span>
                </span>
                <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400">
                  AGL ile %100 giderildi
                </span>
              </div>
              <div className="space-y-1">
                {report.baseline.events.slice(0, 3).map((ev, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-2 text-[11px] font-mono px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800"
                  >
                    <span className="text-slate-700 dark:text-slate-300 truncate">{ev.detail}</span>
                    <span className="text-rose-500 whitespace-nowrap shrink-0">t={ev.t.toFixed(1)}s</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ArduPilot & PX4 Terrain/Avoidance Parameter Export */}
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 p-0.5 rounded bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px]">
                <button
                  type="button"
                  data-testid="aeroverify-terrain-export-ardupilot"
                  onClick={() => setExportFormat('ardupilot')}
                  className={`px-2 py-1 rounded font-mono cursor-pointer ${
                    exportFormat === 'ardupilot'
                      ? 'bg-cyan-600 text-white font-semibold'
                      : 'text-slate-600 dark:text-slate-400'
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
                      ? 'bg-cyan-600 text-white font-semibold'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  PX4 (MPC_ALT_MODE)
                </button>
              </div>

              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopyParams}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  <span>{copied ? 'Kopyalandı' : 'Kopyala'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadParams}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-cyan-300 dark:border-cyan-800 bg-cyan-50 dark:bg-cyan-950/40 text-[11px] text-cyan-800 dark:text-cyan-200 hover:bg-cyan-100 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>.{exportFormat === 'ardupilot' ? 'param' : 'params'} İndir</span>
                </button>
              </div>
            </div>

            <pre
              data-testid="aeroverify-terrain-params-preview"
              className="p-2.5 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[10.5px] leading-relaxed text-slate-800 dark:text-slate-200 overflow-x-auto max-h-40"
            >
              {activeParamsText}
            </pre>
          </div>
        </>
      )}
    </div>
  );
};
