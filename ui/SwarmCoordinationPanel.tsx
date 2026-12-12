import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Maximize2,
  Pause,
  Play,
  Radio,
  RotateCcw,
  ShieldAlert,
  Users,
} from 'lucide-react';
import type {
  AirframeType,
  SwarmDeconflictionStrategy,
  SwarmPhaseResult,
  SwarmPresetId,
  SwarmTelemetrySample,
  SwarmVerificationReport,
} from './aeroVerify';
import { SwarmReplay3DPanel } from './Lazy3DPanels';
import { t, pct } from './i18n';

interface SwarmCoordinationPanelProps {
  apiBase: string;
  activeAirframe: AirframeType;
  externalReport?: SwarmVerificationReport | null;
  onReportReady?: (report: SwarmVerificationReport) => void;
  onOpenFull3D?: (report: SwarmVerificationReport) => void;
  onAuditUpdate?: () => void;
}

const SWARM_PRESETS: Array<{
  id: SwarmPresetId;
  label: string;
  vehicles: number;
  summary: string;
}> = [
  {
    id: 'crossing_corridor',
    label: 'Crossing corridor',
    vehicles: 3,
    summary: '3 drones · central intersection',
  },
  {
    id: 'v_formation_nfz',
    label: 'V formation',
    vehicles: 4,
    summary: '4 drones · narrow + NFZ',
  },
  {
    id: 'perimeter_swarm',
    label: 'Perimeter patrol',
    vehicles: 5,
    summary: '5 drones · radial crossing',
  },
];

const STRATEGY_OPTIONS: Array<{ id: SwarmDeconflictionStrategy; label: string }> = [
  { id: 'hybrid_3d', label: 'Hybrid 3D (altitude + lateral)' },
  { id: 'altitude_layering', label: 'Altitude layering (ΔZ)' },
  { id: 'lateral_offset', label: 'Lateral corridor' },
];

function sampleAtTime(samples: SwarmTelemetrySample[], timeS: number): SwarmTelemetrySample | null {
  if (samples.length === 0) return null;
  if (timeS <= samples[0].t) return samples[0];
  const last = samples[samples.length - 1];
  if (timeS >= last.t) return last;

  // Binary search bracket
  let lo = 0;
  let hi = samples.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= timeS) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const dt = b.t - a.t;
  const f = dt > 1e-6 ? Math.max(0, Math.min(1, (timeS - a.t) / dt)) : 0;
  return {
    t: timeS,
    n: a.n + (b.n - a.n) * f,
    e: a.e + (b.e - a.e) * f,
    alt: a.alt + (b.alt - a.alt) * f,
    speedMps: a.speedMps + (b.speedMps - a.speedMps) * f,
    yawDeg: a.yawDeg + (b.yawDeg - a.yawDeg) * f,
    battV: a.battV + (b.battV - a.battV) * f,
    soc: a.soc + (b.soc - a.soc) * f,
  };
}

