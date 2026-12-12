import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, Loader2, PlaneTakeoff, XCircle } from 'lucide-react';
import { buildSvgPolyline } from './aeroVerify';
import { t } from './i18n';

/** Mirrors mcp/ardupilot_flight_test.ts FlightTestReport (subset used by the UI). */
interface FlightTestReportView {
  ok: boolean;
  verdict: 'PASS' | 'WARN' | 'FAIL' | 'ABORTED';
  score: number;
  connection: string;
  summary: string;
  paramOrigin?: string;
  abortReason?: string;
  paramsRestored: boolean;
  firmwareMessages: string[];
  phases: Array<{ name: string; startS: number; endS: number; ok: boolean; detail: string }>;
  params: Array<{ param: string; before: number | null; applied: number | null; status: string; note?: string }>;
  checks: Array<{ id: string; label: string; value: number | boolean | null; limit: string; pass: boolean }>;
  metrics: Record<string, number | boolean | null> | null;
  samples: Array<{ t: number; alt: number; n: number; e: number; roll: number; pitch: number; phase: string }>;
  markdown: string;
  vehicleClass?: 'copter' | 'plane';
}

const SCENARIOS = [
  { id: 'pid_oscillation_step', label: 'PID oscillation / step (attitude gains)' },
  { id: 'wind_energy_crisis', label: 'Wind & battery' },
  { id: 'nominal_hover', label: 'Nominal hover' },
];

const VERDICT_TONE: Record<FlightTestReportView['verdict'], string> = {
  PASS: 'text-emerald-600 dark:text-emerald-400 border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40',
  WARN: 'text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40',
  FAIL: 'text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40',
  ABORTED: 'text-ink-700 dark:text-ink-300 border-ink-300 dark:border-ink-700 bg-ink-50 dark:bg-ink-900',
};

const inputCls =
  'w-full px-2 py-1.5 rounded border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-950 font-mono text-[12px] text-ink-900 dark:text-ink-100';

