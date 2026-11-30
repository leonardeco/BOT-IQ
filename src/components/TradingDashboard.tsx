"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  Play,
  Square,
  RefreshCw,
  ShieldAlert,
  Shield,
  TrendingUp,
  TrendingDown,
  Settings2,
  Sliders,
  KeyRound,
  LogOut,
  Zap,
  CheckCircle2,
  RotateCcw,
  Wallet,
  Award,
  Gauge,
} from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { CandlestickChart } from "./CandlestickChart";
import type { Candle, SignalAnalysis } from "@/lib/indicators";
import type { StrategyParams } from "@/db/schema";
import type { RiskDecision } from "@/lib/risk";

interface BotConfigDTO {
  id: string;
  iqEmail: string | null;
  hasIqPassword: boolean;
  accountType: string;
  executionMode: string;
  isRunning: boolean;
  marketTypes: string[];
  activePairs: string[];
  preferOtc: boolean;
  timeframeSeconds: number;
  expirationMinutes: number;
  minPayout: number;
  strategy: string;
  strategyParams: StrategyParams;
  sizingMode: string;
  riskPercent: number;
  fixedAmount: number;
  maxMartingaleSteps: number;
  martingaleMultiplier: number;
  sorosLevels: number;
  dailyStopWinPct: number;
  dailyStopLossPct: number;
  currentBalance: number;
  startingDayBalance: number;
  consecutiveLosses: number;
  consecutiveWins: number;
  workerStatus: string;
  workerMessage: string | null;
  lastHeartbeatAt: string | null;
}

interface TradeDTO {
  id: string;
  accountType: string;
  marketType: string;
  asset: string;
  direction: string;
  strategy: string;
  stakeAmount: number;
  payoutPct: number;
  entryPrice: number;
  exitPrice: number | null;
  expirationMinutes: number;
  martingaleStep: number;
  status: string;
  profit: number;
  indicatorsSnapshot?: {
    rsi?: number;
    reason?: string;
  };
  openedAt: string;
}

interface DashboardStateResponse {
  config: BotConfigDTO;
  stats: {
    totalTrades: number;
    openTrades: number;
    wins: number;
    losses: number;
    winRate: number;
    netProfit: number;
    riskPreview: RiskDecision;
  };
  marketPreview: {
    pair: string;
    candles: Candle[];
    analysis: SignalAnalysis;
  };
  trades: TradeDTO[];
}

const AVAILABLE_PAIRS = [
  "EURUSD",
  "GBPUSD",
  "USDJPY",
  "EURJPY",
  "BTCUSD",
  "ETHUSD",
  "XAUUSD",
];

const AVAILABLE_MARKETS = [
  { id: "binary", label: "Binarias / Turbo" },
  { id: "digital", label: "Digitales" },
  { id: "forex", label: "Forex (CFD)" },
  { id: "crypto", label: "Cripto" },
];

