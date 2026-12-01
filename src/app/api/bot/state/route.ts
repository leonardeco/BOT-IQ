import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { and, count, desc, eq, gte } from "drizzle-orm";
import crypto from "node:crypto";
import { auth } from "@/lib/auth";
import { getDb } from "@/db";
import { botConfig, candleHistory, tradeLog } from "@/db/schema";
import {
  evaluateGuards,
  evaluateRisk,
  isWithinTradingHours,
  localDayStartSec,
  localHour,
} from "@/lib/risk";
import {
  analyzeCandles,
  generateDemoCandles,
  scanChartSignalMarkers,
} from "@/lib/indicators";

// El motor actualiza el latido cada ~2.5 s y las velas cada ~4 s.
const ENGINE_FRESH_SEC = 30;
const LIVE_DATA_FRESH_SEC = 45;

function computeSimulatedMood(rsi: number, pair: string): number {
  const hash = pair.split("").reduce((a, c) => a + c.charCodeAt(0), 0);
  const offset = (hash % 11) - 5;
  // Blend momentum & crowd sentiment (22% - 84%)
  const raw = 50 + (50 - rsi) * 0.45 + offset;
  return Math.max(22, Math.min(84, Math.round(raw)));
}

export async function getOrCreateBotConfig(userId: string) {
  const db = getDb();
  const existing = await db
    .select()
    .from(botConfig)
    .where(eq(botConfig.userId, userId))
    .limit(1);

  if (existing.length > 0) {
    const row = existing[0];
    if (!row.webhookToken) {
      const token = `wh_${crypto.randomBytes(16).toString("hex")}`;
      await db
        .update(botConfig)
        .set({ webhookToken: token })
        .where(eq(botConfig.id, row.id));
      row.webhookToken = token;
    }
    return row;
  }

  const newConfig = {
    id: crypto.randomUUID(),
    userId,
    iqAuthMethod: "PASSWORD",
    accountType: "PRACTICE",
    executionMode: "CLOUD_DEMO",
    isRunning: false,
    marketTypes: ["binary", "digital", "crypto"],
    activePairs: ["EURUSD", "GBPUSD", "USDJPY", "BTCUSD"],
    preferOtc: true,
    timeframeSeconds: 60,
    expirationMinutes: 1,
    minPayout: 80,
    useTradersMood: true,
    minMoodPct: 55,
    candleSyncMode: true,
    webhookToken: `wh_${crypto.randomBytes(16).toString("hex")}`,
    strategy: "bollinger_rsi",
    strategyParams: {
      bbPeriod: 20,
      bbStd: 2.0,
      rsiPeriod: 14,
      rsiOversold: 30,
      rsiOverbought: 70,
      emaFast: 9,
      emaSlow: 21,
    },
    sizingMode: "percent_balance",
    riskPercent: 1.5,
    fixedAmount: 2.0,
    maxMartingaleSteps: 1,
    martingaleMultiplier: 2.2,
    sorosLevels: 2,
    dailyStopWinPct: 8.0,
    dailyStopLossPct: 5.0,
    currentBalance: 10000.0,
    startingDayBalance: 10000.0,
    consecutiveLosses: 0,
    consecutiveWins: 0,
    lastWinProfit: 0,
    workerStatus: "offline",
    workerMessage:
      "Modo Demo listo (10,000 USD virtuales). Activa el bot cuando quieras.",
  };

  await db.insert(botConfig).values(newConfig);
  const inserted = await db
    .select()
    .from(botConfig)
    .where(eq(botConfig.userId, userId))
    .limit(1);
  return inserted[0];
}

