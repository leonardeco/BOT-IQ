import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { desc, eq } from "drizzle-orm";
import crypto from "node:crypto";
import { auth } from "@/lib/auth";
import { getDb } from "@/db";
import { botConfig, tradeLog } from "@/db/schema";
import { evaluateRisk } from "@/lib/risk";
import { analyzeCandles, generateDemoCandles } from "@/lib/indicators";

export async function getOrCreateBotConfig(userId: string) {
  const db = getDb();
  const existing = await db
    .select()
    .from(botConfig)
    .where(eq(botConfig.userId, userId))
    .limit(1);

  if (existing.length > 0) {
    return existing[0];
  }

  const newConfig = {
    id: crypto.randomUUID(),
    userId,
    accountType: "PRACTICE",
    executionMode: "CLOUD_DEMO",
    isRunning: false,
    marketTypes: ["binary", "digital", "crypto"],
    activePairs: ["EURUSD", "GBPUSD", "USDJPY", "BTCUSD"],
    preferOtc: true,
    timeframeSeconds: 60,
    expirationMinutes: 1,
    minPayout: 80,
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
    workerMessage: "Modo Demo listo (10,000 USD virtuales). Activa el bot cuando quieras.",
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

  const riskPreview = evaluateRisk({
    currentBalance: cfg.currentBalance,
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

  const selectedPair =
    request.nextUrl.searchParams.get("pair") ||
    cfg.activePairs?.[0] ||
    "EURUSD";
  const displayPair =
    cfg.preferOtc && !selectedPair.endsWith("-OTC") && !selectedPair.startsWith("BTC")
      ? `${selectedPair}-OTC`
      : selectedPair;

  const candles = generateDemoCandles(
    displayPair,
    45,
    cfg.timeframeSeconds || 60,
    false
  );
  const analysis = analyzeCandles(
    candles,
    cfg.strategy,
    cfg.strategyParams
  );

  // Strip encrypted password before returning to browser
  const { iqPasswordEncrypted, ...safeConfig } = cfg;

  return NextResponse.json({
    config: {
      ...safeConfig,
      hasIqPassword: Boolean(iqPasswordEncrypted),
    },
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
      pair: displayPair,
      candles,
      analysis,
    },
    trades,
  });
}