export function TradingDashboard({
  user,
}: {
  user: { id: string; name: string; email: string; isAdmin?: boolean };
}) {
  const router = useRouter();
  const [data, setData] = useState<DashboardStateResponse | null>(null);
  const [selectedPair, setSelectedPair] = useState("EURUSD");
  const [activeTab, setActiveTab] = useState<"strategy" | "risk" | "broker">(
    "strategy"
  );
  const [saving, setSaving] = useState(false);
  const [ticking, setTicking] = useState(false);
  const [toast, setToast] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Editable form state synced with config
  const [form, setForm] = useState<BotConfigDTO | null>(null);
  const [iqPasswordInput, setIqPasswordInput] = useState("");
  const [customDemoAmount, setCustomDemoAmount] = useState("10000");

  const notify = (type: "ok" | "err", text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4500);
  };

  const fetchState = useCallback(
    async (syncForm = false) => {
      try {
        const res = await fetch(
          `/api/bot/state?pair=${encodeURIComponent(selectedPair)}`,
          { cache: "no-store" }
        );
        if (res.status === 401) {
          router.push("/sign-in");
          return;
        }
        const json: DashboardStateResponse = await res.json();
        setData(json);
        setForm((prev) => (syncForm || !prev ? json.config : prev));
      } catch {
        // Ignore transient network hiccups during background poll
      }
    },
    [selectedPair, router]
  );

  useEffect(() => {
    fetchState(true);
  }, [fetchState]);

  // Poll live state + trigger Cloud Demo engine ticks while running in CLOUD_DEMO
  useEffect(() => {
    const interval = setInterval(async () => {
      if (
        data?.config.isRunning &&
        data?.config.executionMode === "CLOUD_DEMO"
      ) {
        await fetch("/api/bot/tick", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        }).catch(() => {});
      }
      await fetchState(false);
    }, 5000);

    return () => clearInterval(interval);
  }, [data?.config.isRunning, data?.config.executionMode, fetchState]);

  async function handleToggleBot() {
    if (!data) return;
    setSaving(true);
    try {
      const res = await fetch("/api/bot/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "toggle_bot",
          isRunning: !data.config.isRunning,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify("err", json.error || "No se pudo cambiar el estado del bot.");
      } else {
        notify(
          "ok",
          json.isRunning
            ? "Bot activado y monitoreando entradas."
            : "Bot pausado correctamente."
        );
        await fetchState(true);
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveConfig(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!form) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        ...form,
      };
      if (iqPasswordInput.trim().length > 0) {
        payload.iqPassword = iqPasswordInput.trim();
      }

      const res = await fetch("/api/bot/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        notify("err", "Error al guardar la configuración.");
      } else {
        setIqPasswordInput("");
        notify("ok", "Configuración guardada y sincronizada en tiempo real.");
        await fetchState(true);
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleForceDemoTrade() {
    setTicking(true);
    try {
      const res = await fetch("/api/bot/tick", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forceSignal: true }),
      });
      const json = await res.json();
      if (json.pausedByRisk) {
        notify("err", json.reason);
      } else if (json.openedTrade) {
        notify(
          "ok",
          `Operación Demo ${json.openedTrade.direction} ejecutada en ${json.openedTrade.asset} (${json.openedTrade.stakeAmount} USD).`
        );
      }
      await fetchState(false);
    } finally {
      setTicking(false);
    }
  }

  async function handleResetDemo(amount: number, clearHistory = false) {
    setSaving(true);
    try {
      await fetch("/api/bot/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reset_demo",
          demoBalance: amount,
          clearHistory,
        }),
      });
      setCustomDemoAmount(String(amount));
      notify("ok", `Saldo Demo ajustado a ${amount.toLocaleString("en-US")} USD.`);
      await fetchState(true);
    } finally {
      setSaving(false);
    }
  }

  async function handleSignOut() {
    await authClient.signOut();
    router.push("/sign-in");
    router.refresh();
  }

  if (!data || !form) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#070b14] text-slate-300 gap-3">
        <RefreshCw className="w-5 h-5 animate-spin text-emerald-400" />
        <span>Cargando estación de trading BOT-IQ...</span>
      </div>
    );
  }

  const { config, stats, marketPreview, trades } = data;
  const dailyPnlUsd =
    Math.round((config.currentBalance - config.startingDayBalance) * 100) / 100;
  const dailyPnlPct = stats.riskPreview.dailyPnlPct;

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100 pb-14">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#070b14]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center">
              <Activity className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold tracking-tight">
                  BOT-IQ <span className="text-emerald-400">Pro</span>
                </span>
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${
                    config.accountType === "PRACTICE"
                      ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                      : "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                  }`}
                >
                  {config.accountType === "PRACTICE" ? "CUENTA DEMO" : "CUENTA REAL"}
                </span>
                <span className="hidden md:inline-flex text-[11px] px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-300">
                  {config.executionMode === "CLOUD_DEMO"
                    ? "Simulador Nube"
                    : "Motor IQ Option"}
                </span>
              </div>
              <p className="text-xs text-slate-400 hidden sm:block">
                Sesión: {user.name} ({user.email})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {user.isAdmin && (
              <Link
                href="/admin"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-xs font-bold text-amber-300 transition"
              >
                <Shield className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Panel Admin</span>
              </Link>
            )}

            {config.executionMode === "CLOUD_DEMO" && (
              <button
                onClick={handleForceDemoTrade}
                disabled={ticking}
                title="Ejecuta un ciclo inmediato de prueba en Demo"
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-cyan-300 transition"
              >
                <Zap className="w-3.5 h-3.5" />
                {ticking ? "Simulando..." : "Probar Entrada Demo"}
              </button>
            )}

            <button
              onClick={handleToggleBot}
              disabled={saving}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl font-bold text-xs sm:text-sm transition shadow-lg ${
                config.isRunning
                  ? "bg-red-500 hover:bg-red-400 text-white shadow-red-500/20"
                  : "bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-emerald-500/20"
              }`}
            >
              {config.isRunning ? (
                <>
                  <Square className="w-4 h-4 fill-current" />
                  Detener Bot
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-current" />
                  Iniciar Bot
                </>
              )}
            </button>

            <button
              onClick={handleSignOut}
              title="Cerrar sesión"
              className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-white transition"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Notification Banner */}
      {toast && (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 mt-4">
          <div
            className={`p-3.5 rounded-xl border flex items-center gap-2.5 text-sm ${
              toast.type === "ok"
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                : "bg-red-500/10 border-red-500/30 text-red-300"
            }`}
          >
            {toast.type === "ok" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <ShieldAlert className="w-4 h-4 shrink-0" />
            )}
            <span>{toast.text}</span>
          </div>
        </div>
      )}

      <main className="max-w-7xl mx-auto px-4 sm:px-6 mt-6 space-y-6">
        {/* Live Engine Status Bar */}
        <div className="p-3.5 rounded-2xl bg-[#0f1626] border border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                config.isRunning
                  ? "bg-emerald-400 animate-ping"
                  : config.workerStatus === "paused_risk"
                    ? "bg-amber-400"
                    : "bg-slate-500"
              }`}
            />
            <span className="font-semibold text-slate-200">Estado:</span>
            <span className="text-slate-300">
              {config.workerMessage || "En espera"}
            </span>
          </div>
          <div className="text-xs text-slate-400 font-mono">
            RSI({config.strategyParams.rsiPeriod}):{" "}
            <strong className="text-cyan-300">
              {marketPreview.analysis.indicators.rsi ?? "--"}
            </strong>{" "}
            | Señal:{" "}
            <strong
              className={
                marketPreview.analysis.signal === "CALL"
                  ? "text-emerald-400"
                  : marketPreview.analysis.signal === "PUT"
                    ? "text-red-400"
                    : "text-slate-400"
              }
            >
              {marketPreview.analysis.signal ?? "NEUTRAL"}
            </strong>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
              <span>BALANCE ACTUAL ({config.accountType})</span>
              <Wallet className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="text-2xl font-extrabold font-mono tracking-tight">
              {config.currentBalance.toLocaleString("en-US", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}{" "}
              <span className="text-sm font-semibold text-slate-400">USD</span>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {[100, 500, 1000, 10000].map((amt) => (
                <button
                  key={amt}
                  onClick={() => handleResetDemo(amt, false)}
                  className="px-2 py-0.5 rounded bg-slate-800/90 hover:bg-slate-700 text-[11px] text-slate-300 transition"
                  title="Cambiar capital Demo para probar gestión de riesgo acorde al monto"
                >
                  Demo {amt}
                </button>
              ))}
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
              <span>RESULTADO DEL DÍA</span>
              {dailyPnlUsd >= 0 ? (
                <TrendingUp className="w-4 h-4 text-emerald-400" />
              ) : (
                <TrendingDown className="w-4 h-4 text-red-400" />
              )}
            </div>
            <div
              className={`text-2xl font-extrabold font-mono ${
                dailyPnlUsd >= 0 ? "text-emerald-400" : "text-red-400"
              }`}
            >
              {dailyPnlUsd >= 0 ? "+" : ""}
              {dailyPnlUsd.toFixed(2)} USD{" "}
              <span className="text-sm">
                ({dailyPnlPct >= 0 ? "+" : ""}
                {dailyPnlPct.toFixed(2)}%)
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-3">
              Meta: <span className="text-emerald-400">+{config.dailyStopWinPct}%</span>{" "}
              | Stop Loss:{" "}
              <span className="text-red-400">-{config.dailyStopLossPct}%</span>
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
              <span>EFECTIVIDAD (WIN RATE)</span>
              <Award className="w-4 h-4 text-cyan-400" />
            </div>
            <div className="text-2xl font-extrabold font-mono">
              {stats.winRate.toFixed(1)}%
            </div>
            <p className="text-xs text-slate-400 mt-3">
              Ganadas: <strong className="text-emerald-400">{stats.wins}</strong>{" "}
              | Perdidas: <strong className="text-red-400">{stats.losses}</strong>{" "}
              | Abiertas: <strong className="text-amber-300">{stats.openTrades}</strong>
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
              <span>PRÓXIMO MONTO (RIESGO)</span>
              <Gauge className="w-4 h-4 text-indigo-400" />
            </div>
            <div className="text-2xl font-extrabold font-mono text-indigo-300">
              {stats.riskPreview.stakeAmount.toFixed(2)}{" "}
              <span className="text-sm font-normal text-slate-400">USD</span>
            </div>
            <p className="text-xs text-slate-400 mt-3">
              Modo:{" "}
              <strong className="text-slate-200">
                {config.sizingMode === "percent_balance"
                  ? `${config.riskPercent}% del saldo`
                  : config.sizingMode.toUpperCase()}
              </strong>{" "}
              | Margen SL: {stats.riskPreview.remainingLossBudget.toFixed(2)} USD
            </p>
          </div>
        </div>

        {/* Chart + Control Center Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Live Candlestick & Indicators Chart */}
          <div className="lg:col-span-7 p-5 rounded-2xl bg-[#0f1626] border border-slate-800 flex flex-col justify-between">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <h2 className="font-bold text-base flex items-center gap-2">
                  <Activity className="w-4 h-4 text-emerald-400" />
                  Monitor de Velas & Bandas de Bollinger
                </h2>
                <div className="flex flex-wrap gap-1.5">
                  {AVAILABLE_PAIRS.map((p) => (
                    <button
                      key={p}
                      onClick={() => setSelectedPair(p)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition ${
                        selectedPair === p
                          ? "bg-emerald-500 text-slate-950"
                          : "bg-slate-900 text-slate-400 hover:text-white border border-slate-800"
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              <CandlestickChart
                candles={marketPreview.candles}
                pair={marketPreview.pair}
                bbPeriod={config.strategyParams.bbPeriod}
                bbStd={config.strategyParams.bbStd}
                emaFastPeriod={config.strategyParams.emaFast}
                emaSlowPeriod={config.strategyParams.emaSlow}
              />
            </div>

            <div className="mt-4 p-3 rounded-xl bg-[#070b14] border border-slate-800/90 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong>Diagnóstico ({config.strategy.toUpperCase()}):</strong>{" "}
                {marketPreview.analysis.reason}
              </span>
              <span className="font-mono text-slate-400">
                Confianza: {marketPreview.analysis.confidence}%
              </span>
            </div>
          </div>

          {/* Configuration Tabs */}
          <div className="lg:col-span-5 p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#070b14] border border-slate-800 mb-5">
              <button
                type="button"
                onClick={() => setActiveTab("strategy")}
                className={`py-2 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                  activeTab === "strategy"
                    ? "bg-emerald-500 text-slate-950"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Sliders className="w-3.5 h-3.5" />
                Estrategia
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("risk")}
                className={`py-2 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                  activeTab === "risk"
                    ? "bg-emerald-500 text-slate-950"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Settings2 className="w-3.5 h-3.5" />
                Riesgo
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("broker")}
                className={`py-2 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                  activeTab === "broker"
                    ? "bg-emerald-500 text-slate-950"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                IQ Option
              </button>
            </div>

            <form onSubmit={handleSaveConfig} className="space-y-4 text-sm">
              {activeTab === "strategy" && (
                <>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-400 mb-2">
                      Mercados Habilitados
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {AVAILABLE_MARKETS.map((m) => {
                        const checked = form.marketTypes.includes(m.id);
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              const next = checked
                                ? form.marketTypes.filter((x) => x !== m.id)
                                : [...form.marketTypes, m.id];
                              if (next.length > 0) {
                                setForm({ ...form, marketTypes: next });
                              }
                            }}
                            className={`px-3 py-2 rounded-xl border text-xs font-semibold text-left transition ${
                              checked
                                ? "bg-emerald-500/15 border-emerald-500/50 text-emerald-300"
                                : "bg-[#070b14] border-slate-800 text-slate-400"
                            }`}
                          >
                            {checked ? "✓ " : "+ "}
                            {m.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-400 mb-1.5">
                      Estrategia Principal
                    </label>
                    <select
                      value={form.strategy}
                      onChange={(e) =>
                        setForm({ ...form, strategy: e.target.value })
                      }
                      className="w-full px-3 py-2.5 rounded-xl bg-[#070b14] border border-slate-700 text-sm"
                    >
                      <option value="bollinger_rsi">
                        Bandas de Bollinger + RSI (Reversión Precisa)
                      </option>
                      <option value="ema_rsi">
                        Cruce EMAs (9/21) + Filtro RSI (Tendencia)
                      </option>
                      <option value="mhi">
                        Patrón MHI + Filtro Anti-Doji (Binarias / OTC)
                      </option>
                      <option value="confluence">
                        Confluencia VIP (Bollinger + Rechazo de Mecha + RSI)
                      </option>
                    </select>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Vela
                      </label>
                      <select
                        value={form.timeframeSeconds}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            timeframeSeconds: Number(e.target.value),
                          })
                        }
                        className="w-full px-2.5 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-xs"
                      >
                        <option value={60}>1 Minuto</option>
                        <option value={300}>5 Minutos</option>
                        <option value={900}>15 Minutos</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Expiración
                      </label>
                      <select
                        value={form.expirationMinutes}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            expirationMinutes: Number(e.target.value),
                          })
                        }
                        className="w-full px-2.5 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-xs"
                      >
                        <option value={1}>1 Min</option>
                        <option value={5}>5 Min</option>
                        <option value={15}>15 Min</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Payout Mín %
                      </label>
                      <input
                        type="number"
                        min={60}
                        max={95}
                        value={form.minPayout}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            minPayout: Number(e.target.value),
                          })
                        }
                        className="w-full px-2.5 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-xs"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        RSI Sobreventa (CALL)
                      </label>
                      <input
                        type="number"
                        min={10}
                        max={45}
                        value={form.strategyParams.rsiOversold}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            strategyParams: {
                              ...form.strategyParams,
                              rsiOversold: Number(e.target.value),
                            },
                          })
                        }
                        className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        RSI Sobrecompra (PUT)
                      </label>
                      <input
                        type="number"
                        min={55}
                        max={90}
                        value={form.strategyParams.rsiOverbought}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            strategyParams: {
                              ...form.strategyParams,
                              rsiOverbought: Number(e.target.value),
                            },
                          })
                        }
                        className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-xs"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={form.preferOtc}
                      onChange={(e) =>
                        setForm({ ...form, preferOtc: e.target.checked })
                      }
                      className="rounded accent-emerald-500"
                    />
                    Cambiar automáticamente a pares OTC si el mercado normal está
                    cerrado
                  </label>
                </>
              )}

              {activeTab === "risk" && (
                <>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-400 mb-1.5">
                      Cálculo de Posición (Acorde al Monto)
                    </label>
                    <select
                      value={form.sizingMode}
                      onChange={(e) =>
                        setForm({ ...form, sizingMode: e.target.value })
                      }
                      className="w-full px-3 py-2.5 rounded-xl bg-[#070b14] border border-slate-700 text-sm"
                    >
                      <option value="percent_balance">
                        Porcentaje Dinámico del Saldo (% Balance)
                      </option>
                      <option value="soros">
                        Soros (Interés Compuesto sobre Ganancias)
                      </option>
                      <option value="martingale">
                        Martingala Controlada (Con Tope Estricto)
                      </option>
                      <option value="fixed">Monto Fijo en USD</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Riesgo por Trade (% Saldo)
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="0.2"
                        max="20"
                        value={form.riskPercent}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            riskPercent: Number(e.target.value),
                          })
                        }
                        className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Monto Fijo Base (USD)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min="1"
                        value={form.fixedAmount}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            fixedAmount: Number(e.target.value),
                          })
                        }
                        className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-xs"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-emerald-400 mb-1">
                        Stop Win Diario (% Meta)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min="1"
                        max="100"
                        value={form.dailyStopWinPct}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            dailyStopWinPct: Number(e.target.value),
                          })
                        }
                        className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-red-400 mb-1">
                        Stop Loss Diario (% Máx)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min="1"
                        max="50"
                        value={form.dailyStopLossPct}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            dailyStopLossPct: Number(e.target.value),
                          })
                        }
                        className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-xs"
                      />
                    </div>
                  </div>

                  {form.sizingMode === "martingale" && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Máx. Niveles Martingala
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={3}
                          value={form.maxMartingaleSteps}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              maxMartingaleSteps: Number(e.target.value),
                            })
                          }
                          className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Multiplicador (Ej. 2.2x)
                        </label>
                        <input
                          type="number"
                          step="0.1"
                          min={1.6}
                          max={3.0}
                          value={form.martingaleMultiplier}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              martingaleMultiplier: Number(e.target.value),
                            })
                          }
                          className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-xs"
                        />
                      </div>
                    </div>
                  )}

                  <div className="p-3 rounded-xl bg-[#070b14] border border-slate-800 text-xs space-y-2">
                    <div className="font-semibold text-slate-300">
                      Ajustar Capital Demo Personalizado
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={10}
                        value={customDemoAmount}
                        onChange={(e) => setCustomDemoAmount(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg bg-[#0f1626] border border-slate-700 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          handleResetDemo(Number(customDemoAmount) || 1000, true)
                        }
                        className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reiniciar Demo
                      </button>
                    </div>
                  </div>
                </>
              )}

              {activeTab === "broker" && (
                <>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-400 mb-1.5">
                      Motor de Ejecución
                    </label>
                    <select
                      value={form.executionMode}
                      onChange={(e) =>
                        setForm({ ...form, executionMode: e.target.value })
                      }
                      className="w-full px-3 py-2.5 rounded-xl bg-[#070b14] border border-slate-700 text-xs"
                    >
                      <option value="CLOUD_DEMO">
                        Simulador Demo en Nube (Funciona directo en Vercel sin PC)
                      </option>
                      <option value="IQ_WORKER">
                        Conexión Directa IQ Option (Motor Python WebSocket)
                      </option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-400 mb-1.5">
                      Tipo de Cuenta en IQ Option
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setForm({ ...form, accountType: "PRACTICE" })
                        }
                        className={`py-2 rounded-xl border text-xs font-bold ${
                          form.accountType === "PRACTICE"
                            ? "bg-amber-500/20 border-amber-500 text-amber-300"
                            : "bg-[#070b14] border-slate-800 text-slate-400"
                        }`}
                      >
                        PRACTICE (Demo)
                      </button>
                      <button
                        type="button"
                        onClick={() => setForm({ ...form, accountType: "REAL" })}
                        className={`py-2 rounded-xl border text-xs font-bold ${
                          form.accountType === "REAL"
                            ? "bg-emerald-500/20 border-emerald-500 text-emerald-300"
                            : "bg-[#070b14] border-slate-800 text-slate-400"
                        }`}
                      >
                        REAL
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Correo de IQ Option
                    </label>
                    <input
                      type="email"
                      value={form.iqEmail || ""}
                      onChange={(e) =>
                        setForm({ ...form, iqEmail: e.target.value })
                      }
                      placeholder="correo-iqoption@ejemplo.com"
                      className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Clave de IQ Option{" "}
                      {config.hasIqPassword && (
                        <span className="text-emerald-400">
                          (✓ Cifrada con AES-256)
                        </span>
                      )}
                    </label>
                    <input
                      type="password"
                      value={iqPasswordInput}
                      onChange={(e) => setIqPasswordInput(e.target.value)}
                      placeholder={
                        config.hasIqPassword
                          ? "•••••••• (dejar vacío para conservar)"
                          : "Ingresa tu contraseña de IQ Option"
                      }
                      className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-xs"
                    />
                  </div>

                  <div className="p-3 rounded-xl bg-[#070b14] border border-slate-800 text-[11px] text-slate-400 leading-relaxed">
                    Para operar sobre tu cuenta real/practice de IQ Option sin
                    bloqueos de IP, ejecuta <code className="text-emerald-300">iniciar_motor_iq.bat</code>{" "}
                    en tu PC o despliega el contenedor <code className="text-cyan-300">worker/</code>. Se sincroniza
                    automáticamente con este panel.
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={saving}
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-bold text-xs uppercase tracking-wider transition"
              >
                {saving ? "Guardando cambios..." : "Guardar Configuración"}
              </button>
            </form>
          </div>
        </div>

        {/* Live Trade Log Table */}
        <div className="rounded-2xl bg-[#0f1626] border border-slate-800 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
            <h2 className="font-bold text-base">
              Historial de Operaciones en Tiempo Real
            </h2>
            <span className="text-xs text-slate-400">
              Últimas {trades.length} operaciones registradas
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#070b14] text-slate-400 uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4">Hora</th>
                  <th className="py-3 px-4">Activo</th>
                  <th className="py-3 px-4">Mercado</th>
                  <th className="py-3 px-4">Orden</th>
                  <th className="py-3 px-4">Estrategia</th>
                  <th className="py-3 px-4">Monto</th>
                  <th className="py-3 px-4">Payout</th>
                  <th className="py-3 px-4">Entrada / Salida</th>
                  <th className="py-3 px-4">Estado</th>
                  <th className="py-3 px-4 text-right">Resultado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {trades.length === 0 ? (
                  <tr>
                    <td
                      colSpan={10}
                      className="py-10 text-center text-slate-500 text-sm"
                    >
                      Aún no hay operaciones. Pulsa{" "}
                      <strong className="text-emerald-400">Iniciar Bot</strong> o{" "}
                      <strong className="text-cyan-300">
                        Probar Entrada Demo
                      </strong>{" "}
                      arriba para comenzar.
                    </td>
                  </tr>
                ) : (
                  trades.map((t) => {
                    const isCall =
                      t.direction === "CALL" || t.direction === "BUY";
                    return (
                      <tr
                        key={t.id}
                        className="hover:bg-slate-800/30 transition font-mono"
                      >
                        <td className="py-3 px-4 text-slate-400">
                          {new Date(t.openedAt).toLocaleTimeString("es-CO", {
                            hour: "2-digit",
                            minute: "2-digit",
                            second: "2-digit",
                          })}
                        </td>
                        <td className="py-3 px-4 font-bold text-slate-200">
                          {t.asset}
                        </td>
                        <td className="py-3 px-4 uppercase text-slate-400">
                          {t.marketType}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`px-2 py-0.5 rounded font-bold ${
                              isCall
                                ? "bg-emerald-500/15 text-emerald-400"
                                : "bg-red-500/15 text-red-400"
                            }`}
                          >
                            {isCall ? "▲ " : "▼ "}
                            {t.direction}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-sans text-slate-300">
                          {t.strategy}
                          {t.martingaleStep > 0 && (
                            <span className="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                              MG{t.martingaleStep}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-200">
                          {t.stakeAmount.toFixed(2)} USD
                        </td>
                        <td className="py-3 px-4 text-slate-400">
                          {t.payoutPct}%
                        </td>
                        <td className="py-3 px-4 text-slate-400">
                          {t.entryPrice} → {t.exitPrice ?? "..."}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                              t.status === "WIN"
                                ? "bg-emerald-500/20 text-emerald-300"
                                : t.status === "LOSS"
                                  ? "bg-red-500/20 text-red-300"
                                  : "bg-amber-500/20 text-amber-300"
                            }`}
                          >
                            {t.status}
                          </span>
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-bold ${
                            t.profit > 0
                              ? "text-emerald-400"
                              : t.profit < 0
                                ? "text-red-400"
                                : "text-slate-400"
                          }`}
                        >
                          {t.status === "OPEN"
                            ? "En curso..."
                            : `${t.profit >= 0 ? "+" : ""}${t.profit.toFixed(2)} USD`}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </main>
    </div>
  );
}