export async function GET(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const db = getDb();
  const cfg = await getOrCreateBotConfig(session.user.id);

  const trades = await db
    .select()
    .from(tradeLog)
    .where(eq(tradeLog.userId, session.user.id))
    .orderBy(desc(tradeLog.openedAt))
    .limit(50);

  const closedTrades = trades.filter(
    (t) => t.status === "WIN" || t.status === "LOSS" || t.status === "EQUAL"
  );
  const wins = closedTrades.filter((t) => t.status === "WIN").length;
  const losses = closedTrades.filter((t) => t.status === "LOSS").length;
  const winRate =
    wins + losses > 0 ? Math.round((wins / (wins + losses)) * 1000) / 10 : 0;
  const netProfit =
    Math.round(closedTrades.reduce((acc, t) => acc + t.profit, 0) * 100) / 100;

  // (el cálculo de riesgo va más abajo, cuando se sabe qué saldo es real)
  const buildRiskPreview = (balance: number) => evaluateRisk({
    currentBalance: balance,
    startingDayBalance: cfg.startingDayBalance,
    sizingMode: cfg.sizingMode,
    riskPercent: cfg.riskPercent,
    fixedAmount: cfg.fixedAmount,
    maxMartingaleSteps: cfg.maxMartingaleSteps,
    martingaleMultiplier: cfg.martingaleMultiplier,
    sorosLevels: cfg.sorosLevels,
    dailyStopWinPct: cfg.dailyStopWinPct,
    dailyStopLossPct: cfg.dailyStopLossPct,
    consecutiveLosses: cfg.consecutiveLosses,
    consecutiveWins: cfg.consecutiveWins,
    lastWinProfit: cfg.lastWinProfit,
  });

  // Estado del motor Python y de los datos reales de IQ Option
  const now = Date.now();
  const isIqMode = cfg.executionMode !== "CLOUD_DEMO";
  const heartbeatAgeSec = cfg.lastHeartbeatAt
    ? Math.max(0, Math.round((now - new Date(cfg.lastHeartbeatAt).getTime()) / 1000))
    : null;
  const engineOnline =
    isIqMode && heartbeatAgeSec !== null && heartbeatAgeSec <= ENGINE_FRESH_SEC;
  const snap = cfg.liveSnapshot;
  const liveAgeSec = snap?.updatedAt
    ? Math.max(0, Math.round((now - Date.parse(snap.updatedAt)) / 1000))
    : null;
  const useLiveData = Boolean(
    isIqMode &&
      snap &&
      Array.isArray(snap.candles) &&
      snap.candles.length >= 25 &&
      liveAgeSec !== null &&
      liveAgeSec <= LIVE_DATA_FRESH_SEC
  );

  // Saldo: en modo IQ solo es válido si el motor ya informó el saldo de ESTA cuenta
  // (PRACTICE/REAL). Antes de eso current_balance guarda el saldo virtual del simulador.
  const balanceKnown = isIqMode
    ? Boolean(snap && snap.accountType === cfg.accountType)
    : true;
  const balanceSource: "iq" | "simulated" | "unknown" = !isIqMode
    ? "simulated"
    : balanceKnown
      ? "iq"
      : "unknown";
  const riskPreview = buildRiskPreview(
    balanceKnown && isIqMode && useLiveData && snap ? snap.balance : cfg.currentBalance
  );

  // Resumen del historial real (sin cargar las velas: solo conteos y fechas).
  const historyRows = await db
    .select({
      pair: candleHistory.pair,
      candleCount: candleHistory.candleCount,
      timeframeSeconds: candleHistory.timeframeSeconds,
      updatedAt: candleHistory.updatedAt,
    })
    .from(candleHistory)
    .where(eq(candleHistory.userId, session.user.id));
  const historyPairs = historyRows.map((h) => ({
    pair: h.pair,
    candles: h.candleCount,
    timeframeSeconds: h.timeframeSeconds,
    ageSec: Math.max(0, Math.round((now - new Date(h.updatedAt).getTime()) / 1000)),
  }));

  // Estado de los controles de riesgo para la cuenta activa (simulador o IQ PRACTICE/REAL)
  const guardAccount = isIqMode ? cfg.accountType : "CLOUD_DEMO";
  const nowSec = Math.floor(now / 1000);
  const [{ n: tradesToday }] = await db
    .select({ n: count() })
    .from(tradeLog)
    .where(
      and(
        eq(tradeLog.userId, session.user.id),
        eq(tradeLog.accountType, guardAccount),
        gte(tradeLog.openedAt, new Date(localDayStartSec(nowSec, cfg.tzOffsetMinutes) * 1000))
      )
    );
  const peakForAccount =
    cfg.peakAccountType === guardAccount ? Math.max(cfg.peakBalance, cfg.currentBalance) : cfg.currentBalance;
  const pausedUntilSec = cfg.pausedUntil
    ? Math.floor(new Date(cfg.pausedUntil).getTime() / 1000)
    : null;
  const guardDecision = evaluateGuards(
    {
      maxTradesPerDay: cfg.maxTradesPerDay,
      tradingHoursStart: cfg.tradingHoursStart,
      tradingHoursEnd: cfg.tradingHoursEnd,
      tzOffsetMinutes: cfg.tzOffsetMinutes,
      maxDrawdownPct: cfg.maxDrawdownPct,
    },
    { nowSec, tradesToday, pausedUntilSec, balance: cfg.currentBalance, peakBalance: peakForAccount }
  );
  const riskGuards = {
    accountType: guardAccount,
    tradesToday,
    maxTradesPerDay: cfg.maxTradesPerDay,
    pausedUntil: pausedUntilSec && pausedUntilSec > nowSec ? new Date(pausedUntilSec * 1000).toISOString() : null,
    inTradingHours: isWithinTradingHours(
      localHour(nowSec, cfg.tzOffsetMinutes),
      cfg.tradingHoursStart,
      cfg.tradingHoursEnd
    ),
    peakBalance: Math.round(peakForAccount * 100) / 100,
    drawdownPct:
      peakForAccount > 0
        ? Math.round(((peakForAccount - cfg.currentBalance) / peakForAccount) * 1000) / 10
        : 0,
    decision: guardDecision,
  };

  const selectedPair =
    request.nextUrl.searchParams.get("pair") ||
    cfg.activePairs?.[0] ||
    "EURUSD";
  const displayPair =
    useLiveData && snap
      ? snap.pair
      : cfg.preferOtc &&
          !selectedPair.endsWith("-OTC") &&
          !selectedPair.startsWith("BTC") &&
          !selectedPair.startsWith("ETH")
        ? `${selectedPair}-OTC`
        : selectedPair;

  const candles =
    useLiveData && snap
      ? snap.candles
      : generateDemoCandles(displayPair, 45, cfg.timeframeSeconds || 60, false);
  const analysis = analyzeCandles(candles, cfg.strategy, cfg.strategyParams);
  const chartMarkers = scanChartSignalMarkers(
    candles,
    cfg.strategy,
    cfg.strategyParams,
    34
  );
  const tradersMoodCallPct =
    useLiveData && snap
      ? Math.round(snap.moodCallPct)
      : computeSimulatedMood(analysis.indicators.rsi ?? 50, displayPair);

  // Build Multi-Asset Market Radar + Ranked Active Entry Signals
  const radarPairs = [
    "EURUSD",
    "GBPUSD",
    "USDJPY",
    "EURJPY",
    "BTCUSD",
    "ETHUSD",
    "XAUUSD",
  ];
  const simulatedRadar = radarPairs.map((basePair, idx) => {
    const fullPair =
      cfg.preferOtc && !basePair.startsWith("BTC") && !basePair.startsWith("ETH")
        ? `${basePair}-OTC`
        : basePair;
    const c =
      basePair === selectedPair.replace("-OTC", "")
        ? candles
        : generateDemoCandles(fullPair, 45, cfg.timeframeSeconds || 60, false);
    const a = analyzeCandles(c, cfg.strategy, cfg.strategyParams);
    const rsiVal = a.indicators.rsi ?? 50;
    const moodCall = computeSimulatedMood(rsiVal, fullPair);
    const payout = 84 + ((idx * 3 + Math.floor(Date.now() / 60000)) % 9);
    const lastPrice = c[c.length - 1]?.close ?? 1.0;

    return {
      basePair,
      pair: fullPair,
      payoutPct: payout,
      rsi: rsiVal,
      moodCallPct: moodCall,
      signal: a.signal,
      setupState: a.setupState,
      confidence: a.confidence,
      reason: a.reason,
      entryPrice: Number(
        lastPrice.toFixed(lastPrice > 500 ? 2 : lastPrice > 20 ? 3 : 5)
      ),
    };
  });

  // Con datos reales solo se muestra el par que transmite IQ Option: mezclarlo
  // con pares simulados daría señales falsas.
  const radar =
    useLiveData && snap
      ? [
          {
            basePair: snap.pair.replace("-OTC", ""),
            pair: snap.pair,
            payoutPct: Math.round(snap.payoutPct),
            rsi: analysis.indicators.rsi ?? 50,
            moodCallPct: tradersMoodCallPct,
            signal: analysis.signal,
            setupState: analysis.setupState,
            confidence: analysis.confidence,
            reason: analysis.reason,
            entryPrice: candles[candles.length - 1]?.close ?? 0,
          },
        ]
      : simulatedRadar;

  const activeEntrySignals = radar
    .filter((r) => r.signal !== null || r.setupState === "PREPARE")
    .sort((a, b) => b.confidence - a.confidence);

  // Never send encrypted secrets to browser
  const {
    iqPasswordEncrypted,
    iqSsidEncrypted,
    liveSnapshot: _liveSnapshot,
    ...safeConfig
  } = cfg;

  return NextResponse.json({
    config: {
      ...safeConfig,
      hasIqPassword: Boolean(iqPasswordEncrypted),
      hasIqSsid: Boolean(iqSsidEncrypted),
    },
    connection: {
      isIqMode,
      engineOnline,
      heartbeatAgeSec,
      liveData: useLiveData,
      liveAgeSec,
      liveBalance: useLiveData && snap ? snap.balance : null,
      liveMarket: useLiveData && snap ? snap.market : null,
      balanceKnown,
      balanceSource,
      historyPairs,
    },
    riskGuards,
    stats: {
      totalTrades: closedTrades.length,
      openTrades: trades.filter((t) => t.status === "OPEN").length,
      wins,
      losses,
      winRate,
      netProfit,
      riskPreview,
    },
    marketPreview: {
      dataSource: useLiveData ? "iq_live" : "simulated",
      pair: displayPair,
      candles,
      analysis,
      chartMarkers,
      tradersMoodCallPct,
      radar,
      activeEntrySignals,
    },
    trades,
  });
}