export const SwarmCoordinationPanel: React.FC<SwarmCoordinationPanelProps> = ({
  apiBase,
  activeAirframe,
  externalReport,
  onReportReady,
  onOpenFull3D,
  onAuditUpdate,
}) => {
  const [preset, setPreset] = useState<SwarmPresetId>('crossing_corridor');
  const [strategy, setStrategy] = useState<SwarmDeconflictionStrategy>('hybrid_3d');
  const [minSeparationM, setMinSeparationM] = useState<number>(8);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<SwarmVerificationReport | null>(externalReport ?? null);
  const [viewPhase, setViewPhase] = useState<'deconflicted' | 'baseline'>('deconflicted');
  const [mapMode, setMapMode] = useState<'2d' | '3d'>('2d');
  const [timeS, setTimeS] = useState<number>(7.2);
  const [playing, setPlaying] = useState<boolean>(false);
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number>(0);

  useEffect(() => {
    if (externalReport) {
      setReport(externalReport);
      setPreset(externalReport.preset);
      setStrategy(externalReport.strategy);
      setMinSeparationM(externalReport.minSeparationM);
      setViewPhase('deconflicted');
      // Jump to the most interesting midpoint (baseline closest-approach time if available)
      const peakConflictT = externalReport.baseline.conflicts[0]?.timeS ?? 7.2;
      setTimeS(Math.max(0, Math.min(externalReport.deconflicted.durationS, peakConflictT)));
      setPlaying(false);
    }
  }, [externalReport]);

  const activePhase: SwarmPhaseResult | null = useMemo(() => {
    if (!report) return null;
    return viewPhase === 'baseline' ? report.baseline : report.deconflicted;
  }, [report, viewPhase]);

  const maxTimeS = activePhase?.durationS ?? 18;

  useEffect(() => {
    if (!playing || !activePhase) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      return;
    }
    lastFrameRef.current = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.15, (now - lastFrameRef.current) / 1000);
      lastFrameRef.current = now;
      setTimeS((prev) => {
        const next = prev + dt * 2.2;
        return next > maxTimeS ? 0 : next;
      });
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [playing, activePhase, maxTimeS]);

  const handleRunSwarm = async () => {
    setLoading(true);
    setError(null);
    const presetMeta = SWARM_PRESETS.find((p) => p.id === preset);
    try {
      const res = await fetch(`${apiBase}/api/aeroverify/swarm/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          preset,
          strategy,
          vehicleCount: presetMeta?.vehicles ?? 3,
          minSeparationM,
          airframeType: activeAirframe,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        data?: SwarmVerificationReport;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.data) {
        throw new Error(json.error || t('Swarm collision-avoidance check failed.'));
      }
      setReport(json.data);
      setViewPhase('deconflicted');
      const peakT = json.data.baseline.conflicts[0]?.timeS ?? 7.2;
      setTimeS(Math.max(0, Math.min(json.data.deconflicted.durationS, peakT)));
      setPlaying(false);
      onReportReady?.(json.data);
      onAuditUpdate?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not run the swarm check.'));
    } finally {
      setLoading(false);
    }
  };

  // Compute 2B NED Tactical Map projection (square viewBox 380x320)
  const mapSpec = useMemo(() => {
    const width = 380;
    const height = 310;
    const pad = 22;
    const extent = report ? Math.max(46, Math.min(72, report.geofenceRadiusM * 0.82)) : 52;
    const scale = Math.min((width - pad * 2) / (extent * 2), (height - pad * 2) / (extent * 2));
    const cx = width * 0.5;
    const cy = height * 0.5;
    const toX = (eastM: number) => cx + eastM * scale;
    const toY = (northM: number) => cy - northM * scale;
    return { width, height, extent, scale, cx, cy, toX, toY };
  }, [report]);

  // Live interpolated UAV states & live pairwise breaches at current timeS
  const liveSnapshot = useMemo(() => {
    if (!activePhase || !report) return { states: [], activeBreaches: [] };
    const states = activePhase.vehicles.map((v) => ({
      vehicle: v,
      sample: sampleAtTime(v.samples, timeS),
    }));
    const activeBreaches: Array<{
      a: { n: number; e: number };
      b: { n: number; e: number };
      dist3D: number;
    }> = [];
    for (let i = 0; i < states.length; i++) {
      for (let j = i + 1; j < states.length; j++) {
        const sa = states[i].sample;
        const sb = states[j].sample;
        if (!sa || !sb) continue;
        const d3d = Math.hypot(sa.n - sb.n, sa.e - sb.e, sa.alt - sb.alt);
        if (d3d < report.minSeparationM) {
          activeBreaches.push({
            a: { n: sa.n, e: sa.e },
            b: { n: sb.n, e: sb.e },
            dist3D: d3d,
          });
        }
      }
    }
    return { states, activeBreaches };
  }, [activePhase, report, timeS]);

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="space-y-3 pb-3 border-b border-ink-200 dark:border-ink-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-ink-900 dark:text-ink-100">
              <Users className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
              <span>{t('Multi-drone swarm & collision avoidance (C++20 SITL)')}</span>
            </div>
            <p className="text-[12px] text-ink-500 dark:text-ink-400 mt-0.5">
              {t('Runs 2–5 independent drones (sysid 1..N) in a simultaneous 400 Hz SITL run, finds baseline conflicts and verifies 3D separation.')}
            </p>
          </div>
          <button
            type="button"
            data-testid="aeroverify-swarm-run-btn"
            disabled={loading}
            onClick={() => void handleRunSwarm()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-50 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{loading ? t('Verifying swarm…') : t('Start swarm check')}</span>
          </button>
        </div>

        {/* 3 Preset Selector Buttons */}
        <div className="grid grid-cols-3 gap-1.5">
          {SWARM_PRESETS.map((item) => {
            const selected = preset === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setPreset(item.id)}
                className={`p-2 rounded-md border text-left transition-colors cursor-pointer min-w-0 ${
                  selected
                    ? 'border-brand-500 bg-brand-50/70 dark:bg-brand-950/30 text-ink-900 dark:text-white'
                    : 'border-ink-200 dark:border-ink-800 bg-ink-50/50 dark:bg-ink-950/40 text-ink-700 dark:text-ink-300 hover:border-ink-300 dark:hover:border-ink-700'
                }`}
              >
                <div className="text-[12px] font-semibold leading-tight">
                  {t(item.label)}
                </div>
                <div className="font-mono text-[12px] text-brand-700 dark:text-brand-400 mt-0.5 leading-tight">
                  {t(item.summary)}
                </div>
              </button>
            );
          })}
        </div>

        {/* Strategy & Minimum Separation Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-[1.45fr_1fr] gap-2">
          <label className="flex flex-col gap-1 px-2.5 py-1.5 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-50/50 dark:bg-ink-950/40 min-w-0">
            <span className="text-[12px] font-medium uppercase tracking-wide text-ink-500 dark:text-ink-400">
              {t('Separation strategy')}
            </span>
            <select
              aria-label={t('Separation strategy')}
              value={strategy}
              onChange={(e) => setStrategy(e.target.value as SwarmDeconflictionStrategy)}
              className="w-full min-w-0 bg-transparent font-mono text-[12px] font-medium text-ink-900 dark:text-ink-100 focus:outline-none cursor-pointer"
            >
              {STRATEGY_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id} className="bg-white dark:bg-ink-900">
                  {t(opt.label)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 px-2.5 py-1.5 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-50/50 dark:bg-ink-950/40 min-w-0">
            <span className="text-[12px] font-medium uppercase tracking-wide text-ink-500 dark:text-ink-400">
              {t('Min safe distance')}
            </span>
            <select
              aria-label={t('Min safe distance')}
              value={minSeparationM}
              onChange={(e) => setMinSeparationM(Number(e.target.value))}
              className="w-full min-w-0 bg-transparent font-mono text-[12px] font-medium text-ink-900 dark:text-ink-100 focus:outline-none cursor-pointer"
            >
              {[6, 8, 10, 12].map((val) => (
                <option key={val} value={val} className="bg-white dark:bg-ink-900">
                  {val}.0 m (3B)
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-md border border-rose-500/40 bg-rose-50/70 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!report && !loading && (
        <div className="p-4 rounded-md border border-dashed border-ink-300 dark:border-ink-700 bg-ink-50/50 dark:bg-ink-950/40 text-xs text-ink-600 dark:text-ink-400 leading-relaxed">
          {t('Pick a swarm scenario and a separation strategy, then press')} <strong className="text-ink-900 dark:text-ink-200">{t('Start swarm check')}</strong> {t('or type')} <code className="font-mono text-brand-700 dark:text-brand-400">/swarm crossing</code> {t('to the agent on the left.')}
        </div>
      )}

      {report && activePhase && (
        <div className="space-y-4">
          {/* Summary Strip */}
          <div className="p-3 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-50/70 dark:bg-ink-950/50 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {report.verdict === 'PASS' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                )}
                <span
                  data-testid="aeroverify-swarm-verdict"
                  className={`font-mono text-xs font-bold ${
                    report.verdict === 'PASS'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : report.verdict === 'WARN'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {report.verdict} · {report.score}/100
                </span>
                <span className="text-[12px] text-ink-500 dark:text-ink-400 font-mono">
                  {report.vehicleCount} {t('drones ·')} {report.durationMs} ms
                </span>
              </div>
              <span className="font-mono text-[12px] text-ink-500 dark:text-ink-400">
                {t('Min target ≥')} {report.minSeparationM.toFixed(1)}m
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px]">
              <div className="p-2 rounded border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900">
                <div className="text-ink-500 dark:text-ink-400">{t('Min 3D distance')}</div>
                <div className="font-mono font-semibold tabular-nums mt-0.5 text-ink-900 dark:text-white">
                  <span className="text-rose-600 dark:text-rose-400">{report.baseline.minSeparation3DM.toFixed(1)}m</span>
                  <span className="text-ink-400 mx-1">→</span>
                  <span className="text-emerald-600 dark:text-emerald-400">{report.deconflicted.minSeparation3DM.toFixed(1)}m</span>
                </div>
              </div>
              <div className="p-2 rounded border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900">
                <div className="text-ink-500 dark:text-ink-400">{t('Distance violations')}</div>
                <div className="font-mono font-semibold tabular-nums mt-0.5">
                  <span className="text-rose-600 dark:text-rose-400">{report.baseline.breachCount}</span>
                  <span className="text-ink-400 mx-1">→</span>
                  <span className={report.deconflicted.breachCount === 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                    {report.deconflicted.breachCount}
                  </span>
                </div>
              </div>
              <div className="p-2 rounded border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900">
                <div className="text-ink-500 dark:text-ink-400">NFZ / Geofence</div>
                <div className="font-mono font-semibold tabular-nums mt-0.5 text-ink-900 dark:text-white">
                  {report.deconflicted.totalNfzBreaches} / {report.deconflicted.totalGeofenceBreaches}
                </div>
              </div>
              <div className="p-2 rounded border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900">
                <div className="text-ink-500 dark:text-ink-400">Filo MAVLink CRC</div>
                <div className="font-mono font-semibold tabular-nums mt-0.5 text-emerald-600 dark:text-emerald-400">
                  {pct(report.deconflicted.fleetCrcIntegrityPct.toFixed(0))}
                </div>
              </div>
            </div>

            <p className="text-[12px] text-ink-600 dark:text-ink-300 leading-relaxed">
              {report.resolutionSummary}
            </p>
          </div>

          {/* 2B / 3B Multi-UAV Tactical Airspace */}
          <div className="rounded-md border border-ink-200 dark:border-ink-800 bg-ink-950 text-ink-100 overflow-hidden">
            <div className="px-3 py-2 border-b border-ink-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="aeroverify-swarm-view-2d"
                  onClick={() => setMapMode('2d')}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-mono cursor-pointer transition-colors ${
                    mapMode === '2d'
                      ? 'bg-brand-600 text-white'
                      : 'bg-ink-900 text-ink-400 hover:text-ink-200 border border-ink-800'
                  }`}
                >
                  <Radio className="w-3 h-3" />
                  <span>{t('2D map')}</span>
                </button>
                <button
                  type="button"
                  data-testid="aeroverify-swarm-view-3d"
                  onClick={() => {
                    setPlaying(false);
                    setMapMode('3d');
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-mono cursor-pointer transition-colors ${
                    mapMode === '3d'
                      ? 'bg-brand-600 text-white'
                      : 'bg-ink-900 text-ink-400 hover:text-ink-200 border border-ink-800'
                  }`}
                >
                  <Box className="w-3 h-3" />
                  <span>{t('3D swarm')}</span>
                </button>
                {onOpenFull3D && (
                  <button
                    type="button"
                    data-testid="aeroverify-swarm-open-full-3d"
                    onClick={() => onOpenFull3D(report)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-mono bg-ink-900 text-brand-300 hover:bg-ink-800 border border-ink-700 cursor-pointer transition-colors"
                    title={t('Open in the full-screen 3D swarm player')}
                  >
                    <Maximize2 className="w-3 h-3" />
                    <span>{t('Full 3D')}</span>
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="aeroverify-swarm-phase-deconflicted"
                  onClick={() => setViewPhase('deconflicted')}
                  className={`px-2 py-1 rounded text-[11.5px] font-mono cursor-pointer transition-colors ${
                    viewPhase === 'deconflicted'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-ink-900 text-ink-400 hover:text-ink-200 border border-ink-800'
                  }`}
                >
                  {t('Verified (')}{report.deconflicted.breachCount})
                </button>
                <button
                  type="button"
                  data-testid="aeroverify-swarm-phase-baseline"
                  onClick={() => setViewPhase('baseline')}
                  className={`px-2 py-1 rounded text-[11.5px] font-mono cursor-pointer transition-colors ${
                    viewPhase === 'baseline'
                      ? 'bg-rose-600 text-white'
                      : 'bg-ink-900 text-ink-400 hover:text-ink-200 border border-ink-800'
                  }`}
                >
                  {t('Baseline (')}{report.baseline.breachCount})
                </button>
              </div>
            </div>

            {mapMode === '3d' ? (
              <div className="p-2 bg-ink-950">
                <SwarmReplay3DPanel
                  report={report}
                  phase={viewPhase}
                  onPhaseChange={setViewPhase}
                  compact
                  externalTimeS={timeS}
                  onTimeChange={setTimeS}
                />
              </div>
            ) : (
            <>

            <div className="relative bg-ink-950 p-2">
              <svg
                data-testid="aeroverify-swarm-map"
                viewBox={`0 0 ${mapSpec.width} ${mapSpec.height}`}
                className="w-full h-[270px] block select-none"
                role="img"
                aria-label={t('Multi-drone 2D NED tactical collision-avoidance map')}
              >
                {/* Background Grid */}
                {[-40, -20, 0, 20, 40].map((v) => (
                  <g key={v}>
                    <line
                      x1={mapSpec.toX(v)}
                      y1={14}
                      x2={mapSpec.toX(v)}
                      y2={mapSpec.height - 14}
                      stroke={v === 0 ? '#3C4543' : '#283030'}
                      strokeWidth={v === 0 ? 1 : 0.7}
                      strokeDasharray={v === 0 ? '3 3' : undefined}
                    />
                    <line
                      x1={14}
                      y1={mapSpec.toY(v)}
                      x2={mapSpec.width - 14}
                      y2={mapSpec.toY(v)}
                      stroke={v === 0 ? '#3C4543' : '#283030'}
                      strokeWidth={v === 0 ? 1 : 0.7}
                      strokeDasharray={v === 0 ? '3 3' : undefined}
                    />
                  </g>
                ))}

                {/* Compass labels */}
                <text x={mapSpec.cx} y={12} textAnchor="middle" fill="#6B7670" fontSize="9" fontFamily="monospace">
                  K (+N)
                </text>
                <text x={mapSpec.width - 12} y={mapSpec.cy + 3} textAnchor="end" fill="#6B7670" fontSize="9" fontFamily="monospace">
                  D (+E)
                </text>

                {/* Geofence Boundary */}
                <circle
                  cx={mapSpec.cx}
                  cy={mapSpec.cy}
                  r={report.geofenceRadiusM * mapSpec.scale}
                  fill="none"
                  stroke="#0ea5e9"
                  strokeOpacity={0.35}
                  strokeWidth={1.2}
                  strokeDasharray="5 4"
                />

                {/* No-Fly Zones */}
                {report.noFlyZones.map((nfz, idx) => (
                  <g key={idx}>
                    <circle
                      cx={mapSpec.toX(nfz.centerEastM)}
                      cy={mapSpec.toY(nfz.centerNorthM)}
                      r={nfz.radiusM * mapSpec.scale}
                      fill="#f43f5e"
                      fillOpacity={0.16}
                      stroke="#f43f5e"
                      strokeOpacity={0.75}
                      strokeWidth={1.2}
                      strokeDasharray="3 2"
                    />
                    <text
                      x={mapSpec.toX(nfz.centerEastM)}
                      y={mapSpec.toY(nfz.centerNorthM) + 3}
                      textAnchor="middle"
                      fill="#fda4af"
                      fontSize="8.5"
                      fontFamily="monospace"
                    >
                      NFZ {nfz.radiusM}m
                    </text>
                  </g>
                ))}

                {/* Recorded Conflict Hotspots (closest point of approach) */}
                {activePhase.conflicts.map((c, idx) => (
                  <g key={`${c.pairId}-${idx}`}>
                    <circle
                      cx={mapSpec.toX(c.midpointEastM)}
                      cy={mapSpec.toY(c.midpointNorthM)}
                      r={Math.max(7, (report.minSeparationM * 0.5) * mapSpec.scale)}
                      fill="#f43f5e"
                      fillOpacity={0.14}
                      stroke="#fb7185"
                      strokeWidth={1}
                      strokeDasharray="2 2"
                    />
                  </g>
                ))}

                {/* UAV Full Trajectories */}
                {activePhase.vehicles.map((v) => {
                  const pts = v.samples
                    .map((s) => `${mapSpec.toX(s.e).toFixed(1)},${mapSpec.toY(s.n).toFixed(1)}`)
                    .join(' ');
                  return (
                    <g key={v.sysid}>
                      <polyline
                        points={pts}
                        fill="none"
                        stroke={v.color}
                        strokeOpacity={0.55}
                        strokeWidth={1.7}
                      />
                      {/* Start pad dot */}
                      <circle
                        cx={mapSpec.toX(v.startPos.eastM)}
                        cy={mapSpec.toY(v.startPos.northM)}
                        r={2.5}
                        fill={v.color}
                        fillOpacity={0.8}
                      />
                    </g>
                  );
                })}

                {/* Active Conflict Links at Current Timestamp */}
                {liveSnapshot.activeBreaches.map((b, idx) => {
                  const x1 = mapSpec.toX(b.a.e);
                  const y1 = mapSpec.toY(b.a.n);
                  const x2 = mapSpec.toX(b.b.e);
                  const y2 = mapSpec.toY(b.b.n);
                  return (
                    <g key={idx}>
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke="#fb7185"
                        strokeWidth={2}
                        strokeDasharray="3 2"
                      />
                      <text
                        x={(x1 + x2) * 0.5}
                        y={(y1 + y2) * 0.5 - 5}
                        textAnchor="middle"
                        fill="#fecdd3"
                        fontSize="9"
                        fontWeight="bold"
                        fontFamily="monospace"
                      >
                        {b.dist3D.toFixed(1)}m!
                      </text>
                    </g>
                  );
                })}

                {/* Live UAV Markers & Separation Halos */}
                {liveSnapshot.states.map(({ vehicle, sample }) => {
                  if (!sample) return null;
                  const x = mapSpec.toX(sample.e);
                  const y = mapSpec.toY(sample.n);
                  const haloR = Math.max(6, (report.minSeparationM * 0.5) * mapSpec.scale);
                  return (
                    <g key={vehicle.sysid}>
                      <circle
                        cx={x}
                        cy={y}
                        r={haloR}
                        fill={vehicle.color}
                        fillOpacity={0.12}
                        stroke={vehicle.color}
                        strokeOpacity={0.65}
                        strokeWidth={1}
                      />
                      <circle cx={x} cy={y} r={4.2} fill={vehicle.color} stroke="#0F1517" strokeWidth={1.2} />
                      <text
                        x={x + 7}
                        y={y - 5}
                        fill="#F5F7F4"
                        fontSize="8.5"
                        fontFamily="monospace"
                      >
                        {vehicle.callsign} · {Math.round(sample.alt)}m
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Playback & Scrubber Bar */}
            <div className="px-3 py-2 border-t border-ink-800 bg-ink-900/90 flex items-center gap-2.5 text-[12px] font-mono">
              <button
                type="button"
                aria-label={playing ? t('Pause playback') : t('Play the swarm')}
                onClick={() => setPlaying((p) => !p)}
                className="p-1.5 rounded bg-ink-800 hover:bg-ink-700 text-brand-300 cursor-pointer"
              >
                {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                aria-label={t('Rewind')}
                onClick={() => {
                  setPlaying(false);
                  setTimeS(0);
                }}
                className="p-1.5 rounded bg-ink-800 hover:bg-ink-700 text-ink-300 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <input
                type="range"
                aria-label={t('Swarm flight time')}
                min={0}
                max={maxTimeS}
                step={0.1}
                value={timeS}
                onChange={(e) => {
                  setPlaying(false);
                  setTimeS(Number(e.target.value));
                }}
                className="flex-1 accent-brand-500 cursor-pointer"
              />
              <span className="tabular-nums text-ink-300 whitespace-nowrap">
                t={timeS.toFixed(1)}s / {maxTimeS.toFixed(0)}s
              </span>
            </div>
            </>
            )}
          </div>

          {/* Pairwise Separation Matrix Table */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[12px] font-semibold text-ink-700 dark:text-ink-300">
              <span>
                {t('Pairwise distance matrix (')}{viewPhase === 'baseline' ? t('Baseline') : t('Verified')})
              </span>
              <span className="font-mono text-ink-500 dark:text-ink-400">
                {activePhase.pairs.filter((p) => p.passed).length}/{activePhase.pairs.length} {t('pairs safe')}
              </span>
            </div>
            <div className="rounded-md border border-ink-200 dark:border-ink-800 overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12px] font-mono">
                <thead className="bg-ink-50 dark:bg-ink-950/70 text-ink-500 dark:text-ink-400 border-b border-ink-200 dark:border-ink-800">
                  <tr>
                    <th className="px-2.5 py-1.5 font-medium">{t('Pair')}</th>
                    <th className="px-2.5 py-1.5 font-medium">{t('Min 3D')}</th>
                    <th className="px-2.5 py-1.5 font-medium">{t('Lateral / ΔZ')}</th>
                    <th className="px-2.5 py-1.5 font-medium">An</th>
                    <th className="px-2.5 py-1.5 font-medium">{t('Violation')}</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">{t('Status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100 dark:divide-ink-800/80">
                  {activePhase.pairs.map((p) => (
                    <tr key={p.pairId} className="bg-white dark:bg-ink-900/40">
                      <td className="px-2.5 py-1.5 text-ink-900 dark:text-ink-100 whitespace-nowrap">
                        {p.pairId}
                      </td>
                      <td className="px-2.5 py-1.5 tabular-nums font-semibold">
                        <span className={p.passed ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                          {p.minSeparation3DM.toFixed(1)}m
                        </span>
                      </td>
                      <td className="px-2.5 py-1.5 tabular-nums text-ink-600 dark:text-ink-400 whitespace-nowrap">
                        {p.minHorizontalM.toFixed(1)}m / {p.verticalAtClosestM.toFixed(1)}m
                      </td>
                      <td className="px-2.5 py-1.5 tabular-nums text-ink-500 dark:text-ink-400">
                        {p.closestTimeS.toFixed(1)}s
                      </td>
                      <td className="px-2.5 py-1.5 tabular-nums text-ink-700 dark:text-ink-300">
                        {p.breachSamples}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-semibold">
                        <span className={p.passed ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                          {p.passed ? 'PASS' : 'FAIL'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Per-UAV Fleet Status Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {activePhase.vehicles.map((v) => (
              <div
                key={v.sysid}
                className="p-2.5 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-50/60 dark:bg-ink-950/40 text-[12px] space-y-1"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-ink-900 dark:text-ink-100">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: v.color }} />
                    <span>{v.callsign}</span>
                  </span>
                  <span className="font-mono text-[12px] text-ink-500 dark:text-ink-400">
                    SYS #{v.sysid}
                  </span>
                </div>
                <div className="text-[11.5px] text-ink-500 dark:text-ink-400 truncate">
                  {v.airframeLabel}
                </div>
                <div className="flex items-center justify-between font-mono text-[11.5px] text-ink-700 dark:text-ink-300 pt-0.5 border-t border-ink-200/70 dark:border-ink-800">
                  <span>Z={v.assignedLayerAltM}m</span>
                  <span>{v.minBatteryV.toFixed(1)}V</span>
                  <span className="text-emerald-600 dark:text-emerald-400">CRC {pct(v.crcIntegrityPct.toFixed(0))}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
