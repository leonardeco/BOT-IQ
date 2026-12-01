import { NextRequest, NextResponse } from "next/server";
import { and, count, eq, gte } from "drizzle-orm";
import crypto from "node:crypto";
import { getDb } from "@/db";
import { botConfig, tradeLog } from "@/db/schema";
import {
  evaluateGuards,
  evaluateRisk,
  localDayStartSec,
  nextPeak,
  pauseAfterLoss,
} from "@/lib/risk";
import { analyzeCandles, generateDemoCandles } from "@/lib/indicators";
import { getOrCreateBotConfig } from "../state/route";
import { getAuthenticatedUserWithRole } from "@/lib/admin";

export async function POST(request: NextRequest) {
  const authUser = await getAuthenticatedUserWithRole();
  if (!authUser) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const session = { user: authUser };

  const body = await request.json().catch(() => ({}));
  const forceSignal = Boolean(body.forceSignal);

  const db = getDb();
  let cfg = await getOrCreateBotConfig(session.user.id);

  if (authUser.isSuspended) {
    if (cfg.isRunning) {
      await db
        .update(botConfig)
        .set({
          isRunning: false,
          workerStatus: "offline",
          workerMessage: "Cuenta suspendida por el Administrador.",
          updatedAt: new Date(),
        })
        .where(eq(botConfig.userId, session.user.id));
    }
    return NextResponse.json(
      { error: "Cuenta suspendida por el administrador." },
      { status: 403 }
    );
  }

  // Only run cloud simulation ticks when in CLOUD_DEMO mode (or forced test)
  if (cfg.executionMode !== "CLOUD_DEMO" && !forceSignal) {
    return NextResponse.json({
      skipped: true,
      reason: "Ejecución delegada al Motor Python de IQ Option.",
    });
  }

  const now = new Date();
  let balance = cfg.currentBalance;
  let consLosses = cfg.consecutiveLosses;
  let consWins = cfg.consecutiveWins;
  let lastWinProfit = cfg.lastWinProfit;
  let pausedUntil: Date | null = null;

  // 1. Settle any OPEN trades whose expiration time has passed (in Demo quick-tick, > 18s or expired)
  const openTrades = await db
    .select()
    .from(tradeLog)
    .where(
      and(eq(tradeLog.userId, session.user.id), eq(tradeLog.status, "OPEN"))
    );

  let settledCount = 0;
  for (const trade of openTrades) {
    const ageMs = now.getTime() - new Date(trade.openedAt).getTime();
    // In Cloud Demo mode, settle after min(expirationMinutes * 60s, 20s) for responsive live demo feedback
    const settleThresholdMs = Math.min(trade.expirationMinutes * 60 * 1000, 20000);
    if (ageMs >= settleThresholdMs || forceSignal) {
      const volatility = trade.entryPrice * 0.0011;
      // Resultado simulado neutro (50 %): un sesgo a favor haría que cualquier estrategia
      // pareciera ganadora en el simulador.
      const won = Math.random() < 0.5;
      const move = (0.25 + Math.random() * 0.9) * volatility;
      const isCall = trade.direction === "CALL" || trade.direction === "BUY";
      const exitPrice =
        isCall
          ? won
            ? trade.entryPrice + move
            : trade.entryPrice - move
          : won
            ? trade.entryPrice - move
            : trade.entryPrice + move;

      const profit = won
        ? Math.round(trade.stakeAmount * (trade.payoutPct / 100) * 100) / 100
        : -trade.stakeAmount;

      balance = Math.round((balance + profit) * 100) / 100;
      if (won) {
        consWins += 1;
        consLosses = 0;
        lastWinProfit = profit;
      } else {
        consLosses += 1;
        consWins = 0;
        lastWinProfit = 0;
        const pause = pauseAfterLoss(
          consLosses,
          cfg.lossStreakPause,
          cfg.pauseMinutes,
          Math.floor(now.getTime() / 1000)
        );
        consLosses = pause.consecutiveLosses;
        if (pause.pausedUntilSec !== null) pausedUntil = new Date(pause.pausedUntilSec * 1000);
      }

      const priceDecimals =
        trade.entryPrice > 500 ? 2 : trade.entryPrice > 20 ? 3 : 5;

      await db
        .update(tradeLog)
        .set({
          exitPrice: Number(exitPrice.toFixed(priceDecimals)),
          status: won ? "WIN" : "LOSS",
          profit,
          closedAt: now,
        })
        .where(eq(tradeLog.id, trade.id));

      settledCount += 1;
    }
  }

  // Update balance if trades settled
  if (settledCount > 0) {
    await db
      .update(botConfig)
      .set({
        currentBalance: balance,
        consecutiveLosses: consLosses,
        consecutiveWins: consWins,
        lastWinProfit,
        ...(pausedUntil ? { pausedUntil } : {}),
        peakBalance: nextPeak(cfg.peakBalance, cfg.peakAccountType, balance, "CLOUD_DEMO"),
        peakAccountType: "CLOUD_DEMO",
        lastHeartbeatAt: now,
        updatedAt: now,
      })
      .where(eq(botConfig.userId, session.user.id));

    cfg = await getOrCreateBotConfig(session.user.id);
  }

  if (!cfg.isRunning && !forceSignal) {
    return NextResponse.json({ ok: true, settledCount, openedTrade: null });
  }

  // Avoid stacking multiple simultaneous open trades unless forced
  const remainingOpen = openTrades.length - settledCount;
  if (remainingOpen > 0 && !forceSignal) {
    return NextResponse.json({
      ok: true,
      settledCount,
      message: "Operación abierta en curso, esperando cierre de expiración...",
    });
  }

  // 2. Check Risk Management (Acorde al monto + Stop Win / Stop Loss)
  const risk = evaluateRisk({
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

  if (!risk.allowed) {
    await db
      .update(botConfig)
      .set({
        isRunning: false,
        workerStatus: "paused_risk",
        workerMessage: risk.reason || "Pausado por gestión de riesgo.",
        lastHeartbeatAt: now,
        updatedAt: now,
      })
      .where(eq(botConfig.userId, session.user.id));

    return NextResponse.json({
      ok: false,
      pausedByRisk: true,
      reason: risk.reason,
    });
  }

  // 2b. Controles de riesgo adicionales (mismas reglas que el motor Python)
  if (!forceSignal) {
    const nowSec = Math.floor(now.getTime() / 1000);
    const dayStart = new Date(localDayStartSec(nowSec, cfg.tzOffsetMinutes) * 1000);
    const [{ n: tradesToday }] = await db
      .select({ n: count() })
      .from(tradeLog)
      .where(
        and(
          eq(tradeLog.userId, session.user.id),
          eq(tradeLog.accountType, "CLOUD_DEMO"),
          gte(tradeLog.openedAt, dayStart)
        )
      );
    const guard = evaluateGuards(
      {
        maxTradesPerDay: cfg.maxTradesPerDay,
        tradingHoursStart: cfg.tradingHoursStart,
        tradingHoursEnd: cfg.tradingHoursEnd,
        tzOffsetMinutes: cfg.tzOffsetMinutes,
        maxDrawdownPct: cfg.maxDrawdownPct,
      },
      {
        nowSec,
        tradesToday,
        pausedUntilSec: cfg.pausedUntil ? Math.floor(new Date(cfg.pausedUntil).getTime() / 1000) : null,
        balance: cfg.currentBalance,
        peakBalance: cfg.peakAccountType === "CLOUD_DEMO" ? cfg.peakBalance : cfg.currentBalance,
      }
    );
    if (!guard.allowed) {
      await db
        .update(botConfig)
        .set({
          ...(guard.action === "stop" ? { isRunning: false, workerStatus: "paused_risk" } : {}),
          workerMessage: guard.reason,
          lastHeartbeatAt: now,
          updatedAt: now,
        })
        .where(eq(botConfig.userId, session.user.id));
      return NextResponse.json({ ok: false, pausedByRisk: guard.action === "stop", reason: guard.reason });
    }
  }

  // 3. Scan active pairs for strategy signal
  const pairs = cfg.activePairs?.length ? cfg.activePairs : ["EURUSD"];
  const markets = cfg.marketTypes?.length ? cfg.marketTypes : ["binary"];

  for (const rawPair of pairs) {
    const pair =
      cfg.preferOtc && !rawPair.endsWith("-OTC") && !rawPair.startsWith("BTC") && !rawPair.startsWith("ETH")
        ? `${rawPair}-OTC`
        : rawPair;

    //Simulated realistic IQ Option payout (82% - 92%)
    const simulatedPayout = Math.round(82 + Math.random() * 9);
    if (simulatedPayout < cfg.minPayout) {
      continue;
    }

    const candles = generateDemoCandles(
      pair,
      45,
      cfg.timeframeSeconds || 60,
      true
    );
    const analysis = analyzeCandles(candles, cfg.strategy, cfg.strategyParams);

    const chosenSignal =
      analysis.signal ||
      (forceSignal
        ? (analysis.indicators.rsi ?? 50) <= 50
          ? "CALL"
          : "PUT"
        : null);

    if (chosenSignal) {
      const marketType =
        pair.startsWith("BTC") || pair.startsWith("ETH")
          ? markets.includes("crypto")
            ? "crypto"
            : markets[0]
          : markets[Math.floor(Math.random() * markets.length)];

      const direction =
        marketType === "forex" || marketType === "crypto"
          ? chosenSignal === "CALL"
            ? "BUY"
            : "SELL"
          : chosenSignal;

      const lastClose = candles[candles.length - 1].close;
      const entryDecimals = lastClose > 500 ? 2 : lastClose > 20 ? 3 : 5;
      const newTradeId = crypto.randomUUID();

      await db.insert(tradeLog).values({
        id: newTradeId,
        userId: session.user.id,
        externalOrderId: `DEMO-${Date.now().toString().slice(-6)}`,
        accountType: "CLOUD_DEMO",
        marketType,
        asset: pair,
        direction,
        strategy: cfg.strategy,
        stakeAmount: risk.stakeAmount,
        balanceBefore: cfg.currentBalance,
        payoutPct: simulatedPayout,
        entryPrice: Number(lastClose.toFixed(entryDecimals)),
        expirationMinutes: cfg.expirationMinutes,
        martingaleStep: risk.martingaleStep,
        status: "OPEN",
        profit: 0,
        indicatorsSnapshot: {
          ...analysis.indicators,
          reason:
            analysis.signal
              ? analysis.reason
              : ` Prueba Demo ejecutada (${cfg.strategy.toUpperCase()}, RSI=${analysis.indicators.rsi})`,
        },
        openedAt: now,
      });

      await db
        .update(botConfig)
        .set({
          workerStatus: "connected",
          workerMessage: `Orden ${direction} abierta en ${pair} (${marketType.toUpperCase()}) por ${risk.stakeAmount.toFixed(2)} USD | Payout ${simulatedPayout}%`,
          lastHeartbeatAt: now,
          updatedAt: now,
        })
        .where(eq(botConfig.userId, session.user.id));

      return NextResponse.json({
        ok: true,
        settledCount,
        openedTrade: {
          id: newTradeId,
          asset: pair,
          direction,
          marketType,
          stakeAmount: risk.stakeAmount,
        },
      });
    }
  }

  await db
    .update(botConfig)
    .set({
      workerStatus: "connected",
      workerMessage: `Escaneando ${pairs.length} activos (${cfg.strategy.toUpperCase()}) — esperando confirmación limpia de entrada...`,
      lastHeartbeatAt: now,
      updatedAt: now,
    })
    .where(eq(botConfig.userId, session.user.id));

  return NextResponse.json({ ok: true, settledCount, openedTrade: null });
}
