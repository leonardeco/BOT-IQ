"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
  Bell,
  BellOff,
  Clock,
  ArrowUpCircle,
  ArrowDownCircle,
  Code2,
  MonitorSmartphone,
} from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { CandlestickChart } from "./CandlestickChart";
import { IqConnectionPanel, type ConnectionInfo } from "./IqConnectionPanel";
import { BacktestLab } from "./BacktestLab";
import type {
  Candle,
  ChartSignalMarker,
  SignalAnalysis,
} from "@/lib/indicators";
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
  maxTradesPerDay: number;
  lossStreakPause: number;
  pauseMinutes: number;
  tradingHoursStart: number;
  tradingHoursEnd: number;
  tzOffsetMinutes: number;
  maxDrawdownPct: number;
}

interface RiskGuardsDTO {
  accountType: string;
  tradesToday: number;
  maxTradesPerDay: number;
  pausedUntil: string | null;
  inTradingHours: boolean;
  peakBalance: number;
  drawdownPct: number;
  decision: { allowed: boolean; action: "trade" | "wait" | "stop"; reason?: string };
}

interface RadarItem {
  basePair: string;
  pair: string;
  payoutPct: number;
  rsi: number;
  moodCallPct: number;
  signal: "CALL" | "PUT" | null;
  setupState: "ENTER_NOW" | "PREPARE" | "SCANNING";
  confidence: number;
  reason: string;
  entryPrice: number;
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
  connection: ConnectionInfo;
  riskGuards: RiskGuardsDTO;
  marketPreview: {
    dataSource: "iq_live" | "simulated";
    pair: string;
    candles: Candle[];
    analysis: SignalAnalysis;
    chartMarkers: ChartSignalMarker[];
    tradersMoodCallPct: number;
    radar: RadarItem[];
    activeEntrySignals: RadarItem[];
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

// En Android Chrome `new Notification` lanza error (exige service worker): se ignora.
function showBrowserNotification(title: string, options?: NotificationOptions) {
  try {
    new Notification(title, options);
  } catch {
    // Notificación no disponible en este navegador
  }
}

function playSignalChime(isCall: boolean) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(isCall ? 660 : 520, ctx.currentTime);
    osc.frequency.setValueAtTime(isCall ? 880 : 390, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.38);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch {
    // Ignore browser autoplay restrictions until user interacts
  }
}

function buildQuadcodeLuaScript(params: StrategyParams): string {
  return `-- BOT-IQ Pro | Pegar en IQ Option -> Indicadores -> Scripts -> Add new script
-- Muestra Diamante Amarillo (MOMENTO PREVIO) + Flecha Grande (COMPRAR / VENDER)
instrument { name = "BOT-IQ Pro Pre-Alerta + Señales", short_name = "BOT_IQ", overlay = true }

bb_period = input(${params.bbPeriod}, "Periodo BB", input.integer, 5, 100, 1)
bb_mult   = input(${params.bbStd}, "Desviacion BB", input.double, 0.5, 5.0, 0.1)
rsi_len   = input(${params.rsiPeriod}, "Periodo RSI", input.integer, 2, 100, 1)
rsi_os    = input(${params.rsiOversold + 2}, "RSI Compra (CALL)", input.integer, 5, 48, 1)
rsi_ob    = input(${params.rsiOverbought - 2}, "RSI Venta (PUT)", input.integer, 52, 95, 1)

basis = sma(close, bb_period)
dev   = bb_mult * stdev(close, bb_period)
upper = basis + dev
lower = basis - dev
r     = rsi(close, rsi_len)

plot(upper, "BB Sup", "#22d3ee", 1)
plot(lower, "BB Inf", "#22d3ee", 1)
plot(ema(close, ${params.emaFast}), "EMA ${params.emaFast}", "#fbbf24", 1)
plot(ema(close, ${params.emaSlow}), "EMA ${params.emaSlow}", "#c084fc", 1)

raw_call = (low <= lower or close <= lower) and (r <= rsi_os)
raw_put  = (high >= upper or close >= upper) and (r >= rsi_ob)
call_sig = raw_call and not raw_call[1]
put_sig  = raw_put and not raw_put[1]

-- Momento previo: avisa antes para preparar monto y reloj en IQ Option
prep_call = (not raw_call) and (close <= lower + dev * 0.28) and (r <= rsi_os + 7) and (close < open)
prep_put  = (not raw_put) and (close >= upper - dev * 0.28) and (r >= rsi_ob - 7) and (close > open)

plot_shape(prep_call, "Pre-Compra", shape_style.diamond, shape_size.normal, "#fbbf24", shape_location.belowbar, 0, "PREP COMPRA", "#fbbf24")
plot_shape(prep_put, "Pre-Venta", shape_style.diamond, shape_size.normal, "#fbbf24", shape_location.abovebar, 0, "PREP VENTA", "#fbbf24")
plot_shape(call_sig, "COMPRAR", shape_style.arrowup, shape_size.huge, "#10b981", shape_location.belowbar, 0, "COMPRAR", "#10b981")
plot_shape(put_sig, "VENDER", shape_style.arrowdown, shape_size.huge, "#ef4444", shape_location.abovebar, 0, "VENDER", "#ef4444")`;
}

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
  const [soundEnabled, setSoundEnabled] = useState(true);
  // Notificaciones del navegador (señales y resultados), recordadas en este equipo.
  const [notifEnabled, setNotifEnabled] = useState(false);
  const seenClosedTradesRef = useRef<Set<string> | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(60);
  const lastAlertedKeyRef = useRef<string>("");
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

