import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Download,
  Play,
  Sliders,
  Waves,
} from 'lucide-react';
import {
  AIRFRAME_CATALOG,
  type AeroClosedLoopReport,
  type AirframeType,
  type FrequencyAnalysisReport,
  type NotchMode,
} from './aeroVerify';

interface FrequencyAnalysisPanelProps {
  apiBase: string;
  activeAirframe: AirframeType;
  selectedScenarioId: string;
  activeReport: AeroClosedLoopReport | null;
  externalReport: FrequencyAnalysisReport | null;
  onReportReady?: (report: FrequencyAnalysisReport) => void;
  onAuditUpdate?: () => void;
}

const BODE_F_MIN = 0.5;
const BODE_F_MAX = 180;
const FFT_F_MAX = 200;

function logX(freqHz: number, left: number, width: number): number {
  const clamped = Math.max(BODE_F_MIN, Math.min(BODE_F_MAX, freqHz));
  const frac =
    (Math.log10(clamped) - Math.log10(BODE_F_MIN)) /
    (Math.log10(BODE_F_MAX) - Math.log10(BODE_F_MIN));
  return left + frac * width;
}

function linMap(v: number, vMin: number, vMax: number, outMin: number, outMax: number): number {
  const frac = Math.max(0, Math.min(1, (v - vMin) / Math.max(1e-6, vMax - vMin)));
  return outMin + frac * (outMax - outMin);
}

