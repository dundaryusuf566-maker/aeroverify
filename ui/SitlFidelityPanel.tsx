import React, { useMemo, useState } from 'react';
import { Download, GitCompareArrows, Loader2 } from 'lucide-react';
import { t, pct } from './i18n';

/** Mirrors mcp/sitl_fidelity.ts FidelityReport (subset used by the UI). */
interface Comparison {
  key: string;
  label: string;
  unit: string;
  internal: number | null;
  real: number | null;
  delta: number | null;
  agree: boolean | null;
}
interface Trace {
  t: number;
  n: number;
  e: number;
  alt: number;
}
interface ScenarioResult {
  scenarioId: string;
  label: string;
  ok: boolean;
  error?: string;
  agreementPct: number | null;
  comparisons: Comparison[];
  internal: { finalMode: string } | null;
  real: { finalMode: string } | null;
  events: string[];
  notMapped: string[];
  traces: { internal: Trace[]; real: Trace[] };
}
interface FidelityReportView {
  ok: boolean;
  overallAgreementPct: number | null;
  verdict: string;
  vehicleClass?: 'copter' | 'plane';
  connection: string;
  findings: string[];
  scenarios: ScenarioResult[];
  markdown: string;
}

const FIDELITY_VERDICT: Record<string, string> = { HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low', NOT_RUN: 'Not run' };

const COPTER_SCENARIOS = [
  { id: 'nominal_hover', label: 'Nominal flight' },
  { id: 'wind_energy_crisis', label: 'Strong wind + gusts' },
  { id: 'gps_denied_urban', label: 'GPS outage' },
  { id: 'actuator_sensor_fault', label: 'Motor + barometer fault' },
];
const PLANE_SCENARIOS = [
  { id: 'plane_loiter_calm', label: 'Loiter, calm air' },
  { id: 'plane_loiter_wind', label: 'Loiter in 8 m/s wind' },
  { id: 'plane_climb', label: '60 m climb' },
  { id: 'holdout_plane_slow_wind', label: 'Validation: 18 m/s in wind' },
];

const pctTone = (pct: number | null) =>
  pct === null
    ? 'text-ink-500'
    : pct >= 80
      ? 'text-emerald-600 dark:text-emerald-400'
      : pct >= 55
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-rose-600 dark:text-rose-400';

/** Top-down N/E track of both sources on shared axes (north up). */
const TrackOverlay: React.FC<{ internal: Trace[]; real: Trace[] }> = ({ internal, real }) => {
  const W = 300;
  const H = 220;
  const pad = 16;
  const all = [...internal, ...real];
  if (all.length < 2) return null;
  const minE = Math.min(...all.map((p) => p.e));
  const maxE = Math.max(...all.map((p) => p.e));
  const minN = Math.min(...all.map((p) => p.n));
  const maxN = Math.max(...all.map((p) => p.n));
  const span = Math.max(1, maxE - minE, maxN - minN);
  const sx = (e: number) => pad + ((e - minE) / span) * (W - 2 * pad);
  const sy = (n: number) => H - pad - ((n - minN) / span) * (H - 2 * pad);
  const line = (pts: Trace[]) => pts.map((p) => `${sx(p.e).toFixed(1)},${sy(p.n).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={t('Horizontal track comparison (north up)')}>
      <polyline points={line(internal)} fill="none" className="stroke-brand-500" strokeWidth={2} strokeDasharray="5 3" />
      <polyline points={line(real)} fill="none" className="stroke-amber-500" strokeWidth={2} />
      <text x={pad} y={12} className="fill-ink-500 text-[9px] font-mono">
        {t('N ↑ · scale')} {span.toFixed(0)} m
      </text>
    </svg>
  );
};

export const SitlFidelityPanel: React.FC<{ apiBase: string; airframeType?: string }> = ({ apiBase, airframeType }) => {
  // Fixed-wing selected on the left → ArduPlane scenarios; otherwise ArduCopter
  const [vehicle, setVehicle] = useState<'copter' | 'plane'>(airframeType === 'fixed_wing' ? 'plane' : 'copter');
  const SCENARIOS = vehicle === 'plane' ? PLANE_SCENARIOS : COPTER_SCENARIOS;
  const [selected, setSelected] = useState<string[]>(SCENARIOS.map((s) => s.id));
  React.useEffect(() => {
    const v = airframeType === 'fixed_wing' ? 'plane' : 'copter';
    setVehicle(v);
    setSelected((v === 'plane' ? PLANE_SCENARIOS : COPTER_SCENARIOS).map((s) => s.id));
  }, [airframeType]);
  const switchVehicle = (v: 'copter' | 'plane') => {
    setVehicle(v);
    setSelected((v === 'plane' ? PLANE_SCENARIOS : COPTER_SCENARIOS).map((s) => s.id));
  };
  const [port, setPort] = useState(5762);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<FidelityReportView | null>(null);

  const etaMin = useMemo(() => Math.max(1, Math.round(selected.length * (vehicle === 'plane' ? 1.6 : 1.2))), [selected.length, vehicle]);

  const toggle = (id: string) => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const run = async () => {
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      const res = await fetch(`${apiBase}/api/aeroverify/ardupilot/fidelity`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenarios: selected, port }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setReport(json.data as FidelityReportView);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not run the comparison.'));
    } finally {
      setBusy(false);
    }
  };

  const download = () => {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([report.markdown], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'aeroverify_sim_to_firmware_fidelity.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      data-testid="aeroverify-fidelity-panel"
      className="p-4 rounded-lg border border-ink-200 dark:border-ink-800 bg-white dark:bg-ink-900/70 space-y-3"
    >
      <div>
        <h3 className="text-sm font-semibold text-ink-900 dark:text-ink-100 inline-flex items-center gap-1.5">
          <GitCompareArrows className="w-4 h-4 text-brand-600 dark:text-brand-400" aria-hidden="true" />
          <span>{t('Simulator ↔ real firmware fidelity')}</span>
        </h3>
        <p className="text-xs text-ink-500 dark:text-ink-400 mt-0.5 max-w-3xl">
          {vehicle === 'plane' ? (
            t('Flies the same loiter and climb in the AeroVerify fixed-wing model and in real ArduPlane SITL (same airspeed, altitude and wind) and compares loiter radius, bank, ground speed, throttle and climb the same way. The validation scenario was not used for calibration. The aircraft is left circling home.')
          ) : (
            <>
              {t('Runs the same scenario in the AeroVerify kernel and in real ArduCopter SITL (wind, gusts, GPS loss and motor/barometer faults via ArduPilot\'s own')} <code className="font-mono text-[12px]">SIM_*</code> {t('parameters) and compares 7 metrics the same way. It measures how close the internal model is to reality. All SIM and tuning parameters are restored at the end.')}
            </>
          )}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <div role="group" aria-label={t('Vehicle')} className="inline-flex rounded border border-ink-200 dark:border-ink-700 overflow-hidden">
          {(['copter', 'plane'] as const).map((v) => (
            <button
              key={v}
              type="button"
              disabled={busy}
              aria-pressed={vehicle === v}
              onClick={() => switchVehicle(v)}
              className={`px-2 py-1 font-mono ${vehicle === v ? 'bg-ink-900 text-white dark:bg-white dark:text-ink-900' : 'text-ink-600 dark:text-ink-400'}`}
            >
              {v === 'plane' ? 'ArduPlane' : 'ArduCopter'}
            </button>
          ))}
        </div>
        {SCENARIOS.map((s) => (
          <label
            key={s.id}
            className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border cursor-pointer ${
              selected.includes(s.id)
                ? 'border-brand-500 bg-brand-50/80 dark:bg-brand-950/40 text-brand-800 dark:text-brand-300'
                : 'border-ink-200 dark:border-ink-700 text-ink-600 dark:text-ink-400'
            }`}
          >
            <input type="checkbox" className="sr-only" checked={selected.includes(s.id)} disabled={busy} onChange={() => toggle(s.id)} />
            {t(s.label)}
          </label>
        ))}
        <label className="inline-flex items-center gap-1 font-mono text-ink-500">
          TCP
          <input
            type="number"
            min={1024}
            max={65535}
            value={port}
            disabled={busy}
            aria-label={t('ArduPilot SITL TCP port')}
            onChange={(e) => setPort(Number(e.target.value) || 5762)}
            className="w-20 px-2 py-1 rounded border border-ink-200 dark:border-ink-700 bg-ink-50 dark:bg-ink-950 text-ink-900 dark:text-ink-100"
          />
        </label>
        <button
          type="button"
          data-testid="aeroverify-fidelity-run"
          disabled={busy || selected.length === 0}
          onClick={() => void run()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-60 cursor-pointer"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <GitCompareArrows className="w-3.5 h-3.5" aria-hidden="true" />}
          <span>{busy ? t('Flying… (≈ {0} min)', { 0: etaMin }) : t('Start comparison')}</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="px-3 py-2 rounded border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {report && (
        <div className="space-y-3" data-testid="aeroverify-fidelity-report">
          <div className="flex flex-wrap items-baseline gap-3">
            <span className={`text-2xl font-semibold font-mono tabular-nums ${pctTone(report.overallAgreementPct)}`}>
              {pct(report.overallAgreementPct ?? '—')}
            </span>
            <span className="text-xs text-ink-600 dark:text-ink-400">
              {t('overall agreement ·')} <strong>{t(FIDELITY_VERDICT[report.verdict] ?? report.verdict)}</strong> · {report.connection}
            </span>
          </div>

          {report.findings.length > 0 && (
            <ul className="text-xs space-y-1 list-disc pl-5 text-ink-700 dark:text-ink-300">
              {report.findings.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            {report.scenarios.map((s) => (
              <div key={s.scenarioId} className="rounded border border-ink-200 dark:border-ink-800 p-2.5 space-y-2 text-[12px]">
                <div className="flex justify-between gap-2">
                  <span className="font-semibold text-ink-800 dark:text-ink-200">{s.label}</span>
                  <span className={`font-mono font-semibold ${pctTone(s.agreementPct)}`}>{s.ok ? `${pct(s.agreementPct)}` : t('Error')}</span>
                </div>
                {!s.ok && <div className="text-rose-600 dark:text-rose-400">{s.error}</div>}
                {s.ok && (
                  <>
                    <table className="w-full font-mono tabular-nums">
                      <thead>
                        <tr className="text-ink-500">
                          <th className="text-left font-normal">{t('Metric')}</th>
                          <th className="text-right font-normal">{t('Internal model')}</th>
                          <th className="text-right font-normal">{report.vehicleClass === 'plane' ? 'ArduPlane' : 'ArduCopter'}</th>
                          <th className="w-5" />
                        </tr>
                      </thead>
                      <tbody>
                        {s.comparisons.map((c) => (
                          <tr key={c.key} className="border-t border-ink-100 dark:border-ink-800">
                            <td className="py-0.5 font-sans text-ink-600 dark:text-ink-400">
                              {c.label} <span className="opacity-60">({c.unit})</span>
                            </td>
                            <td className="text-right">{c.internal ?? '—'}</td>
                            <td className="text-right">{c.real ?? '—'}</td>
                            <td className={`text-center ${c.agree ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                              {c.agree ? '✓' : '✗'}
                            </td>
                          </tr>
                        ))}
                        <tr className="border-t border-ink-100 dark:border-ink-800">
                          <td className="py-0.5 font-sans text-ink-600 dark:text-ink-400">Son mod</td>
                          <td className="text-right">{s.internal?.finalMode}</td>
                          <td className="text-right">{s.real?.finalMode}</td>
                          <td />
                        </tr>
                      </tbody>
                    </table>
                    <figure>
                      <TrackOverlay internal={s.traces.internal} real={s.traces.real} />
                      <figcaption className="text-ink-500">
                        <span className="text-brand-600 dark:text-brand-400">{t('- - internal model')}</span> ·{' '}
                        <span className="text-amber-600 dark:text-amber-400">{report.vehicleClass === 'plane' ? t('— real ArduPlane') : t('— real ArduCopter')}</span>
                      </figcaption>
                    </figure>
                    {(s.notMapped.length > 0 || s.events.length > 0) && (
                      <details>
                        <summary className="cursor-pointer text-ink-500">{t('Events and unmatched items')}</summary>
                        <ul className="mt-1 space-y-0.5 text-ink-500">
                          {s.events.map((e) => (
                            <li key={e}>• {e}</li>
                          ))}
                          {s.notMapped.map((n) => (
                            <li key={n}>{t('◦ Not matched (also off in the internal model for a fair comparison):')} {n}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </>
                )}
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={download}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-ink-300 dark:border-ink-700 text-ink-700 dark:text-ink-300 hover:bg-ink-50 dark:hover:bg-ink-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            {t('Download fidelity report (.md)')}
          </button>
        </div>
      )}
    </div>
  );
};