  // Solo la primera carga copia la config del servidor al formulario. Cambiar de
  // par recrea fetchState y antes reiniciaba el formulario, borrando cambios sin guardar.
  const didInitialSyncRef = useRef(false);
  useEffect(() => {
    fetchState(!didInitialSyncRef.current);
    didInitialSyncRef.current = true;
  }, [fetchState]);

  // Real-time 1-second candle countdown clock so user knows exact second to enter
  useEffect(() => {
    const tf = data?.config.timeframeSeconds || 60;
    const updateClock = () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const rem = tf - (nowSec % tf);
      setSecondsLeft(rem);
    };
    updateClock();
    const timer = setInterval(updateClock, 1000);
    return () => clearInterval(timer);
  }, [data?.config.timeframeSeconds]);

  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "granted" &&
      window.localStorage.getItem("botiq-notif") === "1"
    ) {
      setNotifEnabled(true);
    }
  }, []);

  async function toggleNotifications() {
    if (!("Notification" in window)) {
      notify("err", "Este navegador no admite notificaciones.");
      return;
    }
    if (notifEnabled) {
      setNotifEnabled(false);
      window.localStorage.setItem("botiq-notif", "0");
      notify("ok", "Notificaciones del navegador desactivadas.");
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      notify(
        "err",
        "El navegador bloqueó las notificaciones. Actívalas en el candado de la barra de direcciones."
      );
      return;
    }
    setNotifEnabled(true);
    window.localStorage.setItem("botiq-notif", "1");
    showBrowserNotification("BOT-IQ Pro", {
      body: "Notificaciones activadas: te avisaré de señales y resultados.",
    });
  }

  // Señal nueva: sonido + notificación. Solo con datos confiables (simulador o IQ en vivo),
  // nunca con precios simulados mientras estás en modo IQ Option.
  useEffect(() => {
    if (!data) return;
    const trusted =
      data.config.executionMode === "CLOUD_DEMO" ||
      data.marketPreview.dataSource === "iq_live";
    if (!trusted) return;
    const topSig =
      data.marketPreview.activeEntrySignals?.find((s) => s.signal !== null) ||
      null;
    if (topSig && topSig.signal) {
      const minuteBucket = Math.floor(Date.now() / 60000);
      const alertKey = `${topSig.pair}:${topSig.signal}:${minuteBucket}`;
      if (lastAlertedKeyRef.current !== alertKey) {
        lastAlertedKeyRef.current = alertKey;
        if (soundEnabled) playSignalChime(topSig.signal === "CALL");
        if (notifEnabled && document.visibilityState !== "visible") {
          showBrowserNotification(
            `${topSig.signal === "CALL" ? "▲ SUBE" : "▼ BAJA"} · ${topSig.pair}`,
            { body: topSig.reason, tag: "botiq-signal" }
          );
        }
      }
    }
  }, [data, soundEnabled, notifEnabled]);

  // Operación cerrada: notificación con el resultado (solo las que se cierran después de abrir el panel).
  useEffect(() => {
    if (!data) return;
    const closed = data.trades.filter((t) => t.status !== "OPEN");
    if (seenClosedTradesRef.current === null) {
      seenClosedTradesRef.current = new Set(closed.map((t) => t.id));
      return;
    }
    for (const t of closed) {
      if (seenClosedTradesRef.current.has(t.id)) continue;
      seenClosedTradesRef.current.add(t.id);
      if (notifEnabled) {
        const sign = t.profit >= 0 ? "+" : "";
        showBrowserNotification(`${t.status === "WIN" ? "✅ Ganada" : t.status === "LOSS" ? "❌ Perdida" : "➖ Empate"} · ${t.asset}`, {
          body: `${t.direction} · ${sign}${t.profit.toFixed(2)} USD (${t.accountType})`,
          tag: `botiq-trade-${t.id}`,
        });
      }
    }
  }, [data, notifEnabled]);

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
    if (!data || !form) return;
    setSaving(true);
    try {
      const nextRunning = !data.config.isRunning;

      if (
        nextRunning &&
        form.executionMode === "IQ_WORKER" &&
        form.accountType === "REAL" &&
        !window.confirm(
          "Vas a iniciar auto-trading con DINERO REAL en IQ Option. ¿Seguro? (Recomendado: PRACTICE)"
        )
      ) {
        return;
      }

      // Auto-save any pending form changes before starting the bot
      if (nextRunning) {
        const savePayload: Record<string, unknown> = {
          ...form,
          tzOffsetMinutes: new Date().getTimezoneOffset(),
        };
        if (iqPasswordInput.trim().length > 0) {
          savePayload.iqPassword = iqPasswordInput.trim();
        }
        if (iqSsidInput.trim().length > 0) {
          savePayload.iqSsid = iqSsidInput.trim();
        }
        const saveRes = await fetch("/api/bot/config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(savePayload),
        });
        if (!saveRes.ok) {
          const errJson = await saveRes.json().catch(() => ({}));
          notify(
            "err",
            errJson.error || "No se pudo guardar la configuración; el bot no se inició."
          );
          return;
        }
        setIqPasswordInput("");
        setIqSsidInput("");
      }

      const res = await fetch("/api/bot/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "toggle_bot",
          isRunning: nextRunning,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify("err", json.error || "No se pudo cambiar el estado del bot.");
      } else {
        // Trigger immediate scan & trade tick upon starting in CLOUD_DEMO mode
        if (json.isRunning && form.executionMode === "CLOUD_DEMO") {
          await fetch("/api/bot/tick", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
          }).catch(() => {});
        }
        notify(
          "ok",
          json.isRunning
            ? "Bot iniciado: escaneando pares y señales en vivo."
            : "Bot detenido correctamente."
        );
        await fetchState(true);
      }
    } finally {
      setSaving(false);
    }
  }

  // Cambia cuenta o método y lo guarda al instante (sin depender de «Guardar»).
  async function handleQuickSet(patch: {
    accountType?: "PRACTICE" | "REAL";
    iqAuthMethod?: "PASSWORD" | "SSID";
  }) {
    setForm((prev) => (prev ? { ...prev, ...patch } : prev));
    const res = await fetch("/api/bot/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "quick_set", ...patch }),
    });
    if (!res.ok) {
      notify("err", "No se pudo guardar el cambio. Inténtalo de nuevo.");
      return;
    }
    if (patch.accountType) {
      notify(
        "ok",
        patch.accountType === "PRACTICE"
          ? "Cuenta PRACTICE (demo) guardada."
          : "Cuenta REAL guardada."
      );
    }
    await fetchState(false);
  }

  async function handleGuardAction(action: "clear_pause" | "reset_peak") {
    const res = await fetch("/api/bot/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    if (!res.ok) {
      notify("err", "No se pudo aplicar el cambio.");
      return;
    }
    notify("ok", action === "clear_pause" ? "Pausa cancelada." : "Saldo máximo reiniciado.");
    await fetchState(false);
  }

  async function handleSubmit2fa(code: string): Promise<boolean> {
    const res = await fetch("/api/bot/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "submit_2fa", code }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify("err", json.error || "No se pudo enviar el código 2FA.");
      return false;
    }
    notify("ok", "Código enviado. El motor lo validará en unos segundos.");
    await fetchState(false);
    return true;
  }

  function openBrokerSettings() {
    setActiveTab("broker");
    document
      .getElementById("config-center")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function handleSaveConfig(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!form) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        ...form,
        tzOffsetMinutes: new Date().getTimezoneOffset(),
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
  const { balanceKnown } = data.connection;
  const isIqMode = config.executionMode !== "CLOUD_DEMO";
  // En modo IQ Option las señales solo valen con velas reales del motor.
  const signalsTrusted = !isIqMode || marketPreview.dataSource === "iq_live";
  const fmtStake = balanceKnown
    ? `${stats.riskPreview.stakeAmount.toFixed(2)} USD`
    : "— (conecta el motor)";
  const dailyPnlUsd =
    Math.round((config.currentBalance - config.startingDayBalance) * 100) / 100;
  const dailyPnlPct = stats.riskPreview.dailyPnlPct;
  const callMood = marketPreview.tradersMoodCallPct ?? 54;
  const putMood = 100 - callMood;

  // Featured live signal: prefer current pair if active, else best confirmed signal across all pairs
  const currentPairRadar = marketPreview.radar?.find(
    (r) => r.basePair === selectedPair
  );
  const topSignal = !signalsTrusted
    ? null
    : (currentPairRadar?.signal ? currentPairRadar : null) ||
      marketPreview.activeEntrySignals?.find((s) => s.signal !== null) ||
      marketPreview.activeEntrySignals?.[0] ||
      null;

  const isActionWindow = secondsLeft <= 10 || secondsLeft >= (config.timeframeSeconds || 60) - 5;
  const fmtCountdown = `${String(Math.floor(secondsLeft / 60)).padStart(2, "0")}:${String(secondsLeft % 60).padStart(2, "0")}`;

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
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                {user.name} · {user.email}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSoundEnabled((prev) => !prev)}
              title={
                soundEnabled
                  ? "Alerta sonora activada"
                  : "Alerta sonora silenciada"
              }
              className={`p-2 rounded-xl border transition ${
                soundEnabled
                  ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                  : "bg-slate-900 border-slate-800 text-slate-500"
              }`}
            >
              {soundEnabled ? (
                <Bell className="w-4 h-4" />
              ) : (
                <BellOff className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={toggleNotifications}
              title={
                notifEnabled
                  ? "Notificaciones del navegador activadas"
                  : "Activar notificaciones del navegador (señales y resultados)"
              }
              className={`p-2 rounded-xl border transition ${
                notifEnabled
                  ? "bg-cyan-500/15 border-cyan-500/40 text-cyan-300"
                  : "bg-slate-900 border-slate-800 text-slate-500"
              }`}
            >
              <MonitorSmartphone className="w-4 h-4" />
            </button>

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
        <IqConnectionPanel
          config={config}
          connection={data.connection}
          onSubmit2fa={handleSubmit2fa}
          onOpenSettings={openBrokerSettings}
          onQuickSet={handleQuickSet}
        />

        {/* ============================================================ */}
        {/* LIVE ENTRY ASSISTANT HUD (¿CUÁNDO Y DÓNDE ENTRAR AHORA?)     */}
        {/* ============================================================ */}
        <div
          className={`p-4 sm:p-5 rounded-2xl border transition-all ${
            topSignal?.signal === "CALL"
              ? "bg-emerald-500/10 border-emerald-500/50 shadow-lg shadow-emerald-500/10"
              : topSignal?.signal === "PUT"
                ? "bg-red-500/10 border-red-500/50 shadow-lg shadow-red-500/10"
                : topSignal?.setupState === "PREPARE"
                  ? "bg-amber-500/10 border-amber-500/40"
                  : "bg-[#0f1626] border-slate-800"
          }`}
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div
                className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                  topSignal?.signal === "CALL"
                    ? "bg-emerald-500 text-slate-950"
                    : topSignal?.signal === "PUT"
                      ? "bg-red-500 text-white"
                      : "bg-slate-800 text-cyan-400"
                }`}
              >
                {topSignal?.signal === "CALL" ? (
                  <ArrowUpCircle className="w-6 h-6" />
                ) : topSignal?.signal === "PUT" ? (
                  <ArrowDownCircle className="w-6 h-6" />
                ) : (
                  <Activity className="w-5 h-5" />
                )}
              </div>

              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-slate-900/90 text-slate-300">
                    Asistente de Entrada en Vivo
                  </span>
                  {topSignal?.signal ? (
                    <span
                      className={`text-xs font-extrabold px-2.5 py-0.5 rounded-full animate-pulse ${
                        topSignal.signal === "CALL"
                          ? "bg-emerald-500 text-slate-950"
                          : "bg-red-500 text-white"
                      }`}
                    >
                      {isActionWindow
                        ? `¡ENTRAR ${topSignal.signal} AHORA EN :00s!`
                        : `SEÑAL ACTIVA: ${topSignal.signal} (${topSignal.confidence}%)`}
                    </span>
                  ) : topSignal?.setupState === "PREPARE" ? (
                    <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-amber-400 text-slate-950">
                      PRE-ALERTA EN FORMACIÓN ({topSignal.pair})
                    </span>
                  ) : !signalsTrusted ? (
                    <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-slate-700 text-slate-200">
                      SEÑALES EN PAUSA
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400">
                      Escaneando {marketPreview.radar?.length ?? 0} par(es) en busca de entrada...
                    </span>
                  )}
                </div>

                {topSignal ? (
                  <div className="text-sm sm:text-base font-bold text-slate-100">
                    Activo:{" "}
                    <span className="text-cyan-300 font-mono">
                      {topSignal.pair}
                    </span>{" "}
                    · Orden:{" "}
                    <span
                      className={
                        topSignal.signal === "CALL"
                          ? "text-emerald-400"
                          : topSignal.signal === "PUT"
                            ? "text-red-400"
                            : "text-amber-300"
                      }
                    >
                      {topSignal.signal === "CALL"
                        ? "▲ SUBE (CALL)"
                        : topSignal.signal === "PUT"
                          ? "▼ BAJA (PUT)"
                          : "⏳ PREPARAR"}
                    </span>{" "}
                    · Expiración:{" "}
                    <span className="text-slate-200">
                      {config.expirationMinutes} min
                    </span>{" "}
                    · Monto sugerido:{" "}
                    <span className="text-emerald-300 font-mono">
                      {fmtStake}
                    </span>
                  </div>
                ) : !signalsTrusted ? (
                  <div className="text-xs sm:text-sm text-slate-300">
                    No hay velas reales de IQ Option todavía, así que no se muestran
                    señales: serían de precios simulados. Enciende el motor e inicia
                    el bot (recuadro «Conexión IQ Option»).
                  </div>
                ) : (
                  <div className="text-xs sm:text-sm text-slate-300">
                    No entres todavía: ninguna vela cumple aún las reglas de{" "}
                    <strong>{config.strategy.toUpperCase()}</strong>. Espera la
                    alerta verde o roja.
                  </div>
                )}

                <p className="text-xs text-slate-400">
                  {topSignal ? topSignal.reason : config.workerMessage}
                </p>
              </div>
            </div>

            {/* Candle Countdown Timer + Quick Jump */}
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between lg:justify-end gap-3 pt-2 lg:pt-0 border-t lg:border-t-0 border-slate-800/80">
              <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#070b14] border border-slate-800">
                <Clock
                  className={`w-4 h-4 ${
                    secondsLeft <= 10
                      ? "text-amber-400 animate-spin"
                      : "text-cyan-400"
                  }`}
                />
                <div>
                  <div className="text-[10px] uppercase text-slate-400 leading-none">
                    Cierre de Vela
                  </div>
                  <div
                    className={`font-mono font-extrabold text-sm ${
                      secondsLeft <= 10 ? "text-amber-300" : "text-slate-100"
                    }`}
                  >
                    {fmtCountdown}s
                  </div>
                </div>
              </div>

              {topSignal && topSignal.basePair !== selectedPair && (
                <button
                  type="button"
                  onClick={() => setSelectedPair(topSignal.basePair)}
                  className="px-3.5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition shrink-0"
                >
                  Ver {topSignal.pair} en Gráfico
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 2x2 Mobile / 4-col Desktop KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
          <div className="p-3.5 sm:p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="flex items-center justify-between text-[10px] sm:text-xs text-slate-400 mb-1">
              <span className="truncate">
                {isIqMode ? `SALDO IQ (${config.accountType})` : "BALANCE SIMULADOR"}
              </span>
              <Wallet className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-400 shrink-0" />
            </div>
            <div className="text-base sm:text-2xl font-extrabold font-mono tracking-tight truncate">
              {balanceKnown ? (
                <>
                  {config.currentBalance.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}{" "}
                  <span className="text-[10px] sm:text-sm font-semibold text-slate-400">
                    USD
                  </span>
                </>
              ) : (
                <span className="text-slate-500">—</span>
              )}
            </div>
            {isIqMode ? (
              <p className="text-[10px] sm:text-xs text-slate-400 mt-2.5 truncate">
                {balanceKnown ? "Saldo real informado por el motor" : "Conecta el motor para ver tu saldo"}
              </p>
            ) : (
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
            )}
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
                !balanceKnown
                  ? "text-slate-500"
                  : dailyPnlUsd >= 0
                    ? "text-emerald-400"
                    : "text-red-400"
              }`}
            >
              {balanceKnown ? (
                <>
                  {dailyPnlUsd >= 0 ? "+" : ""}
                  {dailyPnlUsd.toFixed(2)}
                  <span className="text-[10px] sm:text-sm ml-1">
                    ({dailyPnlPct >= 0 ? "+" : ""}
                    {dailyPnlPct.toFixed(1)}%)
                  </span>
                </>
              ) : (
                "—"
              )}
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
              {balanceKnown ? (
                <>
                  {stats.riskPreview.stakeAmount.toFixed(2)}{" "}
                  <span className="text-[10px] sm:text-sm font-normal text-slate-400">
                    USD
                  </span>
                </>
              ) : (
                <span className="text-slate-500">—</span>
              )}
            </div>
            <p className="text-[10px] sm:text-xs text-slate-400 mt-2.5 truncate">
              {config.sizingMode === "percent_balance"
                ? `${config.riskPercent}% saldo`
                : config.sizingMode.toUpperCase()}{" "}
              · SL disp: {stats.riskPreview.remainingLossBudget.toFixed(0)}
            </p>
          </div>
        </div>

        {/* Live Multi-Asset Market Radar */}
        {signalsTrusted && marketPreview.radar && marketPreview.radar.length > 0 && (
          <div
            className={`flex gap-2 overflow-x-auto no-scrollbar pb-1 ${
              marketPreview.radar.length >= 7 ? "lg:grid lg:grid-cols-7" : ""
            }`}
          >
            {marketPreview.radar.map((item) => {
              const active = selectedPair === item.basePair;
              const hasSig = item.signal !== null;
              return (
                <button
                  key={item.basePair}
                  type="button"
                  onClick={() => setSelectedPair(item.basePair)}
                  className={`min-w-[140px] lg:min-w-0 p-3 rounded-xl border text-left transition shrink-0 ${
                    hasSig && item.signal === "CALL"
                      ? "bg-emerald-500/15 border-emerald-500"
                      : hasSig && item.signal === "PUT"
                        ? "bg-red-500/15 border-red-500"
                        : active
                          ? "bg-slate-800/80 border-cyan-400/60"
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
                          ? "text-emerald-300 font-extrabold"
                          : item.signal === "PUT"
                            ? "text-red-300 font-extrabold"
                            : item.setupState === "PREPARE"
                              ? "text-amber-300 font-bold"
                              : "text-slate-500"
                      }
                    >
                      {item.signal
                        ? `● ${item.signal}`
                        : item.setupState === "PREPARE"
                          ? "ATENTO"
                          : "ESP"}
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
          {/* Live Candlestick & Entry Arrows */}
          <div className="lg:col-span-7 p-4 sm:p-5 rounded-2xl bg-[#0f1626] border border-slate-800 flex flex-col justify-between">
            <div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-3.5">
                <h2 className="font-bold text-sm sm:text-base flex items-center gap-2">
                  <Activity className="w-4 h-4 text-emerald-400 shrink-0" />
                  Gráfico de Entradas (Flechas CALL / PUT)
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${
                      marketPreview.dataSource === "iq_live"
                        ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                        : "bg-amber-500/15 border-amber-500/40 text-amber-300"
                    }`}
                  >
                    {marketPreview.dataSource === "iq_live"
                      ? `● IQ Option en vivo · ${data.connection.liveMarket ?? ""}`
                      : "Precios simulados"}
                  </span>
                </h2>
                <div
                  className={`flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 ${
                    marketPreview.dataSource === "iq_live" ? "hidden" : ""
                  }`}
                >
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
                markers={marketPreview.chartMarkers}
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
                <strong>Diagnóstico ({marketPreview.pair}):</strong>{" "}
                {marketPreview.analysis.reason}
              </span>
              <span className="font-mono text-[11px] text-slate-400 shrink-0">
                RSI: {marketPreview.analysis.indicators.rsi ?? "--"} · Conf:{" "}
                {marketPreview.analysis.confidence}%
              </span>
            </div>
          </div>

          {/* 4-Tab Configuration Center */}
          <div
            id="config-center"
            className="lg:col-span-5 p-4 sm:p-5 rounded-2xl bg-[#0f1626] border border-slate-800 scroll-mt-20"
          >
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
                <span className="truncate">Script/Lab</span>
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
                      <option value="macd">
                        MACD: cruce con su señal (Tendencia)
                      </option>
                      <option value="donchian">
                        Ruptura de Canal Donchian (Impulso)
                      </option>
                    </select>
                  </div>

                  {form.strategy === "macd" && (
                    <div className="grid grid-cols-3 gap-2">
                      {([
                        ["macdFast", "MACD rápida", 12, 2, 50],
                        ["macdSlow", "MACD lenta", 26, 5, 100],
                        ["macdSignal", "Señal", 9, 2, 30],
                      ] as const).map(([key, label, def, min, max]) => (
                        <label key={key} className="text-[11px] text-slate-400 space-y-1">
                          <span>{label}</span>
                          <input
                            type="number"
                            min={min}
                            max={max}
                            value={form.strategyParams[key] ?? def}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                strategyParams: {
                                  ...form.strategyParams,
                                  [key]: Math.max(min, Math.min(max, Number(e.target.value) || def)),
                                },
                              })
                            }
                            className="w-full px-2.5 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs text-slate-100"
                          />
                        </label>
                      ))}
                    </div>
                  )}

                  {form.strategy === "donchian" && (
                    <label className="block text-[11px] text-slate-400 space-y-1">
                      <span>Velas del canal (rompe el máximo/mínimo de las últimas N)</span>
                      <input
                        type="number"
                        min={5}
                        max={100}
                        value={form.strategyParams.donchianPeriod ?? 20}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            strategyParams: {
                              ...form.strategyParams,
                              donchianPeriod: Math.max(5, Math.min(100, Number(e.target.value) || 20)),
                            },
                          })
                        }
                        className="w-full px-2.5 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs text-slate-100"
                      />
                    </label>
                  )}

                  <div className="p-3 rounded-xl bg-[#070b14] border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-300">
                        Filtro ADX (fuerza de tendencia)
                      </span>
                      <select
                        value={form.strategyParams.adxFilter ?? "off"}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            strategyParams: {
                              ...form.strategyParams,
                              adxFilter: e.target.value as "off" | "trend" | "range",
                            },
                          })
                        }
                        className="px-2 py-1.5 rounded-lg bg-[#0f1626] border border-slate-700 text-base sm:text-xs text-slate-100"
                      >
                        <option value="off">Desactivado</option>
                        <option value="trend">Solo con tendencia (ADX ≥ umbral)</option>
                        <option value="range">Solo en rango (ADX &lt; umbral)</option>
                      </select>
                    </div>
                    {(form.strategyParams.adxFilter ?? "off") !== "off" && (
                      <div className="grid grid-cols-2 gap-2">
                        {([
                          ["adxThreshold", "Umbral", 25, 10, 50],
                          ["adxPeriod", "Periodo", 14, 5, 50],
                        ] as const).map(([key, label, def, min, max]) => (
                          <label key={key} className="text-[11px] text-slate-400 space-y-1">
                            <span>{label}</span>
                            <input
                              type="number"
                              min={min}
                              max={max}
                              value={form.strategyParams[key] ?? def}
                              onChange={(e) =>
                                setForm({
                                  ...form,
                                  strategyParams: {
                                    ...form.strategyParams,
                                    [key]: Math.max(min, Math.min(max, Number(e.target.value) || def)),
                                  },
                                })
                              }
                              className="w-full px-2.5 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs text-slate-100"
                            />
                          </label>
                        ))}
                      </div>
                    )}
                    <p className="text-[10px] text-slate-500 leading-relaxed">
                      Se aplica a cualquier estrategia: descarta las señales cuando el mercado no
                      cumple la condición elegida. «Tendencia» suele ir con MACD, EMAs o Donchian y
                      «rango» con Bollinger o Confluencia. Compruébalo en el Laboratorio.
                    </p>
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

                  {/* Controles de riesgo adicionales */}
                  <div className="p-3 rounded-xl bg-[#070b14] border border-slate-800 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                        Controles de riesgo
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          data.riskGuards.decision.action === "trade"
                            ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                            : data.riskGuards.decision.action === "wait"
                              ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                              : "bg-red-500/15 border-red-500/40 text-red-300"
                        }`}
                      >
                        {data.riskGuards.decision.action === "trade"
                          ? "Puede operar"
                          : data.riskGuards.decision.action === "wait"
                            ? "En espera"
                            : "Detenido"}
                      </span>
                    </div>

                    {data.riskGuards.decision.reason && (
                      <p className="text-[11px] text-amber-200">{data.riskGuards.decision.reason}</p>
                    )}

                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="text-[11px] text-slate-400 space-y-1">
                        <span>Máx. operaciones por día (0 = sin límite)</span>
                        <input type="number" min={0} max={500} value={form.maxTradesPerDay}
                          onChange={(e) => setForm({ ...form, maxTradesPerDay: Number(e.target.value) })}
                          className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs" />
                        <span className="block text-[10px] text-slate-500">
                          Hoy: {data.riskGuards.tradesToday}
                          {form.maxTradesPerDay > 0 ? ` / ${form.maxTradesPerDay}` : ""} ({data.riskGuards.accountType})
                        </span>
                      </label>
                      <label className="text-[11px] text-slate-400 space-y-1">
                        <span>Tope de caída total % (0 = sin tope)</span>
                        <input type="number" min={0} max={90} step={0.5} value={form.maxDrawdownPct}
                          onChange={(e) => setForm({ ...form, maxDrawdownPct: Number(e.target.value) })}
                          className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs" />
                        <span className="block text-[10px] text-slate-500">
                          Caída actual: {data.riskGuards.drawdownPct}% desde {data.riskGuards.peakBalance.toFixed(2)}
                        </span>
                      </label>
                      <label className="text-[11px] text-slate-400 space-y-1">
                        <span>Pausar tras N pérdidas seguidas (0 = no)</span>
                        <input type="number" min={0} max={20} value={form.lossStreakPause}
                          onChange={(e) => setForm({ ...form, lossStreakPause: Number(e.target.value) })}
                          className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs" />
                      </label>
                      <label className="text-[11px] text-slate-400 space-y-1">
                        <span>Duración de la pausa (min)</span>
                        <input type="number" min={1} max={1440} value={form.pauseMinutes}
                          onChange={(e) => setForm({ ...form, pauseMinutes: Number(e.target.value) })}
                          className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs" />
                      </label>
                      <label className="text-[11px] text-slate-400 space-y-1">
                        <span>Operar desde (hora local)</span>
                        <select value={form.tradingHoursStart}
                          onChange={(e) => setForm({ ...form, tradingHoursStart: Number(e.target.value) })}
                          className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs">
                          {Array.from({ length: 24 }, (_, h) => (
                            <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>
                          ))}
                        </select>
                      </label>
                      <label className="text-[11px] text-slate-400 space-y-1">
                        <span>Hasta (igual = todo el día)</span>
                        <select value={form.tradingHoursEnd}
                          onChange={(e) => setForm({ ...form, tradingHoursEnd: Number(e.target.value) })}
                          className="w-full px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs">
                          {Array.from({ length: 24 }, (_, h) => (
                            <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {data.riskGuards.pausedUntil && (
                        <button type="button" onClick={() => handleGuardAction("clear_pause")}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold text-slate-200">
                          Reanudar ahora (pausa hasta {new Date(data.riskGuards.pausedUntil).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })})
                        </button>
                      )}
                      {form.maxDrawdownPct > 0 && (
                        <button type="button" onClick={() => handleGuardAction("reset_peak")}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold text-slate-200">
                          Tomar saldo actual como máximo
                        </button>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-500 leading-relaxed">
                      La pausa por racha también reinicia la martingala. El tope de caída se mide desde el
                      saldo más alto de esta cuenta y, si se alcanza, apaga el bot. Se aplican igual en el
                      motor de IQ Option y en el simulador. Pulsa «Guardar Configuración» para aplicarlos.
                    </p>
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
                <div className="space-y-3">
                  {/* IQ Option Native Quadcode Lua Script Generator */}
                  <div className="p-3.5 rounded-xl bg-[#070b14] border border-emerald-500/30 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                        <Code2 className="w-4 h-4" />
                        Script Visual para IQ Option (Lua)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const lua = buildQuadcodeLuaScript(
                            form.strategyParams
                          );
                          navigator.clipboard.writeText(lua);
                          notify(
                            "ok",
                            "Script Lua copiado. Pégalo en IQ Option -> Indicadores -> Scripts."
                          );
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[11px] font-bold transition"
                      >
                        <Copy className="w-3 h-3" /> Copiar Script
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Pégalo en <strong>IQ Option → Indicadores → Scripts → Add new script</strong>{" "}
                      para ver las mismas flechas <strong>CALL / PUT</strong>{" "}
                      directamente sobre tu gráfico de IQ Option.
                    </p>
                  </div>

                  {/* Backtester completo: sección propia más abajo */}
                  <button
                    type="button"
                    onClick={() =>
                      document
                        .getElementById("backtest-lab")
                        ?.scrollIntoView({ behavior: "smooth", block: "start" })
                    }
                    className="w-full p-3.5 rounded-xl bg-[#070b14] border border-cyan-500/30 hover:border-cyan-400/60 text-left transition"
                  >
                    <span className="text-xs font-bold text-cyan-300 flex items-center gap-1.5">
                      <FlaskConical className="w-4 h-4" /> Abrir Laboratorio de Backtest ↓
                    </span>
                    <span className="block text-[11px] text-slate-400 mt-1">
                      Velas reales, p-value, validación fuera de muestra y aciertos por hora.
                    </span>
                  </button>

                  {/* Webhook API */}
                  <div className="p-3 rounded-xl bg-[#070b14] border border-slate-800 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-200">
                        Webhook API (TradingView)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (config.webhookToken) {
                            navigator.clipboard.writeText(config.webhookToken);
                            notify("ok", "Token de Webhook copiado.");
                          }
                        }}
                        className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300 font-semibold"
                      >
                        <Copy className="w-3 h-3" /> Token
                      </button>
                    </div>
                    <pre className="p-2 rounded-lg bg-[#0f1626] text-[10px] text-cyan-300 overflow-x-auto font-mono">
                      {`POST /api/bot/webhook {"token":"${config.webhookToken?.slice(0, 10)}...","asset":"EURUSD","direction":"CALL"}`}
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
                      <option value="IQ_SIGNAL_ONLY">
                        Solo Pre-Alertas IQ Option (Avisa momento previo sin operar solo)
                      </option>
                      <option value="IQ_WORKER">
                        Auto-Trading Directo IQ Option (Motor Python v2)
                      </option>
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleQuickSet({ accountType: "PRACTICE" })}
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
                      onClick={() => handleQuickSet({ accountType: "REAL" })}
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
                        onClick={() => handleQuickSet({ iqAuthMethod: "PASSWORD" })}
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
                        onClick={() => handleQuickSet({ iqAuthMethod: "SSID" })}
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

                      <div>
                        <div>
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
                        <p className="mt-2 text-[11px] text-slate-500 leading-relaxed">
                          Si tu cuenta tiene verificación en dos pasos, IQ Option
                          te enviará un código al iniciar el bot y lo escribes en
                          el recuadro «Conexión IQ Option» de arriba.
                        </p>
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

        <BacktestLab
          pairs={config.activePairs}
          defaultPair={marketPreview.pair}
          defaultStrategy={config.strategy}
          defaultExpiration={config.expirationMinutes}
          isIqMode={isIqMode}
          historyPairs={data.connection.historyPairs}
          notify={notify}
        />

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
