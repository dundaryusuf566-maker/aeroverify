import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Download,
  FileCode2,
  Plug,
  Send,
  Unplug,
  Upload,
} from 'lucide-react';
import {
  buildSvgPolyline,
  type AeroClosedLoopReport,
  type ExternalSitlBridgeStatus,
  type ExternalSitlCommandReply,
  type FlightLogAnalysisReport,
  type SitlBridgeProfile,
} from './aeroVerify';

interface ExternalSitlAndLogsPanelProps {
  apiBase: string;
  activeReport: AeroClosedLoopReport | null;
  onReplayScenario: (scenarioId: string, replayPayload?: Record<string, unknown>) => void;
  onRefreshAudit: () => void;
}

export const ExternalSitlAndLogsPanel: React.FC<ExternalSitlAndLogsPanelProps> = ({
  apiBase,
  activeReport,
  onReplayScenario,
  onRefreshAudit,
}) => {
  // 1. Live External PX4 / ArduPilot UDP Bridge State
  const [profile, setProfile] = useState<SitlBridgeProfile>('loopback_sim');
  const [emulateAutopilot, setEmulateAutopilot] = useState<'PX4' | 'ARDUPILOT'>('PX4');
  const [listenPort, setListenPort] = useState<number>(14540);
  const [targetPort, setTargetPort] = useState<number>(14580);
  const [bridgeBusy, setBridgeBusy] = useState(false);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [bridgeStatus, setBridgeStatus] = useState<ExternalSitlBridgeStatus | null>(null);

  const [cmdAction, setCmdAction] = useState<'PARAM_SET' | 'COMMAND_LONG' | 'PARAM_REQUEST_LIST'>('PARAM_SET');
  const [cmdParamId, setCmdParamId] = useState('MC_ROLL_P');
  const [cmdParamVal, setCmdParamVal] = useState('5.4');
  const [cmdName, setCmdName] = useState('MAV_CMD_NAV_RETURN_TO_LAUNCH');
  const [cmdBusy, setCmdBusy] = useState(false);
  const [cmdReply, setCmdReply] = useState<ExternalSitlCommandReply | null>(null);

  // 2. ArduPilot DataFlash (.bin) / PX4 ULog (.ulg) Analyzer State
  const [logBusy, setLogBusy] = useState(false);
  const [logError, setLogError] = useState<string | null>(null);
  const [logReport, setLogReport] = useState<FlightLogAnalysisReport | null>(null);

  // Fetch initial bridge status once on mount
  useEffect(() => {
    let active = true;
    fetch(`${apiBase}/api/aeroverify/sitl-bridge/status`)
      .then((r) => r.json())
      .then((json) => {
        if (active && json?.ok && json.data) {
          setBridgeStatus(json.data as ExternalSitlBridgeStatus);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiBase]);

  // Poll live UDP bridge status every 1s while connected
  useEffect(() => {
    if (!bridgeStatus?.connected) return;
    const timer = window.setInterval(() => {
      fetch(`${apiBase}/api/aeroverify/sitl-bridge/status`)
        .then((r) => r.json())
        .then((json) => {
          if (json?.ok && json.data) {
            setBridgeStatus(json.data as ExternalSitlBridgeStatus);
          }
        })
        .catch(() => {});
    }, 1000);
    return () => window.clearInterval(timer);
  }, [apiBase, bridgeStatus?.connected]);

  const handleSelectProfile = (next: SitlBridgeProfile) => {
    setProfile(next);
    if (next === 'px4') {
      setListenPort(14540);
      setTargetPort(14580);
    } else if (next === 'ardupilot') {
      setListenPort(14550);
      setTargetPort(14555);
    } else if (next === 'ardupilot_tcp') {
      setTargetPort(5762);
    }
  };

  const handleConnectBridge = async () => {
    setBridgeBusy(true);
    setBridgeError(null);
    setCmdReply(null);
    try {
      const body: Record<string, unknown> = {
        profile,
        host: '127.0.0.1',
        emulateAutopilot,
      };
      if (profile === 'ardupilot_tcp') {
        body.targetPort = targetPort;
      } else if (profile !== 'loopback_sim') {
        body.listenPort = listenPort;
        body.targetPort = targetPort;
      }
      const res = await fetch(`${apiBase}/api/aeroverify/sitl-bridge/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setBridgeStatus(json.data as ExternalSitlBridgeStatus);
      onRefreshAudit();
    } catch (err) {
      setBridgeError(err instanceof Error ? err.message : 'MAVLink köprüsü başlatılamadı.');
    } finally {
      setBridgeBusy(false);
    }
  };

  const handleDisconnectBridge = async () => {
    setBridgeBusy(true);
    setBridgeError(null);
    try {
      const res = await fetch(`${apiBase}/api/aeroverify/sitl-bridge/disconnect`, { method: 'POST' });
      const json = await res.json();
      if (json?.data) setBridgeStatus(json.data as ExternalSitlBridgeStatus);
      onRefreshAudit();
    } catch (err) {
      setBridgeError(err instanceof Error ? err.message : 'Bağlantı kapatılamadı.');
    } finally {
      setBridgeBusy(false);
    }
  };

  const handleSendLiveCommand = async () => {
    setCmdBusy(true);
    setBridgeError(null);
    try {
      const body: Record<string, unknown> = { commandAction: cmdAction };
      if (cmdAction === 'PARAM_SET') {
        body.paramId = cmdParamId;
        body.paramValue = Number(cmdParamVal);
      } else if (cmdAction === 'COMMAND_LONG') {
        body.commandName = cmdName;
      }
      const res = await fetch(`${apiBase}/api/aeroverify/sitl-bridge/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setCmdReply(json.data as ExternalSitlCommandReply);
      // Immediately refresh bridge status so TX/RX counters and params cache reflect reply
      const stRes = await fetch(`${apiBase}/api/aeroverify/sitl-bridge/status`);
      const stJson = await stRes.json();
      if (stJson?.ok && stJson.data) setBridgeStatus(stJson.data as ExternalSitlBridgeStatus);
      onRefreshAudit();
    } catch (err) {
      setBridgeError(err instanceof Error ? err.message : 'Canlı UDP komutu gönderilemedi.');
    } finally {
      setCmdBusy(false);
    }
  };

  const analyzeBase64FlightLog = async (base64: string, filename: string) => {
    setLogBusy(true);
    setLogError(null);
    try {
      const res = await fetch(`${apiBase}/api/aeroverify/logs/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64, filename }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setLogReport(json.data as FlightLogAnalysisReport);
      onRefreshAudit();
    } catch (err) {
      setLogError(err instanceof Error ? err.message : 'Uçuş kaydı analiz edilemedi.');
    } finally {
      setLogBusy(false);
    }
  };

  const handleUploadFlightLog = async (file: File | null) => {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setLogError('Dosya boyutu 4 MB güvenlik sınırını aşıyor.');
      return;
    }
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    await analyzeBase64FlightLog(btoa(binary), file.name);
  };

  const handleGenerateAndAnalyzeSample = async (format: 'bin' | 'ulg') => {
    setLogBusy(true);
    setLogError(null);
    try {
      // Use baseline telemetry if available so real anomalies (voltage sag / GPS loss / motor fault) show up!
      const sourceTelemetry =
        activeReport?.baselineTelemetry?.length
          ? activeReport.baselineTelemetry
          : activeReport?.bestRun.telemetry ?? [];
      const sourceEvents = activeReport?.bestRun.events ?? [];
      const res = await fetch(`${apiBase}/api/aeroverify/logs/sample`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format,
          scenarioId: activeReport?.scenarioId ?? 'wind_energy_crisis',
          telemetry: sourceTelemetry,
          events: sourceEvents,
          asBase64: true,
        }),
      });
      const sampleJson = await res.json();
      if (!res.ok || !sampleJson.ok) {
        throw new Error(sampleJson.error || `HTTP ${res.status}`);
      }
      await analyzeBase64FlightLog(String(sampleJson.base64), String(sampleJson.filename));
    } catch (err) {
      setLogError(err instanceof Error ? err.message : 'Örnek uçuş kaydı çözümlenemedi.');
      setLogBusy(false);
    }
  };

  const handleDownloadSampleLog = async (format: 'bin' | 'ulg') => {
    setLogError(null);
    try {
      const sourceTelemetry =
        activeReport?.bestRun.telemetry?.length
          ? activeReport.bestRun.telemetry
          : activeReport?.baselineTelemetry ?? [];
      const res = await fetch(`${apiBase}/api/aeroverify/logs/sample`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format,
          scenarioId: activeReport?.scenarioId ?? 'flight',
          telemetry: sourceTelemetry,
          events: activeReport?.bestRun.events ?? [],
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `aeroverify_${activeReport?.scenarioId ?? 'flight'}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setLogError(err instanceof Error ? err.message : `.${format} dosyası indirilemedi.`);
    }
  };

  const sparklineGeom = useMemo(() => {
    const pts = logReport?.sparklineSamples ?? [];
    if (pts.length < 2) return null;
    const tMax = Math.max(0.5, pts[pts.length - 1].t);
    const vVals = pts.map((p) => p.battV);
    const vMin = Math.min(11.8, ...vVals);
    const vMax = Math.max(16.4, ...vVals);
    const rMax = Math.max(20, ...pts.map((p) => Math.abs(p.rollDeg)));
    return {
      battLine: buildSvgPolyline(
        pts.map((p) => ({ x: p.t, y: p.battV })),
        0,
        tMax,
        vMin,
        vMax,
        360,
        66,
        6
      ),
      rollLine: buildSvgPolyline(
        pts.map((p) => ({ x: p.t, y: p.rollDeg })),
        0,
        tMax,
        -rMax,
        rMax,
        360,
        66,
        6
      ),
    };
  }, [logReport]);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      {/* CARD A: Live Bidirectional External PX4 / ArduPilot SITL UDP Socket Bridge */}
      <div
        data-testid="aeroverify-sitl-bridge-card"
        className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 space-y-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              <span>Harici PX4 / ArduPilot SITL Canlı MAVLink Köprüsü</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Gerçek çift yönlü UDP/TCP soketi (yalnızca <code className="font-mono text-[11px]">127.0.0.1</code> loopback) ile Mission Planner ArduPilot SITL'ine (TCP 5762), harici PX4/ArduPilot SITL'e veya dahili loopback eşine bağlanın.
            </p>
          </div>
          <span
            className={`text-[11px] font-mono font-semibold whitespace-nowrap ${
              bridgeStatus?.connected
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-slate-400 dark:text-slate-500'
            }`}
          >
            {bridgeStatus?.connected
              ? `● BAĞLI (${bridgeStatus.autopilotDetected})`
              : '○ BEKLEMEDE'}
          </span>
        </div>

        {/* Profile Selector */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              { id: 'loopback_sim', label: 'Yerel Loopback Test (Canlı UDP)' },
              { id: 'ardupilot_tcp', label: 'ArduPilot SITL / Mission Planner (TCP 5762)' },
              { id: 'px4', label: 'PX4 (14540↔14580)' },
              { id: 'ardupilot', label: 'ArduPilot UDP (14550)' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={bridgeStatus?.connected}
              onClick={() => handleSelectProfile(item.id)}
              className={`px-2.5 py-1 rounded border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                profile === item.id
                  ? 'border-cyan-500 bg-cyan-50/80 dark:bg-cyan-950/40 text-cyan-800 dark:text-cyan-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Port / Peer Controls + Connect/Disconnect */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="px-2 py-1.5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] text-slate-600 dark:text-slate-400">
            127.0.0.1
          </span>

          {profile === 'loopback_sim' ? (
            <select
              aria-label="Simüle edilecek otopilot"
              disabled={bridgeStatus?.connected}
              value={emulateAutopilot}
              onChange={(e) => setEmulateAutopilot(e.target.value as 'PX4' | 'ARDUPILOT')}
              className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
            >
              <option value="PX4">PX4 Autopilot Eşi</option>
              <option value="ARDUPILOT">ArduPilot Eşi</option>
            </select>
          ) : profile === 'ardupilot_tcp' ? (
            <label className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500">
              <span>TCP</span>
              <input
                type="number"
                min={1024}
                max={65535}
                aria-label="ArduPilot SITL TCP portu"
                disabled={bridgeStatus?.connected}
                value={targetPort}
                onChange={(e) => setTargetPort(Number(e.target.value) || 5762)}
                className="w-20 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </label>
          ) : (
            <>
              <label className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500">
                <span>RX</span>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  disabled={bridgeStatus?.connected}
                  value={listenPort}
                  onChange={(e) => setListenPort(Number(e.target.value) || 14540)}
                  className="w-20 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </label>
              <label className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500">
                <span>TX</span>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  disabled={bridgeStatus?.connected}
                  value={targetPort}
                  onChange={(e) => setTargetPort(Number(e.target.value) || 14580)}
                  className="w-20 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </label>
            </>
          )}

          {!bridgeStatus?.connected ? (
            <button
              type="button"
              data-testid="aeroverify-bridge-connect-btn"
              disabled={bridgeBusy}
              onClick={() => void handleConnectBridge()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-50 cursor-pointer"
            >
              <Plug className="w-3.5 h-3.5" />
              <span>{bridgeBusy ? 'Bağlanıyor…' : profile === 'ardupilot_tcp' ? 'SITL\'e Bağlan' : 'UDP Soketini Bağla'}</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="aeroverify-bridge-disconnect-btn"
              disabled={bridgeBusy}
              onClick={() => void handleDisconnectBridge()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70 disabled:opacity-50 cursor-pointer"
            >
              <Unplug className="w-3.5 h-3.5" />
              <span>Bağlantıyı Kes</span>
            </button>
          )}
        </div>

        {bridgeError && (
          <div role="alert" className="px-3 py-2 rounded border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
            {bridgeError}
          </div>
        )}

        {/* Live Telemetry Strip & Bidirectional Command Sender when connected */}
        {bridgeStatus?.connected && (
          <div
            data-testid="aeroverify-bridge-live-panel"
            className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2.5 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-400">
              <span>
                {bridgeStatus.profile === 'ardupilot_tcp'
                  ? `TCP 127.0.0.1:${bridgeStatus.targetPort}`
                  : `127.0.0.1:${bridgeStatus.listenPort} ↔ :${bridgeStatus.targetPort}`}{' '}
                · SysID {bridgeStatus.vehicleSysId ?? '—'} · {bridgeStatus.liveTelemetry.flightMode}
              </span>
              <span>
                RX <strong className="text-emerald-600 dark:text-emerald-400">{bridgeStatus.packetsRx}</strong> · TX{' '}
                <strong className="text-cyan-600 dark:text-cyan-400">{bridgeStatus.packetsTx}</strong> · CRC Hata {bridgeStatus.crcErrors}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 font-mono tabular-nums">
              <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-[10px] text-slate-500">Roll / Pitch</div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                  {bridgeStatus.liveTelemetry.rollDeg.toFixed(1)}° / {bridgeStatus.liveTelemetry.pitchDeg.toFixed(1)}°
                </div>
              </div>
              <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-[10px] text-slate-500">Batarya</div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {bridgeStatus.liveTelemetry.batteryV !== null
                    ? `${bridgeStatus.liveTelemetry.batteryV.toFixed(2)}V · ${bridgeStatus.liveTelemetry.currentA?.toFixed(1) ?? 0}A`
                    : 'Bekleniyor'}
                </div>
              </div>
              <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-[10px] text-slate-500">GPS / İrtifa</div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {bridgeStatus.liveTelemetry.gpsFix}D · {bridgeStatus.liveTelemetry.satellites} uydu
                </div>
              </div>
              <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-[10px] text-slate-500">EKF PosVar</div>
                <div className="text-xs font-semibold text-cyan-700 dark:text-cyan-400">
                  {bridgeStatus.liveTelemetry.ekfPosVar.toFixed(3)}
                </div>
              </div>
            </div>

            {/* Live UDP Command Row */}
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-1.5">
              <select
                aria-label="Canlı UDP komut tipi"
                value={cmdAction}
                onChange={(e) => setCmdAction(e.target.value as 'PARAM_SET' | 'COMMAND_LONG' | 'PARAM_REQUEST_LIST')}
                className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px]"
              >
                <option value="PARAM_SET">PARAM_SET (#23)</option>
                <option value="COMMAND_LONG">COMMAND_LONG (#76)</option>
                <option value="PARAM_REQUEST_LIST">PARAM_REQ_LIST (#21)</option>
              </select>

              {cmdAction === 'PARAM_SET' && (
                <>
                  <input
                    type="text"
                    aria-label="UDP parametre adı"
                    value={cmdParamId}
                    onChange={(e) => setCmdParamId(e.target.value)}
                    className="w-28 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px]"
                  />
                  <input
                    type="number"
                    step="0.1"
                    aria-label="UDP parametre değeri"
                    value={cmdParamVal}
                    onChange={(e) => setCmdParamVal(e.target.value)}
                    className="w-16 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px]"
                  />
                </>
              )}

              {cmdAction === 'COMMAND_LONG' && (
                <select
                  aria-label="MAV komutu"
                  value={cmdName}
                  onChange={(e) => setCmdName(e.target.value)}
                  className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px]"
                >
                  <option value="MAV_CMD_NAV_RETURN_TO_LAUNCH">RTL (#20)</option>
                  <option value="MAV_CMD_NAV_LAND">LAND (#21)</option>
                  <option value="MAV_CMD_COMPONENT_ARM_DISARM">ARM/DISARM (#400)</option>
                </select>
              )}

              <button
                type="button"
                data-testid="aeroverify-bridge-cmd-btn"
                disabled={cmdBusy}
                onClick={() => void handleSendLiveCommand()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold bg-slate-900 dark:bg-cyan-600 text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3 h-3" />
                <span>{cmdBusy ? 'Gönderiliyor…' : 'Canlı UDP Gönder'}</span>
              </button>
            </div>

            {cmdReply && (
              <div
                data-testid="aeroverify-bridge-cmd-reply"
                className={`px-2.5 py-1.5 rounded border font-mono text-[11px] ${
                  cmdReply.ackReceived
                    ? 'border-emerald-300 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                    : 'border-amber-300 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                }`}
              >
                {cmdReply.ackReceived ? '● ' : '▲ '}
                {cmdReply.statusText}
              </div>
            )}
          </div>
        )}
      </div>

      {/* CARD B: ArduPilot DataFlash (.bin) & PX4 ULog (.ulg) Binary Flight Log Analyzer */}
      <div
        data-testid="aeroverify-flightlog-card"
        className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 space-y-3"
      >
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
            <FileCode2 className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            <span>ArduPilot DataFlash (.bin) & PX4 ULog (.ulg) Analizörü</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Gerçek ikili <code className="font-mono text-[11px]">.bin</code> (0xA3 0x95) veya <code className="font-mono text-[11px]">.ulg</code> (ULog v1) kara kutu kaydı yükleyip titreşim, clipping, motor dengesizliği ve EKF anomalilerini teşhis edin.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white transition-colors cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>.bin / .ulg Yükle</span>
            <input
              type="file"
              accept=".bin,.ulg,.tlog"
              className="sr-only"
              onChange={(e) => void handleUploadFlightLog(e.target.files?.[0] ?? null)}
            />
          </label>

          <button
            type="button"
            data-testid="aeroverify-analyze-bin-btn"
            disabled={logBusy}
            onClick={() => void handleGenerateAndAnalyzeSample('bin')}
            className="px-2.5 py-1.5 rounded-md text-xs font-medium border border-cyan-300 dark:border-cyan-800 bg-cyan-50/70 dark:bg-cyan-950/30 text-cyan-800 dark:text-cyan-300 hover:bg-cyan-100/70 dark:hover:bg-cyan-950/60 disabled:opacity-50 cursor-pointer"
          >
            {logBusy ? 'Çözümleniyor…' : 'Aktif Uçuşu .bin Analiz Et'}
          </button>

          <button
            type="button"
            data-testid="aeroverify-analyze-ulg-btn"
            disabled={logBusy}
            onClick={() => void handleGenerateAndAnalyzeSample('ulg')}
            className="px-2.5 py-1.5 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            Aktif Uçuşu .ulg Analiz Et
          </button>

          <button
            type="button"
            onClick={() => void handleDownloadSampleLog('bin')}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-[11px] font-mono border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Download className="w-3 h-3" />
            <span>.bin</span>
          </button>

          <button
            type="button"
            onClick={() => void handleDownloadSampleLog('ulg')}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-[11px] font-mono border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Download className="w-3 h-3" />
            <span>.ulg</span>
          </button>
        </div>

        {logError && (
          <div role="alert" className="px-3 py-2 rounded border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
            {logError}
          </div>
        )}

        {logReport && (
          <div
            data-testid="aeroverify-flightlog-report"
            className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2.5 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {logReport.formatLabel} · {logReport.totalRecords} kayıt · {(logReport.totalBytes / 1024).toFixed(1)} KB
              </span>
              <span className="text-[11px] text-cyan-700 dark:text-cyan-400">
                {logReport.firmwareInfo}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums text-[11px]">
              <div>
                <span className="text-slate-500 block text-[10px]">Min Batarya</span>
                <strong>{logReport.telemetrySummary.minBatteryV !== null ? `${logReport.telemetrySummary.minBatteryV.toFixed(2)} V` : '—'}</strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px]">Maks Titreşim</span>
                <strong>
                  {logReport.telemetrySummary.maxVibrationMps2.toFixed(1)} m/s² (Clip:{logReport.telemetrySummary.totalAccelClips})
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px]">Motor Yayılımı</span>
                <strong>%{logReport.telemetrySummary.maxMotorSpreadPct.toFixed(1)}</strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px]">EKF / GPS Kayıp</span>
                <strong>
                  {logReport.telemetrySummary.maxEkfPosVar.toFixed(2)} / {logReport.telemetrySummary.gpsOutageCount}
                </strong>
              </div>
            </div>

            {sparklineGeom && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
                  <span>Kara Kutu Zaman Serisi ({logReport.durationS}s)</span>
                  <span>
                    <span className="text-amber-500">━ Batarya (V)</span> · <span className="text-cyan-500">━ Roll (°)</span>
                  </span>
                </div>
                <svg
                  viewBox="0 0 360 66"
                  role="img"
                  aria-label="Kara kutu batarya ve roll zaman serisi"
                  className="w-full h-16 rounded border border-slate-200 dark:border-slate-800 bg-slate-950"
                >
                  <polyline points={sparklineGeom.battLine} fill="none" stroke="#F59E0B" strokeWidth="1.6" />
                  <polyline points={sparklineGeom.rollLine} fill="none" stroke="#06B6D4" strokeWidth="1.4" strokeOpacity="0.9" />
                </svg>
              </div>
            )}

            <ul className="space-y-1 text-[11px] text-slate-700 dark:text-slate-300">
              {logReport.detectedAnomalies.map((an, idx) => (
                <li key={idx}>• {an}</li>
              ))}
            </ul>

            <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] text-slate-500">
                Önerilen SITL: <strong className="text-cyan-700 dark:text-cyan-400">{logReport.recommendedScenarioId}</strong>
              </span>
              <button
                type="button"
                data-testid="aeroverify-flightlog-replay-btn"
                onClick={() => onReplayScenario(logReport.recommendedScenarioId, logReport.replayScenarioPayload)}
                className="px-2.5 py-1 rounded text-[11px] font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 cursor-pointer"
              >
                SITL&apos;de Yeniden Canlandır →
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
