import React, { useMemo, useState } from 'react';
import {
  Compass,
  Download,
  MapPin,
  Play,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  buildClientQgcWpl110,
  DEFAULT_FAULT_OVERRIDES,
  MISSION_PLAN_PRESETS,
  projectMissionNedToSvg,
  unprojectMissionSvgToNed,
  type AeroClosedLoopReport,
  type AeroMissionGeometry,
  type AeroNoFlyZone,
  type AeroWaypoint,
  type FaultOverrides,
} from './aeroVerify';
import { t } from './i18n';

interface MissionPlannerPanelProps {
  apiBase: string;
  selectedScenarioId: string;
  overrides: FaultOverrides;
  activeReport: AeroClosedLoopReport | null;
  onApplyReport: (report: AeroClosedLoopReport) => void;
  onRefreshAudit: () => void;
}

type PlacementTool = 'waypoint' | 'nfz';

const MAP_WIDTH = 460;
const MAP_HEIGHT = 400;
const MAP_PAD = 30;

function verdictTone(verdict: string): { glyph: string; cls: string } {
  if (verdict === 'PASS') return { glyph: '● PASS', cls: 'text-emerald-600 dark:text-emerald-400' };
  if (verdict === 'WARN') return { glyph: '▲ WARN', cls: 'text-amber-600 dark:text-amber-400' };
  return { glyph: '✖ FAIL', cls: 'text-rose-600 dark:text-rose-400' };
}

