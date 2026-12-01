"use client";

import { useMemo, useState } from "react";
import { Download, FlaskConical, Info, Loader2, Play } from "lucide-react";
import type { StrategyParams } from "@/db/schema";

interface Metrics {
  trades: number;
  wins: number;
  losses: number;
  ties: number;
  winRate: number;
  winRateLow: number;
  winRateHigh: number;
  breakEvenWinRate: number;
  pValue: number | null;
  netUnits: number;
  expectancy: number;
  profitFactor: number | null;
  maxDrawdownUnits: number;
  maxConsecWins: number;
  maxConsecLosses: number;
}

interface Bucket {
  key: string;
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  netUnits: number;
}

interface Trade {
  timestamp: number;
  direction: "CALL" | "PUT";
  entry: number;
  exit: number;
  result: "WIN" | "LOSS" | "TIE";
  pnl: number;
}

interface LabResult {
  dataSource: "iq_real" | "simulated";
  pair: string;
  strategy: string;
  timeframeSeconds: number;
  expirationMinutes: number;
  payoutPct: number;
  payoutSource: "iq_live" | "config";
  candlesEvaluated: number;
  fromTs: number | null;
  toTs: number | null;
  full: Metrics;
  inSample: Metrics;
  outOfSample: Metrics;
  splitTs: number;
  optimization: { enabled: boolean; combosTested: number; params: StrategyParams };
  verdict: { level: "insufficient" | "no_edge" | "overfit" | "promising"; title: string; detail: string };
  byHour: Bucket[];
  byDay: Bucket[];
  equity: number[];
  recentTrades: Trade[];
}

const STRATEGY_LABELS: Record<string, string> = {
  bollinger_rsi: "Bollinger + RSI",
  ema_rsi: "Cruce EMAs + RSI",
  mhi: "MHI + Anti-Doji",
  confluence: "Confluencia VIP",
  macd: "MACD (cruce de señal)",
  donchian: "Ruptura Donchian",
};

/** Texto con los parámetros que usa cada estrategia (para el resultado de la optimización). */
function describeParams(strategy: string, p: StrategyParams): string {
  const adx =
    p.adxFilter && p.adxFilter !== "off"
      ? ` · filtro ADX ${p.adxFilter === "trend" ? "≥" : "<"} ${p.adxThreshold ?? 25}`
      : "";
  if (strategy === "macd") return `MACD ${p.macdFast ?? 12}/${p.macdSlow ?? 26}/${p.macdSignal ?? 9}${adx}`;
  if (strategy === "donchian") return `Donchian ${p.donchianPeriod ?? 20} velas${adx}`;
  if (strategy === "ema_rsi") return `EMA ${p.emaFast}/${p.emaSlow}, RSI ${p.rsiPeriod}${adx}`;
  if (strategy === "mhi") return `RSI ${p.rsiPeriod}${adx}`;
  return `BB ${p.bbStd}σ, RSI ${p.rsiPeriod} (${p.rsiOversold}/${p.rsiOverbought})${adx}`;
}

const VERDICT_STYLE: Record<LabResult["verdict"]["level"], string> = {
  promising: "bg-emerald-500/10 border-emerald-500/40 text-emerald-200",
  no_edge: "bg-red-500/10 border-red-500/40 text-red-200",
  overfit: "bg-amber-500/10 border-amber-500/40 text-amber-200",
  insufficient: "bg-slate-800/60 border-slate-700 text-slate-200",
};

const fmtDate = (ts: number | null) =>
  ts ? new Date(ts * 1000).toLocaleString("es", { dateStyle: "short", timeStyle: "short" }) : "—";

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="p-3 rounded-xl bg-[#070b14] border border-slate-800 min-w-0">
      <p className="text-[10px] uppercase tracking-wider text-slate-500 truncate">{label}</p>
      <p className={`text-base sm:text-lg font-extrabold font-mono truncate ${tone ?? "text-slate-100"}`}>{value}</p>
      {hint && <p className="text-[10px] text-slate-500 truncate">{hint}</p>}
    </div>
  );
}