export const ArduPilotFlightTestPanel: React.FC<{ apiBase: string; onRefreshAudit?: () => void; airframeType?: string }> = ({
  apiBase,
  onRefreshAudit,
  airframeType,
}) => {
  const [port, setPort] = useState(5762);
  // Fixed-wing selected on the left → ArduPlane test; anything else → ArduCopter (auto reads the HEARTBEAT)
  const [vehicle, setVehicle] = useState<'auto' | 'copter' | 'plane'>(airframeType === 'fixed_wing' ? 'plane' : 'auto');
  React.useEffect(() => {
    setVehicle(airframeType === 'fixed_wing' ? 'plane' : 'auto');
  }, [airframeType]);
  const [planeAltM, setPlaneAltM] = useState(50);
  const [loiterS, setLoiterS] = useState(30);
  const [stepAltM, setStepAltM] = useState(20);
  const plane = vehicle === 'plane';
  const [takeoffAltM, setTakeoffAltM] = useState(10);
  const [hoverS, setHoverS] = useState(8);
  const [stepNorthM, setStepNorthM] = useState(5);
  const [paramSource, setParamSource] = useState<'none' | 'closed_loop' | 'custom'>('closed_loop');
  const [scenarioId, setScenarioId] = useState('pid_oscillation_step');
  const [paramText, setParamText] = useState('ATC_RAT_RLL_P,0.15\nATC_RAT_PIT_P,0.15');
  const [restoreParams, setRestoreParams] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<FlightTestReportView | null>(null);

  const runTest = async () => {
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      const res = await fetch(`${apiBase}/api/aeroverify/ardupilot/flight-test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transport: 'tcp',
          port,
          vehicle,
          takeoffAltM: plane ? planeAltM : takeoffAltM,
          hoverS,
          stepNorthM,
          loiterS,
          stepAltM,
          paramSource,
          scenarioId,
          paramText: paramSource === 'custom' ? paramText : undefined,
          restoreParams,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setReport(json.data as FlightTestReportView);
      onRefreshAudit?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not run the flight test.'));
    } finally {
      setBusy(false);
    }
  };

  const chart = useMemo(() => {
    if (!report || report.samples.length < 2) return null;
    const s = report.samples;
    const tMax = s[s.length - 1].t;
    const altMax = Math.max(1, ...s.map((p) => p.alt));
    const nMin = Math.min(0, ...s.map((p) => p.n));
    const nMax = Math.max(1, ...s.map((p) => p.n));
    const isPlane = report.vehicleClass === 'plane';
    const bankMax = Math.max(10, ...s.map((p) => Math.abs(p.roll)));
    return {
      tMax,
      altMax,
      isPlane,
      alt: buildSvgPolyline(s.map((p) => ({ x: p.t, y: p.alt })), 0, tMax, 0, altMax * 1.1, 560, 150),
      // Copter: north position (step response). Plane: bank angle (loiter, turn entry)
      second: isPlane
        ? buildSvgPolyline(s.map((p) => ({ x: p.t, y: p.roll })), 0, tMax, -bankMax * 1.1, bankMax * 1.1, 560, 150)
        : buildSvgPolyline(s.map((p) => ({ x: p.t, y: p.n })), 0, tMax, nMin, nMax * 1.1, 560, 150),
    };
  }, [report]);

  const downloadMarkdown = () => {
    if (!report) return;
    const blob = new Blob([report.markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aeroverify_ardupilot_flight_test_${report.verdict}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      data-testid="aeroverify-ardupilot-flight-test"
      className="p-4 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/70 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink-900 dark:text-ink-100 inline-flex items-center gap-1.5">
            <PlaneTakeoff className="w-4 h-4 text-brand-600 dark:text-brand-400" aria-hidden="true" />
            <span>{plane ? t('Real ArduPlane SITL flight test') : t('Real ArduCopter SITL flight test')}</span>
          </h3>
          <p className="text-xs text-ink-500 dark:text-ink-400 mt-0.5 max-w-3xl">
            {plane ? (
              <>
                {t('Loads the gains AeroVerify verified into real ArduPlane and flies it automatically: TAKEOFF mode (or the aircraft already circling) → loiter → altitude step → 500 m reposition → RTL. A plane cannot hover, so it is left circling home. In Mission Planner, start Plane from the')}{' '}
                <strong>SIMULATION</strong> {t('tab; AeroVerify connects to port')} <code className="font-mono text-[12px]">5762</code> {t('(or 5763).')}
              </>
            ) : (
              <>
                {t('Loads the gains AeroVerify verified into real ArduPilot firmware and flies it automatically: GUIDED → ARM → takeoff → hover → position step → LAND. In Mission Planner, start Multirotor from the')}{' '}
                <strong>SIMULATION</strong> {t('tab; Mission Planner uses 5760, AeroVerify connects to port')} <code className="font-mono text-[12px]">5762</code> {t('(or 5763).')}
              </>
            )}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-[12px]">
        <label className="space-y-1">
          <span className="text-ink-500">{t('Vehicle')}</span>
          <select value={vehicle} disabled={busy} onChange={(e) => setVehicle(e.target.value as typeof vehicle)} className={inputCls}>
            <option value="auto">{t('Detect automatically')}</option>
            <option value="copter">ArduCopter</option>
            <option value="plane">ArduPlane</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-ink-500">{t('SITL TCP port')}</span>
          <input type="number" min={1024} max={65535} value={port} disabled={busy} onChange={(e) => setPort(Number(e.target.value) || 5762)} className={inputCls} />
        </label>
        {plane ? (
          <>
            <label className="space-y-1">
              <span className="text-ink-500">{t('Loiter altitude (m)')}</span>
              <input type="number" min={30} max={120} value={planeAltM} disabled={busy} onChange={(e) => setPlaneAltM(Number(e.target.value) || 50)} className={inputCls} />
            </label>
            <label className="space-y-1">
              <span className="text-ink-500">{t('Loiter time (s)')}</span>
              <input type="number" min={15} max={90} value={loiterS} disabled={busy} onChange={(e) => setLoiterS(Number(e.target.value) || 30)} className={inputCls} />
            </label>
            <label className="space-y-1">
              <span className="text-ink-500">{t('Altitude step (m, 0 = none)')}</span>
              <input type="number" min={0} max={40} value={stepAltM} disabled={busy} onChange={(e) => setStepAltM(Math.max(0, Number(e.target.value) || 0))} className={inputCls} />
            </label>
          </>
        ) : (
          <>
        <label className="space-y-1">
          <span className="text-ink-500">{t('Takeoff altitude (m)')}</span>
          <input type="number" min={2} max={30} value={takeoffAltM} disabled={busy} onChange={(e) => setTakeoffAltM(Number(e.target.value) || 10)} className={inputCls} />
        </label>
        <label className="space-y-1">
          <span className="text-ink-500">{t('Hover time (s)')}</span>
          <input type="number" min={3} max={60} value={hoverS} disabled={busy} onChange={(e) => setHoverS(Number(e.target.value) || 8)} className={inputCls} />
        </label>
        <label className="space-y-1">
          <span className="text-ink-500">{t('North step (m, 0 = none)')}</span>
          <input type="number" min={0} max={20} value={stepNorthM} disabled={busy} onChange={(e) => setStepNorthM(Math.max(0, Number(e.target.value) || 0))} className={inputCls} />
        </label>
          </>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[12px]">
        <label className="space-y-1">
          <span className="text-ink-500">{t('Gains to load')}</span>
          <select value={paramSource} disabled={busy} onChange={(e) => setParamSource(e.target.value as typeof paramSource)} className={inputCls}>
            <option value="closed_loop">{t('AeroVerify closed-loop gains')}</option>
            <option value="none">{t('Unchanged (firmware defaults)')}</option>
            <option value="custom">{t('Custom .param text')}</option>
          </select>
        </label>
        {paramSource === 'closed_loop' && (
          <label className="space-y-1">
            <span className="text-ink-500">{t('Scenario the gains come from')}</span>
            <select value={scenarioId} disabled={busy} onChange={(e) => setScenarioId(e.target.value)} className={inputCls}>
              {SCENARIOS.map((s) => (
                <option key={s.id} value={s.id}>
                  {t(s.label)}
                </option>
              ))}
            </select>
          </label>
        )}
        {paramSource === 'custom' && (
          <label className="space-y-1 md:col-span-2">
            <span className="text-ink-500">
              {plane ? t('NAME,VALUE lines (only RLL_RATE_ / PTCH_RATE_ / RLL2SRV_ / TECS_ / NAVL1_…)') : t('NAME,VALUE lines (only ATC_ / PSC_ / WPNAV_ / ANGLE_MAX…)')}
            </span>
            <textarea rows={3} value={paramText} disabled={busy} onChange={(e) => setParamText(e.target.value)} className={inputCls} />
          </label>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-[12px]">
        <label className="inline-flex items-center gap-1.5 text-ink-600 dark:text-ink-400">
          <input type="checkbox" checked={restoreParams} disabled={busy} onChange={(e) => setRestoreParams(e.target.checked)} />
          {t('Restore the original parameters after the test')}
        </label>
        <button
          type="button"
          data-testid="aeroverify-flight-test-run"
          disabled={busy}
          onClick={() => void runTest()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-60 cursor-pointer"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <PlaneTakeoff className="w-3.5 h-3.5" aria-hidden="true" />}
          <span>{busy ? (plane ? t('Flying… (≈ 3–4 min)') : t('Flying… (≈ 1–2 min)')) : t('Start flight test')}</span>
        </button>
        {busy && <span className="text-ink-500" role="status">{t('You can watch the vehicle live on the Mission Planner map.')}</span>}
      </div>

      {error && (
        <div role="alert" className="px-3 py-2 rounded border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {report && (
        <div className="space-y-3" data-testid="aeroverify-flight-test-report">
          <div className={`px-3 py-2 rounded-md border text-xs ${VERDICT_TONE[report.verdict]}`}>
            <div className="font-semibold font-mono">
              {report.verdict} · {report.score}/100 · {report.connection}
            </div>
            <div className="mt-0.5">{report.summary}</div>
            {report.paramOrigin && <div className="mt-0.5 opacity-80">{t('Gain source:')} {report.paramOrigin}</div>}
          </div>

          {report.checks.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 text-[12px]">
              {report.checks.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-2 px-2 py-1.5 rounded border border-ink-200 dark:border-ink-800">
                  <span className="inline-flex items-center gap-1.5">
                    {c.pass ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-label={t('passed')} />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" aria-label={t('failed')} />
                    )}
                    {c.label}
                  </span>
                  <span className="font-mono tabular-nums text-ink-600 dark:text-ink-400">
                    {String(c.value ?? '—')} <span className="opacity-60">({c.limit})</span>
                  </span>
                </div>
              ))}
            </div>
          )}

          {chart && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
              {[
                { key: 'alt', title: t('Altitude (m)'), points: chart.alt, color: 'stroke-brand-500' },
                {
                  key: 'second',
                  title: chart.isPlane ? t('Bank angle (°)') : t('North position (m): step response'),
                  points: chart.second,
                  color: 'stroke-amber-500',
                },
              ].map((c) => (
                <figure key={c.key} className="rounded border border-ink-200 dark:border-ink-800 p-2">
                  <figcaption className="text-[12px] text-ink-500 mb-1">
                    {c.title} · 0–{chart.tMax.toFixed(0)} s
                  </figcaption>
                  <svg viewBox="0 0 560 150" className="w-full h-auto" role="img" aria-label={c.title}>
                    <polyline points={c.points} fill="none" className={c.color} strokeWidth={2} />
                  </svg>
                </figure>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2 text-[12px]">
            <div className="rounded border border-ink-200 dark:border-ink-800 p-2 space-y-1">
              <div className="font-semibold text-ink-700 dark:text-ink-300">{t('Phases')}</div>
              {report.phases.map((p) => (
                <div key={`${p.name}-${p.startS}`} className="flex justify-between gap-2 font-mono">
                  <span className={p.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                    {p.ok ? '✓' : '✗'} {p.name}
                  </span>
                  <span className="text-ink-500 text-right">
                    {p.startS}–{p.endS}s · {p.detail}
                  </span>
                </div>
              ))}
            </div>
            <div className="rounded border border-ink-200 dark:border-ink-800 p-2 space-y-1">
              <div className="font-semibold text-ink-700 dark:text-ink-300">
                {t('Parameters')} {report.params.length > 0 && t('· restored: {0}', { 0: report.paramsRestored ? t('yes') : t('no') })}
              </div>
              {report.params.length === 0 && <div className="text-ink-500">{t('Used the firmware default gains.')}</div>}
              {report.params.map((p) => (
                <div key={p.param} className="flex justify-between gap-2 font-mono" title={p.note}>
                  <span>{p.param}</span>
                  <span className="text-ink-500">
                    {p.before ?? '—'} → {p.applied ?? '—'} {p.status === 'APPLIED' ? '' : `(${p.status})`}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {report.firmwareMessages.length > 0 && (
            <details className="text-[12px]">
              <summary className="cursor-pointer text-ink-600 dark:text-ink-400">{t('ArduPilot messages (')}{report.firmwareMessages.length})</summary>
              <ul className="mt-1 font-mono text-ink-500 space-y-0.5">
                {report.firmwareMessages.map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            </details>
          )}

          <button
            type="button"
            onClick={downloadMarkdown}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-ink-300 dark:border-ink-700 text-ink-700 dark:text-ink-300 hover:bg-ink-50 dark:hover:bg-ink-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            {t('Download test report (.md)')}
          </button>
        </div>
      )}
    </div>
  );
};
