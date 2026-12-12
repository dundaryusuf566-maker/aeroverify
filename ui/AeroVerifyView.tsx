import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  Box,
  Compass,
  Download,
  Mountain,
  Pause,
  Plane,
  Play,
  Radio,
  RotateCcw,
  Send,
  Sliders,
  Sparkles,
  Terminal,
  Upload,
  Users,
  Wifi,
  Wrench,
  X,
} from 'lucide-react';
import {
  AIRFRAME_CATALOG,
  buildSvgPolyline,
  buildVerifyRequestPayload,
  computeTrajectoryBounds,
  DEFAULT_FAULT_OVERRIDES,
  filterMavlinkFrames,
  formatEngineeringDelta,
  type AeroClosedLoopReport,
  type AeroMavlinkFrame,
  type AeroMcpAuditEntry,
  type AeroScenarioDescriptor,
  type AeroStatusPayload,
  type AeroTelemetrySample,
  type AirframeType,
  type BidirectionalCommandResult,
  type FaultOverrides,
  type SwarmPresetId,
  type SwarmVerificationReport,
  type TerrainPresetId,
  type TerrainVerificationReport,
  type TlogDiagnosisReport,
  type UdpBridgeResult,
} from './aeroVerify';
import { AeroAgentWorkbench } from './AeroAgentWorkbench';
import { MissionPlannerPanel } from './MissionPlannerPanel';
import { ArduPilotFlightTestPanel } from './ArduPilotFlightTestPanel';
import { SitlFidelityPanel } from './SitlFidelityPanel';
import { ExternalSitlAndLogsPanel } from './ExternalSitlAndLogsPanel';
import { FlightReplay3DPanel, SwarmReplay3DPanel, TerrainReplay3DPanel } from './Lazy3DPanels';
import { FlightParamsAndDiffPanel } from './FlightParamsAndDiffPanel';
import { useI18n, t as i18nT, pct } from './i18n';

interface AeroVerifyViewProps {
  apiBase?: string;
  onExportProject?: () => void;
  exportingProject?: boolean;
  onAskInChat?: (prompt: string) => void;
}

type ConsoleTab = 'telemetry' | 'replay3d' | 'mission' | 'agent' | 'mavlink' | 'mcp' | 'params';

function verdictGlyph(verdict: string): { glyph: string; toneClass: string } {
  if (verdict === 'PASS') {
    return { glyph: '● PASS', toneClass: 'text-emerald-600 dark:text-emerald-400' };
  }
  if (verdict === 'WARN') {
    return { glyph: '▲ WARN', toneClass: 'text-amber-600 dark:text-amber-400' };
  }
  return { glyph: '✖ FAIL', toneClass: 'text-rose-600 dark:text-rose-400' };
}

interface AttitudeHudProps {
  sample: AeroTelemetrySample | null;
  fixedWing?: boolean;
}

