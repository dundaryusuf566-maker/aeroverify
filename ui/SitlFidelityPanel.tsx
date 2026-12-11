import React, { useMemo, useState } from 'react';
import { Download, GitCompareArrows, Loader2 } from 'lucide-react';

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
  connection: string;
  findings: string[];
  scenarios: ScenarioResult[];
  markdown: string;
}

const SCENARIOS = [
  { id: 'nominal_hover', label: 'Nominal uçuş' },
  { id: 'wind_energy_crisis', label: 'Şiddetli rüzgâr + hamle' },
  { id: 'gps_denied_urban', label: 'GPS kesintisi' },
  { id: 'actuator_sensor_fault', label: 'Motor + barometre arızası' },
];

const pctTone = (pct: number | null) =>
  pct === null
    ? 'text-slate-500'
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
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Yatay iz karşılaştırması (kuzey yukarı)">
      <polyline points={line(internal)} fill="none" className="stroke-cyan-500" strokeWidth={2} strokeDasharray="5 3" />
      <polyline points={line(real)} fill="none" className="stroke-amber-500" strokeWidth={2} />
      <text x={pad} y={12} className="fill-slate-500 text-[9px] font-mono">
        K ↑ · ölçek {span.toFixed(0)} m
      </text>
    </svg>
  );
};

export const SitlFidelityPanel: React.FC<{ apiBase: string }> = ({ apiBase }) => {
  const [selected, setSelected] = useState<string[]>(SCENARIOS.map((s) => s.id));
  const [port, setPort] = useState(5762);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<FidelityReportView | null>(null);

  const etaMin = useMemo(() => Math.max(1, Math.round(selected.length * 1.2)), [selected.length]);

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
      setError(err instanceof Error ? err.message : 'Kıyaslama çalıştırılamadı.');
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
      className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 space-y-3"
    >
      <div>
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
          <GitCompareArrows className="w-4 h-4 text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
          <span>Simülatör ↔ Gerçek Firmware Sadakati</span>
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 max-w-3xl">
          Aynı senaryoyu AeroVerify iç çekirdeğinde ve gerçek ArduCopter SITL'de (rüzgâr, hamle, GPS kaybı, motor/barometre arızası ArduPilot'un
          kendi <code className="font-mono text-[11px]">SIM_*</code> parametreleriyle) koşturur ve 7 metriği aynı yöntemle karşılaştırır. İç modelin
          gerçeğe ne kadar yakın olduğunu ölçer. Tüm SIM ve ayar parametreleri sonunda geri yüklenir.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        {SCENARIOS.map((s) => (
          <label
            key={s.id}
            className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border cursor-pointer ${
              selected.includes(s.id)
                ? 'border-cyan-500 bg-cyan-50/80 dark:bg-cyan-950/40 text-cyan-800 dark:text-cyan-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
            }`}
          >
            <input type="checkbox" className="sr-only" checked={selected.includes(s.id)} disabled={busy} onChange={() => toggle(s.id)} />
            {s.label}
          </label>
        ))}
        <label className="inline-flex items-center gap-1 font-mono text-slate-500">
          TCP
          <input
            type="number"
            min={1024}
            max={65535}
            value={port}
            disabled={busy}
            aria-label="ArduPilot SITL TCP portu"
            onChange={(e) => setPort(Number(e.target.value) || 5762)}
            className="w-20 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          />
        </label>
        <button
          type="button"
          data-testid="aeroverify-fidelity-run"
          disabled={busy || selected.length === 0}
          onClick={() => void run()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white disabled:opacity-60 cursor-pointer"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <GitCompareArrows className="w-3.5 h-3.5" aria-hidden="true" />}
          <span>{busy ? `Uçuyor… (≈ ${etaMin} dk)` : 'Kıyaslamayı Başlat'}</span>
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
              %{report.overallAgreementPct ?? '—'}
            </span>
            <span className="text-xs text-slate-600 dark:text-slate-400">
              genel uyum · <strong>{report.verdict}</strong> · {report.connection}
            </span>
          </div>

          {report.findings.length > 0 && (
            <ul className="text-xs space-y-1 list-disc pl-5 text-slate-700 dark:text-slate-300">
              {report.findings.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            {report.scenarios.map((s) => (
              <div key={s.scenarioId} className="rounded border border-slate-200 dark:border-slate-800 p-2.5 space-y-2 text-[11px]">
                <div className="flex justify-between gap-2">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">{s.label}</span>
                  <span className={`font-mono font-semibold ${pctTone(s.agreementPct)}`}>{s.ok ? `%${s.agreementPct}` : 'HATA'}</span>
                </div>
                {!s.ok && <div className="text-rose-600 dark:text-rose-400">{s.error}</div>}
                {s.ok && (
                  <>
                    <table className="w-full font-mono tabular-nums">
                      <thead>
                        <tr className="text-slate-500">
                          <th className="text-left font-normal">Metrik</th>
                          <th className="text-right font-normal">İç model</th>
                          <th className="text-right font-normal">ArduCopter</th>
                          <th className="w-5" />
                        </tr>
                      </thead>
                      <tbody>
                        {s.comparisons.map((c) => (
                          <tr key={c.key} className="border-t border-slate-100 dark:border-slate-800">
                            <td className="py-0.5 font-sans text-slate-600 dark:text-slate-400">
                              {c.label} <span className="opacity-60">({c.unit})</span>
                            </td>
                            <td className="text-right">{c.internal ?? '—'}</td>
                            <td className="text-right">{c.real ?? '—'}</td>
                            <td className={`text-center ${c.agree ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                              {c.agree ? '✓' : '✗'}
                            </td>
                          </tr>
                        ))}
                        <tr className="border-t border-slate-100 dark:border-slate-800">
                          <td className="py-0.5 font-sans text-slate-600 dark:text-slate-400">Son mod</td>
                          <td className="text-right">{s.internal?.finalMode}</td>
                          <td className="text-right">{s.real?.finalMode}</td>
                          <td />
                        </tr>
                      </tbody>
                    </table>
                    <figure>
                      <TrackOverlay internal={s.traces.internal} real={s.traces.real} />
                      <figcaption className="text-slate-500">
                        <span className="text-cyan-600 dark:text-cyan-400">- - iç model</span> ·{' '}
                        <span className="text-amber-600 dark:text-amber-400">— gerçek ArduCopter</span>
                      </figcaption>
                    </figure>
                    {(s.notMapped.length > 0 || s.events.length > 0) && (
                      <details>
                        <summary className="cursor-pointer text-slate-500">Olaylar ve eşlenemeyen öğeler</summary>
                        <ul className="mt-1 space-y-0.5 text-slate-500">
                          {s.events.map((e) => (
                            <li key={e}>• {e}</li>
                          ))}
                          {s.notMapped.map((n) => (
                            <li key={n}>◦ Eşlenmedi (adil kıyas için iç modelde de kapalı): {n}</li>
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Sadakat raporunu indir (.md)
          </button>
        </div>
      )}
    </div>
  );
};