function EquityChart({ points }: { points: number[] }) {
  if (points.length < 2) return null;
  const w = 600;
  const h = 120;
  const min = Math.min(0, ...points);
  const max = Math.max(0, ...points);
  const span = max - min || 1;
  const x = (i: number) => (i / (points.length - 1)) * w;
  const y = (v: number) => h - ((v - min) / span) * h;
  const path = points.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const last = points[points.length - 1];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-28" preserveAspectRatio="none" role="img" aria-label="Curva de resultado acumulado">
      <line x1="0" x2={w} y1={y(0)} y2={y(0)} stroke="#334155" strokeDasharray="4 4" />
      <path d={path} fill="none" stroke={last >= 0 ? "#34d399" : "#f87171"} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function hourTone(b: Bucket, breakEven: number): string {
  if (b.trades < 10) return "bg-slate-900 text-slate-600 border-slate-800";
  if (b.winRate >= breakEven + 3) return "bg-emerald-500/25 text-emerald-200 border-emerald-500/40";
  if (b.winRate >= breakEven) return "bg-emerald-500/10 text-emerald-300 border-emerald-500/20";
  if (b.winRate >= breakEven - 5) return "bg-red-500/10 text-red-300 border-red-500/20";
  return "bg-red-500/25 text-red-200 border-red-500/40";
}

export function BacktestLab({
  pairs,
  defaultPair,
  defaultStrategy,
  defaultExpiration,
  isIqMode,
  historyPairs,
  notify,
}: {
  pairs: string[];
  defaultPair: string;
  defaultStrategy: string;
  defaultExpiration: number;
  isIqMode: boolean;
  historyPairs: { pair: string; candles: number; ageSec: number }[];
  notify: (type: "ok" | "err", text: string) => void;
}) {
  const [pair, setPair] = useState(defaultPair);
  const [strategy, setStrategy] = useState(defaultStrategy);
  const [expiration, setExpiration] = useState(defaultExpiration);
  const [optimize, setOptimize] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<LabResult | null>(null);

  const pairOptions = useMemo(() => {
    const set = new Set<string>([...historyPairs.map((h) => h.pair), ...pairs]);
    return Array.from(set);
  }, [historyPairs, pairs]);

  async function run() {
    setLoading(true);
    try {
      const res = await fetch("/api/bot/backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pair,
          strategy,
          expirationMinutes: expiration,
          optimize,
          tzOffsetMinutes: new Date().getTimezoneOffset(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setResult(null);
        notify("err", json.error || "No se pudo ejecutar el backtest.");
        return;
      }
      setResult(json as LabResult);
    } finally {
      setLoading(false);
    }
  }

  function exportCsv() {
    if (!result) return;
    const rows = [
      ["fecha", "direccion", "entrada", "salida", "resultado", "pnl_por_1usd"],
      ...result.recentTrades.map((t) => [
        new Date(t.timestamp * 1000).toISOString(),
        t.direction,
        String(t.entry),
        String(t.exit),
        t.result,
        String(t.pnl),
      ]),
    ];
    const blob = new Blob([rows.map((r) => r.join(",")).join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `backtest_${result.pair}_${result.strategy}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const r = result;
  const be = r?.full.breakEvenWinRate ?? 0;

  return (
    <section id="backtest-lab" className="rounded-2xl bg-[#0f1626] border border-slate-800 overflow-hidden scroll-mt-20">
      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold text-sm sm:text-base flex items-center gap-2">
          <FlaskConical className="w-4 h-4 text-cyan-400" />
          Laboratorio de Backtest
          <span className="text-[11px] font-normal text-slate-500">
            {isIqMode ? "velas reales de IQ Option" : "velas simuladas (modo simulador)"}
          </span>
        </h2>
        {isIqMode && (
          <span className="text-[11px] text-slate-400">
            {historyPairs.length
              ? historyPairs.map((h) => `${h.pair}: ${h.candles.toLocaleString("es")} velas`).join(" · ")
              : "Sin velas reales todavía: inicia el bot con el motor encendido."}
          </span>
        )}
      </div>

      <div className="p-4 sm:p-5 space-y-4">
        {/* Controles */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 items-end">
          <label className="text-[11px] text-slate-400 space-y-1">
            <span>Par</span>
            <select value={pair} onChange={(e) => setPair(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs text-slate-100">
              {pairOptions.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </label>
          <label className="text-[11px] text-slate-400 space-y-1">
            <span>Estrategia</span>
            <select value={strategy} onChange={(e) => setStrategy(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs text-slate-100">
              {Object.entries(STRATEGY_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </label>
          <label className="text-[11px] text-slate-400 space-y-1">
            <span>Expiración</span>
            <select value={expiration} onChange={(e) => setExpiration(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs text-slate-100">
              {[1, 2, 3, 5].map((m) => (
                <option key={m} value={m}>{m} vela{m > 1 ? "s" : ""}</option>
              ))}
            </select>
          </label>
          <label className="col-span-2 lg:col-span-1 flex items-center gap-2 text-[11px] text-slate-300 py-2 cursor-pointer">
            <input type="checkbox" checked={optimize} onChange={(e) => setOptimize(e.target.checked)} className="accent-cyan-500" />
            Optimizar parámetros (y validar fuera de muestra)
          </label>
          <button
            type="button"
            onClick={run}
            disabled={loading}
            className="col-span-2 lg:col-span-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 font-bold text-xs transition"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            {loading ? "Calculando..." : "Ejecutar backtest"}
          </button>
        </div>

        {!r && (
          <p className="text-xs text-slate-400 flex gap-2">
            <Info className="w-4 h-4 shrink-0 text-slate-500" />
            Prueba las mismas reglas que usa el motor sobre velas reales. Cada operación arriesga 1 USD para medir la
            ventaja de la estrategia sin que la gestión de capital la disfrace.
          </p>
        )}

        {r && (
          <>
            <p className="text-[11px] text-slate-400">
              <span className={`font-bold ${r.dataSource === "iq_real" ? "text-emerald-300" : "text-amber-300"}`}>
                {r.dataSource === "iq_real" ? "● Velas reales" : "● Velas simuladas"}
              </span>{" "}
              · {r.pair} · {STRATEGY_LABELS[r.strategy] ?? r.strategy} · {r.candlesEvaluated.toLocaleString("es")} velas
              ({fmtDate(r.fromTs)} → {fmtDate(r.toTs)}) · expiración {r.expirationMinutes} · payout {r.payoutPct}%{" "}
              {r.payoutSource === "iq_live" ? "(real)" : "(mínimo configurado)"}
            </p>

            <div className={`p-3.5 rounded-xl border ${VERDICT_STYLE[r.verdict.level]}`}>
              <p className="font-bold text-sm">{r.verdict.title}</p>
              <p className="text-xs opacity-90 mt-0.5 leading-relaxed">{r.verdict.detail}</p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
              <Stat label="Operaciones" value={String(r.full.trades)} hint={`${r.full.wins}G / ${r.full.losses}P / ${r.full.ties}E`} />
              <Stat
                label="Aciertos"
                value={`${r.full.winRate}%`}
                hint={`95%: ${r.full.winRateLow}–${r.full.winRateHigh}%`}
                tone={r.full.winRate > be ? "text-emerald-300" : "text-red-300"}
              />
              <Stat label="Necesario" value={`${be}%`} hint="para no perder" />
              <Stat label="p-value" value={r.full.pValue === null ? "—" : String(r.full.pValue)} hint="< 0.05 = poco probable por azar" />
              <Stat
                label="Por cada 1 USD"
                value={`${r.full.expectancy >= 0 ? "+" : ""}${r.full.expectancy.toFixed(3)}`}
                hint={`neto ${r.full.netUnits >= 0 ? "+" : ""}${r.full.netUnits} USD`}
                tone={r.full.expectancy >= 0 ? "text-emerald-300" : "text-red-300"}
              />
              <Stat label="Profit factor" value={r.full.profitFactor === null ? "—" : String(r.full.profitFactor)} hint="> 1 gana más de lo que pierde" />
              <Stat label="Caída máx." value={`${r.full.maxDrawdownUnits} USD`} hint="apostando 1 USD" />
              <Stat label="Rachas" value={`${r.full.maxConsecWins}G / ${r.full.maxConsecLosses}P`} hint="máximas seguidas" />
            </div>

            <div className="grid lg:grid-cols-2 gap-4">
              {/* Dentro vs fuera de muestra */}
              <div className="rounded-xl border border-slate-800 overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-[#070b14] text-slate-400">
                    <tr>
                      <th className="text-left font-semibold px-3 py-2">Validación</th>
                      <th className="text-right font-semibold px-3 py-2">Ops</th>
                      <th className="text-right font-semibold px-3 py-2">Aciertos</th>
                      <th className="text-right font-semibold px-3 py-2">p-value</th>
                      <th className="text-right font-semibold px-3 py-2">Neto</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono">
                    {([
                      [`Ajuste (70 %)${r.optimization.enabled ? " · optimizado" : ""}`, r.inSample],
                      [`Datos nuevos (30 %) desde ${fmtDate(r.splitTs)}`, r.outOfSample],
                    ] as const).map(([label, m]) => (
                      <tr key={label} className="border-t border-slate-800">
                        <td className="px-3 py-2 font-sans text-slate-300">{label}</td>
                        <td className="px-3 py-2 text-right">{m.trades}</td>
                        <td className={`px-3 py-2 text-right ${m.winRate > m.breakEvenWinRate ? "text-emerald-300" : "text-red-300"}`}>{m.winRate}%</td>
                        <td className="px-3 py-2 text-right">{m.pValue ?? "—"}</td>
                        <td className={`px-3 py-2 text-right ${m.netUnits >= 0 ? "text-emerald-300" : "text-red-300"}`}>{m.netUnits >= 0 ? "+" : ""}{m.netUnits}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="px-3 py-2 text-[11px] text-slate-500 border-t border-slate-800">
                  {r.optimization.enabled
                    ? `Se probaron ${r.optimization.combosTested} combinaciones en el tramo de ajuste y la mejor se aplicó a datos nuevos. Elegidos: ${describeParams(r.strategy, r.optimization.params)}. Fíate del resultado en datos nuevos.`
                    : "Mismos parámetros en ambos tramos. Si los aciertos cambian mucho entre tramos, el resultado es inestable."}
                </p>
              </div>

              {/* Curva */}
              <div className="rounded-xl border border-slate-800 p-3">
                <p className="text-[11px] text-slate-400 mb-1">Resultado acumulado (apostando 1 USD por operación)</p>
                <EquityChart points={r.equity} />
              </div>
            </div>

            {/* Catalogador por hora */}
            <div>
              <p className="text-[11px] text-slate-400 mb-1.5">
                Aciertos por hora (tu hora local). Verde = por encima del {be}% necesario; gris = menos de 10 operaciones
                (no concluyente). Ojo: elegir horas a posteriori también es sobreajuste.
              </p>
              <div className="grid grid-cols-6 sm:grid-cols-12 gap-1">
                {r.byHour.map((b) => (
                  <div key={b.key} className={`rounded-lg border px-1 py-1.5 text-center ${hourTone(b, be)}`} title={`${b.trades} ops · ${b.wins}G/${b.losses}P · neto ${b.netUnits}`}>
                    <p className="text-[10px] opacity-80">{b.key.padStart(2, "0")}h</p>
                    <p className="text-[11px] font-bold font-mono">{b.trades ? `${b.winRate.toFixed(0)}%` : "—"}</p>
                    <p className="text-[9px] opacity-70">{b.trades}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Por día */}
            {r.byDay.length > 0 && (
              <div className="rounded-xl border border-slate-800 overflow-x-auto">
                <table className="w-full text-xs min-w-[420px]">
                  <thead className="bg-[#070b14] text-slate-400">
                    <tr>
                      <th className="text-left font-semibold px-3 py-2">Día</th>
                      <th className="text-right font-semibold px-3 py-2">Ops</th>
                      <th className="text-right font-semibold px-3 py-2">G / P</th>
                      <th className="text-right font-semibold px-3 py-2">Aciertos</th>
                      <th className="text-right font-semibold px-3 py-2">Neto</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono">
                    {r.byDay.slice(-14).reverse().map((d) => (
                      <tr key={d.key} className="border-t border-slate-800">
                        <td className="px-3 py-1.5 font-sans text-slate-300">{d.key}</td>
                        <td className="px-3 py-1.5 text-right">{d.trades}</td>
                        <td className="px-3 py-1.5 text-right">{d.wins} / {d.losses}</td>
                        <td className={`px-3 py-1.5 text-right ${d.winRate > be ? "text-emerald-300" : "text-red-300"}`}>{d.winRate}%</td>
                        <td className={`px-3 py-1.5 text-right ${d.netUnits >= 0 ? "text-emerald-300" : "text-red-300"}`}>{d.netUnits >= 0 ? "+" : ""}{d.netUnits}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-slate-500 leading-relaxed max-w-3xl">
                Simulación: entrada al cierre de la vela de la señal y salida al cierre de la vela de expiración, sin
                operaciones solapadas. Las reglas son las mismas del motor (verificado con una prueba de paridad). El
                payout real puede variar en cada entrada y el retraso de la orden no se simula.
              </p>
              <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 transition">
                <Download className="w-3.5 h-3.5" /> Exportar CSV (últimas {r.recentTrades.length})
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