const AttitudeHud: React.FC<AttitudeHudProps> = ({ sample, fixedWing = false }) => {
  const { t } = useI18n();
  const roll = sample?.roll ?? 0;
  const pitch = sample?.pitch ?? 0;
  const yaw = sample?.yaw ?? 0;
  const pitchShift = Math.max(-42, Math.min(42, pitch * 2.1));
  // A fixed-wing has one propeller: show its throttle as a single bar
  const motors = fixedWing ? [sample?.m?.[0] ?? 0.45] : (sample?.m ?? [0.46, 0.46, 0.46, 0.46]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between text-xs text-ink-500 dark:text-ink-400">
        <span className="text-sm font-bold text-ink-950 dark:text-white">{t('Attitude and systems')}</span>
        <span className="font-mono tabular-nums">
          {sample ? `${sample.mode}, t = ${sample.t.toFixed(1)} s` : t('Waiting')}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-[176px_1fr] gap-4 items-center">
        {/* Crisp Vector Artificial Horizon */}
        <svg
          viewBox="0 0 220 220"
          role="img"
          aria-label={t('Artificial horizon')}
          className="w-full max-w-[176px] aspect-square mx-auto rounded-lg border border-ink-200 dark:border-ink-800 bg-ink-950 shrink-0"
        >
          <defs>
            <clipPath id="aero-horizon-clip">
              <rect x="8" y="8" width="204" height="204" rx="6" />
            </clipPath>
          </defs>

          <g clipPath="url(#aero-horizon-clip)">
            <g transform={`translate(110 110) rotate(${(-roll).toFixed(2)}) translate(0 ${pitchShift.toFixed(2)})`}>
              <rect x="-220" y="-220" width="440" height="220" fill="#0F2942" />
              <rect x="-220" y="0" width="440" height="220" fill="#2A2018" />
              <line x1="-220" y1="0" x2="220" y2="0" stroke="#38BDF8" strokeWidth="1.8" />
              {[-20, -10, 10, 20].map((deg) => {
                const y = -deg * 2.1;
                const w = Math.abs(deg) === 20 ? 34 : 22;
                return (
                  <g key={deg}>
                    <line x1={-w} y1={y} x2={w} y2={y} stroke="#DDE2DB" strokeOpacity="0.65" strokeWidth="1" />
                    <text
                      x={w + 5}
                      y={y + 3}
                      fill="#96A09A"
                      fontSize="8"
                      fontFamily="monospace"
                    >
                      {deg > 0 ? `+${deg}` : deg}
                    </text>
                  </g>
                );
              })}
            </g>

            {/* Fixed aircraft boresight reticle */}
            <line x1="72" y1="110" x2="98" y2="110" stroke="#F59E0B" strokeWidth="2.2" />
            <line x1="122" y1="110" x2="148" y2="110" stroke="#F59E0B" strokeWidth="2.2" />
            <circle cx="110" cy="110" r="3" fill="none" stroke="#F59E0B" strokeWidth="2" />

            {/* Top roll arc & bank indicator */}
            <path d="M 65 36 A 75 75 0 0 1 155 36" fill="none" stroke="#96A09A" strokeOpacity="0.55" strokeWidth="1" />
            <polygon points="110,28 106,21 114,21" fill="#38BDF8" />

            {/* HUD Corner Readouts */}
            <text x="16" y="24" fill="#DDE2DB" fontSize="9.5" fontFamily="monospace">
              R {roll >= 0 ? '+' : ''}{roll.toFixed(1)}°
            </text>
            <text x="150" y="24" fill="#DDE2DB" fontSize="9.5" fontFamily="monospace">
              P {pitch >= 0 ? '+' : ''}{pitch.toFixed(1)}°
            </text>
            <text x="16" y="202" fill="#38BDF8" fontSize="9.5" fontFamily="monospace">
              ALT {(sample?.alt ?? 0).toFixed(1)}m
            </text>
            <text x="136" y="202" fill="#F59E0B" fontSize="9.5" fontFamily="monospace">
              YAW {yaw.toFixed(0)}°
            </text>
          </g>
        </svg>

        {/* Precision Telemetry Readouts & 4-Motor Mixer Bars */}
        <div className="min-w-0 space-y-2.5">
          <div className="divide-y divide-ink-100 dark:divide-ink-800/70 text-xs">
            <div className="flex items-center justify-between gap-2 py-1 first:pt-0">
              <span className="text-xs text-ink-500 dark:text-ink-400 truncate">{t('Battery')}</span>
              <span className="font-mono tabular-nums font-semibold text-ink-900 dark:text-ink-100 whitespace-nowrap">
                {(sample?.battV ?? 0).toFixed(2)} V, {(sample?.currA ?? 0).toFixed(1)} A
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 py-1">
              <span className="text-xs text-ink-500 dark:text-ink-400 truncate">{t('Wind / ground speed')}</span>
              <span className="font-mono tabular-nums font-semibold text-ink-900 dark:text-ink-100 whitespace-nowrap">
                {(sample?.wind ?? 0).toFixed(1)} / {(sample?.spd ?? 0).toFixed(1)} m/s
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 py-1">
              <span className="text-xs text-ink-500 dark:text-ink-400 truncate">GPS</span>
              <span
                className={`font-mono tabular-nums font-semibold whitespace-nowrap ${
                  (sample?.gps ?? 3) < 3
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {(sample?.gps ?? 3) < 3 ? t('No fix') : t('3D fix')}, {t('{n} satellites', { n: sample?.sats ?? 12 })}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 py-1">
              <span className="text-xs text-ink-500 dark:text-ink-400 truncate">{t('Position error')}</span>
              <span className="font-mono tabular-nums font-semibold text-ink-900 dark:text-ink-100 whitespace-nowrap">
                {(sample?.drift ?? 0).toFixed(2)} m, var {(sample?.ekfVar ?? 0).toFixed(2)}
              </span>
            </div>
          </div>

          {/* 4-Motor Normalized Output Bars */}
          <div className="pt-2 border-t border-ink-200 dark:border-ink-800">
            <div className="flex items-center justify-between text-[12px] text-ink-500 dark:text-ink-400 mb-1.5">
              <span>{fixedWing ? t('Throttle') : t('Motor output (M1–M4)')}</span>
              <span className="font-mono tabular-nums whitespace-nowrap">
                {t('Saturation')} {(sample?.sat ?? 0).toFixed(1)}%
              </span>
            </div>
            <div className={`grid gap-1.5 ${fixedWing ? 'grid-cols-1' : 'grid-cols-4'}`}>
              {motors.map((u, idx) => {
                const pct = Math.max(0, Math.min(100, u * 100));
                const high = pct >= 90;
                return (
                  <div key={idx} className="space-y-0.5">
                    <div className="h-10 rounded bg-ink-100 dark:bg-ink-900 border border-ink-200 dark:border-ink-800 flex items-end overflow-hidden p-0.5">
                      <div
                        className={`w-full rounded-xs transition-transform duration-100 ${
                          high ? 'bg-rose-500' : 'bg-brand-600 dark:bg-brand-400'
                        }`}
                        style={{ height: `${pct}%` }}
                      />
                    </div>
                    <div className="text-center font-mono tabular-nums text-[12px] text-ink-500 dark:text-ink-400">
                      {fixedWing ? '' : `M${idx + 1} `}{pct.toFixed(0)}%
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

interface TrajectoryMapProps {
  baseline: AeroTelemetrySample[];
  converged: AeroTelemetrySample[];
  activeSample: AeroTelemetrySample | null;
}

const ChartLegend: React.FC<{ items: Array<{ label: string; dashed?: boolean; color: string; marker?: boolean }> }> = ({ items }) => (
  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-600 dark:text-ink-300">
    {items.map((it) => (
      <span key={it.label} className="inline-flex items-center gap-1.5">
        {it.marker ? (
          <svg width="12" height="12" aria-hidden="true">
            <circle cx="6" cy="6" r="4" fill="none" style={{ stroke: it.color }} strokeWidth="2" />
          </svg>
        ) : (
          <svg width="22" height="8" aria-hidden="true">
            <line x1="1" y1="4" x2="21" y2="4" style={{ stroke: it.color }} strokeWidth="2" strokeDasharray={it.dashed ? '4 3' : undefined} strokeLinecap="round" />
          </svg>
        )}
        {it.label}
      </span>
    ))}
  </div>
);

const TrajectoryMap: React.FC<TrajectoryMapProps> = ({ baseline, converged, activeSample }) => {
  const { t } = useI18n();
  const bounds = useMemo(() => computeTrajectoryBounds(baseline, converged), [baseline, converged]);
  const width = 360;
  const height = 240;
  const padL = 34;
  const padR = 12;
  const padT = 12;
  const padB = 26;

  const project = useCallback(
    (e: number, n: number) => {
      const x = padL + ((e - bounds.minE) / Math.max(1e-6, bounds.maxE - bounds.minE)) * (width - padL - padR);
      const y = height - padB - ((n - bounds.minN) / Math.max(1e-6, bounds.maxN - bounds.minN)) * (height - padT - padB);
      return { x, y };
    },
    [bounds]
  );

  const toPoints = useCallback(
    (track: AeroTelemetrySample[]) =>
      track
        .map((s) => {
          const p = project(s.e, s.n);
          return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
        })
        .join(' '),
    [project]
  );
  const baselineLine = useMemo(() => toPoints(baseline), [baseline, toPoints]);
  const convergedLine = useMemo(() => toPoints(converged), [converged, toPoints]);

  const origin = converged[0] ? project(converged[0].e, converged[0].n) : project(0, 0);
  const targetSample = baseline[0] ?? converged[0];
  const target = targetSample ? project(targetSample.te, targetSample.tn) : project(0, 30);
  const live = activeSample ? project(activeSample.e, activeSample.n) : origin;
  const label = 'fill-ink-500 dark:fill-ink-400';

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-bold text-ink-950 dark:text-white">{t('Flight path seen from above')}</h3>
        <ChartLegend
          items={[
            { label: t('Before tuning'), dashed: true, color: 'var(--color-series-before)' },
            { label: t('After tuning'), color: 'var(--color-series-after)' },
            { label: t('Target'), color: 'var(--color-target-500)', marker: true },
          ]}
        />
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={t('Flight path seen from above')}
        className="w-full h-auto rounded-lg bg-ink-50 dark:bg-ink-950"
      >
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f} className="text-ink-200 dark:text-ink-800">
            <line x1={padL + f * (width - padL - padR)} y1={padT} x2={padL + f * (width - padL - padR)} y2={height - padB} stroke="currentColor" strokeWidth="1" />
            <line x1={padL} y1={padT + f * (height - padT - padB)} x2={width - padR} y2={padT + f * (height - padT - padB)} stroke="currentColor" strokeWidth="1" />
          </g>
        ))}

        {baselineLine && (
          <polyline fill="none" style={{ stroke: 'var(--color-series-before)' }} strokeWidth="2" strokeDasharray="5 4" strokeLinejoin="round" points={baselineLine} />
        )}
        {convergedLine && (
          <polyline fill="none" style={{ stroke: 'var(--color-series-after)' }} strokeWidth="2.5" strokeLinejoin="round" points={convergedLine} />
        )}

        <circle cx={origin.x} cy={origin.y} r="4.5" className="fill-ink-700 dark:fill-ink-300" />
        <text x={origin.x + 8} y={origin.y + 4} fontSize="11" className="fill-ink-700 dark:fill-ink-300" fontWeight="700">
          {t('Start')}
        </text>

        <g transform={`translate(${target.x} ${target.y})`} style={{ stroke: 'var(--color-target-500)' }}>
          <circle cx="0" cy="0" r="7" fill="none" strokeWidth="2" />
          <line x1="-11" y1="0" x2="11" y2="0" strokeWidth="1.5" />
          <line x1="0" y1="-11" x2="0" y2="11" strokeWidth="1.5" />
        </g>

        <circle cx={live.x} cy={live.y} r="6" style={{ fill: 'var(--color-series-after)' }} className="stroke-white dark:stroke-ink-950" strokeWidth="2" />

        <text x={padL} y={height - 8} fontSize="11" className={label}>
          {t('East')} {bounds.minE.toFixed(0)} m
        </text>
        <text x={width - padR} y={height - 8} fontSize="12.5" textAnchor="end" className={label}>
          {bounds.maxE.toFixed(0)} m
        </text>
        <text x="4" y={padT + 10} fontSize="11" className={label}>
          {bounds.maxN.toFixed(0)}
        </text>
        <text x="4" y={height - padB} fontSize="11" className={label}>
          {bounds.minN.toFixed(0)}
        </text>
        <text x="4" y={(padT + height - padB) / 2 + 4} fontSize="11" className={label}>
          {t('N')}
        </text>
      </svg>
    </div>
  );
};

interface DualCurveChartProps {
  title: string;
  unit: string;
  baseline: Array<{ x: number; y: number }>;
  converged: Array<{ x: number; y: number }>;
  thresholdY?: number;
  thresholdLabel?: string;
  cursorT?: number;
  summaryText: string;
  decimals?: number;
}

function niceTicks(min: number, max: number, count = 4): number[] {
  const span = Math.max(1e-9, max - min);
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(Number(v.toFixed(10)));
  return out;
}

function nearestIndex(points: Array<{ x: number }>, x: number): number {
  let lo = 0;
  let hi = points.length - 1;
  if (hi < 0) return -1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid].x < x) lo = mid;
    else hi = mid;
  }
  return Math.abs(points[lo].x - x) <= Math.abs(points[hi].x - x) ? lo : hi;
}

/** Before/after time series with gridlines, a labelled limit line and a hover read-out. */
const DualCurveChart: React.FC<DualCurveChartProps> = ({
  title,
  unit,
  baseline,
  converged,
  thresholdY,
  thresholdLabel,
  cursorT,
  summaryText,
  decimals = 2,
}) => {
  const { t } = useI18n();
  const width = 320;
  const height = 180;
  const padL = 40;
  const padR = 12;
  const padT = 10;
  const padB = 24;
  const [hoverX, setHoverX] = useState<number | null>(null);

  const { xMin, xMax, yMin, yMax } = useMemo(() => {
    const all = [...baseline, ...converged];
    if (all.length === 0) return { xMin: 0, xMax: 10, yMin: 0, yMax: 10 };
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = thresholdY !== undefined ? thresholdY : Infinity;
    let maxY = thresholdY !== undefined ? thresholdY : -Infinity;
    for (const p of all) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const padY = Math.max(0.5, (maxY - minY) * 0.12);
    return { xMin: minX, xMax: Math.max(minX + 1, maxX), yMin: minY - padY, yMax: maxY + padY };
  }, [baseline, converged, thresholdY]);

  const sx = (x: number) => padL + ((x - xMin) / Math.max(1e-6, xMax - xMin)) * (width - padL - padR);
  const sy = (y: number) => height - padB - ((y - yMin) / Math.max(1e-6, yMax - yMin)) * (height - padT - padB);
  const line = (pts: Array<{ x: number; y: number }>) => pts.map((p) => `${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' ');
  const basePoly = useMemo(() => line(baseline), [baseline, xMin, xMax, yMin, yMax]); // eslint-disable-line react-hooks/exhaustive-deps
  const convPoly = useMemo(() => line(converged), [converged, xMin, xMax, yMin, yMax]); // eslint-disable-line react-hooks/exhaustive-deps

  const yTicks = niceTicks(yMin, yMax, 4);
  const xTicks = niceTicks(xMin, xMax, 4);
  const hover = hoverX !== null ? xMin + ((hoverX - padL) / (width - padL - padR)) * (xMax - xMin) : null;
  const hb = hover !== null ? baseline[nearestIndex(baseline, hover)] : undefined;
  const hc = hover !== null ? converged[nearestIndex(converged, hover)] : undefined;
  const label = 'fill-ink-500 dark:fill-ink-400';

  return (
    <div className="p-4 rounded-xl border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900 space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="text-sm font-bold text-ink-950 dark:text-white truncate">{title}</h4>
        <span className="text-xs tabular-nums text-ink-600 dark:text-ink-300 shrink-0">{summaryText}</span>
      </div>
      <ChartLegend
        items={[
          { label: t('Before tuning'), dashed: true, color: 'var(--color-series-before)' },
          { label: t('After tuning'), color: 'var(--color-series-after)' },
        ]}
      />
      <div className="relative">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={title}
          className="w-full h-auto"
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const x = ((e.clientX - r.left) / r.width) * width;
            setHoverX(x >= padL && x <= width - padR ? x : null);
          }}
          onMouseLeave={() => setHoverX(null)}
        >
          {yTicks.map((v) => (
            <g key={`y${v}`}>
              <line x1={padL} y1={sy(v)} x2={width - padR} y2={sy(v)} stroke="currentColor" className="text-ink-200 dark:text-ink-800" strokeWidth="1" />
              <text x={padL - 6} y={sy(v) + 4} fontSize="12.5" textAnchor="end" className={label}>
                {v.toFixed(Math.abs(yMax - yMin) < 5 ? 1 : 0)}
              </text>
            </g>
          ))}
          {xTicks.map((v) => (
            <text key={`x${v}`} x={sx(v)} y={height - 6} fontSize="12.5" textAnchor="middle" className={label}>
              {v.toFixed(0)} s
            </text>
          ))}
          <text x={padL - 6} y={padT + 1} fontSize="12" textAnchor="end" className={label}>
            {unit}
          </text>

          {thresholdY !== undefined && (
            <g>
              <line x1={padL} y1={sy(thresholdY)} x2={width - padR} y2={sy(thresholdY)} stroke="currentColor" className="text-ink-700 dark:text-ink-300" strokeDasharray="2 3" strokeWidth="1.5" />
              {thresholdLabel && (
                <text x={width - padR} y={sy(thresholdY) - 5} fontSize="12.5" textAnchor="end" fontWeight="700" className="fill-ink-700 dark:fill-ink-300">
                  {thresholdLabel}
                </text>
              )}
            </g>
          )}

          {basePoly && <polyline fill="none" style={{ stroke: 'var(--color-series-before)' }} strokeWidth="2" strokeDasharray="5 4" strokeLinejoin="round" points={basePoly} />}
          {convPoly && <polyline fill="none" style={{ stroke: 'var(--color-series-after)' }} strokeWidth="2" strokeLinejoin="round" points={convPoly} />}

          {cursorT !== undefined && hoverX === null && (
            <line x1={sx(cursorT)} y1={padT} x2={sx(cursorT)} y2={height - padB} stroke="currentColor" className="text-ink-400" strokeWidth="1" />
          )}
          {hoverX !== null && (
            <g>
              <line x1={hoverX} y1={padT} x2={hoverX} y2={height - padB} stroke="currentColor" className="text-ink-500" strokeWidth="1" />
              {hb && <circle cx={sx(hb.x)} cy={sy(hb.y)} r="4" style={{ fill: 'var(--color-series-before)' }} className="stroke-white dark:stroke-ink-900" strokeWidth="2" />}
              {hc && <circle cx={sx(hc.x)} cy={sy(hc.y)} r="4" style={{ fill: 'var(--color-series-after)' }} className="stroke-white dark:stroke-ink-900" strokeWidth="2" />}
            </g>
          )}
        </svg>
        {hoverX !== null && (hb || hc) && (
          <div
            role="status"
            className="pointer-events-none absolute top-1 px-2.5 py-1.5 rounded-md border border-ink-200 dark:border-ink-700 bg-white/95 dark:bg-ink-950/95 text-xs tabular-nums shadow-sm"
            style={hoverX > width / 2 ? { right: `${((width - hoverX) / width) * 100 + 2}%` } : { left: `${(hoverX / width) * 100 + 2}%` }}
          >
            <div className="font-semibold text-ink-900 dark:text-ink-100">t = {(hc ?? hb)!.x.toFixed(1)} s</div>
            {hb && (
              <div className="text-ink-600 dark:text-ink-300">
                {t('Before')}: {hb.y.toFixed(decimals)} {unit}
              </div>
            )}
            {hc && (
              <div className="text-ink-600 dark:text-ink-300">
                {t('After')}: {hc.y.toFixed(decimals)} {unit}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Shell building blocks (setup steps, readiness, tabs)
// ---------------------------------------------------------------------------

/** English titles/summaries for the built-in scenarios (the server catalogue is Turkish). */
const SCENARIO_TEXT_EN: Record<string, { title: string; summary: string }> = {
  pid_oscillation_step: {
    title: 'Aggressive PID oscillation & step response',
    summary: 'A 16° roll step with an over-tuned angle loop and weak D damping: does the attitude controller oscillate?',
  },
  wind_energy_crisis: {
    title: 'Strong headwind & battery voltage sag',
    summary: 'Climbing into a 58 km/h gust with a 60% battery and a 0.25 kg payload: will the energy last?',
  },
  gps_denied_urban: {
    title: 'GPS loss in an urban canyon',
    summary: '11 seconds without any satellites plus accelerometer bias: can the vehicle stay inside its corridor?',
  },
  actuator_sensor_fault: {
    title: 'Weak motor, barometer drift & compass interference',
    summary: 'Motor M2 loses 22% thrust, the barometer drifts +0.34 m/s, the compass is off by 28° and the wind shears.',
  },
  mission_geofence_rtl: {
    title: 'Waypoint mission, geofence & no-fly zone',
    summary: 'A 4-waypoint survey inside a 46 m geofence and a 26 m ceiling, with a no-fly zone sitting on the route.',
  },
  nominal_hover: {
    title: 'Nominal flight (reference)',
    summary: 'A light-wind waypoint flight with ECO_RTL and optical-flow fallbacks enabled: the baseline everything else is compared with.',
  },
};

const FALLBACK_SCENARIOS: AeroScenarioDescriptor[] = [
  { id: 'wind_energy_crisis', name: 'Strong headwind & battery voltage sag', category: 'WIND_ENERGY', difficulty: 'critical', summary: '', faultSummary: '', passCriteria: [] },
  { id: 'pid_oscillation_step', name: 'Aggressive PID oscillation & step response', category: 'PID', difficulty: 'critical', summary: '', faultSummary: '', passCriteria: [] },
  { id: 'gps_denied_urban', name: 'GPS loss in an urban canyon', category: 'GPS_EKF', difficulty: 'critical', summary: '', faultSummary: '', passCriteria: [] },
  { id: 'actuator_sensor_fault', name: 'Weak motor, barometer drift & compass interference', category: 'ACTUATOR_SENSOR', difficulty: 'critical', summary: '', faultSummary: '', passCriteria: [] },
  { id: 'mission_geofence_rtl', name: 'Waypoint mission, geofence & no-fly zone', category: 'MISSION_GEOFENCE', difficulty: 'critical', summary: '', faultSummary: '', passCriteria: [] },
  { id: 'nominal_hover', name: 'Nominal flight (reference)', category: 'NOMINAL', difficulty: 'low', summary: '', faultSummary: '', passCriteria: [] },
];

const TAB_GROUPS: ReadonlyArray<{
  id: string;
  label: string | null;
  tabs: ReadonlyArray<{ id: ConsoleTab; label: string; icon: typeof Activity }>;
}> = [
  {
    id: 'main',
    label: null,
    tabs: [
      { id: 'telemetry', label: 'Results', icon: Activity },
      { id: 'replay3d', label: '3D replay', icon: Box },
      { id: 'mission', label: 'Mission planner', icon: Compass },
    ],
  },
  {
    id: 'advanced',
    label: 'Advanced',
    tabs: [
      { id: 'mavlink', label: 'Real autopilot', icon: Radio },
      { id: 'params', label: 'Parameter export', icon: Wrench },
      { id: 'agent', label: 'Agent & tools', icon: Bot },
      { id: 'mcp', label: 'MCP console', icon: Terminal },
    ],
  },
];

interface SliderSpec {
  key: keyof FaultOverrides;
  label: string;
  min: number;
  max: number;
  step: number;
  fallback: number;
  format: (v: number) => string;
}

const CONDITION_SLIDERS: SliderSpec[] = [
  { key: 'windNorthMps', label: 'Headwind (north)', min: -16, max: 6, step: 0.5, fallback: 0, format: (v) => `${v.toFixed(1)} m/s` },
  { key: 'gustNorthMps', label: 'Wind gust', min: -10, max: 0, step: 0.5, fallback: 0, format: (v) => `${v.toFixed(1)} m/s` },
  { key: 'initialSocPct', label: 'Battery at take-off', min: 30, max: 98, step: 2, fallback: 90, format: (v) => `${v}%` },
  { key: 'gpsDropoutDurationS', label: 'GPS outage', min: 0, max: 18, step: 1, fallback: 0, format: (v) => `${v} s` },
  { key: 'stepRollDeg', label: 'Roll step command', min: 0, max: 25, step: 1, fallback: 0, format: (v) => `${v}°` },
  { key: 'maxIterations', label: 'Max tuning iterations', min: 1, max: 6, step: 1, fallback: 5, format: (v) => `${v}` },
];

const FAULT_SLIDERS: SliderSpec[] = [
  { key: 'motorEfficiencyPct', label: 'Motor M2 efficiency', min: 60, max: 100, step: 2, fallback: 100, format: (v) => `${v}%` },
  { key: 'baroDriftMps', label: 'Barometer drift', min: -0.6, max: 0.6, step: 0.02, fallback: 0, format: (v) => `${v.toFixed(2)} m/s` },
  { key: 'compassBiasDeg', label: 'Compass error (EMI)', min: -45, max: 45, step: 1, fallback: 0, format: (v) => `${v}°` },
  { key: 'windShearMpsPer10m', label: 'Wind shear per 10 m', min: 0, max: 4, step: 0.2, fallback: 0, format: (v) => `${v.toFixed(1)} m/s` },
];

const ConditionSlider: React.FC<{
  spec: SliderSpec;
  overrides: FaultOverrides;
  setOverrides: React.Dispatch<React.SetStateAction<FaultOverrides>>;
}> = ({ spec, overrides, setOverrides }) => {
  const { t } = useI18n();
  const raw = overrides[spec.key];
  const value = typeof raw === 'number' ? raw : spec.fallback;
  return (
    <label className="block space-y-1">
      <div className="flex justify-between gap-2 text-xs">
        <span className="text-ink-600 dark:text-ink-300">{t(spec.label)}</span>
        <span className="tabular-nums font-semibold text-ink-900 dark:text-ink-100">{spec.format(value)}</span>
      </div>
      <input
        type="range"
        min={spec.min}
        max={spec.max}
        step={spec.step}
        value={value}
        onChange={(e) => setOverrides((o) => ({ ...o, [spec.key]: Number(e.target.value) }))}
        className="w-full accent-brand-600"
      />
    </label>
  );
};

const SetupStepTitle: React.FC<{ index: number; title: string; hint: string }> = ({ index, title, hint }) => (
  <div className="flex items-start gap-2.5">
    <span
      aria-hidden="true"
      className="mt-0.5 w-6 h-6 rounded-full bg-ink-900 text-white dark:bg-ink-100 dark:text-ink-900 text-xs font-bold inline-flex items-center justify-center shrink-0"
    >
      {index}
    </span>
    <div className="leading-tight">
      <h2 className="text-sm font-bold text-ink-950 dark:text-white">{title}</h2>
      <p className="text-xs text-ink-500 dark:text-ink-400">{hint}</p>
    </div>
  </div>
);

const ReadinessIndicator: React.FC<{ status: AeroStatusPayload | null; compact?: boolean }> = ({ status, compact = false }) => {
  const { t } = useI18n();
  if (!status) {
    return <span className="text-xs text-ink-500 dark:text-ink-400 truncate">{t('Checking the simulation engine…')}</span>;
  }
  if (!status.ok) {
    return (
      <span role="alert" title={(status.hints ?? []).join('\n')} className="text-xs text-rose-700 dark:text-rose-300 truncate">
        {t('Setup incomplete:')} {status.hints?.[0] ?? t('the C++ kernel or the Python agent is not ready.')}
      </span>
    );
  }
  const py = status.stack.pythonAgent.interpreter?.match(/\((\d+\.\d+)/)?.[1];
  const details = t('C++ simulation kernel (400 Hz), Python agent {py}, {n} MCP tools', {
    py: py ?? '3',
    n: status.stack.mcpControlPlane.toolsCount,
  });
  return (
    <span title={details} className="inline-flex items-center gap-1.5 text-xs text-ink-600 dark:text-ink-300 min-w-0">
      <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
      <span className="truncate">
        <span className="font-semibold text-ink-900 dark:text-ink-100">{t('Ready')}</span>
        {!compact && <span className="hidden md:inline ml-2 text-ink-500 dark:text-ink-400">{details}</span>}
      </span>
    </span>
  );
};

const ONBOARDING_KEY = 'aeroverify.gettingStartedDismissed';

const GettingStarted: React.FC<{ onOpenTab: (tab: ConsoleTab) => void; onDismiss: () => void }> = ({ onOpenTab, onDismiss }) => {
  const { t } = useI18n();
  const steps = [
    { title: t('Pick your vehicle'), text: t('Quad, hexa, fixed-wing or VTOL, each with its own mass, thrust and drag.') },
    { title: t('Pick what goes wrong'), text: t('Wind and a weak battery, GPS loss, a failing motor, a no-fly zone on the route…') },
    {
      title: t('Run verification'),
      text: t('AeroVerify flies the scenario in simulation, finds the cause of every failure and tunes the parameters until the flight passes.'),
    },
  ];
  const next: Array<{ tab: ConsoleTab; label: string }> = [
    { tab: 'mavlink', label: t('Test the result on real ArduPilot') },
    { tab: 'params', label: t('Export the tuned .param file') },
    { tab: 'mission', label: t('Plan a waypoint mission') },
  ];
  return (
    <section aria-labelledby="getting-started-title" className="rounded-xl border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900 p-5 sm:p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h2 id="getting-started-title" className="text-lg font-bold text-ink-950 dark:text-white">
            {t('Verify a flight in three steps')}
          </h2>
          <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">
            {t('Set it up on the left, then press Run verification. A first result is already shown below.')}
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="shrink-0 px-3 py-1.5 rounded-md text-xs font-semibold text-ink-600 hover:bg-ink-100 dark:text-ink-300 dark:hover:bg-ink-800 cursor-pointer"
        >
          {t('Got it')}
        </button>
      </div>
      <ol className="mt-5 grid gap-4 md:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.title} className="flex gap-3">
            <span
              aria-hidden="true"
              className="w-7 h-7 rounded-full border-2 border-brand-600 text-brand-700 dark:border-brand-400 dark:text-brand-300 text-sm font-bold inline-flex items-center justify-center shrink-0"
            >
              {i + 1}
            </span>
            <div>
              <div className="text-sm font-bold text-ink-950 dark:text-white">{s.title}</div>
              <p className="mt-0.5 text-sm leading-relaxed text-ink-600 dark:text-ink-300">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-5 pt-4 border-t border-ink-200 dark:border-ink-800 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <span className="text-ink-500 dark:text-ink-400">{t('After that:')}</span>
        {next.map((n) => (
          <button
            key={n.tab}
            type="button"
            onClick={() => onOpenTab(n.tab)}
            className="font-semibold text-brand-700 hover:underline dark:text-brand-300 cursor-pointer"
          >
            {n.label}
          </button>
        ))}
      </div>
    </section>
  );
};

const VERDICT_STYLE: Record<string, { edge: string; text: string; label: string }> = {
  PASS: { edge: 'bg-emerald-600', text: 'text-emerald-700 dark:text-emerald-400', label: 'Passed' },
  WARN: { edge: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-400', label: 'Passed with warnings' },
  FAIL: { edge: 'bg-rose-600', text: 'text-rose-700 dark:text-rose-400', label: 'Failed' },
};

/** The result as a flight-progress strip: verdict edge, outcome, how it got there. */
const VerdictStrip: React.FC<{
  report: AeroClosedLoopReport;
  scenarioName: string;
  airframeLabel: string;
  onExport: () => void;
}> = ({ report, scenarioName, airframeLabel, onExport }) => {
  const { t } = useI18n();
  const fin = VERDICT_STYLE[report.finalVerdict] ?? VERDICT_STYLE.FAIL;
  const init = VERDICT_STYLE[report.initialVerdict] ?? VERDICT_STYLE.FAIL;
  const tuned = report.totalIterations > 1 || report.initialVerdict !== report.finalVerdict;
  return (
    <section
      aria-label={t('Verification result')}
      className="relative overflow-hidden rounded-xl border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900 pl-5"
    >
      <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-2 ${fin.edge}`} />
      <div className="flex flex-wrap items-center gap-x-8 gap-y-4 p-5">
        <div className="min-w-[11rem]">
          <div className={`text-3xl font-bold tracking-tight ${fin.text}`}>{t(fin.label)}</div>
          <div className="mt-0.5 text-sm text-ink-600 dark:text-ink-300 tabular-nums">
            {t('Safety score')} <span className="font-bold text-ink-950 dark:text-white">{report.finalScore}</span> / 100
          </div>
        </div>
        <div className="flex-1 min-w-[16rem] space-y-1">
          <div className="text-sm font-semibold text-ink-950 dark:text-white">{scenarioName}</div>
          <div className="text-sm text-ink-600 dark:text-ink-300">
            {tuned
              ? t('Started as “{from}” ({score}/100) and was tuned in {n} iterations.', {
                  from: t(init.label),
                  score: report.initialScore,
                  n: report.totalIterations,
                })
              : t('Passed on the first run, no tuning needed.')}
          </div>
          <div className="text-xs text-ink-500 dark:text-ink-400">
            {airframeLabel}, {t('MAVLink integrity {pct}%', { pct: report.mavlinkAudit.integrityPct.toFixed(0) })}
          </div>
        </div>
        <button
          type="button"
          onClick={onExport}
          className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-sm font-semibold border border-ink-300 dark:border-ink-600 text-ink-900 dark:text-ink-100 hover:bg-ink-100 dark:hover:bg-ink-800 cursor-pointer"
        >
          <Download className="w-4 h-4" />
          <span>{t('Export parameters')}</span>
        </button>
      </div>
    </section>
  );
};

const MetricTile: React.FC<{
  label: string;
  value: string;
  unit: string;
  before: string;
  delta: { text: string; improved: boolean; neutral: boolean } | null;
}> = ({ label, value, unit, before, delta }) => {
  const { t } = useI18n();
  return (
    <div className="px-4 py-3.5 rounded-xl border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900">
      <div className="text-xs text-ink-500 dark:text-ink-400">{label}</div>
      <div className="mt-1 flex items-baseline gap-1">
        <span className="text-2xl font-bold tabular-nums text-ink-950 dark:text-white">{value}</span>
        <span className="text-sm text-ink-500 dark:text-ink-400">{unit}</span>
      </div>
      <div className="mt-1 text-xs text-ink-500 dark:text-ink-400 tabular-nums">
        {t('Before tuning: {value}', { value: before })}
        {delta && !delta.neutral && (
          <span className={`ml-1.5 font-semibold ${delta.improved ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
            ({delta.text})
          </span>
        )}
      </div>
    </div>
  );
};

export const AeroVerifyView: React.FC<AeroVerifyViewProps> = ({
  apiBase = '',
  onExportProject,
  exportingProject = false,
  onAskInChat,
}) => {
  const [status, setStatus] = useState<AeroStatusPayload | null>(null);
  const [scenarios, setScenarios] = useState<AeroScenarioDescriptor[]>([]);
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>('wind_energy_crisis');
  const [selectedAirframe, setSelectedAirframe] = useState<AirframeType>('quadcopter_x');
  const [overrides, setOverrides] = useState<FaultOverrides>({
    ...DEFAULT_FAULT_OVERRIDES.wind_energy_crisis,
    airframeType: 'quadcopter_x',
  });
  const [activeTab, setActiveTab] = useState<ConsoleTab>('telemetry');
  const { t, lang } = useI18n();
  const [setupOpen, setSetupOpen] = useState<boolean>(false);
  const [showGettingStarted, setShowGettingStarted] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(ONBOARDING_KEY) !== '1';
    } catch {
      return true;
    }
  });
  const dismissGettingStarted = useCallback(() => {
    setShowGettingStarted(false);
    try {
      window.localStorage.setItem(ONBOARDING_KEY, '1');
    } catch {
      /* ignore */
    }
  }, []);
  const scenarioTitle = useCallback(
    (id: string, serverName: string) => (lang === 'tr' ? serverName : SCENARIO_TEXT_EN[id]?.title ?? serverName),
    [lang]
  );
  const scenarioSummary = useCallback(
    (id: string, serverSummary: string) => (lang === 'tr' ? serverSummary : SCENARIO_TEXT_EN[id]?.summary ?? serverSummary),
    [lang]
  );

  const [report, setReport] = useState<AeroClosedLoopReport | null>(null);
  const [auditLog, setAuditLog] = useState<AeroMcpAuditEntry[]>([]);
  const [running, setRunning] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Playback scrubber state
  const [playIdx, setPlayIdx] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const playTimerRef = useRef<number | null>(null);

  // MAVLink inspector state
  const [mavFilter, setMavFilter] = useState<string>('ALL');
  const [inspectHex, setInspectHex] = useState<string>('');
  const [inspectResult, setInspectResult] = useState<Record<string, unknown> | null>(null);

  // .tlog export & upload diagnosis state
  const [tlogBusy, setTlogBusy] = useState<boolean>(false);
  const [tlogReport, setTlogReport] = useState<TlogDiagnosisReport | null>(null);
  const [tlogError, setTlogError] = useState<string | null>(null);

  // Bidirectional MAVLink v2 command state
  const [mavCmdAction, setMavCmdAction] = useState<'PARAM_SET' | 'COMMAND_LONG' | 'MISSION_ITEM_INT'>('PARAM_SET');
  const [mavParamId, setMavParamId] = useState<string>('ATC_RAT_RLL_D');
  const [mavParamVal, setMavParamVal] = useState<string>('0.018');
  const [mavLongCmd, setMavLongCmd] = useState<string>('MAV_CMD_NAV_RETURN_TO_LAUNCH');
  const [mavWpAlt, setMavWpAlt] = useState<string>('22');
  const [mavCmdBusy, setMavCmdBusy] = useState<boolean>(false);
  const [mavCmdResult, setMavCmdResult] = useState<BidirectionalCommandResult | null>(null);
  const [mavCmdError, setMavCmdError] = useState<string | null>(null);

  // Loopback UDP bridge state
  const [udpPort, setUdpPort] = useState<string>('14550');
  const [udpBusy, setUdpBusy] = useState<boolean>(false);
  const [udpResult, setUdpResult] = useState<UdpBridgeResult | null>(null);
  const [udpError, setUdpError] = useState<string | null>(null);

  // MCP interactive console state
  const [mcpToolName, setMcpToolName] = useState<string>('list_scenarios');
  const [mcpArgsText, setMcpArgsText] = useState<string>('{}');
  const [mcpResponseText, setMcpResponseText] = useState<string>('');
  const [mcpRunning, setMcpRunning] = useState<boolean>(false);

  // Gemini flight-readiness debrief state
  const [briefText, setBriefText] = useState<string | null>(null);
  const [briefLoading, setBriefLoading] = useState<boolean>(false);
  const [briefError, setBriefError] = useState<string | null>(null);

  // 3B Replay mode (single UAV vs multi-UAV 3D swarm vs 3D terrain & obstacles)
  const [replay3dMode, setReplay3dMode] = useState<'single' | 'swarm' | 'terrain'>('single');
  const [swarm3dReport, setSwarm3dReport] = useState<SwarmVerificationReport | null>(null);
  const [swarm3dPreset, setSwarm3dPreset] = useState<SwarmPresetId>('crossing_corridor');
  const [swarm3dLoading, setSwarm3dLoading] = useState<boolean>(false);
  const [terrain3dReport, setTerrain3dReport] = useState<TerrainVerificationReport | null>(null);
  const [terrain3dPreset, setTerrain3dPreset] = useState<TerrainPresetId>('urban_canyon');
  const [terrain3dLoading, setTerrain3dLoading] = useState<boolean>(false);

  const loadSwarm3dPreset = useCallback(
    async (presetId: SwarmPresetId) => {
      setSwarm3dPreset(presetId);
      setSwarm3dLoading(true);
      const count = presetId === 'perimeter_swarm' ? 5 : presetId === 'v_formation_nfz' ? 4 : 3;
      try {
        const res = await fetch(`${apiBase}/api/aeroverify/swarm/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            preset: presetId,
            strategy: 'hybrid_3d',
            vehicleCount: count,
            minSeparationM: 8,
            airframeType: selectedAirframe,
          }),
        });
        const json = (await res.json()) as { ok?: boolean; data?: SwarmVerificationReport };
        if (res.ok && json.ok && json.data) {
          setSwarm3dReport(json.data);
        }
      } catch {
        // Non-fatal; user can retry
      } finally {
        setSwarm3dLoading(false);
      }
    },
    [apiBase, selectedAirframe]
  );

  const loadTerrain3dPreset = useCallback(
    async (presetId: TerrainPresetId) => {
      setTerrain3dPreset(presetId);
      setTerrain3dLoading(true);
      try {
        const res = await fetch(`${apiBase}/api/aeroverify/terrain/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            preset: presetId,
            airframeType: selectedAirframe,
            targetAglM: 18,
            minSafeAglM: 8,
            safetyBufferM: 7.5,
          }),
        });
        const json = (await res.json()) as { ok?: boolean; data?: TerrainVerificationReport };
        if (res.ok && json.ok && json.data) {
          setTerrain3dReport(json.data);
        }
      } catch {
        // Non-fatal; user can retry
      } finally {
        setTerrain3dLoading(false);
      }
    },
    [apiBase, selectedAirframe]
  );

  const runClosedLoop = useCallback(
    async (sid: string, faultOverrides: FaultOverrides) => {
      setRunning(true);
      setErrorMsg(null);
      setBriefText(null);
      setBriefError(null);
      setIsPlaying(false);
      try {
        const payload = buildVerifyRequestPayload(sid, faultOverrides);
        const res = await fetch(`${apiBase}/api/aeroverify/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          data?: AeroClosedLoopReport;
          audit?: AeroMcpAuditEntry[];
          error?: string;
        };
        if (!res.ok || !json.ok || !json.data) {
          throw new Error(json.error || `HTTP ${res.status}`);
        }
        setReport(json.data);
        setPlayIdx(Math.max(0, json.data.bestRun.telemetry.length - 1));
        if (json.data.bestRun.mavlinkFrames.length > 0) {
          setInspectHex(json.data.bestRun.mavlinkFrames[0].hex);
          setInspectResult(null);
        }
        if (Array.isArray(json.audit)) {
          setAuditLog(json.audit);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : i18nT('Closed-loop verification failed.'));
      } finally {
        setRunning(false);
      }
    },
    [apiBase]
  );

  const runSingleBaseline = useCallback(async () => {
    setRunning(true);
    setErrorMsg(null);
    setBriefText(null);
    setIsPlaying(false);
    try {
      const payload = buildVerifyRequestPayload(selectedScenarioId, overrides);
      const res = await fetch(`${apiBase}/api/aeroverify/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, maxIterations: 1 }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        data?: AeroClosedLoopReport;
        audit?: AeroMcpAuditEntry[];
        error?: string;
      };
      if (!res.ok || !json.ok || !json.data) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setReport(json.data);
      setPlayIdx(Math.max(0, json.data.bestRun.telemetry.length - 1));
      if (Array.isArray(json.audit)) setAuditLog(json.audit);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : i18nT('Could not run the single SITL simulation.'));
    } finally {
      setRunning(false);
    }
  }, [apiBase, overrides, selectedScenarioId]);

  useEffect(() => {
    let active = true;
    const bootstrap = async () => {
      try {
        const [stRes, scRes] = await Promise.all([
          fetch(`${apiBase}/api/aeroverify/status`),
          fetch(`${apiBase}/api/aeroverify/scenarios`),
        ]);
        if (active && stRes.ok) {
          const stData = (await stRes.json()) as AeroStatusPayload;
          setStatus(stData);
          if (Array.isArray(stData.recentAudit)) setAuditLog(stData.recentAudit);
        }
        if (active && scRes.ok) {
          const scData = (await scRes.json()) as { scenarios?: AeroScenarioDescriptor[] };
          if (Array.isArray(scData.scenarios)) setScenarios(scData.scenarios);
        }
      } catch (err) {
        if (active) {
          setErrorMsg(err instanceof Error ? err.message : i18nT('Could not connect to the AeroVerify server.'));
        }
      }
    };
    void bootstrap();
    void runClosedLoop('wind_energy_crisis', DEFAULT_FAULT_OVERRIDES.wind_energy_crisis);
    return () => {
      active = false;
    };
  }, [apiBase, runClosedLoop]);

  // Texts made by the server (scenario summaries, diagnoses, verdict reasons) follow the console language:
  // after a language switch reload the scenario list and redo the last verification in the new language.
  const langRef = useRef(lang);
  useEffect(() => {
    if (langRef.current === lang) return;
    langRef.current = lang;
    void fetch(`${apiBase}/api/aeroverify/scenarios`)
      .then((r) => (r.ok ? (r.json() as Promise<{ scenarios?: AeroScenarioDescriptor[] }>) : null))
      .then((d) => {
        if (d && Array.isArray(d.scenarios)) setScenarios(d.scenarios);
      })
      .catch(() => undefined);
    if (report && !running) void runClosedLoop(selectedScenarioId, overrides);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);

  const telemetry = report?.bestRun.telemetry ?? [];
  const baselineTelemetry = report?.baselineTelemetry ?? [];
  const activeSample = telemetry[Math.min(playIdx, Math.max(0, telemetry.length - 1))] ?? null;

  useEffect(() => {
    if (!isPlaying || telemetry.length === 0) {
      if (playTimerRef.current) window.clearInterval(playTimerRef.current);
      return;
    }
    playTimerRef.current = window.setInterval(() => {
      setPlayIdx((prev) => {
        if (prev + 1 >= telemetry.length) {
          setIsPlaying(false);
          return telemetry.length - 1;
        }
        return prev + 1;
      });
    }, 90);
    return () => {
      if (playTimerRef.current) window.clearInterval(playTimerRef.current);
    };
  }, [isPlaying, telemetry.length]);

  const handleSelectScenario = (sid: string) => {
    setSelectedScenarioId(sid);
    const base = DEFAULT_FAULT_OVERRIDES[sid] ?? DEFAULT_FAULT_OVERRIDES.wind_energy_crisis;
    const nextOverrides: FaultOverrides = { ...base, airframeType: selectedAirframe };
    setOverrides(nextOverrides);
    void runClosedLoop(sid, nextOverrides);
  };

  const handleSelectAirframe = (af: AirframeType) => {
    setSelectedAirframe(af);
    const nextOverrides: FaultOverrides = { ...overrides, airframeType: af };
    setOverrides(nextOverrides);
    void runClosedLoop(selectedScenarioId, nextOverrides);
  };

  const handleInspectMavlink = async (hexToCheck: string) => {
    setInspectHex(hexToCheck);
    try {
      const res = await fetch(`${apiBase}/api/aeroverify/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: `mav-${Date.now()}`,
          method: 'tools/call',
          params: { name: 'inspect_mavlink_frame', arguments: { hex: hexToCheck } },
        }),
      });
      const rpc = (await res.json()) as {
        result?: { structuredContent?: Record<string, unknown>; isError?: boolean; content?: Array<{ text?: string }> };
        error?: { message: string };
      };
      const toolError = rpc.result?.isError ? rpc.result.content?.[0]?.text : undefined;
      setInspectResult(
        rpc.result?.structuredContent ?? { valid: false, error: toolError ?? rpc.error?.message ?? 'Decode error' }
      );
    } catch (err) {
      setInspectResult({ valid: false, error: err instanceof Error ? err.message : i18nT('Error') });
    }
  };

  const handleCorruptAndTestHex = () => {
    if (!inspectHex || inspectHex.length < 24) return;
    const lastByte = parseInt(inspectHex.slice(-2), 16) ^ 0xff;
    const corrupted = inspectHex.slice(0, -2) + lastByte.toString(16).toUpperCase().padStart(2, '0');
    void handleInspectMavlink(corrupted);
  };

  const arrayBufferToBase64 = (buf: ArrayBuffer): string => {
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  };

  const handleExportTlog = async () => {
    if (!report || tlogBusy) return;
    setTlogBusy(true);
    setTlogError(null);
    try {
      const res = await fetch(`${apiBase}/api/aeroverify/tlog/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenarioId: report.scenarioId,
          frames: report.bestRun.mavlinkFrames,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `aeroverify_${report.scenarioId}.tlog`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setTlogError(err instanceof Error ? err.message : i18nT('Could not create the .tlog file.'));
    } finally {
      setTlogBusy(false);
    }
  };

  const analyzeTlogBase64 = async (base64: string) => {
    const res = await fetch(`${apiBase}/api/aeroverify/tlog/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64 }),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      data?: TlogDiagnosisReport;
      audit?: AeroMcpAuditEntry[];
      error?: string;
    };
    if (!res.ok || !json.ok || !json.data) {
      throw new Error(json.error || `HTTP ${res.status}`);
    }
    setTlogReport(json.data);
    if (Array.isArray(json.audit)) setAuditLog(json.audit);
  };

  const handleUploadTlog = async (file: File | null) => {
    if (!file || tlogBusy) return;
    if (file.size > 2 * 1024 * 1024) {
      setTlogError(i18nT('The file is larger than the 2 MB safety limit.'));
      return;
    }
    setTlogBusy(true);
    setTlogError(null);
    try {
      const buf = await file.arrayBuffer();
      await analyzeTlogBase64(arrayBufferToBase64(buf));
    } catch (err) {
      setTlogError(err instanceof Error ? err.message : i18nT('Could not decode the .tlog file.'));
    } finally {
      setTlogBusy(false);
    }
  };

  const handleQuickTestCurrentTlog = async () => {
    if (!report || tlogBusy) return;
    setTlogBusy(true);
    setTlogError(null);
    try {
      const expRes = await fetch(`${apiBase}/api/aeroverify/tlog/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenarioId: report.scenarioId,
          frames: report.bestRun.mavlinkFrames,
        }),
      });
      if (!expRes.ok) throw new Error(`Export HTTP ${expRes.status}`);
      const buf = await expRes.arrayBuffer();
      await analyzeTlogBase64(arrayBufferToBase64(buf));
    } catch (err) {
      setTlogError(err instanceof Error ? err.message : i18nT('The .tlog check failed.'));
    } finally {
      setTlogBusy(false);
    }
  };

  const handleReplayTlogInSitl = () => {
    if (!tlogReport) return;
    const recId = tlogReport.recommendedScenarioId || 'nominal_hover';
    const baseOv = DEFAULT_FAULT_OVERRIDES[recId] ?? DEFAULT_FAULT_OVERRIDES.wind_energy_crisis;
    const replayPayload = tlogReport.replayScenarioPayload ?? {};
    const mergedOv: FaultOverrides = {
      ...baseOv,
      ...(typeof replayPayload.gpsDropoutDurationS === 'number'
        ? { gpsDropoutDurationS: Math.round(replayPayload.gpsDropoutDurationS) }
        : {}),
      ...(typeof replayPayload.initialSoc === 'number'
        ? { initialSocPct: Math.round(replayPayload.initialSoc * 100) }
        : {}),
    };
    setSelectedScenarioId(recId);
    setOverrides(mergedOv);
    setActiveTab('telemetry');
    void runClosedLoop(recId, mergedOv);
  };

  const handleSendMavlinkCommand = async () => {
    if (mavCmdBusy) return;
    setMavCmdBusy(true);
    setMavCmdError(null);
    try {
      const body: Record<string, unknown> = { action: mavCmdAction };
      if (mavCmdAction === 'PARAM_SET') {
        body.paramId = mavParamId;
        body.paramValue = Number(mavParamVal);
      } else if (mavCmdAction === 'COMMAND_LONG') {
        body.commandName = mavLongCmd;
      } else {
        body.seq = 1;
        body.latDeg = 41.0086;
        body.lonDeg = 28.9788;
        body.altM = Number(mavWpAlt) || 22;
      }
      const res = await fetch(`${apiBase}/api/aeroverify/mavlink/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        data?: BidirectionalCommandResult;
        audit?: AeroMcpAuditEntry[];
        error?: string;
      };
      if (!res.ok || !json.ok || !json.data) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setMavCmdResult(json.data);
      if (Array.isArray(json.audit)) setAuditLog(json.audit);
    } catch (err) {
      setMavCmdError(err instanceof Error ? err.message : i18nT('Could not send the MAVLink command.'));
    } finally {
      setMavCmdBusy(false);
    }
  };

  const handleStreamUdpLoopback = async () => {
    if (udpBusy) return;
    setUdpBusy(true);
    setUdpError(null);
    try {
      const portNum = Math.max(1024, Math.min(65535, Math.round(Number(udpPort) || 14550)));
      const res = await fetch(`${apiBase}/api/aeroverify/udp/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: '127.0.0.1',
          port: portNum,
          verifyWithLoopbackListener: true,
          scenarioId: selectedScenarioId,
          frames: (report?.bestRun.mavlinkFrames ?? []).slice(0, 40),
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        data?: UdpBridgeResult;
        audit?: AeroMcpAuditEntry[];
        error?: string;
      };
      if (!res.ok || !json.ok || !json.data) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setUdpResult(json.data);
      if (Array.isArray(json.audit)) setAuditLog(json.audit);
    } catch (err) {
      setUdpError(err instanceof Error ? err.message : i18nT('Loopback UDP broadcast failed.'));
    } finally {
      setUdpBusy(false);
    }
  };

  const handleRunMcpConsole = async () => {
    setMcpRunning(true);
    try {
      const parsedArgs = JSON.parse(mcpArgsText || '{}') as Record<string, unknown>;
      const res = await fetch(`${apiBase}/api/aeroverify/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: `console-${Date.now()}`,
          method: 'tools/call',
          params: { name: mcpToolName, arguments: parsedArgs },
        }),
      });
      const rpc = await res.json();
      setMcpResponseText(JSON.stringify(rpc, null, 2));
      const stRes = await fetch(`${apiBase}/api/aeroverify/status`);
      if (stRes.ok) {
        const stData = (await stRes.json()) as AeroStatusPayload;
        if (Array.isArray(stData.recentAudit)) setAuditLog(stData.recentAudit);
      }
    } catch (err) {
      setMcpResponseText(
        JSON.stringify(
          { error: err instanceof Error ? err.message : i18nT('Invalid JSON arguments or server error.') },
          null,
          2
        )
      );
    } finally {
      setMcpRunning(false);
    }
  };

  const handleGenerateBrief = async () => {
    if (!report || briefLoading) return;
    setBriefLoading(true);
    setBriefError(null);
    try {
      const res = await fetch(`${apiBase}/api/aeroverify/brief`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenarioId: report.scenarioId,
          scenarioName: report.scenarioName,
          initialVerdict: report.initialVerdict,
          finalVerdict: report.finalVerdict,
          initialScore: report.initialScore,
          finalScore: report.finalScore,
          iterations: report.iterations.map((it) => ({
            iteration: it.iteration,
            verdict: it.verdict,
            score: it.score,
            rootCauses: it.rootCauses,
            hypothesis: it.hypothesis,
          })),
          overallParamDiffs: report.overallParamDiffs,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; brief?: string; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setBriefText(data.brief || '');
    } catch (err) {
      setBriefError(err instanceof Error ? err.message : i18nT('Could not build the engineering summary.'));
    } finally {
      setBriefLoading(false);
    }
  };

  const selectedDescriptor = scenarios.find((s) => s.id === selectedScenarioId);
  const scenarioList = scenarios.length > 0 ? scenarios : FALLBACK_SCENARIOS;
  const filteredMavFrames = useMemo(
    () => filterMavlinkFrames(report?.bestRun.mavlinkFrames ?? [], mavFilter),
    [report, mavFilter]
  );

  const initialV = verdictGlyph(report?.initialVerdict ?? 'FAIL');
  const finalV = verdictGlyph(report?.finalVerdict ?? 'PASS');

  const battDelta = report
    ? formatEngineeringDelta(report.baselineMetrics.minBatteryV, report.bestRun.metrics.minBatteryV, 'V', 2, false)
    : null;
  const overshootDelta = report
    ? formatEngineeringDelta(
        report.baselineMetrics.rollOvershootPct,
        report.bestRun.metrics.rollOvershootPct,
        '%',
        1,
        true
      )
    : null;
  const driftDelta = report
    ? formatEngineeringDelta(report.baselineMetrics.maxEkfDriftM, report.bestRun.metrics.maxEkfDriftM, 'm', 2, true)
    : null;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-ink-50 dark:bg-ink-950 text-ink-900 dark:text-ink-100">
      {/* Narrow screens: setup drawer, readiness and the primary action (on desktop these live in the sidebar and tab bar) */}
      <div className="lg:hidden px-4 sm:px-6 py-2.5 border-b border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setSetupOpen(true)}
            className="lg:hidden inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold border border-ink-200 dark:border-ink-700 text-ink-800 dark:text-ink-100 hover:bg-ink-100 dark:hover:bg-ink-800 cursor-pointer shrink-0"
          >
            <Sliders className="w-4 h-4" />
            <span>{t('Flight setup')}</span>
          </button>
          <ReadinessIndicator status={status} />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onExportProject && (
            <button
              type="button"
              data-testid="aeroverify-export-btn"
              onClick={onExportProject}
              disabled={exportingProject}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium border border-ink-200 dark:border-ink-700 text-ink-700 dark:text-ink-200 hover:bg-ink-100 dark:hover:bg-ink-800 disabled:opacity-60 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>{exportingProject ? t('Preparing…') : t('Download project')}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="aeroverify-run-btn"
            onClick={() => void runClosedLoop(selectedScenarioId, overrides)}
            disabled={running}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-sm font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Play className="w-4 h-4" />
            <span>{running ? t('Verifying…') : t('Run verification')}</span>
          </button>
        </div>
      </div>

      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* Mobile: the setup panel is a drawer over the results */}
        {setupOpen && (
          <div
            className="lg:hidden fixed inset-0 z-30 bg-ink-950/40"
            aria-hidden="true"
            onClick={() => setSetupOpen(false)}
          />
        )}

        <aside
          aria-label={t('Flight setup')}
          className={`${
            setupOpen ? 'fixed inset-y-0 left-0 z-40 flex shadow-2xl' : 'hidden'
          } lg:static lg:z-auto lg:flex lg:shadow-none w-[min(92vw,360px)] lg:w-[340px] xl:w-[360px] shrink-0 flex-col border-r border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900`}
        >
          <div className="lg:hidden flex items-center justify-between px-4 py-3 border-b border-ink-200 dark:border-ink-800">
            <span className="text-sm font-semibold">{t('Flight setup')}</span>
            <button
              type="button"
              onClick={() => setSetupOpen(false)}
              aria-label={t('Close')}
              className="w-9 h-9 inline-flex items-center justify-center rounded-md hover:bg-ink-100 dark:hover:bg-ink-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <ol className="flex-1 overflow-y-auto trim-scroll px-4 py-4 space-y-6">
            {/* 1 · Vehicle */}
            <li data-testid="aeroverify-airframe-selector" className="space-y-2.5">
              <SetupStepTitle index={1} title={t('Vehicle')} hint={t('The airframe you fly')} />
              <div className="grid grid-cols-2 gap-2">
                {AIRFRAME_CATALOG.map((af) => {
                  const active = selectedAirframe === af.id;
                  return (
                    <button
                      key={af.id}
                      type="button"
                      data-testid={`aeroverify-af-${af.id}`}
                      aria-pressed={active}
                      onClick={() => handleSelectAirframe(af.id)}
                      className={`text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                        active
                          ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600 dark:border-brand-400 dark:ring-brand-400 dark:bg-brand-950/50'
                          : 'border-ink-200 dark:border-ink-700 hover:border-ink-400 dark:hover:border-ink-500'
                      }`}
                    >
                      <div className="text-sm font-semibold leading-tight">{t(af.shortLabel)}</div>
                      <div className="mt-0.5 text-xs text-ink-500 dark:text-ink-400 tabular-nums">
                        {af.massKg.toFixed(2)} kg, {t('{n} rotors', { n: af.rotorCount })}
                        {af.wingLiftCapable ? `, ${t('wing')}` : ''}
                      </div>
                    </button>
                  );
                })}
              </div>
            </li>

            {/* 2 · Scenario */}
            <li className="space-y-2.5">
              <SetupStepTitle index={2} title={t('Scenario')} hint={t('What should go wrong in flight')} />
              <div className="space-y-1.5">
                {scenarioList.map((sc) => {
                  const active = selectedScenarioId === sc.id;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleSelectScenario(sc.id)}
                      className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                        active
                          ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600 dark:border-brand-400 dark:ring-brand-400 dark:bg-brand-950/50'
                          : 'border-ink-200 dark:border-ink-700 hover:border-ink-400 dark:hover:border-ink-500'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-semibold leading-snug">{scenarioTitle(sc.id, sc.name)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
              {selectedDescriptor && (
                <p className="text-xs leading-relaxed text-ink-600 dark:text-ink-300">
                  {scenarioSummary(selectedDescriptor.id, selectedDescriptor.summary)}
                </p>
              )}
              {selectedAirframe === 'fixed_wing' && (
                <p className="text-xs leading-relaxed text-ink-500 dark:text-ink-400">
                  {t('A fixed-wing cannot hover: it flies the same scenario stretched to its turning circle (distances ×10, flight time ×2.5) and circles the target.')}
                </p>
              )}
            </li>

            {/* 3 · Conditions */}
            <li className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <SetupStepTitle index={3} title={t('Conditions')} hint={t('Fine-tune the scenario (optional)')} />
                <button
                  type="button"
                  onClick={() =>
                    setOverrides(DEFAULT_FAULT_OVERRIDES[selectedScenarioId] ?? DEFAULT_FAULT_OVERRIDES.wind_energy_crisis)
                  }
                  className="mt-0.5 text-xs text-ink-500 hover:text-ink-900 dark:text-ink-400 dark:hover:text-ink-100 inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{t('Reset')}</span>
                </button>
              </div>
              <div className="space-y-3">
                {CONDITION_SLIDERS.map((s) => (
                  <ConditionSlider key={s.key} spec={s} overrides={overrides} setOverrides={setOverrides} />
                ))}
              </div>
              <details className="group rounded-lg border border-ink-200 dark:border-ink-700">
                <summary className="px-3 py-2 text-xs font-semibold cursor-pointer select-none text-ink-700 dark:text-ink-200">
                  {t('Hardware & sensor faults')}
                </summary>
                <div className="px-3 pb-3 pt-1 space-y-3">
                  {FAULT_SLIDERS.map((s) => (
                    <ConditionSlider key={s.key} spec={s} overrides={overrides} setOverrides={setOverrides} />
                  ))}
                </div>
              </details>
            </li>
          </ol>

          <div className="px-4 py-3 border-t border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900 space-y-2">
            <div className="hidden lg:block pb-1">
              <ReadinessIndicator status={status} compact />
            </div>
            <button
              type="button"
              onClick={() => {
                setSetupOpen(false);
                void runClosedLoop(selectedScenarioId, overrides);
              }}
              disabled={running}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-md text-sm font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-60 transition-colors cursor-pointer"
            >
              <Play className="w-4 h-4" />
              <span>{running ? t('Verifying…') : t('Run verification')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSetupOpen(false);
                void runSingleBaseline();
              }}
              disabled={running}
              className="w-full px-4 py-2 rounded-md text-xs font-medium text-ink-600 dark:text-ink-300 hover:bg-ink-100 dark:hover:bg-ink-800 disabled:opacity-60 cursor-pointer"
            >
              {t('Single run without tuning')}
            </button>
          </div>
        </aside>

        {/* Results & tools */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <nav
            aria-label={t('Views')}
            className="px-4 sm:px-6 border-b border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900 flex items-end gap-6 shrink-0 overflow-x-auto"
          >
            {TAB_GROUPS.map((group) => (
              <div key={group.id} className="flex items-end gap-1 shrink-0">
                {group.label && (
                  <span className="self-center pr-1 text-xs text-ink-400 dark:text-ink-500 whitespace-nowrap">{t(group.label)}</span>
                )}
                <div role="tablist" aria-label={t(group.label ?? 'Main views')} className="flex items-end gap-1">
                  {group.tabs.map((tab) => {
                    const Icon = tab.icon;
                    const active = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setActiveTab(tab.id)}
                        className={`inline-flex items-center gap-1.5 px-2.5 pt-3 pb-2.5 border-b-2 text-sm font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          active
                            ? 'border-brand-600 text-ink-950 dark:border-brand-400 dark:text-white'
                            : 'border-transparent text-ink-500 hover:text-ink-900 dark:text-ink-400 dark:hover:text-ink-100'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{t(tab.label)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

            {onAskInChat && report && (
              <button
                type="button"
                onClick={() =>
                  onAskInChat(
                    i18nT('Analyze my AeroVerify closed-loop verification report: scenario {0}, start {1} ({2}/100) -> result {3} ({4}/100), {5} iterations. Parameter changes: {6}.', { 0: report.scenarioName, 1: report.initialVerdict, 2: report.initialScore, 3: report.finalVerdict, 4: report.finalScore, 5: report.totalIterations, 6: JSON.stringify(report.overallParamDiffs) })
                  )
                }
                className="ml-auto self-center text-xs font-medium text-brand-700 dark:text-brand-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t('Send to chat')}
              </button>
            )}
          </nav>

          {errorMsg && (
            <div role="alert" className="mx-4 sm:mx-6 mt-3 px-4 py-2.5 rounded-lg border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {/* Tab Content Area */}
          <div className="flex-1 overflow-y-auto trim-scroll p-4 sm:p-6 space-y-6">
            {activeTab === 'telemetry' && (
              <>
                {showGettingStarted && (
                  <GettingStarted onOpenTab={setActiveTab} onDismiss={dismissGettingStarted} />
                )}

                {report && (
                  <VerdictStrip
                    report={report}
                    scenarioName={scenarioTitle(report.scenarioId, report.scenarioName)}
                    airframeLabel={t((AIRFRAME_CATALOG.find((a) => a.id === (report.airframeType ?? selectedAirframe)) ?? AIRFRAME_CATALOG[0]).shortLabel)}
                    onExport={() => setActiveTab('params')}
                  />
                )}

                {/* Key measurements, after tuning vs the untuned first run */}
                {report && (
                  <section aria-label={t('Key measurements')} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <MetricTile
                      label={t('Lowest battery voltage')}
                      value={report.bestRun.metrics.minBatteryV.toFixed(2)}
                      unit="V"
                      before={`${report.baselineMetrics.minBatteryV.toFixed(2)} V`}
                      delta={battDelta}
                    />
                    {report.bestRun.metrics.rollOvershootPct > 0 || report.baselineMetrics.rollOvershootPct > 0 ? (
                      <MetricTile
                        label={t('Roll overshoot')}
                        value={report.bestRun.metrics.rollOvershootPct.toFixed(1)}
                        unit="%"
                        before={`${report.baselineMetrics.rollOvershootPct.toFixed(1)}%`}
                        delta={overshootDelta}
                      />
                    ) : (
                      <MetricTile
                        label={t('Peak motor saturation')}
                        value={report.bestRun.metrics.maxMotorSaturationPct.toFixed(1)}
                        unit="%"
                        before={`${report.baselineMetrics.maxMotorSaturationPct.toFixed(1)}%`}
                        delta={null}
                      />
                    )}
                    <MetricTile
                      label={t('Largest position error (EKF drift)')}
                      value={report.bestRun.metrics.maxEkfDriftM.toFixed(2)}
                      unit="m"
                      before={`${report.baselineMetrics.maxEkfDriftM.toFixed(2)} m`}
                      delta={driftDelta}
                    />
                  </section>
                )}

                {/* Hero Visualization Split: Attitude HUD + 2D NED Trajectory */}
                <section className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900">
                    <AttitudeHud sample={activeSample} fixedWing={(report?.airframeType ?? selectedAirframe) === 'fixed_wing'} />
                  </div>
                  <div className="p-4 rounded-xl border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900">
                    <TrajectoryMap
                      baseline={baselineTelemetry}
                      converged={telemetry}
                      activeSample={activeSample}
                    />
                  </div>
                </section>

                {/* Synchronized Playback Scrubber */}
                {telemetry.length > 1 && (
                  <section className="px-4 py-3 rounded-xl border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (playIdx >= telemetry.length - 1) setPlayIdx(0);
                        setIsPlaying((p) => !p);
                      }}
                      aria-label={isPlaying ? t('Pause') : t('Play the flight')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-ink-900 dark:bg-ink-100 text-white dark:text-ink-900 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      <span>{isPlaying ? t('Pause') : t('Play the flight')}</span>
                    </button>
                    <input
                      type="range"
                      aria-label={t('Flight timeline')}
                      min={0}
                      max={telemetry.length - 1}
                      value={Math.min(playIdx, telemetry.length - 1)}
                      onChange={(e) => {
                        setIsPlaying(false);
                        setPlayIdx(Number(e.target.value));
                      }}
                      className="flex-1 accent-brand-600"
                    />
                    <span className="tabular-nums text-sm text-ink-600 dark:text-ink-300 text-right whitespace-nowrap shrink-0">
                      {(activeSample?.t ?? 0).toFixed(1)} / {telemetry[telemetry.length - 1].t.toFixed(1)} s
                    </span>
                  </section>
                )}

                {/* 3 Synchronized Multi-Physics Time-Series Charts */}
                {report && (
                  <section className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4">
                    <DualCurveChart
                      title={t('Roll attitude')}
                      unit="°"
                      baseline={baselineTelemetry.map((s) => ({ x: s.t, y: s.roll }))}
                      converged={telemetry.map((s) => ({ x: s.t, y: s.roll }))}
                      cursorT={activeSample?.t}
                      summaryText={t('Overshoot {v}%', { v: report.bestRun.metrics.rollOvershootPct.toFixed(1) })}
                      decimals={1}
                    />
                    <DualCurveChart
                      title={t('Battery voltage')}
                      unit="V"
                      baseline={baselineTelemetry.map((s) => ({ x: s.t, y: s.battV }))}
                      converged={telemetry.map((s) => ({ x: s.t, y: s.battV }))}
                      thresholdY={12.8}
                      thresholdLabel={t('12.8 V floor')}
                      cursorT={activeSample?.t}
                      summaryText={t('Lowest {v} V', { v: report.bestRun.metrics.minBatteryV.toFixed(2) })}
                    />
                    <DualCurveChart
                      title={t('Position error (EKF drift)')}
                      unit="m"
                      baseline={baselineTelemetry.map((s) => ({ x: s.t, y: s.drift }))}
                      converged={telemetry.map((s) => ({ x: s.t, y: s.drift }))}
                      thresholdY={3.8}
                      thresholdLabel={t('3.8 m corridor')}
                      cursorT={activeSample?.t}
                      summaryText={t('Largest {v} m', { v: report.bestRun.metrics.maxEkfDriftM.toFixed(2) })}
                    />
                  </section>
                )}

                {/* Closed-Loop Agent Iteration Timeline + Gemini Debrief */}
                {report && (
                  <section className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-ink-900 dark:text-ink-100">
                          {t('How the agent tuned it')}
                        </h3>
                        <p className="text-xs text-ink-500 dark:text-ink-400">
                          {t('Each iteration flies the simulation, checks every MAVLink message and changes the parameters behind the physical root cause.')}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleGenerateBrief()}
                        disabled={briefLoading}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-ink-200 dark:border-ink-700 bg-white dark:bg-ink-900 text-ink-800 dark:text-ink-200 hover:bg-ink-50 dark:hover:bg-ink-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                        <span>{briefLoading ? t('Writing the summary…') : t('Write an airworthiness summary')}</span>
                      </button>
                    </div>

                    {briefError && (
                      <div role="alert" className="px-3.5 py-2.5 rounded-lg border border-amber-300 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-800 dark:text-amber-300">
                        {briefError}
                      </div>
                    )}

                    {briefText && (
                      <div className="p-4 rounded-lg border border-brand-200 dark:border-brand-900/70 bg-brand-50/40 dark:bg-brand-950/20 space-y-1.5">
                        <div className="text-xs font-semibold text-brand-900 dark:text-brand-200">
                          {t('Airworthiness summary')}
                        </div>
                        <div className="text-xs leading-relaxed text-ink-700 dark:text-ink-300 whitespace-pre-wrap">
                          {briefText}
                        </div>
                      </div>
                    )}

                    <div className="divide-y divide-ink-200 dark:divide-ink-800 rounded-xl border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900">
                      {report.iterations.map((it) => {
                        const v = verdictGlyph(it.verdict);
                        return (
                          <div key={it.iteration} className="p-4 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex items-center gap-2.5">
                                <span className="font-mono font-semibold text-ink-900 dark:text-ink-100">
                                  {t('Iteration {n}', { n: it.iteration })}
                                </span>
                                <span className={`font-mono font-semibold ${v.toneClass}`}>
                                  {v.glyph} {it.score}/100
                                </span>
                                <span className="text-ink-400">·</span>
                                <span className="font-mono tabular-nums text-ink-500 dark:text-ink-400">
                                  C++20 {it.metrics.computeTimeMs.toFixed(1)} ms
                                </span>
                                <span className="text-ink-400">·</span>
                                <span className="font-mono tabular-nums text-ink-500 dark:text-ink-400">
                                  {t('MAVLink {pct}% ({n} messages)', { pct: it.mavlinkAudit.integrityPct.toFixed(0), n: it.mavlinkAudit.crcVerifiedCount })}
                                </span>
                              </div>
                              <div className="font-mono tabular-nums text-[12px] text-ink-500 dark:text-ink-400">
                                {t('Lowest {v} V, motors {sat}%, drift {d} m', { v: it.metrics.minBatteryV.toFixed(2), sat: it.metrics.maxMotorSaturationPct.toFixed(0), d: it.metrics.maxEkfDriftM.toFixed(2) })}
                              </div>
                            </div>

                            <p className="text-xs leading-relaxed text-ink-700 dark:text-ink-300">
                              {it.hypothesis}
                            </p>

                            {it.paramDiffs.length > 0 && (
                              <div className="pt-1 flex flex-wrap gap-x-4 gap-y-1 text-[12px] font-mono tabular-nums text-ink-600 dark:text-ink-400">
                                {it.paramDiffs.map((d) => (
                                  <span key={d.param}>
                                    <span className="text-ink-500">{d.param}:</span>{' '}
                                    <span className="text-rose-600 dark:text-rose-400">{String(d.before)}</span>
                                    {' → '}
                                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{String(d.after)}</span>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}
              </>
            )}

            {activeTab === 'mavlink' && (
              <section className="space-y-4">
                {/* Step 2: Live External PX4/ArduPilot SITL UDP Bridge + DataFlash (.bin) & PX4 ULog (.ulg) Analyzer */}
                {/* Real ArduCopter firmware-in-the-loop flight test (Mission Planner SITL over TCP) */}
                <ArduPilotFlightTestPanel
                  apiBase={apiBase}
                  airframeType={selectedAirframe}
                  onRefreshAudit={() => {
                    void fetch(`${apiBase}/api/aeroverify/status`)
                      .then((r) => r.json())
                      .then((st: AeroStatusPayload) => {
                        if (st && st.recentAudit) setAuditLog(st.recentAudit);
                      })
                      .catch(() => {});
                  }}
                />
                {/* Internal kernel vs real ArduCopter fidelity benchmark */}
                <SitlFidelityPanel apiBase={apiBase} airframeType={selectedAirframe} />
                <ExternalSitlAndLogsPanel
                  apiBase={apiBase}
                  activeReport={report}
                  onReplayScenario={(recId) => {
                    const base = DEFAULT_FAULT_OVERRIDES[recId] ?? DEFAULT_FAULT_OVERRIDES.wind_energy_crisis;
                    setSelectedScenarioId(recId);
                    setOverrides(base);
                    setActiveTab('telemetry');
                    void runClosedLoop(recId, base);
                  }}
                  onRefreshAudit={() => {
                    void fetch(`${apiBase}/api/aeroverify/status`)
                      .then((r) => r.json())
                      .then((st: AeroStatusPayload) => {
                        if (st && st.recentAudit) setAuditLog(st.recentAudit);
                      })
                      .catch(() => {});
                  }}
                />

                {/* .tlog Export/Upload Diagnosis + Bidirectional MAVLink v2 & Loopback UDP */}
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  {/* Card 1: Authentic .tlog Export, Upload & Log-to-SITL Replay */}
                  <div className="p-4 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/70 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-ink-900 dark:text-ink-100">
                          {i18nT('Real .tlog binary flight log & diagnosis')}
                        </h3>
                        <p className="text-xs text-ink-500 dark:text-ink-400">
                          {i18nT('Download a Mission Planner / QGC-compatible .tlog with 8-byte timestamps, or load a real flight log and replay it in SITL.')}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid="aeroverify-tlog-export-btn"
                        onClick={() => void handleExportTlog()}
                        disabled={!report || tlogBusy}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{i18nT('Download .tlog')}</span>
                      </button>

                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-900 text-ink-700 dark:text-ink-200 hover:bg-ink-100 dark:hover:bg-ink-800 transition-colors cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{i18nT('Load .tlog')}</span>
                        <input
                          type="file"
                          accept=".tlog,.bin,.mavlink"
                          className="sr-only"
                          onChange={(e) => void handleUploadTlog(e.target.files?.[0] ?? null)}
                        />
                      </label>

                      <button
                        type="button"
                        data-testid="aeroverify-tlog-selfcheck-btn"
                        onClick={() => void handleQuickTestCurrentTlog()}
                        disabled={!report || tlogBusy}
                        className="px-3 py-1.5 rounded-md text-xs font-medium border border-brand-300 dark:border-brand-800 bg-brand-50/70 dark:bg-brand-950/30 text-brand-800 dark:text-brand-300 hover:bg-brand-100/70 dark:hover:bg-brand-950/60 disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        {tlogBusy ? i18nT('Analyzing…') : i18nT('Diagnose current flight as .tlog')}
                      </button>
                    </div>

                    {tlogError && (
                      <div role="alert" className="px-3 py-2 rounded-md border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
                        {tlogError}
                      </div>
                    )}

                    {tlogReport && (
                      <div data-testid="aeroverify-tlog-report" className="p-3 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-50 dark:bg-ink-950 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                          <span className="font-semibold text-ink-900 dark:text-ink-100">
                            {tlogReport.totalFrames} {i18nT('frames ·')} {(tlogReport.totalBytes / 1024).toFixed(1)} KB · {tlogReport.durationS}s
                          </span>
                          <span className={tlogReport.crcCorruptedFrames === 0 ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                            CRC {pct(tlogReport.crcIntegrityPct.toFixed(1))}
                          </span>
                        </div>
                        <div className="font-mono tabular-nums text-[12px] text-ink-600 dark:text-ink-400">
                          MinV: {tlogReport.telemetrySummary.minBatteryV !== null ? `${tlogReport.telemetrySummary.minBatteryV.toFixed(2)}V` : '—'}
                          {' · '}MaxRoll: {tlogReport.telemetrySummary.maxRollDeg.toFixed(1)}°
                          {' · '}{i18nT('GPS outage:')} {tlogReport.telemetrySummary.gpsOutageFrames}
                          {' · '}EKF Var: {tlogReport.telemetrySummary.maxEkfPosVar.toFixed(2)}
                        </div>
                        <ul className="space-y-1 text-[12px] text-ink-700 dark:text-ink-300">
                          {tlogReport.detectedAnomalies.map((an, idx) => (
                            <li key={idx}>• {an}</li>
                          ))}
                        </ul>
                        <div className="pt-1 flex items-center justify-between gap-2 border-t border-ink-200 dark:border-ink-800">
                          <span className="font-mono text-[12px] text-ink-500">
                            {i18nT('Suggested SITL:')} <strong className="text-brand-700 dark:text-brand-400">{tlogReport.recommendedScenarioId}</strong>
                          </span>
                          <button
                            type="button"
                            data-testid="aeroverify-tlog-replay-btn"
                            onClick={handleReplayTlogInSitl}
                            className="px-2.5 py-1 rounded text-[12px] font-semibold bg-ink-900 dark:bg-ink-100 text-white dark:text-ink-900 hover:opacity-90 cursor-pointer"
                          >
                            {i18nT('Replay in SITL →')}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Card 2: Bidirectional MAVLink v2 Command + Safe Loopback UDP Bridge */}
                  <div className="p-4 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/70 space-y-3">
                    <div>
                      <h3 className="text-sm font-semibold text-ink-900 dark:text-ink-100">
                        {i18nT('Two-way MAVLink v2 command & loopback UDP bridge')}
                      </h3>
                      <p className="text-xs text-ink-500 dark:text-ink-400">
                        {i18nT('GCS → vehicle (PARAM_SET / COMMAND_LONG / MISSION_ITEM_INT) real 0xFD packet sending and local')} <code className="font-mono">127.0.0.1</code> {i18nT('UDP broadcast.')}
                      </p>
                    </div>

                    <div className="space-y-2 text-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <select
                          aria-label={i18nT('MAVLink command type')}
                          value={mavCmdAction}
                          onChange={(e) => setMavCmdAction(e.target.value as 'PARAM_SET' | 'COMMAND_LONG' | 'MISSION_ITEM_INT')}
                          className="px-2.5 py-1.5 rounded-md border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-950 font-mono text-xs"
                        >
                          <option value="PARAM_SET">PARAM_SET (#23)</option>
                          <option value="COMMAND_LONG">COMMAND_LONG (#76)</option>
                          <option value="MISSION_ITEM_INT">MISSION_ITEM_INT (#73)</option>
                        </select>

                        {mavCmdAction === 'PARAM_SET' && (
                          <input
                            type="text"
                            aria-label={i18nT('Parameter name')}
                            value={mavParamId}
                            onChange={(e) => setMavParamId(e.target.value)}
                            className="px-2.5 py-1.5 rounded-md border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-950 font-mono text-xs"
                          />
                        )}

                        {mavCmdAction === 'COMMAND_LONG' && (
                          <div className="flex gap-1.5">
                            <select
                              aria-label={i18nT('MAVLink long command')}
                              value={mavLongCmd}
                              onChange={(e) => setMavLongCmd(e.target.value)}
                              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-950 font-mono text-xs"
                            >
                              <option value="MAV_CMD_NAV_RETURN_TO_LAUNCH">RTL (#20)</option>
                              <option value="MAV_CMD_NAV_LAND">LAND (#21)</option>
                              <option value="MAV_CMD_DO_SET_MODE">SET_MODE (#176)</option>
                              <option value="MAV_CMD_PREFLIGHT_CALIBRATION">PREFLIGHT_CAL (#241)</option>
                              <option value="MAV_CMD_COMPONENT_ARM_DISARM">ARM/DISARM (#400)</option>
                            </select>
                            <button
                              type="button"
                              data-testid="aeroverify-mavcmd-send-btn"
                              disabled={mavCmdBusy}
                              onClick={() => void handleSendMavlinkCommand()}
                              className="px-3 py-1.5 rounded-md text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-50 shrink-0 cursor-pointer"
                            >
                              {i18nT('Send')}
                            </button>
                          </div>
                        )}

                        {mavCmdAction === 'MISSION_ITEM_INT' && (
                          <div className="flex gap-1.5">
                            <input
                              type="number"
                              aria-label={i18nT('Waypoint altitude (m)')}
                              value={mavWpAlt}
                              onChange={(e) => setMavWpAlt(e.target.value)}
                              placeholder={i18nT('Altitude (m)')}
                              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-950 font-mono text-xs"
                            />
                            <button
                              type="button"
                              data-testid="aeroverify-mavcmd-send-btn"
                              disabled={mavCmdBusy}
                              onClick={() => void handleSendMavlinkCommand()}
                              className="px-3 py-1.5 rounded-md text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-50 shrink-0 cursor-pointer"
                            >
                              {i18nT('Load')}
                            </button>
                          </div>
                        )}
                      </div>

                      {mavCmdAction === 'PARAM_SET' && (
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            step="0.001"
                            aria-label={i18nT('Parameter value')}
                            value={mavParamVal}
                            onChange={(e) => setMavParamVal(e.target.value)}
                            className="flex-1 px-2.5 py-1.5 rounded-md border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-950 font-mono text-xs"
                          />
                          <button
                            type="button"
                            data-testid="aeroverify-mavcmd-send-btn"
                            disabled={mavCmdBusy}
                            onClick={() => void handleSendMavlinkCommand()}
                            className="px-4 py-1.5 rounded-md text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-50 shrink-0 cursor-pointer"
                          >
                            {i18nT('Send PARAM_SET')}
                          </button>
                        </div>
                      )}
                    </div>

                    {mavCmdError && (
                      <div role="alert" className="text-xs text-rose-600 dark:text-rose-400">{mavCmdError}</div>
                    )}

                    {mavCmdResult && (
                      <div data-testid="aeroverify-mavcmd-result" className="p-2.5 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-50 dark:bg-ink-950 font-mono text-[12px] space-y-1">
                        <div className="text-emerald-600 dark:text-emerald-400 font-semibold">
                          ● {mavCmdResult.statusText}
                        </div>
                        <div className="text-ink-600 dark:text-ink-400 truncate">
                          TX [{mavCmdResult.txFrame.msgName} #{mavCmdResult.txFrame.msgid} · CRC {mavCmdResult.txFrame.crcHex}]: {mavCmdResult.txFrame.hex}
                        </div>
                        <div className="text-ink-600 dark:text-ink-400 truncate">
                          RX [{mavCmdResult.rxFrame.msgName} #{mavCmdResult.rxFrame.msgid} · CRC {mavCmdResult.rxFrame.crcHex}]: {mavCmdResult.rxFrame.hex}
                        </div>
                      </div>
                    )}

                    {/* Loopback UDP Bridge */}
                    <div className="pt-2.5 border-t border-ink-200 dark:border-ink-800 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs">
                        <Wifi className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                        <span className="font-mono text-ink-600 dark:text-ink-400">udp://127.0.0.1:</span>
                        <input
                          type="number"
                          aria-label={i18nT('Loopback UDP port')}
                          min={1024}
                          max={65535}
                          value={udpPort}
                          onChange={(e) => setUdpPort(e.target.value)}
                          className="w-20 px-2 py-1 rounded border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-950 font-mono text-xs"
                        />
                      </div>
                      <button
                        type="button"
                        data-testid="aeroverify-udp-btn"
                        disabled={udpBusy || !report}
                        onClick={() => void handleStreamUdpLoopback()}
                        className="px-3 py-1.5 rounded-md text-xs font-medium border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-900 text-ink-800 dark:text-ink-200 hover:bg-ink-100 dark:hover:bg-ink-800 disabled:opacity-50 cursor-pointer"
                      >
                        {udpBusy ? i18nT('Sending…') : i18nT('UDP broadcast test (loopback)')}
                      </button>
                    </div>

                    {udpError && (
                      <div role="alert" className="text-xs text-rose-600 dark:text-rose-400">{udpError}</div>
                    )}

                    {udpResult && (
                      <div data-testid="aeroverify-udp-result" className="px-2.5 py-2 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-50 dark:bg-ink-950 font-mono tabular-nums text-[12px] flex flex-wrap items-center justify-between gap-2">
                        <span className={udpResult.loopbackVerified ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-brand-700 dark:text-brand-400'}>
                          {udpResult.loopbackVerified ? i18nT('● Loopback verified') : i18nT('● UDP sent')} · {udpResult.packetsSent} {i18nT('packets (')}{udpResult.bytesSent} B)
                        </span>
                        <span className="text-ink-500">
                          {udpResult.host}:{udpResult.port} · {udpResult.durationMs}ms
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Independent Hex CRC Inspector */}
                <div className="p-4 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/70 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-ink-900 dark:text-ink-100">
                        {i18nT('Independent MAVLink v2 binary CRC-16/MCRF4XX checker')}
                      </h3>
                      <p className="text-xs text-ink-500 dark:text-ink-400">
                        {i18nT('Click a packet in the list below, or corrupt 1 byte to watch the X.25 CRC check catch it live.')}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCorruptAndTestHex}
                        disabled={!inspectHex}
                        className="px-3 py-1.5 rounded-md text-xs font-medium border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100/70 dark:hover:bg-amber-950/60 disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        {i18nT('Corrupt 1 byte & test')}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleInspectMavlink(inspectHex)}
                        disabled={!inspectHex}
                        className="px-3 py-1.5 rounded-md text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        {i18nT('Verify via MCP')}
                      </button>
                    </div>
                  </div>

                  <input
                    type="text"
                    value={inspectHex}
                    onChange={(e) => setInspectHex(e.target.value)}
                    placeholder="FD..."
                    aria-label={i18nT('MAVLink v2 hex frame')}
                    className="w-full px-3 py-2 rounded-md border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-950 font-mono text-xs text-ink-800 dark:text-ink-200"
                  />

                  {inspectResult && (
                    <div className="p-3 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-50 dark:bg-ink-950 font-mono text-xs space-y-1">
                      <div className={inspectResult.crcValid ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                        {inspectResult.crcValid ? i18nT('● CRC-16/X.25 valid') : i18nT('✖ CRC mismatch / corrupt frame')}
                      </div>
                      <pre className="text-[12px] text-ink-600 dark:text-ink-400 overflow-x-auto">
                        {JSON.stringify(inspectResult, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>

                {/* Message Filter Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-ink-200/60 dark:bg-ink-900">
                    {['ALL', 'HEARTBEAT', 'SYS_STATUS', 'ATTITUDE', 'GPS_RAW_INT', 'EKF_STATUS_REPORT', 'MISSION_ITEM_INT', 'MISSION_ACK', 'STATUSTEXT'].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMavFilter(m)}
                        className={`px-2.5 py-1 rounded text-[12px] font-mono transition-colors cursor-pointer ${
                          mavFilter === m
                            ? 'bg-white dark:bg-ink-800 text-ink-900 dark:text-white font-semibold'
                            : 'text-ink-600 dark:text-ink-400 hover:text-ink-900 dark:hover:text-ink-200'
                        }`}
                      >
                        {m === 'ALL' ? i18nT('All') : m}
                      </button>
                    ))}
                  </div>
                  <span className="text-xs font-mono tabular-nums text-ink-500 dark:text-ink-400">
                    {filteredMavFrames.length} {i18nT('binary frames')}
                  </span>
                </div>

                {/* Wire Frame Table */}
                <div className="rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/70 overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-ink-200 dark:border-ink-800 text-[12px] text-ink-500 dark:text-ink-400">
                        <th className="py-2.5 px-3 font-medium">Seq</th>
                        <th className="py-2.5 px-3 font-medium">{i18nT('Message')}</th>
                        <th className="py-2.5 px-3 font-medium">{i18nT('Time')}</th>
                        <th className="py-2.5 px-3 font-medium">CRC</th>
                        <th className="py-2.5 px-3 font-medium">{i18nT('Decoded fields')}</th>
                        <th className="py-2.5 px-3 font-medium">Hex (0xFD)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ink-100 dark:divide-ink-800/80 font-mono tabular-nums">
                      {filteredMavFrames.slice(0, 45).map((f: AeroMavlinkFrame, idx: number) => (
                        <tr
                          key={`${f.seq}-${f.timestampMs}-${idx}`}
                          onClick={() => void handleInspectMavlink(f.hex)}
                          className="hover:bg-ink-50 dark:hover:bg-ink-800/50 cursor-pointer"
                        >
                          <td className="py-2 px-3 text-ink-500">#{f.seq}</td>
                          <td className="py-2 px-3 font-semibold text-ink-800 dark:text-ink-200 whitespace-nowrap">
                            {f.msgName} ({f.msgid})
                          </td>
                          <td className="py-2 px-3 text-ink-500 whitespace-nowrap">{(f.timestampMs / 1000).toFixed(2)}s</td>
                          <td className={`py-2 px-3 whitespace-nowrap ${f.crcValid ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600'}`}>
                            {f.crcHex}
                          </td>
                          <td className="py-2 px-3 text-[12px] text-ink-600 dark:text-ink-400 max-w-[260px] truncate">
                            {JSON.stringify(f.fields)}
                          </td>
                          <td className="py-2 px-3 text-[12px] text-ink-500 max-w-[180px] truncate">
                            {f.hex}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {activeTab === 'mcp' && (
              <section className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {/* Live MCP JSON-RPC 2.0 Tool Runner */}
                <div className="p-4 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/70 space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold text-ink-900 dark:text-ink-100">
                      {i18nT('Live MCP JSON-RPC 2.0 tool console')}
                    </h3>
                    <p className="text-xs text-ink-500 dark:text-ink-400">
                      {i18nT('Protocol')} {status?.protocolVersion ?? '2024-11-05'} {i18nT('· Same tool registry over stdio and HTTP.')}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-ink-700 dark:text-ink-300">
                      {i18nT('Pick an MCP tool')}
                    </label>
                    <select
                      value={mcpToolName}
                      onChange={(e) => {
                        const next = e.target.value;
                        setMcpToolName(next);
                        if (next === 'list_scenarios' || next === 'list_airframes') setMcpArgsText('{}');
                        else if (next === 'run_sitl_mission') setMcpArgsText(JSON.stringify({ scenarioId: selectedScenarioId, airframeType: selectedAirframe }, null, 2));
                        else if (next === 'run_closed_loop_verify') setMcpArgsText(JSON.stringify({ scenarioId: selectedScenarioId, airframeType: selectedAirframe, maxIterations: 5 }, null, 2));
                        else if (next === 'run_autonomous_pipeline') setMcpArgsText(JSON.stringify({ preset: 'log_to_release_chain', airframeType: selectedAirframe, scenarioId: selectedScenarioId, logFormat: 'bin', monteCarloRuns: 8 }, null, 2));
                        else if (next === 'verify_swarm_coordination') setMcpArgsText(JSON.stringify({ preset: 'crossing_corridor', strategy: 'hybrid_3d', vehicleCount: 3, minSeparationM: 8, airframeType: selectedAirframe }, null, 2));
                        else if (next === 'export_px4_params') setMcpArgsText(JSON.stringify({ scenarioId: selectedScenarioId, airframeType: selectedAirframe, pid: report?.bestRun.pid ?? {} }, null, 2));
                        else if (next === 'compare_flight_versions') setMcpArgsText(JSON.stringify({ scenarioId: selectedScenarioId, airframeA: 'quadcopter_x', airframeB: 'vtol_quadplane', modeA: 'baseline', modeB: 'verified' }, null, 2));
                        else if (next === 'run_ci_verification_gate') setMcpArgsText(JSON.stringify({ airframes: ['quadcopter_x', 'hexacopter_heavy', 'fixed_wing', 'vtol_quadplane'], scenarios: ['nominal_hover', 'pid_oscillation_step', 'wind_energy_crisis'], minPassScore: 80, includeMonteCarlo: false }, null, 2));
                        else if (next === 'verify_mission_plan') setMcpArgsText(JSON.stringify({ airframeType: selectedAirframe, geofenceRadiusM: 46, geofenceMaxAltM: 26, waypoints: [{ northM: 24, eastM: 0, altM: 20, holdS: 0.1 }, { northM: 24, eastM: 24, altM: 22, holdS: 0.1 }, { northM: 0, eastM: 0, altM: 18, holdS: 0 }], noFlyZones: [{ centerNorthM: 24, centerEastM: 12, radiusM: 6.5 }] }, null, 2));
                        else if (next === 'bridge_external_sitl') setMcpArgsText(JSON.stringify({ operation: 'connect', profile: 'loopback_sim', emulateAutopilot: 'PX4' }, null, 2));
                        else if (next === 'analyze_flight_log_binary') setMcpArgsText(JSON.stringify({ filename: 'flight.bin', base64: '' }, null, 2));
                        else if (next === 'run_monte_carlo_stress') setMcpArgsText(JSON.stringify({ scenarioId: selectedScenarioId, airframeType: selectedAirframe, runs: 16, pid: report?.bestRun.pid ?? {} }, null, 2));
                        else if (next === 'send_mavlink_command') setMcpArgsText(JSON.stringify({ action: 'PARAM_SET', paramId: 'ATC_RAT_RLL_D', paramValue: 0.018 }, null, 2));
                        else if (next === 'stream_mavlink_udp') setMcpArgsText(JSON.stringify({ host: '127.0.0.1', port: 14550, scenarioId: selectedScenarioId, verifyLoopback: true }, null, 2));
                        else if (next === 'inspect_mavlink_frame') setMcpArgsText(JSON.stringify({ hex: inspectHex || '' }, null, 2));
                        else if (next === 'export_ardupilot_params') setMcpArgsText(JSON.stringify({ scenarioId: selectedScenarioId, airframeType: selectedAirframe, pid: report?.bestRun.pid ?? {} }, null, 2));
                        else setMcpArgsText(JSON.stringify({ scenarioId: selectedScenarioId, airframeType: selectedAirframe }, null, 2));
                      }}
                      className="w-full px-3 py-2 rounded-md border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-950 text-xs font-mono"
                    >
                      {(status?.tools ?? []).map((t) => (
                        <option key={t.name} value={t.name}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-ink-700 dark:text-ink-300">
                      {i18nT('JSON arguments')}
                    </label>
                    <textarea
                      rows={5}
                      value={mcpArgsText}
                      onChange={(e) => setMcpArgsText(e.target.value)}
                      className="w-full p-2.5 rounded-md border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-950 font-mono text-xs"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleRunMcpConsole()}
                    disabled={mcpRunning}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{mcpRunning ? i18nT('Sending…') : i18nT('Run MCP tools/call')}</span>
                  </button>

                  {mcpResponseText && (
                    <pre className="p-3 rounded-md border border-ink-200 dark:border-ink-800 bg-ink-950 text-brand-200 font-mono text-[12px] max-h-72 overflow-auto">
                      {mcpResponseText}
                    </pre>
                  )}
                </div>

                {/* Registered Tools & Live Audit Log */}
                <div className="space-y-4">
                  <div className="p-4 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/70 space-y-2.5">
                    <h3 className="text-sm font-semibold text-ink-900 dark:text-ink-100">
                      {i18nT('Registered MCP tools (')}{status?.tools.length ?? 19})
                    </h3>
                    <div className="divide-y divide-ink-100 dark:divide-ink-800/80 text-xs">
                      {(status?.tools ?? []).map((t) => (
                        <div key={t.name} className="py-2">
                          <div className="font-mono font-semibold text-brand-700 dark:text-brand-400">{t.name}</div>
                          <div className="text-ink-600 dark:text-ink-400 mt-0.5">{t.description}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="p-4 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/70 space-y-2">
                    <h3 className="text-sm font-semibold text-ink-900 dark:text-ink-100">
                      {i18nT('Live MCP call audit log')}
                    </h3>
                    {auditLog.length === 0 ? (
                      <p className="text-xs text-ink-500">{i18nT('No calls logged yet.')}</p>
                    ) : (
                      <div className="divide-y divide-ink-100 dark:divide-ink-800/80 font-mono tabular-nums text-[12px]">
                        {auditLog.slice(0, 10).map((entry) => (
                          <div key={entry.id} className="py-1.5 flex items-center justify-between gap-2">
                            <span className="truncate text-ink-700 dark:text-ink-300">
                              {entry.ok ? '●' : '✖'} {entry.toolName ?? entry.method}
                            </span>
                            <span className="text-ink-500 shrink-0">{entry.durationMs} ms</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            )}

            {activeTab === 'params' && (
              <FlightParamsAndDiffPanel
                apiBase={apiBase}
                report={report}
                selectedAirframe={selectedAirframe}
                selectedScenarioId={selectedScenarioId}
                onRefreshAudit={() => {
                  void fetch(`${apiBase}/api/aeroverify/status`)
                    .then((r) => r.json())
                    .then((st: AeroStatusPayload) => {
                      if (st && st.recentAudit) setAuditLog(st.recentAudit);
                    })
                    .catch(() => {});
                }}
              />
            )}

            {activeTab === 'replay3d' && (
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1 p-1 rounded-lg border border-ink-200 dark:border-ink-800 bg-ink-100/80 dark:bg-ink-900">
                    <button
                      type="button"
                      data-testid="aeroverify-3d-mode-single"
                      onClick={() => setReplay3dMode('single')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        replay3dMode === 'single'
                          ? 'bg-white dark:bg-ink-800 text-ink-900 dark:text-white shadow-xs'
                          : 'text-ink-600 dark:text-ink-400 hover:text-ink-900 dark:hover:text-ink-200'
                      }`}
                    >
                      <Box className="w-3.5 h-3.5" />
                      <span>{i18nT('Single vehicle 3D')}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="aeroverify-3d-mode-swarm"
                      onClick={() => {
                        setReplay3dMode('swarm');
                        if (!swarm3dReport && !swarm3dLoading) {
                          void loadSwarm3dPreset(swarm3dPreset);
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        replay3dMode === 'swarm'
                          ? 'bg-white dark:bg-ink-800 text-ink-900 dark:text-white shadow-xs'
                          : 'text-ink-600 dark:text-ink-400 hover:text-ink-900 dark:hover:text-ink-200'
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" />
                      <span>{i18nT('Multi-drone swarm 3D')}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="aeroverify-3d-mode-terrain"
                      onClick={() => {
                        setReplay3dMode('terrain');
                        if (!terrain3dReport && !terrain3dLoading) {
                          void loadTerrain3dPreset(terrain3dPreset);
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        replay3dMode === 'terrain'
                          ? 'bg-white dark:bg-ink-800 text-ink-900 dark:text-white shadow-xs'
                          : 'text-ink-600 dark:text-ink-400 hover:text-ink-900 dark:hover:text-ink-200'
                      }`}
                    >
                      <Mountain className="w-3.5 h-3.5" />
                      <span>{i18nT('3D terrain & obstacles')}</span>
                    </button>
                  </div>

                  {replay3dMode === 'swarm' && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                      {(
                        [
                          { id: 'crossing_corridor', label: i18nT('Crossing, 3 drones') },
                          { id: 'v_formation_nfz', label: i18nT('V formation, 4 drones') },
                          { id: 'perimeter_swarm', label: i18nT('Patrol, 5 drones') },
                        ] as const
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          disabled={swarm3dLoading}
                          onClick={() => void loadSwarm3dPreset(p.id)}
                          className={`px-2 py-1 rounded-md font-mono border transition-colors cursor-pointer disabled:opacity-50 ${
                            swarm3dPreset === p.id && swarm3dReport?.preset === p.id
                              ? 'border-brand-500 bg-brand-50 dark:bg-brand-950/40 text-brand-800 dark:text-brand-300 font-semibold'
                              : 'border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900 text-ink-600 dark:text-ink-300 hover:border-ink-300'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                      {swarm3dLoading && (
                        <span className="font-mono text-brand-600 dark:text-brand-400">
                          {i18nT('Computing the C++20 swarm…')}
                        </span>
                      )}
                    </div>
                  )}

                  {replay3dMode === 'terrain' && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                      {(
                        [
                          { id: 'urban_canyon', label: i18nT('Urban canyon') },
                          { id: 'mountain_ridge', label: i18nT('Mountain ridge (840 m)') },
                          { id: 'coastal_industrial', label: i18nT('Coast & cranes') },
                        ] as const
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          data-testid={`aeroverify-3d-terrain-preset-${p.id}`}
                          disabled={terrain3dLoading}
                          onClick={() => void loadTerrain3dPreset(p.id)}
                          className={`px-2 py-1 rounded-md font-mono border transition-colors cursor-pointer disabled:opacity-50 ${
                            terrain3dPreset === p.id && terrain3dReport?.preset === p.id
                              ? 'border-brand-500 bg-brand-50 dark:bg-brand-950/40 text-brand-800 dark:text-brand-300 font-semibold'
                              : 'border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900 text-ink-600 dark:text-ink-300 hover:border-ink-300'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                      {terrain3dLoading && (
                        <span className="font-mono text-brand-600 dark:text-brand-400">
                          {i18nT('Computing the DEM terrain…')}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {replay3dMode === 'single' ? (
                  <FlightReplay3DPanel
                    report={report}
                    airframeType={selectedAirframe}
                    scenarioId={selectedScenarioId}
                  />
                ) : replay3dMode === 'swarm' ? (
                  <SwarmReplay3DPanel report={swarm3dReport} />
                ) : (
                  <TerrainReplay3DPanel report={terrain3dReport} />
                )}
              </section>
            )}

            {activeTab === 'mission' && (
              <MissionPlannerPanel
                apiBase={apiBase}
                selectedScenarioId={selectedScenarioId}
                overrides={overrides}
                activeReport={report}
                onApplyReport={(nextReport) => {
                  setSelectedScenarioId('mission_geofence_rtl');
                  setOverrides({ ...DEFAULT_FAULT_OVERRIDES.mission_geofence_rtl, airframeType: selectedAirframe });
                  setReport(nextReport);
                  setPlayIdx(Math.max(0, nextReport.bestRun.telemetry.length - 1));
                  if (nextReport.bestRun.mavlinkFrames.length > 0) {
                    setInspectHex(nextReport.bestRun.mavlinkFrames[0].hex);
                    setInspectResult(null);
                  }
                }}
                onRefreshAudit={() => {
                  void fetch(`${apiBase}/api/aeroverify/status`)
                    .then((r) => r.json())
                    .then((st: AeroStatusPayload) => {
                      if (st && st.recentAudit) setAuditLog(st.recentAudit);
                    })
                    .catch(() => {});
                }}
              />
            )}

            {activeTab === 'agent' && (
              <AeroAgentWorkbench
                apiBase={apiBase}
                selectedScenarioId={selectedScenarioId}
                overrides={overrides}
                report={report}
                onSelectScenario={handleSelectScenario}
                onApplyReport={(nextReport, nextScenarioId, extracted) => {
                  setSelectedScenarioId(nextScenarioId);
                  if (extracted) {
                    setOverrides((prev) => ({ ...prev, ...extracted }));
                  }
                  setReport(nextReport);
                  setPlayIdx(Math.max(0, nextReport.bestRun.telemetry.length - 1));
                  if (nextReport.bestRun.mavlinkFrames.length > 0) {
                    setInspectHex(nextReport.bestRun.mavlinkFrames[0].hex);
                    setInspectResult(null);
                  }
                }}
                onRefreshAudit={() => {
                  void fetch(`${apiBase}/api/aeroverify/status`)
                    .then((r) => r.json())
                    .then((st: AeroStatusPayload) => {
                      if (st && st.recentAudit) setAuditLog(st.recentAudit);
                    })
                    .catch(() => {});
                }}
                onSwarmReportReady={(rep) => {
                  setSwarm3dReport(rep);
                  setSwarm3dPreset(rep.preset);
                }}
                onOpenSwarmIn3D={(rep) => {
                  setSwarm3dReport(rep);
                  setSwarm3dPreset(rep.preset);
                  setReplay3dMode('swarm');
                  setActiveTab('replay3d');
                }}
                onTerrainReportReady={(rep) => {
                  setTerrain3dReport(rep);
                  setTerrain3dPreset(rep.preset);
                }}
                onOpenTerrainIn3D={(rep) => {
                  setTerrain3dReport(rep);
                  setTerrain3dPreset(rep.preset);
                  setReplay3dMode('terrain');
                  setActiveTab('replay3d');
                }}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
};
