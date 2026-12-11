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
}

const AttitudeHud: React.FC<AttitudeHudProps> = ({ sample }) => {
  const roll = sample?.roll ?? 0;
  const pitch = sample?.pitch ?? 0;
  const yaw = sample?.yaw ?? 0;
  const pitchShift = Math.max(-42, Math.min(42, pitch * 2.1));
  const motors = sample?.m ?? [0.46, 0.46, 0.46, 0.46];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
        <span className="font-medium text-slate-800 dark:text-slate-200">Yapay Ufuk & Tutum HUD</span>
        <span className="font-mono tabular-nums">
          {sample ? `${sample.mode} · t=${sample.t.toFixed(1)}s` : 'Beklemede'}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-[176px_1fr] gap-4 items-center">
        {/* Crisp Vector Artificial Horizon */}
        <svg
          viewBox="0 0 220 220"
          role="img"
          aria-label="Yapay ufuk tutum göstergesi"
          className="w-full max-w-[176px] aspect-square mx-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 shrink-0"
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
                    <line x1={-w} y1={y} x2={w} y2={y} stroke="#E2E8F0" strokeOpacity="0.65" strokeWidth="1" />
                    <text
                      x={w + 5}
                      y={y + 3}
                      fill="#94A3B8"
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
            <path d="M 65 36 A 75 75 0 0 1 155 36" fill="none" stroke="#94A3B8" strokeOpacity="0.55" strokeWidth="1" />
            <polygon points="110,28 106,21 114,21" fill="#38BDF8" />

            {/* HUD Corner Readouts */}
            <text x="16" y="24" fill="#E2E8F0" fontSize="9.5" fontFamily="monospace">
              R {roll >= 0 ? '+' : ''}{roll.toFixed(1)}°
            </text>
            <text x="150" y="24" fill="#E2E8F0" fontSize="9.5" fontFamily="monospace">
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
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
            <div className="flex items-center justify-between gap-2 py-1 first:pt-0">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">Batarya</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                {(sample?.battV ?? 0).toFixed(2)}V · {(sample?.currA ?? 0).toFixed(1)}A
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 py-1">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">Rüzgar / Hız</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                {(sample?.wind ?? 0).toFixed(1)} / {(sample?.spd ?? 0).toFixed(1)} m/s
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 py-1">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">GPS</span>
              <span
                className={`font-mono tabular-nums font-semibold whitespace-nowrap ${
                  (sample?.gps ?? 3) < 3
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {(sample?.gps ?? 3) < 3 ? '✖ NO FIX' : '● 3D FIX'} · {sample?.sats ?? 12}s
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 py-1">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">EKF Sapma</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                {(sample?.drift ?? 0).toFixed(2)}m · var {(sample?.ekfVar ?? 0).toFixed(2)}
              </span>
            </div>
          </div>

          {/* 4-Motor Normalized Output Bars */}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
              <span>Motor İtki (M1–M4)</span>
              <span className="font-mono tabular-nums whitespace-nowrap">
                Doyum {(sample?.sat ?? 0).toFixed(1)}%
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {motors.map((u, idx) => {
                const pct = Math.max(0, Math.min(100, u * 100));
                const high = pct >= 90;
                return (
                  <div key={idx} className="space-y-0.5">
                    <div className="h-10 rounded bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-end overflow-hidden p-0.5">
                      <div
                        className={`w-full rounded-xs transition-transform duration-100 ${
                          high ? 'bg-rose-500' : 'bg-cyan-500'
                        }`}
                        style={{ height: `${pct}%` }}
                      />
                    </div>
                    <div className="text-center font-mono tabular-nums text-[10px] text-slate-500 dark:text-slate-400">
                      M{idx + 1} {pct.toFixed(0)}%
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

const TrajectoryMap: React.FC<TrajectoryMapProps> = ({ baseline, converged, activeSample }) => {
  const bounds = useMemo(() => computeTrajectoryBounds(baseline, converged), [baseline, converged]);
  const width = 320;
  const height = 220;
  const pad = 22;

  const project = useCallback(
    (e: number, n: number) => {
      const x = pad + ((e - bounds.minE) / Math.max(1e-6, bounds.maxE - bounds.minE)) * (width - pad * 2);
      const y = height - pad - ((n - bounds.minN) / Math.max(1e-6, bounds.maxN - bounds.minN)) * (height - pad * 2);
      return { x, y };
    },
    [bounds]
  );

  const baselineLine = useMemo(
    () => baseline.map((s) => {
      const p = project(s.e, s.n);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    }).join(' '),
    [baseline, project]
  );

  const convergedLine = useMemo(
    () => converged.map((s) => {
      const p = project(s.e, s.n);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    }).join(' '),
    [converged, project]
  );

  const origin = converged[0] ? project(converged[0].e, converged[0].n) : project(0, 0);
  const targetSample = baseline[0] ?? converged[0];
  const target = targetSample ? project(targetSample.te, targetSample.tn) : project(0, 30);
  const live = activeSample ? project(activeSample.e, activeSample.n) : origin;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <span className="font-medium text-slate-800 dark:text-slate-200 truncate">2B NED Yörünge</span>
        <span className="font-mono tabular-nums text-[11px] whitespace-nowrap shrink-0">
          <span className="text-rose-500">--- Taban</span>
          <span className="mx-1.5">·</span>
          <span className="text-cyan-600 dark:text-cyan-400">━ Final</span>
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Kuzey-Doğu uçuş yörüngesi karşılaştırması"
        className="w-full h-[220px] rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 cursor-crosshair"
      >
        {/* Subtle coordinate grid */}
        {[0.25, 0.5, 0.75].map((f) => (
          <g key={f}>
            <line
              x1={pad + f * (width - pad * 2)}
              y1={pad}
              x2={pad + f * (width - pad * 2)}
              y2={height - pad}
              stroke="currentColor"
              className="text-slate-200 dark:text-slate-800"
              strokeWidth="1"
            />
            <line
              x1={pad}
              y1={pad + f * (height - pad * 2)}
              x2={width - pad}
              y2={pad + f * (height - pad * 2)}
              stroke="currentColor"
              className="text-slate-200 dark:text-slate-800"
              strokeWidth="1"
            />
          </g>
        ))}

        {/* Baseline track (dashed) */}
        {baselineLine && (
          <polyline
            fill="none"
            stroke="#F43F5E"
            strokeWidth="1.75"
            strokeDasharray="4 4"
            strokeOpacity="0.8"
            points={baselineLine}
          />
        )}

        {/* Converged track (solid cyan) */}
        {convergedLine && (
          <polyline
            fill="none"
            stroke="#06B6D4"
            strokeWidth="2.2"
            points={convergedLine}
          />
        )}

        {/* Home marker */}
        <circle cx={origin.x} cy={origin.y} r="4" fill="#64748B" />
        <text x={origin.x + 6} y={origin.y + 3} fontSize="9" fontFamily="monospace" fill="#64748B">
          HOME
        </text>

        {/* Target Waypoint reticle */}
        <g transform={`translate(${target.x} ${target.y})`}>
          <circle cx="0" cy="0" r="6" fill="none" stroke="#F59E0B" strokeWidth="1.4" />
          <line x1="-9" y1="0" x2="9" y2="0" stroke="#F59E0B" strokeWidth="1" />
          <line x1="0" y1="-9" x2="0" y2="9" stroke="#F59E0B" strokeWidth="1" />
        </g>

        {/* Live vehicle marker */}
        <circle cx={live.x} cy={live.y} r="5" fill="#06B6D4" stroke="#FFFFFF" strokeWidth="1.5" />

        {/* Axis labels */}
        <text x="10" y="14" fontSize="9" fontFamily="monospace" fill="#64748B">
          N (m) [{bounds.minN.toFixed(0)}..{bounds.maxN.toFixed(0)}]
        </text>
        <text x={width - 115} y={height - 6} fontSize="9" fontFamily="monospace" fill="#64748B">
          E (m) [{bounds.minE.toFixed(0)}..{bounds.maxE.toFixed(0)}]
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
}

const DualCurveChart: React.FC<DualCurveChartProps> = ({
  title,
  unit,
  baseline,
  converged,
  thresholdY,
  thresholdLabel,
  cursorT,
  summaryText,
}) => {
  const width = 340;
  const height = 132;
  const pad = 16;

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
    const padY = Math.max(0.5, (maxY - minY) * 0.14);
    return { xMin: minX, xMax: Math.max(minX + 1, maxX), yMin: minY - padY, yMax: maxY + padY };
  }, [baseline, converged, thresholdY]);

  const basePoly = useMemo(
    () => buildSvgPolyline(baseline, xMin, xMax, yMin, yMax, width, height, pad),
    [baseline, xMin, xMax, yMin, yMax]
  );
  const convPoly = useMemo(
    () => buildSvgPolyline(converged, xMin, xMax, yMin, yMax, width, height, pad),
    [converged, xMin, xMax, yMin, yMax]
  );

  const threshPy =
    thresholdY !== undefined
      ? height - pad - ((thresholdY - yMin) / Math.max(1e-6, yMax - yMin)) * (height - pad * 2)
      : null;
  const cursorPx =
    cursorT !== undefined
      ? pad + ((cursorT - xMin) / Math.max(1e-6, xMax - xMin)) * (width - pad * 2)
      : null;

  return (
    <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">{title}</h4>
        <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
          {summaryText}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={title}
        className="w-full h-[132px] rounded bg-slate-50 dark:bg-slate-950/90 border border-slate-100 dark:border-slate-800/80"
      >
        {/* Horizontal axis lines */}
        <line x1={pad} y1={pad} x2={width - pad} y2={pad} stroke="currentColor" className="text-slate-200 dark:text-slate-800" />
        <line x1={pad} y1={height - pad} x2={width - pad} y2={height - pad} stroke="currentColor" className="text-slate-200 dark:text-slate-800" />

        {threshPy !== null && (
          <g>
            <line
              x1={pad}
              y1={threshPy}
              x2={width - pad}
              y2={threshPy}
              stroke="#F59E0B"
              strokeDasharray="3 3"
              strokeWidth="1.2"
            />
            {thresholdLabel && (
              <text x={width - pad - 72} y={Math.max(12, threshPy - 4)} fontSize="8.5" fontFamily="monospace" fill="#D97706">
                {thresholdLabel}
              </text>
            )}
          </g>
        )}

        {basePoly && (
          <polyline fill="none" stroke="#F43F5E" strokeWidth="1.5" strokeDasharray="4 3" strokeOpacity="0.75" points={basePoly} />
        )}
        {convPoly && <polyline fill="none" stroke="#06B6D4" strokeWidth="2" points={convPoly} />}

        {cursorPx !== null && (
          <line x1={cursorPx} y1={pad} x2={cursorPx} y2={height - pad} stroke="#94A3B8" strokeWidth="1" strokeDasharray="2 2" />
        )}

        <text x="6" y="12" fontSize="8.5" fontFamily="monospace" fill="#64748B">
          {yMax.toFixed(1)}{unit}
        </text>
        <text x="6" y={height - 4} fontSize="8.5" fontFamily="monospace" fill="#64748B">
          {yMin.toFixed(1)}{unit}
        </text>
      </svg>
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
        setErrorMsg(err instanceof Error ? err.message : 'Kapalı döngü doğrulama başarısız oldu.');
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
      setErrorMsg(err instanceof Error ? err.message : 'Tekil SITL simülasyonu çalıştırılamadı.');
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
          setErrorMsg(err instanceof Error ? err.message : 'AeroVerify sunucu bağlantısı kurulamadı.');
        }
      }
    };
    void bootstrap();
    void runClosedLoop('wind_energy_crisis', DEFAULT_FAULT_OVERRIDES.wind_energy_crisis);
    return () => {
      active = false;
    };
  }, [apiBase, runClosedLoop]);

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
      setInspectResult({ valid: false, error: err instanceof Error ? err.message : 'Hata' });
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
      setTlogError(err instanceof Error ? err.message : '.tlog dosyası oluşturulamadı.');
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
      setTlogError('Dosya boyutu 2 MB güvenlik sınırını aşıyor.');
      return;
    }
    setTlogBusy(true);
    setTlogError(null);
    try {
      const buf = await file.arrayBuffer();
      await analyzeTlogBase64(arrayBufferToBase64(buf));
    } catch (err) {
      setTlogError(err instanceof Error ? err.message : '.tlog dosyası çözümlenemedi.');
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
      setTlogError(err instanceof Error ? err.message : '.tlog doğrulaması başarısız oldu.');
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
      setMavCmdError(err instanceof Error ? err.message : 'MAVLink komutu gönderilemedi.');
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
      setUdpError(err instanceof Error ? err.message : 'Loopback UDP yayını başarısız oldu.');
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
          { error: err instanceof Error ? err.message : 'Geçersiz JSON argümanı veya sunucu hatası.' },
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
      setBriefError(err instanceof Error ? err.message : 'Mühendislik özeti oluşturulamadı.');
    } finally {
      setBriefLoading(false);
    }
  };

  const selectedDescriptor = scenarios.find((s) => s.id === selectedScenarioId);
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
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#F8FAFC] dark:bg-[#0B0E17] text-slate-900 dark:text-slate-100">
      {/* Top Telemetry Ribbon */}
      <div className="px-4 sm:px-6 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1420] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs min-w-0">
          <span className="font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
            AeroVerify
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
          {status && !status.ok ? (
            <span
              role="alert"
              title={(status.hints ?? []).join('\n')}
              className="font-mono text-rose-600 dark:text-rose-400 whitespace-normal"
            >
              Kurulum eksik: {status.hints?.[0] ?? 'C++20 çekirdeği veya Python ajanı hazır değil.'}
            </span>
          ) : (
            <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
              {status?.ok
                ? `C++20 400Hz · Py${status.stack.pythonAgent.interpreter?.match(/\((\d+\.\d+)/)?.[1] ?? '3'} · MCP ${status.stack.mcpControlPlane.toolsCount}`
                : 'Çekirdek kontrol ediliyor…'}
            </span>
          )}
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
          <span
            data-testid="aeroverify-active-airframe-badge"
            className="font-mono text-cyan-700 dark:text-cyan-400 font-semibold whitespace-nowrap"
          >
            {(AIRFRAME_CATALOG.find((a) => a.id === selectedAirframe) ?? AIRFRAME_CATALOG[0]).shortLabel}
          </span>
          {report && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className={`font-mono tabular-nums font-semibold whitespace-nowrap ${finalV.toneClass}`}>
                {finalV.glyph} {report.finalScore}/100
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                {report.totalIterations} iter · CRC %{report.mavlinkAudit.integrityPct.toFixed(0)}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onExportProject && (
            <button
              type="button"
              data-testid="aeroverify-export-btn"
              onClick={onExportProject}
              disabled={exportingProject}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-cyan-300 dark:border-cyan-800 bg-cyan-50/70 dark:bg-cyan-950/40 text-cyan-800 dark:text-cyan-300 hover:bg-cyan-100/70 dark:hover:bg-cyan-950/70 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{exportingProject ? 'Hazırlanıyor…' : 'Projeyi İndir (ZIP / Klasör)'}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="aeroverify-run-btn"
            onClick={() => void runClosedLoop(selectedScenarioId, overrides)}
            disabled={running}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Activity className="w-3.5 h-3.5" />
            <span>{running ? 'Doğrulanıyor…' : 'Kapalı Döngü Doğrula'}</span>
          </button>
        </div>
      </div>

      {/* Asymmetric Split Console */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {/* Left Control & Fault Injection Column */}
        <aside className="w-full lg:w-[320px] xl:w-[340px] shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1420] overflow-y-auto trim-scroll p-4 space-y-5">
          {/* Airframe / Vehicle Profile Selector */}
          <section data-testid="aeroverify-airframe-selector" className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                <Plane className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                <span>Hava Aracı Gövdesi</span>
              </h2>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                MAV_TYPE #{(AIRFRAME_CATALOG.find((a) => a.id === selectedAirframe) ?? AIRFRAME_CATALOG[0]).mavType}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {AIRFRAME_CATALOG.map((af) => {
                const active = selectedAirframe === af.id;
                return (
                  <button
                    key={af.id}
                    type="button"
                    data-testid={`aeroverify-af-${af.id}`}
                    onClick={() => handleSelectAirframe(af.id)}
                    className={`text-left px-2.5 py-2 rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'border-cyan-500/80 bg-cyan-50/70 dark:bg-cyan-950/30 text-slate-900 dark:text-slate-100'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="text-[11px] font-semibold leading-tight truncate">{af.shortLabel}</div>
                    <div className="mt-0.5 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {af.massKg.toFixed(2)}kg · {af.rotorCount}R{af.wingLiftCapable ? ' · Kanat' : ''}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Scenario Selector */}
          <section className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Doğrulama Senaryosu
              </h2>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {scenarios.length} preset
              </span>
            </div>

            <div className="space-y-1.5">
              {(scenarios.length > 0
                ? scenarios
                : [
                    { id: 'wind_energy_crisis', name: 'Şiddetli Karşı Rüzgar & Batarya Voltaj Düşümü', category: 'WIND_ENERGY', difficulty: 'Kritik', summary: '', faultSummary: '', passCriteria: [] },
                    { id: 'pid_oscillation_step', name: 'Agresif PID Salınım & Step Yanıtı Testi', category: 'PID', difficulty: 'Kritik', summary: '', faultSummary: '', passCriteria: [] },
                    { id: 'gps_denied_urban', name: 'Kentsel Kanyon GPS Kesintisi & EKF Sapması', category: 'GPS_EKF', difficulty: 'Kritik', summary: '', faultSummary: '', passCriteria: [] },
                    { id: 'actuator_sensor_fault', name: 'Motor Güç Kaybı, Barometre Kayması & Pusula Paraziti', category: 'ACTUATOR_SENSOR', difficulty: 'Kritik', summary: '', faultSummary: '', passCriteria: [] },
                    { id: 'mission_geofence_rtl', name: 'Çoklu Waypoint Görev, Yasak Bölge (NFZ) & Geofence Doğrulama', category: 'MISSION_GEOFENCE', difficulty: 'Kritik', summary: '', faultSummary: '', passCriteria: [] },
                    { id: 'nominal_hover', name: 'Nominal Uçuş & Referans Doğrulama', category: 'NOMINAL', difficulty: 'Düşük', summary: '', faultSummary: '', passCriteria: [] },
                  ]
              ).map((sc) => {
                const active = selectedScenarioId === sc.id;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => handleSelectScenario(sc.id)}
                    className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'border-cyan-500/80 bg-cyan-50/70 dark:bg-cyan-950/30 text-slate-900 dark:text-slate-100'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="text-xs font-semibold leading-snug">{sc.name}</div>
                    <div className="mt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {sc.category} · {sc.difficulty}
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedDescriptor && (
              <div className="pt-2 text-xs text-slate-600 dark:text-slate-400 space-y-1.5 border-t border-slate-100 dark:border-slate-800/80">
                <p className="leading-relaxed">{selectedDescriptor.summary}</p>
                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  Arıza: {selectedDescriptor.faultSummary}
                </div>
              </div>
            )}
          </section>

          {/* Fault & Physics Injection Sliders */}
          <section className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                <span>Arıza & Fizik Enjeksiyonu</span>
              </h2>
              <button
                type="button"
                onClick={() =>
                  setOverrides(
                    DEFAULT_FAULT_OVERRIDES[selectedScenarioId] ?? DEFAULT_FAULT_OVERRIDES.wind_energy_crisis
                  )
                }
                className="text-[11px] text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Sıfırla</span>
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <label className="block space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-400">Karşı Rüzgar (Kuzey)</span>
                  <span className="font-mono tabular-nums font-medium">{overrides.windNorthMps.toFixed(1)} m/s</span>
                </div>
                <input
                  type="range"
                  min={-16}
                  max={6}
                  step={0.5}
                  value={overrides.windNorthMps}
                  onChange={(e) => setOverrides((o) => ({ ...o, windNorthMps: Number(e.target.value) }))}
                  className="w-full accent-cyan-600"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-400">Ani Rüzgar Hamlesi (Gust)</span>
                  <span className="font-mono tabular-nums font-medium">{overrides.gustNorthMps.toFixed(1)} m/s</span>
                </div>
                <input
                  type="range"
                  min={-10}
                  max={0}
                  step={0.5}
                  value={overrides.gustNorthMps}
                  onChange={(e) => setOverrides((o) => ({ ...o, gustNorthMps: Number(e.target.value) }))}
                  className="w-full accent-cyan-600"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-400">Başlangıç Batarya SoC</span>
                  <span className="font-mono tabular-nums font-medium">%{overrides.initialSocPct}</span>
                </div>
                <input
                  type="range"
                  min={30}
                  max={98}
                  step={2}
                  value={overrides.initialSocPct}
                  onChange={(e) => setOverrides((o) => ({ ...o, initialSocPct: Number(e.target.value) }))}
                  className="w-full accent-cyan-600"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-400">GPS Kesinti Süresi</span>
                  <span className="font-mono tabular-nums font-medium">{overrides.gpsDropoutDurationS} s</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={18}
                  step={1}
                  value={overrides.gpsDropoutDurationS}
                  onChange={(e) => setOverrides((o) => ({ ...o, gpsDropoutDurationS: Number(e.target.value) }))}
                  className="w-full accent-cyan-600"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-400">Roll Step Komutu</span>
                  <span className="font-mono tabular-nums font-medium">{overrides.stepRollDeg}°</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={25}
                  step={1}
                  value={overrides.stepRollDeg}
                  onChange={(e) => setOverrides((o) => ({ ...o, stepRollDeg: Number(e.target.value) }))}
                  className="w-full accent-cyan-600"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-400">Maks. Kapalı Döngü İterasyon</span>
                  <span className="font-mono tabular-nums font-medium">{overrides.maxIterations}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={6}
                  step={1}
                  value={overrides.maxIterations}
                  onChange={(e) => setOverrides((o) => ({ ...o, maxIterations: Number(e.target.value) }))}
                  className="w-full accent-cyan-600"
                />
              </label>

              {/* Deep Hardware & Sensor Fault Sliders */}
              <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800/80 space-y-2.5">
                <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  Donanım & Sensör Arızaları
                </div>

                <label className="block space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-600 dark:text-slate-400">Motor M2 Verimi</span>
                    <span className="font-mono tabular-nums font-medium">%{overrides.motorEfficiencyPct ?? 100}</span>
                  </div>
                  <input
                    type="range"
                    min={60}
                    max={100}
                    step={2}
                    value={overrides.motorEfficiencyPct ?? 100}
                    onChange={(e) => setOverrides((o) => ({ ...o, motorEfficiencyPct: Number(e.target.value) }))}
                    className="w-full accent-cyan-600"
                  />
                </label>

                <label className="block space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-600 dark:text-slate-400">Barometre Kayması</span>
                    <span className="font-mono tabular-nums font-medium">{(overrides.baroDriftMps ?? 0).toFixed(2)} m/s</span>
                  </div>
                  <input
                    type="range"
                    min={-0.6}
                    max={0.6}
                    step={0.02}
                    value={overrides.baroDriftMps ?? 0}
                    onChange={(e) => setOverrides((o) => ({ ...o, baroDriftMps: Number(e.target.value) }))}
                    className="w-full accent-cyan-600"
                  />
                </label>

                <label className="block space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-600 dark:text-slate-400">Pusula Sapması (EMI)</span>
                    <span className="font-mono tabular-nums font-medium">{overrides.compassBiasDeg ?? 0}°</span>
                  </div>
                  <input
                    type="range"
                    min={-45}
                    max={45}
                    step={1}
                    value={overrides.compassBiasDeg ?? 0}
                    onChange={(e) => setOverrides((o) => ({ ...o, compassBiasDeg: Number(e.target.value) }))}
                    className="w-full accent-cyan-600"
                  />
                </label>

                <label className="block space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-600 dark:text-slate-400">Rüzgar Kesmesi (Shear)</span>
                    <span className="font-mono tabular-nums font-medium">{(overrides.windShearMpsPer10m ?? 0).toFixed(1)} m/s</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={4}
                    step={0.2}
                    value={overrides.windShearMpsPer10m ?? 0}
                    onChange={(e) => setOverrides((o) => ({ ...o, windShearMpsPer10m: Number(e.target.value) }))}
                    className="w-full accent-cyan-600"
                  />
                </label>
              </div>
            </div>

            <div className="pt-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => void runClosedLoop(selectedScenarioId, overrides)}
                disabled={running}
                className="w-full px-4 py-2 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-60 transition-colors cursor-pointer"
              >
                {running ? 'Kapalı Döngü Çalışıyor…' : 'Kapalı Döngü Doğrulamayı Başlat'}
              </button>
              <button
                type="button"
                onClick={() => void runSingleBaseline()}
                disabled={running}
                className="w-full px-4 py-2 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
              >
                Tekil Ham SITL Koşusu (Revizyonsuz)
              </button>
            </div>
          </section>
        </aside>

        {/* Main Viewport & Telemetry Stage */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {/* Segmented Console Navigation */}
          <div className="px-4 sm:px-5 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0D111B] flex items-center justify-between gap-2 shrink-0 overflow-x-auto">
            <div role="tablist" aria-label="AeroVerify görünümleri" className="inline-flex flex-nowrap items-center gap-0.5 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-900 shrink-0">
              {(
                [
                  { id: 'telemetry', label: 'Telemetri', icon: Activity },
                  { id: 'replay3d', label: '3B Oynatıcı', icon: Box },
                  { id: 'mission', label: 'Görev & NFZ', icon: Compass },
                  { id: 'agent', label: 'Ajan & Araçlar', icon: Bot },
                  { id: 'mavlink', label: 'MAVLink v2', icon: Radio },
                  { id: 'mcp', label: 'MCP Konsol', icon: Terminal },
                  { id: 'params', label: '.param / PX4', icon: Wrench },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {onAskInChat && report && (
              <button
                type="button"
                onClick={() =>
                  onAskInChat(
                    `AeroVerify kapalı döngü doğrulama raporumu analiz et: Senaryo ${report.scenarioName}, Başlangıç ${report.initialVerdict} (${report.initialScore}/100) -> Sonuç ${report.finalVerdict} (${report.finalScore}/100), ${report.totalIterations} iterasyon. Parametre değişiklikleri: ${JSON.stringify(report.overallParamDiffs)}.`
                  )
                }
                className="text-[11px] font-medium text-cyan-700 dark:text-cyan-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sohbete Aktar →
              </button>
            )}
          </div>

          {errorMsg && (
            <div role="alert" className="mx-4 sm:mx-6 mt-3 px-4 py-2.5 rounded-lg border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {/* Tab Content Area */}
          <div className="flex-1 overflow-y-auto trim-scroll p-4 sm:p-6 space-y-6">
            {activeTab === 'telemetry' && (
              <>
                {/* 4-Column Quantitative KPI Strip (Before -> After) */}
                {report && (
                  <section className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                    <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Güvenlik Zarfı Sonucu</div>
                      <div className="mt-1 flex items-baseline gap-2">
                        <span className={`font-mono tabular-nums text-xl font-bold ${finalV.toneClass}`}>
                          {report.finalScore}
                        </span>
                        <span className="text-xs font-mono text-slate-400">/ 100</span>
                      </div>
                      <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        <span className={initialV.toneClass}>{report.initialVerdict} {report.initialScore}</span>
                        {' → '}
                        <span className={finalV.toneClass}>{report.finalVerdict} {report.finalScore}</span>
                      </div>
                    </div>

                    <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Min Batarya Voltajı</div>
                      <div className="mt-1 flex items-baseline gap-1.5">
                        <span className="font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-slate-100">
                          {report.bestRun.metrics.minBatteryV.toFixed(2)}
                        </span>
                        <span className="text-xs font-mono text-slate-400">V</span>
                      </div>
                      <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        Taban {report.baselineMetrics.minBatteryV.toFixed(2)}V
                        {battDelta && !battDelta.neutral && (
                          <span className={battDelta.improved ? ' text-emerald-600 dark:text-emerald-400 ml-1.5' : ' text-rose-600 dark:text-rose-400 ml-1.5'}>
                            ({battDelta.text})
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Roll Aşımı / Motor Doyumu</div>
                      <div className="mt-1 flex items-baseline gap-1.5">
                        <span className="font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-slate-100">
                          {report.bestRun.metrics.rollOvershootPct > 0
                            ? `${report.bestRun.metrics.rollOvershootPct.toFixed(1)}%`
                            : `${report.bestRun.metrics.maxMotorSaturationPct.toFixed(1)}%`}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {report.baselineMetrics.rollOvershootPct > 0 && overshootDelta
                          ? `Taban %${report.baselineMetrics.rollOvershootPct.toFixed(1)} (${overshootDelta.text})`
                          : `Taban doyum %${report.baselineMetrics.maxMotorSaturationPct.toFixed(1)}`}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Max EKF Yatay Sapma</div>
                      <div className="mt-1 flex items-baseline gap-1.5">
                        <span className="font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-slate-100">
                          {report.bestRun.metrics.maxEkfDriftM.toFixed(2)}
                        </span>
                        <span className="text-xs font-mono text-slate-400">m</span>
                      </div>
                      <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        Taban {report.baselineMetrics.maxEkfDriftM.toFixed(2)}m
                        {driftDelta && !driftDelta.neutral && (
                          <span className={driftDelta.improved ? ' text-emerald-600 dark:text-emerald-400 ml-1.5' : ' text-rose-600 dark:text-rose-400 ml-1.5'}>
                            ({driftDelta.text})
                          </span>
                        )}
                      </div>
                    </div>
                  </section>
                )}

                {/* Hero Visualization Split: Attitude HUD + 2D NED Trajectory */}
                <section className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70">
                    <AttitudeHud sample={activeSample} />
                  </div>
                  <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70">
                    <TrajectoryMap
                      baseline={baselineTelemetry}
                      converged={telemetry}
                      activeSample={activeSample}
                    />
                  </div>
                </section>

                {/* Synchronized Playback Scrubber */}
                {telemetry.length > 1 && (
                  <section className="px-4 py-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (playIdx >= telemetry.length - 1) setPlayIdx(0);
                        setIsPlaying((p) => !p);
                      }}
                      aria-label={isPlaying ? 'Oynatmayı duraklat' : 'Uçuş telemetrisini oynat'}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      <span>{isPlaying ? 'Duraklat' : 'Uçuşu Oynat'}</span>
                    </button>
                    <input
                      type="range"
                      aria-label="Telemetri zaman çubuğu"
                      min={0}
                      max={telemetry.length - 1}
                      value={Math.min(playIdx, telemetry.length - 1)}
                      onChange={(e) => {
                        setIsPlaying(false);
                        setPlayIdx(Number(e.target.value));
                      }}
                      className="flex-1 accent-cyan-600"
                    />
                    <span className="font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300 w-24 text-right shrink-0">
                      t = {(activeSample?.t ?? 0).toFixed(1)} / {telemetry[telemetry.length - 1].t.toFixed(1)}s
                    </span>
                  </section>
                )}

                {/* 3 Synchronized Multi-Physics Time-Series Charts */}
                {report && (
                  <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <DualCurveChart
                      title="Roll Tutum Yanıtı"
                      unit="°"
                      baseline={baselineTelemetry.map((s) => ({ x: s.t, y: s.roll }))}
                      converged={telemetry.map((s) => ({ x: s.t, y: s.roll }))}
                      cursorT={activeSample?.t}
                      summaryText={`Aşım %${report.bestRun.metrics.rollOvershootPct.toFixed(1)}`}
                    />
                    <DualCurveChart
                      title="Batarya Voltajı (LiPo)"
                      unit="V"
                      baseline={baselineTelemetry.map((s) => ({ x: s.t, y: s.battV }))}
                      converged={telemetry.map((s) => ({ x: s.t, y: s.battV }))}
                      thresholdY={12.8}
                      thresholdLabel="12.8V Taban"
                      cursorT={activeSample?.t}
                      summaryText={`Min ${report.bestRun.metrics.minBatteryV.toFixed(2)}V`}
                    />
                    <DualCurveChart
                      title="EKF Yatay Sapma"
                      unit="m"
                      baseline={baselineTelemetry.map((s) => ({ x: s.t, y: s.drift }))}
                      converged={telemetry.map((s) => ({ x: s.t, y: s.drift }))}
                      thresholdY={3.8}
                      thresholdLabel="3.8m Koridor"
                      cursorT={activeSample?.t}
                      summaryText={`Max ${report.bestRun.metrics.maxEkfDriftM.toFixed(2)}m`}
                    />
                  </section>
                )}

                {/* Closed-Loop Agent Iteration Timeline + Gemini Debrief */}
                {report && (
                  <section className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          Kapalı Döngü Ajan Karar & Revizyon Zaman Çizelgesi
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Her iterasyonda C++20 SITL çalıştırıldı, MAVLink CRC denetlendi ve fiziksel kök nedene göre parametreler revize edildi.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleGenerateBrief()}
                        disabled={briefLoading}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                        <span>{briefLoading ? 'Özet Hazırlanıyor…' : 'Uçuşa Elverişlilik Özeti Üret'}</span>
                      </button>
                    </div>

                    {briefError && (
                      <div role="alert" className="px-3.5 py-2.5 rounded-lg border border-amber-300 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-800 dark:text-amber-300">
                        {briefError}
                      </div>
                    )}

                    {briefText && (
                      <div className="p-4 rounded-lg border border-cyan-200 dark:border-cyan-900/70 bg-cyan-50/40 dark:bg-cyan-950/20 space-y-1.5">
                        <div className="text-xs font-semibold text-cyan-900 dark:text-cyan-200">
                          Baş Mühendis Uçuşa Elverişlilik Değerlendirmesi
                        </div>
                        <div className="text-xs leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                          {briefText}
                        </div>
                      </div>
                    )}

                    <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70">
                      {report.iterations.map((it) => {
                        const v = verdictGlyph(it.verdict);
                        return (
                          <div key={it.iteration} className="p-4 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex items-center gap-2.5">
                                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                  İterasyon {it.iteration}
                                </span>
                                <span className={`font-mono font-semibold ${v.toneClass}`}>
                                  {v.glyph} {it.score}/100
                                </span>
                                <span className="text-slate-400">·</span>
                                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                  C++20 {it.metrics.computeTimeMs.toFixed(1)} ms
                                </span>
                                <span className="text-slate-400">·</span>
                                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                  CRC %{it.mavlinkAudit.integrityPct.toFixed(0)} ({it.mavlinkAudit.crcVerifiedCount} paket)
                                </span>
                              </div>
                              <div className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                                MinV {it.metrics.minBatteryV.toFixed(2)}V · Doyum %{it.metrics.maxMotorSaturationPct.toFixed(0)} · Drift {it.metrics.maxEkfDriftM.toFixed(2)}m
                              </div>
                            </div>

                            <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                              {it.hypothesis}
                            </p>

                            {it.paramDiffs.length > 0 && (
                              <div className="pt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
                                {it.paramDiffs.map((d) => (
                                  <span key={d.param}>
                                    <span className="text-slate-500">{d.param}:</span>{' '}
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
                <SitlFidelityPanel apiBase={apiBase} />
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
                  <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          Gerçek .tlog İkili Uçuş Kaydı & Teşhis
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Mission Planner / QGC uyumlu 8-bayt zaman damgalı .tlog indirin veya gerçek uçuş kaydı yükleyip SITL&apos;de canlandırın.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid="aeroverify-tlog-export-btn"
                        onClick={() => void handleExportTlog()}
                        disabled={!report || tlogBusy}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>.tlog İndir</span>
                      </button>

                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        <span>.tlog Yükle</span>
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
                        className="px-3 py-1.5 rounded-md text-xs font-medium border border-cyan-300 dark:border-cyan-800 bg-cyan-50/70 dark:bg-cyan-950/30 text-cyan-800 dark:text-cyan-300 hover:bg-cyan-100/70 dark:hover:bg-cyan-950/60 disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        {tlogBusy ? 'Analiz Ediliyor…' : 'Aktif Uçuşu .tlog Teşhis Et'}
                      </button>
                    </div>

                    {tlogError && (
                      <div role="alert" className="px-3 py-2 rounded-md border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
                        {tlogError}
                      </div>
                    )}

                    {tlogReport && (
                      <div data-testid="aeroverify-tlog-report" className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {tlogReport.totalFrames} çerçeve · {(tlogReport.totalBytes / 1024).toFixed(1)} KB · {tlogReport.durationS}s
                          </span>
                          <span className={tlogReport.crcCorruptedFrames === 0 ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                            CRC %{tlogReport.crcIntegrityPct.toFixed(1)}
                          </span>
                        </div>
                        <div className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-400">
                          MinV: {tlogReport.telemetrySummary.minBatteryV !== null ? `${tlogReport.telemetrySummary.minBatteryV.toFixed(2)}V` : '—'}
                          {' · '}MaxRoll: {tlogReport.telemetrySummary.maxRollDeg.toFixed(1)}°
                          {' · '}GPS Kesinti: {tlogReport.telemetrySummary.gpsOutageFrames}
                          {' · '}EKF Var: {tlogReport.telemetrySummary.maxEkfPosVar.toFixed(2)}
                        </div>
                        <ul className="space-y-1 text-[11px] text-slate-700 dark:text-slate-300">
                          {tlogReport.detectedAnomalies.map((an, idx) => (
                            <li key={idx}>• {an}</li>
                          ))}
                        </ul>
                        <div className="pt-1 flex items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800">
                          <span className="font-mono text-[11px] text-slate-500">
                            Önerilen SITL: <strong className="text-cyan-700 dark:text-cyan-400">{tlogReport.recommendedScenarioId}</strong>
                          </span>
                          <button
                            type="button"
                            data-testid="aeroverify-tlog-replay-btn"
                            onClick={handleReplayTlogInSitl}
                            className="px-2.5 py-1 rounded text-[11px] font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 cursor-pointer"
                          >
                            SITL&apos;de Yeniden Canlandır →
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Card 2: Bidirectional MAVLink v2 Command + Safe Loopback UDP Bridge */}
                  <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 space-y-3">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Çift Yönlü MAVLink v2 Komut & Loopback UDP Köprüsü
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        GCS → Araç (PARAM_SET / COMMAND_LONG / MISSION_ITEM_INT) gerçek 0xFD paket gönderimi ve yerel <code className="font-mono">127.0.0.1</code> UDP yayını.
                      </p>
                    </div>

                    <div className="space-y-2 text-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <select
                          aria-label="MAVLink komut türü"
                          value={mavCmdAction}
                          onChange={(e) => setMavCmdAction(e.target.value as 'PARAM_SET' | 'COMMAND_LONG' | 'MISSION_ITEM_INT')}
                          className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs"
                        >
                          <option value="PARAM_SET">PARAM_SET (#23)</option>
                          <option value="COMMAND_LONG">COMMAND_LONG (#76)</option>
                          <option value="MISSION_ITEM_INT">MISSION_ITEM_INT (#73)</option>
                        </select>

                        {mavCmdAction === 'PARAM_SET' && (
                          <input
                            type="text"
                            aria-label="Parametre adı"
                            value={mavParamId}
                            onChange={(e) => setMavParamId(e.target.value)}
                            className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs"
                          />
                        )}

                        {mavCmdAction === 'COMMAND_LONG' && (
                          <div className="flex gap-1.5">
                            <select
                              aria-label="MAVLink uzun komut"
                              value={mavLongCmd}
                              onChange={(e) => setMavLongCmd(e.target.value)}
                              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs"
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
                              className="px-3 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-50 shrink-0 cursor-pointer"
                            >
                              Gönder
                            </button>
                          </div>
                        )}

                        {mavCmdAction === 'MISSION_ITEM_INT' && (
                          <div className="flex gap-1.5">
                            <input
                              type="number"
                              aria-label="Waypoint irtifa (m)"
                              value={mavWpAlt}
                              onChange={(e) => setMavWpAlt(e.target.value)}
                              placeholder="İrtifa (m)"
                              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs"
                            />
                            <button
                              type="button"
                              data-testid="aeroverify-mavcmd-send-btn"
                              disabled={mavCmdBusy}
                              onClick={() => void handleSendMavlinkCommand()}
                              className="px-3 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-50 shrink-0 cursor-pointer"
                            >
                              Yükle
                            </button>
                          </div>
                        )}
                      </div>

                      {mavCmdAction === 'PARAM_SET' && (
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            step="0.001"
                            aria-label="Parametre değeri"
                            value={mavParamVal}
                            onChange={(e) => setMavParamVal(e.target.value)}
                            className="flex-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs"
                          />
                          <button
                            type="button"
                            data-testid="aeroverify-mavcmd-send-btn"
                            disabled={mavCmdBusy}
                            onClick={() => void handleSendMavlinkCommand()}
                            className="px-4 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-50 shrink-0 cursor-pointer"
                          >
                            PARAM_SET Gönder
                          </button>
                        </div>
                      )}
                    </div>

                    {mavCmdError && (
                      <div role="alert" className="text-xs text-rose-600 dark:text-rose-400">{mavCmdError}</div>
                    )}

                    {mavCmdResult && (
                      <div data-testid="aeroverify-mavcmd-result" className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] space-y-1">
                        <div className="text-emerald-600 dark:text-emerald-400 font-semibold">
                          ● {mavCmdResult.statusText}
                        </div>
                        <div className="text-slate-600 dark:text-slate-400 truncate">
                          TX [{mavCmdResult.txFrame.msgName} #{mavCmdResult.txFrame.msgid} · CRC {mavCmdResult.txFrame.crcHex}]: {mavCmdResult.txFrame.hex}
                        </div>
                        <div className="text-slate-600 dark:text-slate-400 truncate">
                          RX [{mavCmdResult.rxFrame.msgName} #{mavCmdResult.rxFrame.msgid} · CRC {mavCmdResult.rxFrame.crcHex}]: {mavCmdResult.rxFrame.hex}
                        </div>
                      </div>
                    )}

                    {/* Loopback UDP Bridge */}
                    <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs">
                        <Wifi className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                        <span className="font-mono text-slate-600 dark:text-slate-400">udp://127.0.0.1:</span>
                        <input
                          type="number"
                          aria-label="Loopback UDP portu"
                          min={1024}
                          max={65535}
                          value={udpPort}
                          onChange={(e) => setUdpPort(e.target.value)}
                          className="w-20 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs"
                        />
                      </div>
                      <button
                        type="button"
                        data-testid="aeroverify-udp-btn"
                        disabled={udpBusy || !report}
                        onClick={() => void handleStreamUdpLoopback()}
                        className="px-3 py-1.5 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                      >
                        {udpBusy ? 'Gönderiliyor…' : 'UDP Yayın Testi (Loopback)'}
                      </button>
                    </div>

                    {udpError && (
                      <div role="alert" className="text-xs text-rose-600 dark:text-rose-400">{udpError}</div>
                    )}

                    {udpResult && (
                      <div data-testid="aeroverify-udp-result" className="px-2.5 py-2 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono tabular-nums text-[11px] flex flex-wrap items-center justify-between gap-2">
                        <span className={udpResult.loopbackVerified ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-cyan-700 dark:text-cyan-400'}>
                          {udpResult.loopbackVerified ? '● LOOPBACK DOĞRULANDI' : '● UDP GÖNDERİLDİ'} · {udpResult.packetsSent} paket ({udpResult.bytesSent} B)
                        </span>
                        <span className="text-slate-500">
                          {udpResult.host}:{udpResult.port} · {udpResult.durationMs}ms
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Independent Hex CRC Inspector */}
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Bağımsız MAVLink v2 İkili CRC-16/MCRF4XX Doğrulayıcı
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Aşağıdaki listeden bir pakete tıklayın veya 1 bayt bozarak X.25 CRC kontrolünün yakalayışını canlı test edin.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCorruptAndTestHex}
                        disabled={!inspectHex}
                        className="px-3 py-1.5 rounded-md text-xs font-medium border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100/70 dark:hover:bg-amber-950/60 disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        1 Bayt Boz & Test Et
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleInspectMavlink(inspectHex)}
                        disabled={!inspectHex}
                        className="px-3 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        MCP ile Doğrula
                      </button>
                    </div>
                  </div>

                  <input
                    type="text"
                    value={inspectHex}
                    onChange={(e) => setInspectHex(e.target.value)}
                    placeholder="FD..."
                    aria-label="MAVLink v2 hex çerçevesi"
                    className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-800 dark:text-slate-200"
                  />

                  {inspectResult && (
                    <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-xs space-y-1">
                      <div className={inspectResult.crcValid ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                        {inspectResult.crcValid ? '● CRC-16/X.25 GEÇERLİ' : '✖ CRC UYUŞMAZLIĞI / BOZUK ÇERÇEVE'}
                      </div>
                      <pre className="text-[11px] text-slate-600 dark:text-slate-400 overflow-x-auto">
                        {JSON.stringify(inspectResult, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>

                {/* Message Filter Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-200/60 dark:bg-slate-900">
                    {['ALL', 'HEARTBEAT', 'SYS_STATUS', 'ATTITUDE', 'GPS_RAW_INT', 'EKF_STATUS_REPORT', 'MISSION_ITEM_INT', 'MISSION_ACK', 'STATUSTEXT'].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMavFilter(m)}
                        className={`px-2.5 py-1 rounded text-[11px] font-mono transition-colors cursor-pointer ${
                          mavFilter === m
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {m === 'ALL' ? 'Tümü' : m}
                      </button>
                    ))}
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {filteredMavFrames.length} ikili çerçeve
                  </span>
                </div>

                {/* Wire Frame Table */}
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 px-3 font-medium">Seq</th>
                        <th className="py-2.5 px-3 font-medium">Mesaj</th>
                        <th className="py-2.5 px-3 font-medium">Zaman</th>
                        <th className="py-2.5 px-3 font-medium">CRC</th>
                        <th className="py-2.5 px-3 font-medium">Çözümlenmiş Alanlar</th>
                        <th className="py-2.5 px-3 font-medium">Hex (0xFD)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                      {filteredMavFrames.slice(0, 45).map((f: AeroMavlinkFrame, idx: number) => (
                        <tr
                          key={`${f.seq}-${f.timestampMs}-${idx}`}
                          onClick={() => void handleInspectMavlink(f.hex)}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                        >
                          <td className="py-2 px-3 text-slate-500">#{f.seq}</td>
                          <td className="py-2 px-3 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                            {f.msgName} ({f.msgid})
                          </td>
                          <td className="py-2 px-3 text-slate-500 whitespace-nowrap">{(f.timestampMs / 1000).toFixed(2)}s</td>
                          <td className={`py-2 px-3 whitespace-nowrap ${f.crcValid ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600'}`}>
                            {f.crcHex}
                          </td>
                          <td className="py-2 px-3 text-[11px] text-slate-600 dark:text-slate-400 max-w-[260px] truncate">
                            {JSON.stringify(f.fields)}
                          </td>
                          <td className="py-2 px-3 text-[11px] text-slate-500 max-w-[180px] truncate">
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
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Canlı MCP JSON-RPC 2.0 Araç Konsolu
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Protokol {status?.protocolVersion ?? '2024-11-05'} · Stdio ve HTTP üzerinden aynı araç kayıt defteri.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      MCP Aracı Seç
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
                      className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
                    >
                      {(status?.tools ?? []).map((t) => (
                        <option key={t.name} value={t.name}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      JSON Argümanları
                    </label>
                    <textarea
                      rows={5}
                      value={mcpArgsText}
                      onChange={(e) => setMcpArgsText(e.target.value)}
                      className="w-full p-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleRunMcpConsole()}
                    disabled={mcpRunning}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{mcpRunning ? 'Gönderiliyor…' : 'MCP tools/call Çalıştır'}</span>
                  </button>

                  {mcpResponseText && (
                    <pre className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-950 text-cyan-200 font-mono text-[11px] max-h-72 overflow-auto">
                      {mcpResponseText}
                    </pre>
                  )}
                </div>

                {/* Registered Tools & Live Audit Log */}
                <div className="space-y-4">
                  <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 space-y-2.5">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Kayıtlı MCP Araçları ({status?.tools.length ?? 19})
                    </h3>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                      {(status?.tools ?? []).map((t) => (
                        <div key={t.name} className="py-2">
                          <div className="font-mono font-semibold text-cyan-700 dark:text-cyan-400">{t.name}</div>
                          <div className="text-slate-600 dark:text-slate-400 mt-0.5">{t.description}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 space-y-2">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Canlı MCP Çağrı Denetim Günlüğü
                    </h3>
                    {auditLog.length === 0 ? (
                      <p className="text-xs text-slate-500">Henüz kayıtlı çağrı yok.</p>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums text-[11px]">
                        {auditLog.slice(0, 10).map((entry) => (
                          <div key={entry.id} className="py-1.5 flex items-center justify-between gap-2">
                            <span className="truncate text-slate-700 dark:text-slate-300">
                              {entry.ok ? '●' : '✖'} {entry.toolName ?? entry.method}
                            </span>
                            <span className="text-slate-500 shrink-0">{entry.durationMs} ms</span>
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
                  <div className="inline-flex items-center gap-1 p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900">
                    <button
                      type="button"
                      data-testid="aeroverify-3d-mode-single"
                      onClick={() => setReplay3dMode('single')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        replay3dMode === 'single'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <Box className="w-3.5 h-3.5" />
                      <span>Tek Araç 3B</span>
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
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" />
                      <span>Çoklu İHA Sürü 3B</span>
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
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <Mountain className="w-3.5 h-3.5" />
                      <span>3B Arazi & Engel</span>
                    </button>
                  </div>

                  {replay3dMode === 'swarm' && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {(
                        [
                          { id: 'crossing_corridor', label: 'Çapraz 3 İHA' },
                          { id: 'v_formation_nfz', label: 'V-Formasyon 4 İHA' },
                          { id: 'perimeter_swarm', label: 'Devriye 5 İHA' },
                        ] as const
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          disabled={swarm3dLoading}
                          onClick={() => void loadSwarm3dPreset(p.id)}
                          className={`px-2 py-1 rounded-md font-mono border transition-colors cursor-pointer disabled:opacity-50 ${
                            swarm3dPreset === p.id && swarm3dReport?.preset === p.id
                              ? 'border-cyan-500 bg-cyan-50 dark:bg-cyan-950/40 text-cyan-800 dark:text-cyan-300 font-semibold'
                              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                      {swarm3dLoading && (
                        <span className="font-mono text-cyan-600 dark:text-cyan-400">
                          C++20 sürü hesaplanıyor…
                        </span>
                      )}
                    </div>
                  )}

                  {replay3dMode === 'terrain' && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {(
                        [
                          { id: 'urban_canyon', label: 'Kentsel Kanyon' },
                          { id: 'mountain_ridge', label: 'Dağ Sırtı (840m)' },
                          { id: 'coastal_industrial', label: 'Kıyı & Vinçler' },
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
                              ? 'border-cyan-500 bg-cyan-50 dark:bg-cyan-950/40 text-cyan-800 dark:text-cyan-300 font-semibold'
                              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                      {terrain3dLoading && (
                        <span className="font-mono text-cyan-600 dark:text-cyan-400">
                          DEM arazi hesaplanıyor…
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