export const MissionPlannerPanel: React.FC<MissionPlannerPanelProps> = ({
  apiBase,
  selectedScenarioId,
  overrides,
  activeReport,
  onApplyReport,
  onRefreshAudit,
}) => {
  const [plan, setPlan] = useState<AeroMissionGeometry>(() => ({
    geofenceRadiusM: MISSION_PLAN_PRESETS.scan_nfz.plan.geofenceRadiusM,
    geofenceMaxAltM: MISSION_PLAN_PRESETS.scan_nfz.plan.geofenceMaxAltM,
    waypoints: MISSION_PLAN_PRESETS.scan_nfz.plan.waypoints.map((w) => ({ ...w })),
    noFlyZones: MISSION_PLAN_PRESETS.scan_nfz.plan.noFlyZones.map((z) => ({ ...z })),
  }));
  const [tool, setTool] = useState<PlacementTool>('waypoint');
  const [hoverNed, setHoverNed] = useState<{ northM: number; eastM: number } | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [missionReport, setMissionReport] = useState<AeroClosedLoopReport | null>(null);

  const effectiveReport = useMemo(() => {
    if (missionReport) return missionReport;
    if (activeReport && activeReport.scenarioId === 'mission_geofence_rtl') return activeReport;
    return null;
  }, [missionReport, activeReport]);

  const extentM = useMemo(() => {
    let maxCoord = Math.max(48, plan.geofenceRadiusM + 8);
    for (const wp of plan.waypoints) {
      maxCoord = Math.max(maxCoord, Math.abs(wp.northM) + 8, Math.abs(wp.eastM) + 8);
    }
    for (const z of plan.noFlyZones) {
      maxCoord = Math.max(
        maxCoord,
        Math.abs(z.centerNorthM) + z.radiusM + 8,
        Math.abs(z.centerEastM) + z.radiusM + 8
      );
    }
    if (effectiveReport) {
      for (const s of effectiveReport.baselineTelemetry) {
        maxCoord = Math.max(maxCoord, Math.abs(s.n) + 6, Math.abs(s.e) + 6);
      }
      for (const s of effectiveReport.bestRun.telemetry) {
        maxCoord = Math.max(maxCoord, Math.abs(s.n) + 6, Math.abs(s.e) + 6);
      }
    }
    return Math.min(110, Math.ceil(maxCoord / 5) * 5);
  }, [plan, effectiveReport]);

  const pxPerMeter = useMemo(() => {
    const usable = Math.max(10, Math.min(MAP_WIDTH, MAP_HEIGHT) - MAP_PAD * 2);
    return usable / Math.max(20, extentM * 2);
  }, [extentM]);

  const toSvgCoords = (e: React.MouseEvent<SVGSVGElement>): { northM: number; eastM: number } => {
    const rect = e.currentTarget.getBoundingClientRect();
    const scaleX = MAP_WIDTH / Math.max(1, rect.width);
    const scaleY = MAP_HEIGHT / Math.max(1, rect.height);
    const svgX = (e.clientX - rect.left) * scaleX;
    const svgY = (e.clientY - rect.top) * scaleY;
    return unprojectMissionSvgToNed(svgX, svgY, extentM, MAP_WIDTH, MAP_HEIGHT, MAP_PAD);
  };

  const handleMapClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const { northM, eastM } = toSvgCoords(e);
    if (tool === 'waypoint') {
      if (plan.waypoints.length >= 12) {
        setErrorMsg(t('You can add up to 12 waypoints.'));
        return;
      }
      setErrorMsg(null);
      const nextWp: AeroWaypoint = {
        northM,
        eastM,
        altM: Math.min(plan.geofenceMaxAltM - 4, 20),
        holdS: 0.15,
      };
      setPlan((prev) => ({ ...prev, waypoints: [...prev.waypoints, nextWp] }));
    } else {
      if (plan.noFlyZones.length >= 6) {
        setErrorMsg(t('You can add up to 6 no-fly zones (NFZ).'));
        return;
      }
      setErrorMsg(null);
      const nextZone: AeroNoFlyZone = {
        centerNorthM: northM,
        centerEastM: eastM,
        radiusM: 7.0,
      };
      setPlan((prev) => ({ ...prev, noFlyZones: [...prev.noFlyZones, nextZone] }));
    }
  };

  const handleApplyPreset = (presetKey: keyof typeof MISSION_PLAN_PRESETS) => {
    const preset = MISSION_PLAN_PRESETS[presetKey];
    setPlan({
      geofenceRadiusM: preset.plan.geofenceRadiusM,
      geofenceMaxAltM: preset.plan.geofenceMaxAltM,
      waypoints: preset.plan.waypoints.map((w) => ({ ...w })),
      noFlyZones: preset.plan.noFlyZones.map((z) => ({ ...z })),
    });
    setMissionReport(null);
    setErrorMsg(null);
  };

  const handleClearMission = () => {
    setPlan((prev) => ({
      ...prev,
      waypoints: [],
      noFlyZones: [],
    }));
    setMissionReport(null);
    setErrorMsg(null);
  };

  const handleVerifyMission = async () => {
    if (plan.waypoints.length === 0) {
      setErrorMsg(t('Add at least 1 waypoint on the map to verify.'));
      return;
    }
    setVerifying(true);
    setErrorMsg(null);
    try {
      const effectiveOverrides =
        selectedScenarioId === 'mission_geofence_rtl'
          ? overrides
          : DEFAULT_FAULT_OVERRIDES.mission_geofence_rtl;
      const res = await fetch(`${apiBase}/api/aeroverify/mission/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          airframeType: overrides.airframeType,
          waypoints: plan.waypoints,
          noFlyZones: plan.noFlyZones,
          geofenceRadiusM: plan.geofenceRadiusM,
          geofenceMaxAltM: plan.geofenceMaxAltM,
          windNorthMps: effectiveOverrides.windNorthMps,
          initialSoc: Math.max(0.25, Math.min(1.0, effectiveOverrides.initialSocPct / 100)),
          maxIterations: effectiveOverrides.maxIterations,
        }),
      });
      const payload = await res.json();
      if (!res.ok || payload.error || payload.ok === false) {
        throw new Error(payload.error || `HTTP ${res.status}`);
      }
      const typed = (payload.data ?? payload) as AeroClosedLoopReport;
      if (!typed || !typed.bestRun) {
        throw new Error(t('Mission verification response is incomplete (no bestRun).'));
      }
      setMissionReport(typed);
      onApplyReport(typed);
      onRefreshAudit();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Could not run the mission verification.'));
    } finally {
      setVerifying(false);
    }
  };

  const wplPreview = useMemo(() => {
    if (effectiveReport?.qgcWaypoints) return effectiveReport.qgcWaypoints;
    return buildClientQgcWpl110(plan.waypoints);
  }, [effectiveReport, plan.waypoints]);

  const handleDownloadWpl = () => {
    const blob = new Blob([wplPreview], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'aeroverify_mission.waypoints';
    a.click();
    URL.revokeObjectURL(url);
  };

  const homePt = projectMissionNedToSvg(0, 0, extentM, MAP_WIDTH, MAP_HEIGHT, MAP_PAD);

  const plannedPolyline = useMemo(() => {
    const pts = [
      homePt,
      ...plan.waypoints.map((wp) =>
        projectMissionNedToSvg(wp.northM, wp.eastM, extentM, MAP_WIDTH, MAP_HEIGHT, MAP_PAD)
      ),
    ];
    return pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  }, [plan.waypoints, extentM, homePt]);

  const baselinePolyline = useMemo(() => {
    if (!effectiveReport?.baselineTelemetry?.length) return '';
    return effectiveReport.baselineTelemetry
      .map((s) => {
        const p = projectMissionNedToSvg(s.n, s.e, extentM, MAP_WIDTH, MAP_HEIGHT, MAP_PAD);
        return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
      })
      .join(' ');
  }, [effectiveReport, extentM]);

  const verifiedPolyline = useMemo(() => {
    if (!effectiveReport?.bestRun.telemetry?.length) return '';
    return effectiveReport.bestRun.telemetry
      .map((s) => {
        const p = projectMissionNedToSvg(s.n, s.e, extentM, MAP_WIDTH, MAP_HEIGHT, MAP_PAD);
        return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
      })
      .join(' ');
  }, [effectiveReport, extentM]);

  const finalMetrics = effectiveReport?.bestRun.metrics ?? null;
  const baseMetrics = effectiveReport?.baselineMetrics ?? null;
  const finalVerdict = effectiveReport ? verdictTone(effectiveReport.finalVerdict) : null;
  const initVerdict = effectiveReport ? verdictTone(effectiveReport.initialVerdict) : null;

  return (
    <section className="space-y-5" data-testid="aeroverify-mission-panel">
      {/* Top Action & Preset Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-ink-900 dark:text-ink-100 inline-flex items-center gap-2">
            <Compass className="w-4 h-4 text-brand-600 dark:text-brand-400" />
            <span>{t('Multi-waypoint mission planner & geofence / NFZ check')}</span>
          </h3>
          <p className="text-xs text-ink-500 dark:text-ink-400 mt-0.5">
            {t('Click the 2D NED map to add waypoints or circular no-fly zones (NFZ), verify the mission closed-loop in the C++20 400 Hz SITL and download it as QGroundControl WPL 110.')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleApplyPreset('scan_nfz')}
            className="px-2.5 py-1.5 rounded-md text-xs font-medium border border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 text-ink-700 dark:text-ink-200 hover:bg-ink-50 dark:hover:bg-ink-800 cursor-pointer"
          >
            {t('Survey + NFZ')}
          </button>
          <button
            type="button"
            onClick={() => handleApplyPreset('square_patrol')}
            className="px-2.5 py-1.5 rounded-md text-xs font-medium border border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 text-ink-700 dark:text-ink-200 hover:bg-ink-50 dark:hover:bg-ink-800 cursor-pointer"
          >
            {t('Square patrol')}
          </button>
          <button
            type="button"
            onClick={handleClearMission}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 text-ink-600 dark:text-ink-300 hover:bg-ink-50 dark:hover:bg-ink-800 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{t('Clear')}</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="px-3.5 py-2 rounded-md border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300"
        >
          {errorMsg}
        </div>
      )}

      {/* 4-Card Mission KPI Strip */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3" data-testid="aeroverify-mission-kpis">
        <div className="p-3.5 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/70">
          <div className="text-[12px] text-ink-500 dark:text-ink-400">{t('Closed-loop result')}</div>
          <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums">
            {effectiveReport && finalVerdict ? (
              <>
                <span className={`text-lg font-bold ${finalVerdict.cls}`}>
                  {finalVerdict.glyph} {effectiveReport.finalScore}
                </span>
                <span className="text-xs text-ink-400">/100</span>
              </>
            ) : (
              <span className="text-sm font-semibold text-ink-400">{t('Not run yet')}</span>
            )}
          </div>
          {effectiveReport && initVerdict && finalVerdict && (
            <div className="mt-1 text-[12px] font-mono tabular-nums text-ink-500 dark:text-ink-400">
              <span className={initVerdict.cls}>
                {effectiveReport.initialVerdict} {effectiveReport.initialScore}
              </span>
              {' → '}
              <span className={finalVerdict.cls}>
                {effectiveReport.finalVerdict} {effectiveReport.finalScore}
              </span>
              {` · ${effectiveReport.totalIterations} iter`}
            </div>
          )}
        </div>

        <div className="p-3.5 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/70">
          <div className="text-[12px] text-ink-500 dark:text-ink-400">{t('Waypoints reached')}</div>
          <div className="mt-1 font-mono tabular-nums text-lg font-bold text-ink-900 dark:text-ink-100">
            {finalMetrics
              ? `${finalMetrics.waypointsReached ?? 0} / ${finalMetrics.waypointsTotal ?? plan.waypoints.length}`
              : `0 / ${plan.waypoints.length}`}
          </div>
          <div className="mt-1 text-[12px] font-mono tabular-nums text-ink-500 dark:text-ink-400">
            {baseMetrics
              ? t('Baseline: {0}/{1}', { 0: baseMetrics.waypointsReached ?? 0, 1: baseMetrics.waypointsTotal ?? plan.waypoints.length })
              : `${plan.noFlyZones.length} NFZ · R=${plan.geofenceRadiusM}m`}
          </div>
        </div>

        <div className="p-3.5 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/70">
          <div className="text-[12px] text-ink-500 dark:text-ink-400">{t('Geofence / NFZ violations')}</div>
          <div
            className={`mt-1 font-mono tabular-nums text-lg font-bold ${
              !finalMetrics
                ? 'text-ink-400'
                : (finalMetrics.geofenceBreachCount ?? 0) === 0 && !finalMetrics.noFlyZoneBreached
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {finalMetrics ? t('{0} violations', { 0: finalMetrics.geofenceBreachCount ?? 0 }) : '—'}
          </div>
          <div className="mt-1 text-[12px] font-mono tabular-nums text-ink-500 dark:text-ink-400">
            {baseMetrics
              ? t('Baseline: {0} ({1})', { 0: baseMetrics.geofenceBreachCount ?? 0, 1: baseMetrics.noFlyZoneBreached ? t('NFZ violation') : t('clear') })
              : t('Max altitude: {0} m', { 0: plan.geofenceMaxAltM })}
          </div>
        </div>

        <div className="p-3.5 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/70">
          <div className="text-[12px] text-ink-500 dark:text-ink-400">{t('Min NFZ distance')}</div>
          <div
            className={`mt-1 font-mono tabular-nums text-lg font-bold ${
              !finalMetrics
                ? 'text-ink-400'
                : (finalMetrics.minNoFlyClearanceM ?? 0) >= 0
                ? 'text-brand-600 dark:text-brand-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {finalMetrics && typeof finalMetrics.minNoFlyClearanceM === 'number'
              ? `${finalMetrics.minNoFlyClearanceM >= 0 ? '+' : ''}${finalMetrics.minNoFlyClearanceM.toFixed(2)} m`
              : '—'}
          </div>
          <div className="mt-1 text-[12px] font-mono tabular-nums text-ink-500 dark:text-ink-400">
            {baseMetrics && typeof baseMetrics.minNoFlyClearanceM === 'number'
              ? t('Baseline: {0}{1} m', { 0: baseMetrics.minNoFlyClearanceM >= 0 ? '+' : '', 1: baseMetrics.minNoFlyClearanceM.toFixed(2) })
              : t('Tangential avoidance barrier')}
          </div>
        </div>
      </div>

      {/* Main 2-Column Interactive Map + Mission Editor */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.25fr)_minmax(300px,0.95fr)] gap-4 items-start">
        {/* Left: Interactive 2D NED Tactical Map */}
        <div className="p-4 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/70 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 p-1 rounded-md bg-ink-100 dark:bg-ink-950 border border-ink-200 dark:border-ink-800">
              <button
                type="button"
                onClick={() => setTool('waypoint')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition-colors ${
                  tool === 'waypoint'
                    ? 'bg-brand-600 text-white'
                    : 'text-ink-600 dark:text-ink-400 hover:text-ink-900 dark:hover:text-ink-100'
                }`}
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>{t('Add waypoint (')}{plan.waypoints.length}/12)</span>
              </button>
              <button
                type="button"
                onClick={() => setTool('nfz')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition-colors ${
                  tool === 'nfz'
                    ? 'bg-rose-600 text-white'
                    : 'text-ink-600 dark:text-ink-400 hover:text-ink-900 dark:hover:text-ink-100'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>{t('Add no-fly zone (')}{plan.noFlyZones.length}/6)</span>
              </button>
            </div>

            <div className="text-[12px] font-mono tabular-nums text-ink-500 dark:text-ink-400">
              {hoverNed
                ? `N: ${hoverNed.northM >= 0 ? '+' : ''}${hoverNed.northM.toFixed(1)}m · E: ${hoverNed.eastM >= 0 ? '+' : ''}${hoverNed.eastM.toFixed(1)}m`
                : t('Map ±{0} m NED', { 0: extentM })}
            </div>
          </div>

          <svg
            viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
            role="img"
            aria-label={t('2D NED multi-waypoint and geofence map')}
            data-testid="aeroverify-mission-map"
            onClick={handleMapClick}
            onMouseMove={(e) => setHoverNed(toSvgCoords(e))}
            onMouseLeave={() => setHoverNed(null)}
            className="w-full h-auto rounded-md border border-ink-200 dark:border-ink-800 bg-ink-950 cursor-crosshair select-none"
          >
            {/* Subtle Range Rings */}
            {[20, 40, 60].map((r) => {
              if (r > extentM + 5) return null;
              return (
                <g key={r}>
                  <circle
                    cx={homePt.x}
                    cy={homePt.y}
                    r={r * pxPerMeter}
                    fill="none"
                    stroke="#283030"
                    strokeWidth="1"
                  />
                  <text
                    x={homePt.x + 4}
                    y={homePt.y - r * pxPerMeter + 10}
                    fill="#505A56"
                    fontSize="9"
                    fontFamily="monospace"
                  >
                    {r}m
                  </text>
                </g>
              );
            })}

            {/* NED Cardinal Axes */}
            <line
              x1={homePt.x}
              y1={MAP_PAD - 8}
              x2={homePt.x}
              y2={MAP_HEIGHT - MAP_PAD + 8}
              stroke="#283030"
              strokeWidth="1"
            />
            <line
              x1={MAP_PAD - 8}
              y1={homePt.y}
              x2={MAP_WIDTH - MAP_PAD + 8}
              y2={homePt.y}
              stroke="#283030"
              strokeWidth="1"
            />
            <text x={homePt.x} y={16} textAnchor="middle" fill="#96A09A" fontSize="10" fontFamily="monospace">
              {t('N (+north)')}
            </text>
            <text x={homePt.x} y={MAP_HEIGHT - 8} textAnchor="middle" fill="#6B7670" fontSize="9" fontFamily="monospace">
              S
            </text>
            <text x={MAP_WIDTH - 12} y={homePt.y + 3} textAnchor="end" fill="#96A09A" fontSize="10" fontFamily="monospace">
              E
            </text>
            <text x={12} y={homePt.y + 3} textAnchor="start" fill="#6B7670" fontSize="9" fontFamily="monospace">
              W
            </text>

            {/* Cylindrical Geofence Boundary */}
            <circle
              cx={homePt.x}
              cy={homePt.y}
              r={plan.geofenceRadiusM * pxPerMeter}
              fill="rgba(245, 158, 11, 0.04)"
              stroke="#F59E0B"
              strokeWidth="1.6"
              strokeDasharray="6 4"
            />
            <text
              x={homePt.x}
              y={homePt.y + plan.geofenceRadiusM * pxPerMeter - 7}
              textAnchor="middle"
              fill="#FBBF24"
              fontSize="9.5"
              fontFamily="monospace"
            >
              GEOFENCE R={plan.geofenceRadiusM}m · H≤{plan.geofenceMaxAltM}m
            </text>

            {/* Circular No-Fly Zones */}
            {plan.noFlyZones.map((zone, idx) => {
              const zp = projectMissionNedToSvg(
                zone.centerNorthM,
                zone.centerEastM,
                extentM,
                MAP_WIDTH,
                MAP_HEIGHT,
                MAP_PAD
              );
              const rPx = zone.radiusM * pxPerMeter;
              return (
                <g key={`nfz-${idx}`}>
                  <circle
                    cx={zp.x}
                    cy={zp.y}
                    r={rPx}
                    fill="rgba(244, 63, 94, 0.22)"
                    stroke="#F43F5E"
                    strokeWidth="1.5"
                    strokeDasharray="4 3"
                  />
                  <text
                    x={zp.x}
                    y={zp.y + 3}
                    textAnchor="middle"
                    fill="#FDA4AF"
                    fontSize="9"
                    fontWeight="bold"
                    fontFamily="monospace"
                  >
                    NFZ-{idx + 1}
                  </text>
                </g>
              );
            })}

            {/* Planned Route Polyline */}
            {plan.waypoints.length > 0 && (
              <polyline
                points={plannedPolyline}
                fill="none"
                stroke="#6B7670"
                strokeWidth="1.4"
                strokeDasharray="3 3"
              />
            )}

            {/* Baseline (Unverified) C++20 Trajectory */}
            {baselinePolyline && (
              <polyline
                points={baselinePolyline}
                fill="none"
                stroke="#FB7185"
                strokeWidth="1.7"
                strokeDasharray="5 3"
                strokeOpacity="0.85"
              />
            )}

            {/* Converged (Verified) C++20 Trajectory */}
            {verifiedPolyline && (
              <polyline
                points={verifiedPolyline}
                fill="none"
                stroke="#1F5FBF"
                strokeWidth="2.4"
              />
            )}

            {/* Home Marker */}
            <g>
              <rect
                x={homePt.x - 5}
                y={homePt.y - 5}
                width={10}
                height={10}
                fill="#10B981"
                stroke="#022C22"
                strokeWidth="1.5"
              />
              <text
                x={homePt.x + 8}
                y={homePt.y + 12}
                fill="#34D399"
                fontSize="9"
                fontFamily="monospace"
              >
                HOME
              </text>
            </g>

            {/* Waypoint Nodes */}
            {plan.waypoints.map((wp, idx) => {
              const pt = projectMissionNedToSvg(
                wp.northM,
                wp.eastM,
                extentM,
                MAP_WIDTH,
                MAP_HEIGHT,
                MAP_PAD
              );
              return (
                <g key={`wp-${idx}`}>
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r="8.5"
                    fill="#182022"
                    stroke="#38BDF8"
                    strokeWidth="1.8"
                  />
                  <text
                    x={pt.x}
                    y={pt.y + 3}
                    textAnchor="middle"
                    fill="#E0F2FE"
                    fontSize="9"
                    fontWeight="bold"
                    fontFamily="monospace"
                  >
                    {idx + 1}
                  </text>
                  <text
                    x={pt.x + 11}
                    y={pt.y - 5}
                    fill="#96A09A"
                    fontSize="8.5"
                    fontFamily="monospace"
                  >
                    {wp.altM.toFixed(0)}m
                  </text>
                </g>
              );
            })}
          </svg>

          {/* Compact Map Legend */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] font-mono text-ink-600 dark:text-ink-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-amber-500 inline-block" /> Geofence (R={plan.geofenceRadiusM}m)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500/40 border border-rose-500 inline-block" /> {t('No-fly zone (NFZ)')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-rose-400 inline-block" /> {t('Baseline flight (violation)')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-brand-500 inline-block" /> {t('Verified route (avoidance)')}
            </span>
          </div>
        </div>

        {/* Right: Mission Parameters, Waypoint/NFZ List & Actions */}
        <div className="p-4 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/70 space-y-4">
          {/* Geofence Sliders */}
          <div className="space-y-3 text-xs">
            <div className="text-xs font-semibold text-ink-800 dark:text-ink-200">
              {t('Cylindrical geofence limits')}
            </div>

            <label className="block space-y-1">
              <div className="flex justify-between">
                <span className="text-ink-600 dark:text-ink-400">
                  {t('Geofence radius (')}<code className="font-mono text-[12px]">FENCE_RADIUS</code>)
                </span>
                <span className="font-mono tabular-nums font-medium">{plan.geofenceRadiusM} m</span>
              </div>
              <input
                type="range"
                min={20}
                max={90}
                step={2}
                value={plan.geofenceRadiusM}
                onChange={(e) => setPlan((p) => ({ ...p, geofenceRadiusM: Number(e.target.value) }))}
                className="w-full accent-amber-500"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between">
                <span className="text-ink-600 dark:text-ink-400">
                  {t('Maximum altitude (')}<code className="font-mono text-[12px]">FENCE_ALT_MAX</code>)
                </span>
                <span className="font-mono tabular-nums font-medium">{plan.geofenceMaxAltM} m</span>
              </div>
              <input
                type="range"
                min={12}
                max={60}
                step={1}
                value={plan.geofenceMaxAltM}
                onChange={(e) => setPlan((p) => ({ ...p, geofenceMaxAltM: Number(e.target.value) }))}
                className="w-full accent-amber-500"
              />
            </label>
          </div>

          {/* Waypoint List */}
          <div className="space-y-2 pt-3 border-t border-ink-100 dark:border-ink-800/80">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-ink-800 dark:text-ink-200">
                {t('Waypoint list (')}{plan.waypoints.length})
              </span>
              <span className="text-[12px] font-mono text-ink-500">{t('N / E / altitude')}</span>
            </div>

            {plan.waypoints.length === 0 ? (
              <p className="text-xs text-ink-500">{t('Click the map to add at least one waypoint.')}</p>
            ) : (
              <div className="max-h-40 overflow-y-auto divide-y divide-ink-100 dark:divide-ink-800/80 border border-ink-200 dark:border-ink-800 rounded-md">
                {plan.waypoints.map((wp, idx) => (
                  <div
                    key={idx}
                    className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs font-mono tabular-nums"
                  >
                    <span className="text-brand-700 dark:text-brand-400 font-semibold">WP{idx + 1}</span>
                    <span className="text-ink-600 dark:text-ink-300">
                      N{wp.northM.toFixed(0)} E{wp.eastM.toFixed(0)}
                    </span>
                    <label className="inline-flex items-center gap-1 text-[12px] text-ink-500">
                      <span>H</span>
                      <input
                        type="number"
                        min={6}
                        max={65}
                        step={1}
                        value={wp.altM}
                        onChange={(e) => {
                          const v = Math.max(6, Math.min(65, Number(e.target.value) || 18));
                          setPlan((prev) => ({
                            ...prev,
                            waypoints: prev.waypoints.map((item, i) =>
                              i === idx ? { ...item, altM: v } : item
                            ),
                          }));
                        }}
                        className="w-14 px-1.5 py-0.5 rounded border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-950 text-ink-900 dark:text-ink-100 text-right"
                      />
                      <span>m</span>
                    </label>
                    <button
                      type="button"
                      aria-label={t('Delete waypoint {0}', { 0: idx + 1 })}
                      onClick={() =>
                        setPlan((prev) => ({
                          ...prev,
                          waypoints: prev.waypoints.filter((_, i) => i !== idx),
                        }))
                      }
                      className="text-ink-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* NFZ List */}
          <div className="space-y-2 pt-3 border-t border-ink-100 dark:border-ink-800/80">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-ink-800 dark:text-ink-200">
                {t('No-fly zones: NFZ (')}{plan.noFlyZones.length})
              </span>
              <span className="text-[12px] font-mono text-ink-500">{t('Center / radius')}</span>
            </div>

            {plan.noFlyZones.length === 0 ? (
              <p className="text-xs text-ink-500">{t('No no-fly zones. Choose “Add no-fly zone” and click the map.')}</p>
            ) : (
              <div className="max-h-28 overflow-y-auto divide-y divide-ink-100 dark:divide-ink-800/80 border border-ink-200 dark:border-ink-800 rounded-md">
                {plan.noFlyZones.map((zone, idx) => (
                  <div
                    key={idx}
                    className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs font-mono tabular-nums"
                  >
                    <span className="text-rose-600 dark:text-rose-400 font-semibold">NFZ{idx + 1}</span>
                    <span className="text-ink-600 dark:text-ink-300">
                      N{zone.centerNorthM.toFixed(0)} E{zone.centerEastM.toFixed(0)}
                    </span>
                    <label className="inline-flex items-center gap-1 text-[12px] text-ink-500">
                      <span>R</span>
                      <input
                        type="number"
                        min={3}
                        max={22}
                        step={0.5}
                        value={zone.radiusM}
                        onChange={(e) => {
                          const v = Math.max(3, Math.min(22, Number(e.target.value) || 7));
                          setPlan((prev) => ({
                            ...prev,
                            noFlyZones: prev.noFlyZones.map((item, i) =>
                              i === idx ? { ...item, radiusM: v } : item
                            ),
                          }));
                        }}
                        className="w-14 px-1.5 py-0.5 rounded border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-950 text-ink-900 dark:text-ink-100 text-right"
                      />
                      <span>m</span>
                    </label>
                    <button
                      type="button"
                      aria-label={t('Delete NFZ {0}', { 0: idx + 1 })}
                      onClick={() =>
                        setPlan((prev) => ({
                          ...prev,
                          noFlyZones: prev.noFlyZones.filter((_, i) => i !== idx),
                        }))
                      }
                      className="text-ink-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Primary Actions */}
          <div className="pt-2 flex flex-col gap-2">
            <button
              type="button"
              data-testid="aeroverify-mission-verify-btn"
              onClick={() => void handleVerifyMission()}
              disabled={verifying || plan.waypoints.length === 0}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{verifying ? t('Verifying the mission in the C++20 SITL…') : t('Verify mission closed-loop')}</span>
            </button>

            <button
              type="button"
              data-testid="aeroverify-wpl-export-btn"
              onClick={handleDownloadWpl}
              disabled={plan.waypoints.length === 0}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md text-xs font-medium border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-900 text-ink-800 dark:text-ink-200 hover:bg-ink-100 dark:hover:bg-ink-800 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('Download QGC .waypoints (WPL 110)')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* QGC WPL 110 Mission File Preview */}
      <div className="p-4 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/70 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-ink-800 dark:text-ink-200">
            {t('QGroundControl / Mission Planner mission file (')}<code className="font-mono text-[12px]">QGC WPL 110</code>)
          </div>
          <span className="text-[12px] font-mono text-ink-500 dark:text-ink-400">
            MAV_CMD_NAV_WAYPOINT (#16) + RTL (#20) · FENCE_ENABLE=1 · OA_TYPE=2
          </span>
        </div>
        <pre className="p-3 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-950 text-brand-200 font-mono text-[12px] overflow-x-auto leading-relaxed max-h-44">
          {wplPreview}
        </pre>
      </div>
    </section>
  );
};