export const FrequencyAnalysisPanel: React.FC<FrequencyAnalysisPanelProps> = ({
  apiBase,
  activeAirframe,
  selectedScenarioId,
  activeReport,
  externalReport,
  onReportReady,
  onAuditUpdate,
}) => {
  const [airframe, setAirframe] = useState<AirframeType>(activeAirframe);
  const [axis, setAxis] = useState<'roll' | 'pitch'>('roll');
  const [notchMode, setNotchMode] = useState<NotchMode>('auto_harmonic');
  const [manualCenterHz, setManualCenterHz] = useState<number>(88);
  const [bandwidthHz, setBandwidthHz] = useState<number>(20);
  const [harmonics, setHarmonics] = useState<number>(2);
  const [gyroLpfHz, setGyroLpfHz] = useState<number>(42);
  const [propImbalancePct, setPropImbalancePct] = useState<number>(32);
  const [exportFormat, setExportFormat] = useState<'ardupilot' | 'px4'>('ardupilot');
  const [copied, setCopied] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<FrequencyAnalysisReport | null>(externalReport);

  useEffect(() => {
    setAirframe(activeAirframe);
  }, [activeAirframe]);

  useEffect(() => {
    if (externalReport) {
      setReport(externalReport);
      setAirframe(externalReport.airframeType);
      setAxis(externalReport.axis);
      setNotchMode(externalReport.notchConfig.mode);
      setManualCenterHz(Math.round(externalReport.notchConfig.centerHz));
      setBandwidthHz(Math.round(externalReport.notchConfig.bandwidthHz));
      setHarmonics(externalReport.notchConfig.harmonics);
      setGyroLpfHz(Math.round(externalReport.notchConfig.gyroLpfHz));
    }
  }, [externalReport]);

  const runAnalysis = useCallback(
    async (overrides?: Partial<{
      airframeType: AirframeType;
      axis: 'roll' | 'pitch';
      notchMode: NotchMode;
      notchCenterHz: number;
      notchBandwidthHz: number;
      notchHarmonics: number;
      gyroLpfHz: number;
      propImbalancePct: number;
    }>) => {
      setLoading(true);
      setError(null);
      const targetAirframe = overrides?.airframeType ?? airframe;
      const targetMode = overrides?.notchMode ?? notchMode;
      const pidFromReport = activeReport?.bestRun?.pid as Record<string, unknown> | undefined;

      const body: Record<string, unknown> = {
        airframeType: targetAirframe,
        scenarioId: selectedScenarioId,
        axis: overrides?.axis ?? axis,
        notchMode: targetMode,
        notchBandwidthHz: overrides?.notchBandwidthHz ?? bandwidthHz,
        notchHarmonics: overrides?.notchHarmonics ?? harmonics,
        gyroLpfHz: overrides?.gyroLpfHz ?? gyroLpfHz,
        propImbalancePct: overrides?.propImbalancePct ?? propImbalancePct,
      };
      if (targetMode === 'manual') {
        body.notchCenterHz = overrides?.notchCenterHz ?? manualCenterHz;
      }
      if (pidFromReport && targetAirframe === activeAirframe) {
        const rateP = Number(pidFromReport.rateP);
        const rateI = Number(pidFromReport.rateI);
        const rateD = Number(pidFromReport.rateD);
        if (Number.isFinite(rateP) && Number.isFinite(rateI) && Number.isFinite(rateD)) {
          body.pid = { rateP, rateI, rateD };
        }
      }

      try {
        const res = await fetch(`${apiBase}/api/aeroverify/frequency/analyze`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          data?: FrequencyAnalysisReport;
          error?: string;
        };
        if (!res.ok || !json.ok || !json.data) {
          throw new Error(json.error || `HTTP ${res.status}`);
        }
        setReport(json.data);
        if (targetMode === 'auto_harmonic') {
          setManualCenterHz(Math.round(json.data.notchConfig.centerHz));
        }
        onReportReady?.(json.data);
        onAuditUpdate?.();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Frekans analizi çalıştırılamadı.');
      } finally {
        setLoading(false);
      }
    },
    [
      activeAirframe,
      activeReport,
      airframe,
      apiBase,
      axis,
      bandwidthHz,
      gyroLpfHz,
      harmonics,
      manualCenterHz,
      notchMode,
      onAuditUpdate,
      onReportReady,
      propImbalancePct,
      selectedScenarioId,
    ]
  );

  const exportText = useMemo(() => {
    if (!report) return '';
    return exportFormat === 'ardupilot' ? report.ardupilotNotchParams : report.px4NotchParams;
  }, [exportFormat, report]);

  const handleCopy = async () => {
    if (!exportText) return;
    try {
      await navigator.clipboard.writeText(exportText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure in headless contexts
    }
  };

  const handleDownload = () => {
    if (!report || !exportText) return;
    const ext = exportFormat === 'ardupilot' ? 'param' : 'params';
    const filename = `aeroverify_${exportFormat}_notch_${report.airframeType}.${ext}`;
    const blob = new Blob([exportText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Precompute Bode SVG polylines
  const bodeSvg = useMemo(() => {
    if (!report || report.bodePoints.length < 2) return null;
    const W = 560;
    const left = 44;
    const right = 14;
    const plotW = W - left - right;

    // Top subplot: Magnitude (dB) [-40 .. +30 dB]
    const magTop = 14;
    const magH = 92;
    const magMin = -42;
    const magMax = 30;
    const yMag = (db: number) => linMap(db, magMin, magMax, magTop + magH, magTop);

    // Bottom subplot: Phase (deg) [-240 .. -60 deg]
    const phTop = 124;
    const phH = 88;
    const phMin = -240;
    const phMax = -60;
    const yPh = (deg: number) => linMap(deg, phMin, phMax, phTop + phH, phTop);

    const rawMagPts = report.bodePoints
      .map((p) => `${logX(p.freqHz, left, plotW).toFixed(1)},${yMag(p.rawMagDb).toFixed(1)}`)
      .join(' ');
    const filtMagPts = report.bodePoints
      .map((p) => `${logX(p.freqHz, left, plotW).toFixed(1)},${yMag(p.filteredMagDb).toFixed(1)}`)
      .join(' ');

    const rawPhPts = report.bodePoints
      .map((p) => `${logX(p.freqHz, left, plotW).toFixed(1)},${yPh(p.rawPhaseDeg).toFixed(1)}`)
      .join(' ');
    const filtPhPts = report.bodePoints
      .map((p) => `${logX(p.freqHz, left, plotW).toFixed(1)},${yPh(p.filteredPhaseDeg).toFixed(1)}`)
      .join(' ');

    const yZeroDb = yMag(0);
    const yNeg180 = yPh(-180);
    const xGc = report.filteredMargins.gainCrossoverHz
      ? logX(report.filteredMargins.gainCrossoverHz, left, plotW)
      : null;
    const yPhAtGc = yPh(-180 + report.filteredMargins.phaseMarginDeg);
    const xPc = report.filteredMargins.phaseCrossoverHz
      ? logX(report.filteredMargins.phaseCrossoverHz, left, plotW)
      : null;
    const yMagAtPc = yMag(-report.filteredMargins.gainMarginDb);

    return {
      W,
      H: 234,
      left,
      plotW,
      magTop,
      magH,
      phTop,
      phH,
      yMag,
      yPh,
      rawMagPts,
      filtMagPts,
      rawPhPts,
      filtPhPts,
      yZeroDb,
      yNeg180,
      xGc,
      yPhAtGc,
      xPc,
      yMagAtPc,
    };
  }, [report]);

  // Precompute 400 Hz FFT Spectrum SVG polylines
  const fftSvg = useMemo(() => {
    if (!report || report.fftBins.length < 2) return null;
    const W = 560;
    const H = 166;
    const left = 44;
    const right = 14;
    const top = 16;
    const bottom = 26;
    const plotW = W - left - right;
    const plotH = H - top - bottom;
    const dbMin = -52;
    const dbMax = 24;

    const xHz = (hz: number) => linMap(hz, 0, FFT_F_MAX, left, left + plotW);
    const yDb = (db: number) => linMap(db, dbMin, dbMax, top + plotH, top);

    const rawPts = report.fftBins
      .map((b) => `${xHz(b.freqHz).toFixed(1)},${yDb(b.rawDb).toFixed(1)}`)
      .join(' ');
    const filtPts = report.fftBins
      .map((b) => `${xHz(b.freqHz).toFixed(1)},${yDb(b.filteredDb).toFixed(1)}`)
      .join(' ');
    const baseLineY = top + plotH;
    const rawAreaPts = `${xHz(0).toFixed(1)},${baseLineY.toFixed(1)} ${rawPts} ${xHz(FFT_F_MAX).toFixed(1)},${baseLineY.toFixed(1)}`;

    return {
      W,
      H,
      left,
      top,
      plotW,
      plotH,
      xHz,
      yDb,
      rawPts,
      rawAreaPts,
      filtPts,
    };
  }, [report]);

  return (
    <div className="space-y-4">
      {/* Header & Primary Action */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
            <Waves className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
            <span>Frekans Yanıtı (Bode Marjı) &amp; 400 Hz FFT Çentik Filtre</span>
          </h4>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Açık çevrim Faz/Kazanç Marjı (PM/GM) ve Radix-2 FFT ile harmonik motor titreşimi bastırma (
            <code className="font-mono text-[10.5px] text-slate-700 dark:text-slate-300">INS_HNTCH_*</code>
            {' / '}
            <code className="font-mono text-[10.5px] text-slate-700 dark:text-slate-300">IMU_GYRO_NF*</code>
            ).
          </p>
        </div>
        <button
          type="button"
          data-testid="aeroverify-freq-run-btn"
          disabled={loading}
          onClick={() => void runAnalysis()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-60 transition-colors cursor-pointer shrink-0"
        >
          <Play className="w-3.5 h-3.5" />
          <span>{loading ? 'Analiz Ediliyor…' : 'Frekans & FFT Analizini Çalıştır'}</span>
        </button>
      </div>

      {/* Controls Grid */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3 space-y-2.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label
              htmlFor="aeroverify-freq-airframe"
              className="block text-[10px] font-mono uppercase text-slate-500 dark:text-slate-400 mb-1"
            >
              Hava Aracı Gövdesi
            </label>
            <select
              id="aeroverify-freq-airframe"
              value={airframe}
              onChange={(e) => setAirframe(e.target.value as AirframeType)}
              className="w-full px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
            >
              {AIRFRAME_CATALOG.map((af) => (
                <option key={af.id} value={af.id}>
                  {af.shortLabel} ({af.rotorCount}R)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="aeroverify-freq-notch-mode"
              className="block text-[10px] font-mono uppercase text-slate-500 dark:text-slate-400 mb-1"
            >
              Çentik Filtre Modu
            </label>
            <select
              id="aeroverify-freq-notch-mode"
              data-testid="aeroverify-freq-notch-mode"
              value={notchMode}
              onChange={(e) => setNotchMode(e.target.value as NotchMode)}
              className="w-full px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
            >
              <option value="auto_harmonic">Otomatik Harmonik (FFT)</option>
              <option value="manual">Manuel Merkez Frekans</option>
              <option value="disabled">Filtresiz (Karşılaştırma)</option>
            </select>
          </div>
        </div>

        {/* Row 2: Axis + Harmonics + Sliders */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1.5 border-t border-slate-200/70 dark:border-slate-800/80 text-[11px]">
          <div>
            <span className="block text-[10px] font-mono uppercase text-slate-500 dark:text-slate-400 mb-1">
              Eksen &amp; Harmonik
            </span>
            <div className="flex items-center gap-1.5">
              {(['roll', 'pitch'] as const).map((ax) => (
                <button
                  key={ax}
                  type="button"
                  onClick={() => setAxis(ax)}
                  className={`flex-1 px-2 py-1 rounded-md text-[11px] font-mono border transition-colors cursor-pointer whitespace-nowrap ${
                    axis === ax
                      ? 'border-cyan-500 bg-cyan-50 dark:bg-cyan-950/40 text-cyan-800 dark:text-cyan-300 font-semibold'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {ax === 'roll' ? 'Roll' : 'Pitch'}
                </button>
              ))}
              <select
                aria-label="Harmonik sayısı"
                value={harmonics}
                onChange={(e) => setHarmonics(Number(e.target.value))}
                disabled={notchMode === 'disabled'}
                className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-mono text-slate-900 dark:text-slate-100 disabled:opacity-50"
              >
                <option value={1}>1× Harm.</option>
                <option value={2}>2× Harm.</option>
                <option value={3}>3× Harm.</option>
              </select>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-slate-600 dark:text-slate-400">
              <span>Pervane Dengesizliği</span>
              <span className="font-semibold text-slate-900 dark:text-slate-200 tabular-nums whitespace-nowrap">
                %{propImbalancePct}
              </span>
            </div>
            <input
              type="range"
              aria-label="Pervane dengesizliği yüzdesi"
              min={0}
              max={100}
              step={2}
              value={propImbalancePct}
              onChange={(e) => setPropImbalancePct(Number(e.target.value))}
              className="w-full accent-amber-500 cursor-pointer mt-1"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-slate-600 dark:text-slate-400">
              <span>{notchMode === 'manual' ? 'Merkez Frekans' : 'Oto Merkez (FFT)'}</span>
              <span className="font-semibold text-slate-900 dark:text-slate-200 tabular-nums whitespace-nowrap">
                {manualCenterHz} Hz
              </span>
            </div>
            <input
              type="range"
              aria-label="Çentik merkez frekansı"
              min={35}
              max={150}
              step={1}
              disabled={notchMode !== 'manual'}
              value={manualCenterHz}
              onChange={(e) => setManualCenterHz(Number(e.target.value))}
              className="w-full accent-cyan-600 disabled:opacity-40 cursor-pointer"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-slate-600 dark:text-slate-400">
              <span>Bant Genişliği (BW)</span>
              <span className="font-semibold text-slate-900 dark:text-slate-200 tabular-nums whitespace-nowrap">
                {bandwidthHz} Hz
              </span>
            </div>
            <input
              type="range"
              aria-label="Çentik bant genişliği"
              min={6}
              max={42}
              step={1}
              disabled={notchMode === 'disabled'}
              value={bandwidthHz}
              onChange={(e) => setBandwidthHz(Number(e.target.value))}
              className="w-full accent-cyan-600 disabled:opacity-40 cursor-pointer"
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="px-3 py-2 rounded-md border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {!report && !loading && (
        <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-5 text-center space-y-1.5">
          <Sliders className="w-5 h-5 mx-auto text-slate-400" />
          <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Bode Kararlılık &amp; 400 Hz FFT Spektrum Analizi Hazır
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Yukarıdan analiz başlatarak açık çevrim Faz/Kazanç marjını ölçün ve ArduPilot/PX4 harmonik çentik parametrelerini otomatik oluşturun.
          </p>
        </div>
      )}

      {report && (
        <>
          {/* Verdict + 4 Engineering KPI Cards */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  data-testid="aeroverify-freq-verdict"
                  className={`font-mono text-xs font-bold ${
                    report.verdict === 'PASS'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : report.verdict === 'WARN'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {report.verdict === 'PASS'
                    ? `● PASS · ${report.score}/100`
                    : report.verdict === 'WARN'
                      ? `▲ WARN · ${report.score}/100`
                      : `✖ FAIL · ${report.score}/100`}
                </span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {report.airframeLabel} · {report.axis.toUpperCase()} · {report.sampleRateHz} Hz FFT ({report.fftSize})
                </span>
              </div>
              <span className="font-mono text-[10.5px] text-slate-500 dark:text-slate-400">
                BW {report.filteredMargins.closedLoopBandwidthHz} Hz · Ms {report.filteredMargins.sensitivityPeakDb} dB
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="p-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">Faz Marjı (PM)</div>
                <div
                  data-testid="aeroverify-freq-pm"
                  className={`font-mono text-sm font-bold tabular-nums mt-0.5 ${
                    report.filteredMargins.phaseMarginDeg >= 45
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : report.filteredMargins.phaseMarginDeg >= 30
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {report.filteredMargins.phaseMarginDeg.toFixed(1)}°
                </div>
                <div className="text-[10px] font-mono text-slate-500">
                  Δφ çentik: -{report.notchPhaseCostDeg.toFixed(1)}°
                </div>
              </div>

              <div className="p-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">Kazanç Marjı (GM)</div>
                <div
                  data-testid="aeroverify-freq-gm"
                  className={`font-mono text-sm font-bold tabular-nums mt-0.5 ${
                    report.filteredMargins.gainMarginDb >= 6
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : report.filteredMargins.gainMarginDb >= 3
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {report.filteredMargins.gainMarginDb.toFixed(1)} dB
                </div>
                <div className="text-[10px] font-mono text-slate-500">
                  f_gc: {report.filteredMargins.gainCrossoverHz ?? '—'} Hz
                </div>
              </div>

              <div className="p-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">Tepe Bastırma</div>
                <div
                  data-testid="aeroverify-freq-atten"
                  className="font-mono text-sm font-bold tabular-nums mt-0.5 text-cyan-600 dark:text-cyan-400"
                >
                  -{report.primaryPeakAttenuationDb.toFixed(1)} dB
                </div>
                <div className="text-[10px] font-mono text-slate-500">
                  f₁: {report.notchConfig.centerHz} Hz
                </div>
              </div>

              <div className="p-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">Gyro RMS (&gt;20Hz)</div>
                <div
                  data-testid="aeroverify-freq-rms"
                  className="font-mono text-sm font-bold tabular-nums mt-0.5 text-slate-900 dark:text-slate-100"
                >
                  {report.filteredGyroRmsDegS.toFixed(2)}°/s
                </div>
                <div className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                  {report.rawGyroRmsDegS.toFixed(2)} → -%{report.rmsReductionPct.toFixed(0)}
                </div>
              </div>
            </div>

            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              {report.summary}
            </p>
          </div>

          {/* CHART 1: Open-Loop Bode Diagram (Gain dB + Phase deg, Log Frequency) */}
          {bodeSvg && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-3 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                <span className="font-semibold text-cyan-300 inline-flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5" />
                  <span>Bode Açık Çevrim Yanıtı (0.5 – 180 Hz Log)</span>
                </span>
                <div className="flex items-center gap-3 text-[10px]">
                  <span className="inline-flex items-center gap-1 text-slate-400">
                    <span className="w-3 h-0.5 bg-slate-400 inline-block" /> Filtresiz
                  </span>
                  <span className="inline-flex items-center gap-1 text-cyan-300">
                    <span className="w-3 h-0.5 bg-cyan-400 inline-block" /> Çentik + LPF
                  </span>
                  <span className="inline-flex items-center gap-1 text-emerald-400">
                    ● PM {report.filteredMargins.phaseMarginDeg}°
                  </span>
                </div>
              </div>

              <svg
                data-testid="aeroverify-bode-svg"
                viewBox={`0 0 ${bodeSvg.W} ${bodeSvg.H}`}
                className="w-full h-auto block"
              >
                {/* Log-frequency vertical gridlines */}
                {[0.5, 1, 2, 5, 10, 20, 50, 100, 180].map((hz) => {
                  const x = logX(hz, bodeSvg.left, bodeSvg.plotW);
                  return (
                    <g key={hz}>
                      <line
                        x1={x}
                        y1={bodeSvg.magTop}
                        x2={x}
                        y2={bodeSvg.magTop + bodeSvg.magH}
                        stroke="#1e293b"
                        strokeWidth={1}
                      />
                      <line
                        x1={x}
                        y1={bodeSvg.phTop}
                        x2={x}
                        y2={bodeSvg.phTop + bodeSvg.phH}
                        stroke="#1e293b"
                        strokeWidth={1}
                      />
                      <text
                        x={x}
                        y={bodeSvg.H - 4}
                        textAnchor="middle"
                        fill="#94a3b8"
                        fontSize={9}
                        fontFamily="monospace"
                      >
                        {hz}Hz
                      </text>
                    </g>
                  );
                })}

                {/* Shaded harmonic notch frequency bands */}
                {report.notchConfig.harmonicFrequenciesHz.map((fH) => {
                  const halfBw = report.notchConfig.bandwidthHz * 0.5;
                  const x1 = logX(Math.max(BODE_F_MIN, fH - halfBw), bodeSvg.left, bodeSvg.plotW);
                  const x2 = logX(Math.min(BODE_F_MAX, fH + halfBw), bodeSvg.left, bodeSvg.plotW);
                  return (
                    <g key={fH}>
                      <rect
                        x={x1}
                        y={bodeSvg.magTop}
                        width={Math.max(2, x2 - x1)}
                        height={bodeSvg.magH}
                        fill="#06b6d4"
                        fillOpacity={0.14}
                      />
                      <rect
                        x={x1}
                        y={bodeSvg.phTop}
                        width={Math.max(2, x2 - x1)}
                        height={bodeSvg.phH}
                        fill="#06b6d4"
                        fillOpacity={0.1}
                      />
                    </g>
                  );
                })}

                {/* Magnitude horizontal grid & 0 dB axis */}
                {[-30, -15, 0, 15].map((db) => {
                  const y = bodeSvg.yMag(db);
                  return (
                    <g key={db}>
                      <line
                        x1={bodeSvg.left}
                        y1={y}
                        x2={bodeSvg.left + bodeSvg.plotW}
                        y2={y}
                        stroke={db === 0 ? '#f59e0b' : '#1e293b'}
                        strokeDasharray={db === 0 ? '4 3' : undefined}
                        strokeWidth={db === 0 ? 1.2 : 1}
                      />
                      <text
                        x={bodeSvg.left - 5}
                        y={y + 3}
                        textAnchor="end"
                        fill={db === 0 ? '#fbbf24' : '#94a3b8'}
                        fontSize={9}
                        fontFamily="monospace"
                      >
                        {db}dB
                      </text>
                    </g>
                  );
                })}

                {/* Phase horizontal grid & -180 deg axis */}
                {[-90, -135, -180, -225].map((deg) => {
                  const y = bodeSvg.yPh(deg);
                  return (
                    <g key={deg}>
                      <line
                        x1={bodeSvg.left}
                        y1={y}
                        x2={bodeSvg.left + bodeSvg.plotW}
                        y2={y}
                        stroke={deg === -180 ? '#f43f5e' : '#1e293b'}
                        strokeDasharray={deg === -180 ? '4 3' : undefined}
                        strokeWidth={deg === -180 ? 1.2 : 1}
                      />
                      <text
                        x={bodeSvg.left - 5}
                        y={y + 3}
                        textAnchor="end"
                        fill={deg === -180 ? '#fb7185' : '#94a3b8'}
                        fontSize={9}
                        fontFamily="monospace"
                      >
                        {deg}°
                      </text>
                    </g>
                  );
                })}

                {/* Subplot frames */}
                <rect
                  x={bodeSvg.left}
                  y={bodeSvg.magTop}
                  width={bodeSvg.plotW}
                  height={bodeSvg.magH}
                  fill="none"
                  stroke="#334155"
                  strokeWidth={1}
                />
                <rect
                  x={bodeSvg.left}
                  y={bodeSvg.phTop}
                  width={bodeSvg.plotW}
                  height={bodeSvg.phH}
                  fill="none"
                  stroke="#334155"
                  strokeWidth={1}
                />

                {/* Raw & Filtered Magnitude Curves */}
                <polyline
                  points={bodeSvg.rawMagPts}
                  fill="none"
                  stroke="#64748b"
                  strokeWidth={1.4}
                  strokeDasharray="4 3"
                />
                <polyline
                  points={bodeSvg.filtMagPts}
                  fill="none"
                  stroke="#22d3ee"
                  strokeWidth={2}
                />

                {/* Raw & Filtered Phase Curves */}
                <polyline
                  points={bodeSvg.rawPhPts}
                  fill="none"
                  stroke="#64748b"
                  strokeWidth={1.4}
                  strokeDasharray="4 3"
                />
                <polyline
                  points={bodeSvg.filtPhPts}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth={2}
                />

                {/* Phase Margin (PM) vertical callout at Gain Crossover f_gc */}
                {bodeSvg.xGc !== null && (
                  <g>
                    <line
                      x1={bodeSvg.xGc}
                      y1={bodeSvg.yZeroDb}
                      x2={bodeSvg.xGc}
                      y2={bodeSvg.yNeg180}
                      stroke="#10b981"
                      strokeDasharray="2 2"
                      strokeWidth={1}
                    />
                    <line
                      x1={bodeSvg.xGc}
                      y1={bodeSvg.yPhAtGc}
                      x2={bodeSvg.xGc}
                      y2={bodeSvg.yNeg180}
                      stroke="#10b981"
                      strokeWidth={3}
                    />
                    <circle cx={bodeSvg.xGc} cy={bodeSvg.yZeroDb} r={3.5} fill="#fbbf24" />
                    <circle cx={bodeSvg.xGc} cy={bodeSvg.yPhAtGc} r={3.5} fill="#10b981" />
                  </g>
                )}

                {/* Gain Margin (GM) vertical callout at Phase Crossover f_pc */}
                {bodeSvg.xPc !== null && (
                  <g>
                    <line
                      x1={bodeSvg.xPc}
                      y1={bodeSvg.yZeroDb}
                      x2={bodeSvg.xPc}
                      y2={bodeSvg.yMagAtPc}
                      stroke="#a855f7"
                      strokeWidth={3}
                    />
                    <circle cx={bodeSvg.xPc} cy={bodeSvg.yMagAtPc} r={3.2} fill="#c084fc" />
                    <circle cx={bodeSvg.xPc} cy={bodeSvg.yNeg180} r={3.2} fill="#f43f5e" />
                  </g>
                )}
              </svg>
            </div>
          )}

          {/* CHART 2: 400 Hz Gyro FFT Vibration Spectrum & Notch Attenuation */}
          {fftSvg && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                <span className="font-semibold text-amber-300 inline-flex items-center gap-1.5">
                  <Waves className="w-3.5 h-3.5" />
                  <span>400 Hz Jiroskop FFT Titreşim Spektrumu (0 – 200 Hz)</span>
                </span>
                <div className="flex items-center gap-3 text-[10px]">
                  <span className="inline-flex items-center gap-1 text-rose-400">
                    <span className="w-3 h-0.5 bg-rose-400 inline-block" /> Ham Gyro
                  </span>
                  <span className="inline-flex items-center gap-1 text-emerald-300">
                    <span className="w-3 h-0.5 bg-emerald-400 inline-block" /> Çentik Sonrası
                  </span>
                </div>
              </div>

              <svg
                data-testid="aeroverify-fft-svg"
                viewBox={`0 0 ${fftSvg.W} ${fftSvg.H}`}
                className="w-full h-auto block"
              >
                {/* Vertical frequency ticks */}
                {[0, 25, 50, 75, 100, 125, 150, 175, 200].map((hz) => {
                  const x = fftSvg.xHz(hz);
                  return (
                    <g key={hz}>
                      <line
                        x1={x}
                        y1={fftSvg.top}
                        x2={x}
                        y2={fftSvg.top + fftSvg.plotH}
                        stroke="#1e293b"
                        strokeWidth={1}
                      />
                      <text
                        x={x}
                        y={fftSvg.H - 6}
                        textAnchor="middle"
                        fill="#94a3b8"
                        fontSize={9}
                        fontFamily="monospace"
                      >
                        {hz}Hz
                      </text>
                    </g>
                  );
                })}

                {/* Horizontal dB ticks */}
                {[-40, -20, 0, 20].map((db) => {
                  const y = fftSvg.yDb(db);
                  return (
                    <g key={db}>
                      <line
                        x1={fftSvg.left}
                        y1={y}
                        x2={fftSvg.left + fftSvg.plotW}
                        y2={y}
                        stroke="#1e293b"
                        strokeWidth={1}
                      />
                      <text
                        x={fftSvg.left - 5}
                        y={y + 3}
                        textAnchor="end"
                        fill="#94a3b8"
                        fontSize={9}
                        fontFamily="monospace"
                      >
                        {db}dB
                      </text>
                    </g>
                  );
                })}

                {/* Shaded Harmonic Notch Stopbands */}
                {report.notchConfig.harmonicFrequenciesHz.map((fH, idx) => {
                  const halfBw = report.notchConfig.bandwidthHz * 0.5;
                  const x1 = fftSvg.xHz(Math.max(0, fH - halfBw));
                  const x2 = fftSvg.xHz(Math.min(FFT_F_MAX, fH + halfBw));
                  const xCenter = fftSvg.xHz(fH);
                  return (
                    <g key={fH}>
                      <rect
                        x={x1}
                        y={fftSvg.top}
                        width={Math.max(3, x2 - x1)}
                        height={fftSvg.plotH}
                        fill="#06b6d4"
                        fillOpacity={0.18}
                      />
                      <line
                        x1={xCenter}
                        y1={fftSvg.top}
                        x2={xCenter}
                        y2={fftSvg.top + fftSvg.plotH}
                        stroke="#22d3ee"
                        strokeDasharray="3 2"
                        strokeWidth={1}
                      />
                      <text
                        x={xCenter}
                        y={fftSvg.top + 10}
                        textAnchor="middle"
                        fill="#67e8f9"
                        fontSize={8.5}
                        fontFamily="monospace"
                      >
                        {idx + 1}× ({fH}Hz)
                      </text>
                    </g>
                  );
                })}

                {/* Frame */}
                <rect
                  x={fftSvg.left}
                  y={fftSvg.top}
                  width={fftSvg.plotW}
                  height={fftSvg.plotH}
                  fill="none"
                  stroke="#334155"
                  strokeWidth={1}
                />

                {/* Raw Gyro PSD Area & Trace */}
                <polygon points={fftSvg.rawAreaPts} fill="#f43f5e" fillOpacity={0.16} />
                <polyline
                  points={fftSvg.rawPts}
                  fill="none"
                  stroke="#fb7185"
                  strokeWidth={1.6}
                />

                {/* Notch-Filtered Gyro PSD Trace */}
                <polyline
                  points={fftSvg.filtPts}
                  fill="none"
                  stroke="#34d399"
                  strokeWidth={2}
                />
              </svg>

              {/* Top-3 Spectral Peaks Table */}
              {report.peaks.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                  {report.peaks.map((pk) => (
                    <div
                      key={pk.rank}
                      className="px-2 py-1.5 rounded bg-slate-900 border border-slate-800 text-[10px] font-mono tabular-nums"
                    >
                      <div className="text-slate-400 truncate">{pk.label}</div>
                      <div className="flex items-baseline justify-between gap-1.5 mt-0.5">
                        <span className="text-white font-semibold whitespace-nowrap">
                          {pk.freqHz} Hz
                        </span>
                        <span
                          className={`whitespace-nowrap ${
                            pk.attenuationDb >= 14
                              ? 'text-emerald-400 font-semibold'
                              : 'text-amber-300'
                          }`}
                        >
                          -{pk.attenuationDb.toFixed(1)} dB
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Recommendations + Ready-to-Flash ArduPilot / PX4 Notch Parameter Export */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-0.5 text-[11px] font-mono">
                <button
                  type="button"
                  data-testid="aeroverify-freq-export-ardupilot"
                  onClick={() => setExportFormat('ardupilot')}
                  className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                    exportFormat === 'ardupilot'
                      ? 'bg-cyan-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  ArduPilot (INS_HNTCH_*)
                </button>
                <button
                  type="button"
                  data-testid="aeroverify-freq-export-px4"
                  onClick={() => setExportFormat('px4')}
                  className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                    exportFormat === 'px4'
                      ? 'bg-cyan-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  PX4 (IMU_GYRO_NF*)
                </button>
              </div>

              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  <span>{copied ? 'Kopyalandı' : 'Kopyala'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-cyan-500/60 bg-cyan-50 dark:bg-cyan-950/40 text-[11px] font-medium text-cyan-800 dark:text-cyan-300 hover:bg-cyan-100 dark:hover:bg-cyan-900/50 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>.{exportFormat === 'ardupilot' ? 'param' : 'params'} İndir</span>
                </button>
              </div>
            </div>

            <pre
              data-testid="aeroverify-freq-params-preview"
              className="p-3 text-[10.5px] font-mono leading-relaxed text-slate-700 dark:text-slate-300 overflow-x-auto max-h-44"
            >
              {exportText}
            </pre>
          </div>
        </>
      )}
    </div>
  );
};
