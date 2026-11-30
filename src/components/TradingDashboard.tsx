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
  FlaskConical,
  Copy,
  Radio,
  Eye,
  EyeOff,
} from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { CandlestickChart } from "./CandlestickChart";
import type { Candle, SignalAnalysis } from "@/lib/indicators";
import type { StrategyParams } from "@/db/schema";
import type { RiskDecision } from "@/lib/risk";

interface BotConfigDTO {
  id: string;
  iqAuthMethod: string;
  iqEmail: string | null;
  hasIqPassword: boolean;
  hasIqSsid: boolean;
  iqTwoFactorCode: string | null;
  accountType: string;
  executionMode: string;
  isRunning: boolean;
  marketTypes: string[];
  activePairs: string[];
  preferOtc: boolean;
  useTradersMood: boolean;
  minMoodPct: number;
  candleSyncMode: boolean;
  webhookToken: string | null;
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

interface RadarItem {
  basePair: string;
  pair: string;
  payoutPct: number;
  rsi: number;
  moodCallPct: number;
  signal: "CALL" | "PUT" | null;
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

interface BacktestResult {
  pair: string;
  strategy: string;
  candlesEvaluated: number;
  initialCapital: number;
  finalBalance: number;
  netProfit: number;
  roiPct: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number;
  maxDrawdownPct: number;
  equityCurve: { step: number; balance: number }[];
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
    tradersMoodCallPct: number;
    radar: RadarItem[];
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
  const [activeTab, setActiveTab] = useState<
    "strategy" | "risk" | "lab" | "broker"
  >("strategy");
  const [saving, setSaving] = useState(false);
  const [ticking, setTicking] = useState(false);
  const [btLoading, setBtLoading] = useState(false);
  const [btResult, setBtResult] = useState<BacktestResult | null>(null);
  const [toast, setToast] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const [form, setForm] = useState<BotConfigDTO | null>(null);
  const [iqPasswordInput, setIqPasswordInput] = useState("");
  const [iqSsidInput, setIqSsidInput] = useState("");
  const [showIqPassword, setShowIqPassword] = useState(false);
  const [showIqSsid, setShowIqSsid] = useState(false);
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
        // Ignore transient poll errors
      }
    },
    [selectedPair, router]
  );

  useEffect(() => {
    fetchState(true);
  }, [fetchState]);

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
      if (iqSsidInput.trim().length > 0) {
        payload.iqSsid = iqSsidInput.trim();
      }

      const res = await fetch("/api/bot/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        notify("err", errJson.error || "Error al guardar la configuración.");
      } else {
        setIqPasswordInput("");
        setIqSsidInput("");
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
          `Operación Demo ${json.openedTrade.direction} en ${json.openedTrade.asset} (${json.openedTrade.stakeAmount} USD).`
        );
      }
      await fetchState(false);
    } finally {
      setTicking(false);
    }
  }

  async function handleRunBacktest() {
    if (!data || !form) return;
    setBtLoading(true);
    try {
      const res = await fetch("/api/bot/backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pair: data.marketPreview.pair,
          strategy: form.strategy,
          initialCapital: data.config.currentBalance,
          candles: 180,
        }),
      });
      if (res.ok) {
        const json: BacktestResult = await res.json();
        setBtResult(json);
        notify(
          "ok",
          `Backtest completado: ${json.totalTrades} trades (${json.winRate}% Win Rate).`
        );
      }
    } finally {
      setBtLoading(false);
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
      notify(
        "ok",
        `Saldo Demo ajustado a ${amount.toLocaleString("en-US")} USD.`
      );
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
      <div className="min-h-[100dvh] flex items-center justify-center bg-[#070b14] text-slate-300 gap-3 px-4 text-center">
        <RefreshCw className="w-5 h-5 animate-spin text-emerald-400 shrink-0" />
        <span className="text-sm">Cargando estación de trading BOT-IQ...</span>
      </div>
    );
  }

  const { config, stats, marketPreview, trades } = data;
  const dailyPnlUsd =
    Math.round((config.currentBalance - config.startingDayBalance) * 100) / 100;
  const dailyPnlPct = stats.riskPreview.dailyPnlPct;
  const callMood = marketPreview.tradersMoodCallPct ?? 54;
  const putMood = 100 - callMood;

  return (
    <div className="min-h-[100dvh] bg-[#070b14] text-slate-100 pb-28 sm:pb-14">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#070b14]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-3.5 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center shrink-0">
              <Activity className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <span className="font-bold text-sm sm:text-base tracking-tight whitespace-nowrap">
                  BOT-IQ <span className="text-emerald-400">Pro</span>
                </span>
                <span
                  className={`text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${
                    config.accountType === "PRACTICE"
                      ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                      : "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                  }`}
                >
                  {config.accountType === "PRACTICE" ? "DEMO" : "REAL"}
                </span>
                <span className="hidden md:inline-flex text-[11px] px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-300">
                  {config.executionMode === "CLOUD_DEMO"
                    ? "Simulador Nube"
                    : "Motor IQ Option v2"}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                {user.name} · {user.email}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {user.isAdmin && (
              <Link
                href="/admin"
                title="Panel de Administrador"
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-xs font-bold text-amber-300 transition"
              >
                <Shield className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                <span className="hidden sm:inline">Panel Admin</span>
              </Link>
            )}

            {config.executionMode === "CLOUD_DEMO" && (
              <button
                onClick={handleForceDemoTrade}
                disabled={ticking}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-cyan-300 transition"
              >
                <Zap className="w-3.5 h-3.5" />
                {ticking ? "Simulando..." : "Probar Demo"}
              </button>
            )}

            <button
              onClick={handleToggleBot}
              disabled={saving}
              className={`hidden sm:inline-flex items-center gap-2 px-4 py-2 rounded-xl font-bold text-sm transition shadow-lg ${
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

      {/* Toast Notification */}
      {toast && (
        <div className="max-w-7xl mx-auto px-3.5 sm:px-6 mt-3">
          <div
            className={`p-3 rounded-xl border flex items-start sm:items-center gap-2.5 text-xs sm:text-sm ${
              toast.type === "ok"
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                : "bg-red-500/10 border-red-500/30 text-red-300"
            }`}
          >
            {toast.type === "ok" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
            )}
            <span>{toast.text}</span>
          </div>
        </div>
      )}

      <main className="max-w-7xl mx-auto px-3.5 sm:px-6 mt-4 sm:mt-6 space-y-4 sm:space-y-6">
        {/* Live Engine Status Bar */}
        <div className="p-3 sm:p-3.5 rounded-2xl bg-[#0f1626] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-start sm:items-center gap-2 text-xs sm:text-sm">
            <span
              className={`w-2.5 h-2.5 rounded-full shrink-0 mt-1 sm:mt-0 ${
                config.isRunning
                  ? "bg-emerald-400 animate-ping"
                  : config.workerStatus === "paused_risk"
                    ? "bg-amber-400"
                    : "bg-slate-500"
              }`}
            />
            <span className="text-slate-300 leading-snug">
              <strong className="text-slate-100">Estado:</strong>{" "}
              {config.workerMessage || "En espera"}
            </span>
          </div>
          <div className="text-[11px] sm:text-xs text-slate-400 font-mono flex items-center gap-3 pl-4 sm:pl-0">
            <span>
              RSI({config.strategyParams.rsiPeriod}):{" "}
              <strong className="text-cyan-300">
                {marketPreview.analysis.indicators.rsi ?? "--"}
              </strong>
            </span>
            <span>
              Señal:{" "}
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
            </span>
          </div>
        </div>

        {/* 2x2 Mobile / 4-col Desktop KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
          <div className="p-3.5 sm:p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="flex items-center justify-between text-[10px] sm:text-xs text-slate-400 mb-1">
              <span className="truncate">BALANCE ({config.accountType})</span>
              <Wallet className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-400 shrink-0" />
            </div>
            <div className="text-base sm:text-2xl font-extrabold font-mono tracking-tight truncate">
              {config.currentBalance.toLocaleString("en-US", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}{" "}
              <span className="text-[10px] sm:text-sm font-semibold text-slate-400">
                USD
              </span>
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-1">
              {[100, 500, 1000, 10000].map((amt) => (
                <button
                  key={amt}
                  onClick={() => handleResetDemo(amt, false)}
                  className="px-1.5 sm:px-2 py-0.5 rounded bg-slate-800/90 hover:bg-slate-700 text-[10px] sm:text-[11px] text-slate-300 transition"
                >
                  {amt >= 1000 ? `${amt / 1000}k` : amt}
                </button>
              ))}
            </div>
          </div>

          <div className="p-3.5 sm:p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="flex items-center justify-between text-[10px] sm:text-xs text-slate-400 mb-1">
              <span className="truncate">PNL DEL DÍA</span>
              {dailyPnlUsd >= 0 ? (
                <TrendingUp className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-400 shrink-0" />
              ) : (
                <TrendingDown className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-red-400 shrink-0" />
              )}
            </div>
            <div
              className={`text-base sm:text-2xl font-extrabold font-mono truncate ${
                dailyPnlUsd >= 0 ? "text-emerald-400" : "text-red-400"
              }`}
            >
              {dailyPnlUsd >= 0 ? "+" : ""}
              {dailyPnlUsd.toFixed(2)}
              <span className="text-[10px] sm:text-sm ml-1">
                ({dailyPnlPct >= 0 ? "+" : ""}
                {dailyPnlPct.toFixed(1)}%)
              </span>
            </div>
            <p className="text-[10px] sm:text-xs text-slate-400 mt-2.5 truncate">
              TP: <span className="text-emerald-400">+{config.dailyStopWinPct}%</span>{" "}
              · SL: <span className="text-red-400">-{config.dailyStopLossPct}%</span>
            </p>
          </div>

          <div className="p-3.5 sm:p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="flex items-center justify-between text-[10px] sm:text-xs text-slate-400 mb-1">
              <span className="truncate">WIN RATE</span>
              <Award className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-cyan-400 shrink-0" />
            </div>
            <div className="text-base sm:text-2xl font-extrabold font-mono">
              {stats.winRate.toFixed(1)}%
            </div>
            <p className="text-[10px] sm:text-xs text-slate-400 mt-2.5 truncate">
              <strong className="text-emerald-400">{stats.wins}W</strong> /{" "}
              <strong className="text-red-400">{stats.losses}L</strong> ·{" "}
              <strong className="text-amber-300">{stats.openTrades}</strong> act
            </p>
          </div>

          <div className="p-3.5 sm:p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="flex items-center justify-between text-[10px] sm:text-xs text-slate-400 mb-1">
              <span className="truncate">PRÓX. ENTRADA</span>
              <Gauge className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-indigo-400 shrink-0" />
            </div>
            <div className="text-base sm:text-2xl font-extrabold font-mono text-indigo-300 truncate">
              {stats.riskPreview.stakeAmount.toFixed(2)}{" "}
              <span className="text-[10px] sm:text-sm font-normal text-slate-400">
                USD
              </span>
            </div>
            <p className="text-[10px] sm:text-xs text-slate-400 mt-2.5 truncate">
              {config.sizingMode === "percent_balance"
                ? `${config.riskPercent}% saldo`
                : config.sizingMode.toUpperCase()}{" "}
              · SL disp: {stats.riskPreview.remainingLossBudget.toFixed(0)}
            </p>
          </div>
        </div>

        {/* Live Multi-Asset Market Radar (Payouts + Traders Mood + Signals) */}
        {marketPreview.radar && marketPreview.radar.length > 0 && (
          <div className="flex lg:grid lg:grid-cols-6 gap-2.5 overflow-x-auto no-scrollbar pb-1">
            {marketPreview.radar.map((item) => {
              const active = selectedPair === item.basePair;
              return (
                <button
                  key={item.basePair}
                  type="button"
                  onClick={() => setSelectedPair(item.basePair)}
                  className={`min-w-[148px] lg:min-w-0 p-3 rounded-xl border text-left transition shrink-0 ${
                    active
                      ? "bg-emerald-500/10 border-emerald-500/50"
                      : "bg-[#0f1626] border-slate-800 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="font-bold text-xs text-slate-100 truncate">
                      {item.pair}
                    </span>
                    <span className="text-[10px] font-mono font-bold text-emerald-400">
                      {item.payoutPct}%
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                    <span>RSI {item.rsi.toFixed(0)}</span>
                    <span
                      className={
                        item.signal === "CALL"
                          ? "text-emerald-400 font-bold"
                          : item.signal === "PUT"
                            ? "text-red-400 font-bold"
                            : "text-slate-500"
                      }
                    >
                      {item.signal ?? "ESP"}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full rounded-full bg-red-500/40 overflow-hidden">
                    <div
                      className="h-full bg-emerald-400"
                      style={{ width: `${item.moodCallPct}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Chart + Control Center Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6">
          {/* Live Candlestick & Traders Mood */}
          <div className="lg:col-span-7 p-4 sm:p-5 rounded-2xl bg-[#0f1626] border border-slate-800 flex flex-col justify-between">
            <div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-3.5">
                <h2 className="font-bold text-sm sm:text-base flex items-center gap-2">
                  <Activity className="w-4 h-4 text-emerald-400 shrink-0" />
                  Velas, Bollinger & Traders Mood
                </h2>
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  {AVAILABLE_PAIRS.map((p) => (
                    <button
                      key={p}
                      onClick={() => setSelectedPair(p)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition ${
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

              {/* IQ Option Traders Mood Sentiment Gauge */}
              <div className="mt-3.5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-semibold">
                  <span className="text-emerald-400 flex items-center gap-1">
                    <Radio className="w-3 h-3" /> Traders Mood CALL: {callMood}%
                  </span>
                  <span className="text-red-400">PUT: {putMood}%</span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-red-500/80 overflow-hidden flex">
                  <div
                    className="h-full bg-emerald-400 transition-all duration-500"
                    style={{ width: `${callMood}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="mt-3.5 p-3 rounded-xl bg-[#070b14] border border-slate-800/90 text-xs text-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
              <span className="leading-relaxed">
                <strong>Diagnóstico ({config.strategy.toUpperCase()}):</strong>{" "}
                {marketPreview.analysis.reason}
              </span>
              <span className="font-mono text-[11px] text-slate-400 shrink-0">
                Confianza: {marketPreview.analysis.confidence}%
              </span>
            </div>
          </div>

          {/* 4-Tab Configuration Center */}
          <div className="lg:col-span-5 p-4 sm:p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#070b14] border border-slate-800 mb-4">
              <button
                type="button"
                onClick={() => setActiveTab("strategy")}
                className={`py-2 px-1.5 rounded-lg text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 transition ${
                  activeTab === "strategy"
                    ? "bg-emerald-500 text-slate-950"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Sliders className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Estrategia</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("risk")}
                className={`py-2 px-1.5 rounded-lg text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 transition ${
                  activeTab === "risk"
                    ? "bg-emerald-500 text-slate-950"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Settings2 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Riesgo</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("lab")}
                className={`py-2 px-1.5 rounded-lg text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 transition ${
                  activeTab === "lab"
                    ? "bg-emerald-500 text-slate-950"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <FlaskConical className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Lab/API</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("broker")}
                className={`py-2 px-1.5 rounded-lg text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 transition ${
                  activeTab === "broker"
                    ? "bg-emerald-500 text-slate-950"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <KeyRound className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">IQ Option</span>
              </button>
            </div>

            <form onSubmit={handleSaveConfig} className="space-y-3.5 text-sm">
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
                            className={`px-3 py-2.5 rounded-xl border text-xs font-semibold text-left transition ${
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
                      className="w-full px-3 py-2.5 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-sm"
                    >
                      <option value="bollinger_rsi">
                        Bandas de Bollinger + RSI (Reversión)
                      </option>
                      <option value="ema_rsi">
                        Cruce EMAs (9/21) + RSI (Tendencia)
                      </option>
                      <option value="mhi">
                        Patrón MHI + Anti-Doji (Binarias/OTC)
                      </option>
                      <option value="confluence">
                        Confluencia VIP (BB + Mecha + RSI)
                      </option>
                    </select>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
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
                        className="w-full px-2 py-2.5 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs"
                      >
                        <option value={60}>1m</option>
                        <option value={300}>5m</option>
                        <option value={900}>15m</option>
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
                        className="w-full px-2 py-2.5 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs"
                      >
                        <option value={1}>1 Min</option>
                        <option value={5}>5 Min</option>
                        <option value={15}>15 Min</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Payout %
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
                        className="w-full px-2.5 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs"
                      />
                    </div>
                  </div>

                  <div className="space-y-2 pt-1">
                    <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.useTradersMood}
                        onChange={(e) =>
                          setForm({ ...form, useTradersMood: e.target.checked })
                        }
                        className="rounded accent-emerald-500 mt-0.5"
                      />
                      <span>
                        Confirmar entradas con{" "}
                        <strong>Traders Mood ({form.minMoodPct}%+)</strong>
                      </span>
                    </label>

                    <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.candleSyncMode}
                        onChange={(e) =>
                          setForm({ ...form, candleSyncMode: e.target.checked })
                        }
                        className="rounded accent-emerald-500 mt-0.5"
                      />
                      <span>
                        Sincronizar a apertura exacta de vela (
                        <code>:00s</code> sin repintado)
                      </span>
                    </label>

                    <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.preferOtc}
                        onChange={(e) =>
                          setForm({ ...form, preferOtc: e.target.checked })
                        }
                        className="rounded accent-emerald-500 mt-0.5"
                      />
                      <span>Cambiar automáticamente a pares OTC</span>
                    </label>
                  </div>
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
                      className="w-full px-3 py-2.5 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-sm"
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

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Riesgo (% Saldo)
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
                        className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Monto Fijo (USD)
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
                        className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-emerald-400 mb-1">
                        Stop Win Diario (%)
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
                        className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-red-400 mb-1">
                        Stop Loss Diario (%)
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
                        className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs"
                      />
                    </div>
                  </div>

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
                        className="w-full px-3 py-2 rounded-lg bg-[#0f1626] border border-slate-700 text-base sm:text-xs"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          handleResetDemo(Number(customDemoAmount) || 1000, true)
                        }
                        className="shrink-0 inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Aplicar
                      </button>
                    </div>
                  </div>
                </>
              )}

              {activeTab === "lab" && (
                <div className="space-y-3.5">
                  <div className="p-3.5 rounded-xl bg-[#070b14] border border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-200">
                        Backtester Cuantitativo (180 Velas)
                      </span>
                      <button
                        type="button"
                        disabled={btLoading}
                        onClick={handleRunBacktest}
                        className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs transition"
                      >
                        {btLoading ? "Calculando..." : "Simular Estrategia"}
                      </button>
                    </div>

                    {btResult ? (
                      <div className="grid grid-cols-2 gap-2 pt-1 text-xs font-mono">
                        <div className="p-2 rounded-lg bg-[#0f1626] border border-slate-800">
                          <span className="text-[10px] text-slate-400 block">
                            WIN RATE ({btResult.totalTrades} OPS)
                          </span>
                          <strong className="text-emerald-400">
                            {btResult.winRate}% ({btResult.wins}W/
                            {btResult.losses}L)
                          </strong>
                        </div>
                        <div className="p-2 rounded-lg bg-[#0f1626] border border-slate-800">
                          <span className="text-[10px] text-slate-400 block">
                            RETORNO / MAX DD
                          </span>
                          <strong
                            className={
                              btResult.netProfit >= 0
                                ? "text-emerald-400"
                                : "text-red-400"
                            }
                          >
                            {btResult.roiPct >= 0 ? "+" : ""}
                            {btResult.roiPct}% (DD {btResult.maxDrawdownPct}%)
                          </strong>
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-400">
                        Evalúa cómo rinde {form.strategy.toUpperCase()} en{" "}
                        {marketPreview.pair} con tu riesgo actual antes de
                        operar.
                      </p>
                    )}
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#070b14] border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-200">
                        Webhook API (TradingView / Señales)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (config.webhookToken) {
                            navigator.clipboard.writeText(config.webhookToken);
                            notify("ok", "Token de Webhook copiado.");
                          }
                        }}
                        className="inline-flex items-center gap-1 text-[11px] text-emerald-400 hover:text-emerald-300 font-semibold"
                      >
                        <Copy className="w-3 h-3" /> Copiar Token
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Envía alertas <code>POST /api/bot/webhook</code> con tu
                      token para ejecutar entradas automáticas con tu gestión de
                      riesgo:
                    </p>
                    <pre className="p-2 rounded-lg bg-[#0f1626] text-[10px] text-cyan-300 overflow-x-auto font-mono">
                      {`{"token":"${config.webhookToken?.slice(0, 14)}...","asset":"EURUSD","direction":"CALL"}`}
                    </pre>
                  </div>
                </div>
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
                      className="w-full px-3 py-2.5 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs"
                    >
                      <option value="CLOUD_DEMO">
                        Simulador Demo en Nube (Directo en Vercel)
                      </option>
                      <option value="IQ_WORKER">
                        Conexión Directa IQ Option (Motor Python v2)
                      </option>
                    </select>
                  </div>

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

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Método de Autenticación IQ Option
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setForm({ ...form, iqAuthMethod: "PASSWORD" })
                        }
                        className={`py-2 rounded-xl border text-xs font-semibold ${
                          form.iqAuthMethod === "PASSWORD"
                            ? "bg-cyan-500/15 border-cyan-500/50 text-cyan-300"
                            : "bg-[#070b14] border-slate-800 text-slate-400"
                        }`}
                      >
                        Correo + Clave
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setForm({ ...form, iqAuthMethod: "SSID" })
                        }
                        className={`py-2 rounded-xl border text-xs font-semibold ${
                          form.iqAuthMethod === "SSID"
                            ? "bg-cyan-500/15 border-cyan-500/50 text-cyan-300"
                            : "bg-[#070b14] border-slate-800 text-slate-400"
                        }`}
                      >
                        Token Sesión SSID
                      </button>
                    </div>
                  </div>

                  {form.iqAuthMethod === "SSID" ? (
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Token Cookie / WebSocket SSID{" "}
                        {config.hasIqSsid && (
                          <span className="text-emerald-400">
                            (✓ SSID Cifrado)
                          </span>
                        )}
                      </label>
                      <div className="relative">
                        <input
                          type={showIqSsid ? "text" : "password"}
                          value={iqSsidInput}
                          onChange={(e) => setIqSsidInput(e.target.value)}
                          placeholder={
                            config.hasIqSsid
                              ? "•••••••• (SSID guardado, vacío para conservar)"
                              : 'Pega tu ssid o 42["ssid","..."]'
                          }
                          className="w-full pl-3 pr-10 py-2.5 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs"
                        />
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => setShowIqSsid((prev) => !prev)}
                          aria-label={showIqSsid ? "Ocultar SSID" : "Ver SSID"}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 transition"
                        >
                          {showIqSsid ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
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
                          className="w-full px-3 py-2.5 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs"
                        />
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <div className="col-span-2">
                          <label className="block text-[11px] text-slate-400 mb-1">
                            Clave{" "}
                            {config.hasIqPassword && (
                              <span className="text-emerald-400">(✓ AES)</span>
                            )}
                          </label>
                          <div className="relative">
                            <input
                              type={showIqPassword ? "text" : "password"}
                              value={iqPasswordInput}
                              onChange={(e) =>
                                setIqPasswordInput(e.target.value)
                              }
                              placeholder={
                                config.hasIqPassword
                                  ? "••••••••"
                                  : "Contraseña IQ"
                              }
                              className="w-full pl-3 pr-9 py-2.5 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs"
                            />
                            <button
                              type="button"
                              tabIndex={-1}
                              onClick={() => setShowIqPassword((prev) => !prev)}
                              aria-label={
                                showIqPassword ? "Ocultar clave" : "Ver clave"
                              }
                              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 transition"
                            >
                              {showIqPassword ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">
                            2FA (Opc.)
                          </label>
                          <input
                            type="text"
                            value={form.iqTwoFactorCode || ""}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                iqTwoFactorCode: e.target.value,
                              })
                            }
                            placeholder="SMS/App"
                            className="w-full px-2.5 py-2.5 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs"
                          />
                        </div>
                      </div>
                    </>
                  )}
                </>
              )}

              <button
                type="submit"
                disabled={saving}
                className="w-full py-3 sm:py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-bold text-xs uppercase tracking-wider transition"
              >
                {saving ? "Guardando cambios..." : "Guardar Configuración"}
              </button>
            </form>
          </div>
        </div>

        {/* Live Trade Log: Mobile Cards (< md) + Desktop Table (>= md) */}
        <div className="rounded-2xl bg-[#0f1626] border border-slate-800 overflow-hidden">
          <div className="px-4 sm:px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-2">
            <h2 className="font-bold text-sm sm:text-base">
              Historial de Operaciones
            </h2>
            <span className="text-[11px] sm:text-xs text-slate-400">
              {trades.length} recientes
            </span>
          </div>

          {trades.length === 0 ? (
            <div className="py-10 px-4 text-center text-slate-500 text-xs sm:text-sm">
              Aún no hay operaciones. Pulsa{" "}
              <strong className="text-emerald-400">Iniciar Bot</strong> o{" "}
              <strong className="text-cyan-300">Probar Demo</strong> para
              comenzar.
            </div>
          ) : (
            <>
              {/* Mobile Cards View */}
              <div className="md:hidden divide-y divide-slate-800/80">
                {trades.map((t) => {
                  const isCall =
                    t.direction === "CALL" || t.direction === "BUY";
                  return (
                    <div key={t.id} className="p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-bold font-mono text-sm text-slate-100">
                            {t.asset}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-bold font-mono ${
                              isCall
                                ? "bg-emerald-500/15 text-emerald-400"
                                : "bg-red-500/15 text-red-400"
                            }`}
                          >
                            {isCall ? "▲ " : "▼ "}
                            {t.direction}
                          </span>
                          <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                            {t.marketType}
                          </span>
                        </div>

                        <span
                          className={`font-mono font-bold text-sm ${
                            t.status === "OPEN"
                              ? "text-amber-300"
                              : t.profit > 0
                                ? "text-emerald-400"
                                : t.profit < 0
                                  ? "text-red-400"
                                  : "text-slate-400"
                          }`}
                        >
                          {t.status === "OPEN"
                            ? "EN CURSO"
                            : `${t.profit >= 0 ? "+" : ""}${t.profit.toFixed(2)} USD`}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                        <span>
                          Monto:{" "}
                          <strong className="text-slate-200">
                            {t.stakeAmount.toFixed(2)} USD
                          </strong>{" "}
                          ({t.payoutPct}%)
                        </span>
                        <span>
                          {new Date(t.openedAt).toLocaleTimeString("es-CO", {
                            hour: "2-digit",
                            minute: "2-digit",
                            second: "2-digit",
                          })}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span>
                          {t.strategy}
                          {t.martingaleStep > 0
                            ? ` (MG${t.martingaleStep})`
                            : ""}
                        </span>
                        <span className="font-mono">
                          {t.entryPrice} → {t.exitPrice ?? "..."}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table View */}
              <div className="hidden md:block overflow-x-auto">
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
                    {trades.map((t) => {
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
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </main>

      {/* Mobile Sticky Bottom Action Bar (< sm) */}
      <div className="sm:hidden fixed bottom-0 inset-x-0 z-40 bg-[#0b1120]/95 backdrop-blur-lg border-t border-slate-800 px-3.5 py-3 flex items-center gap-2.5">
        {config.executionMode === "CLOUD_DEMO" && (
          <button
            onClick={handleForceDemoTrade}
            disabled={ticking}
            className="flex-1 py-3 rounded-xl bg-slate-800 active:bg-slate-700 border border-slate-700 text-xs font-bold text-cyan-300 flex items-center justify-center gap-1.5"
          >
            <Zap className="w-4 h-4" />
            {ticking ? "Simulando..." : "Probar Demo"}
          </button>
        )}
        <button
          onClick={handleToggleBot}
          disabled={saving}
          className={`flex-[1.3] py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 shadow-lg ${
            config.isRunning
              ? "bg-red-500 text-white shadow-red-500/20"
              : "bg-emerald-500 text-slate-950 shadow-emerald-500/20"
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
      </div>
    </div>
  );
}
