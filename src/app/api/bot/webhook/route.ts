import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import crypto from "node:crypto";
import { getDb } from "@/db";
import { botConfig, tradeLog, user } from "@/db/schema";
import { evaluateRisk } from "@/lib/risk";

/**
 * Institutional Webhook Endpoint (inspired by cbtradersbd/IQ-Option-API)
 * Allows TradingView Alerts or external signal bots to trigger risk-managed orders:
 * POST /api/bot/webhook
 * Body: { "token": "...", "asset": "EURUSD", "direction": "CALL", "marketType": "binary", "expirationMinutes": 1 }
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!body || !body.token) {
    return NextResponse.json(
      { error: "Se requiere un token de Webhook válido." },
      { status: 401 }
    );
  }

  const db = getDb();
  const configs = await db
    .select()
    .from(botConfig)
    .where(eq(botConfig.webhookToken, String(body.token).trim()))
    .limit(1);

  const cfg = configs[0];
  if (!cfg) {
    return NextResponse.json(
      { error: "Token de Webhook inválido." },
      { status: 401 }
    );
  }

  const ownerRows = await db
    .select()
    .from(user)
    .where(eq(user.id, cfg.userId))
    .limit(1);
  if (!ownerRows[0] || ownerRows[0].isSuspended) {
    return NextResponse.json(
      { error: "Cuenta de usuario suspendida." },
      { status: 403 }
    );
  }

  const rawDir = String(body.direction || "CALL").toUpperCase();
  if (!["CALL", "PUT", "BUY", "SELL"].includes(rawDir)) {
    return NextResponse.json(
      { error: "direction debe ser CALL, PUT, BUY o SELL." },
      { status: 400 }
    );
  }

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
    return NextResponse.json(
      { ok: false, blockedByRisk: true, reason: risk.reason },
      { status: 422 }
    );
  }

  const asset = String(body.asset || cfg.activePairs?.[0] || "EURUSD")
    .toUpperCase()
    .trim();
  const marketType = String(body.marketType || cfg.marketTypes?.[0] || "binary")
    .toLowerCase()
    .trim();
  const expirationMinutes = Number(
    body.expirationMinutes || cfg.expirationMinutes || 1
  );
  const entryPrice = Number(body.price || 1.085);
  const tradeId = crypto.randomUUID();

  await db.insert(tradeLog).values({
    id: tradeId,
    userId: cfg.userId,
    externalOrderId: `WH-${Date.now().toString().slice(-6)}`,
    accountType:
      cfg.executionMode === "CLOUD_DEMO" ? "CLOUD_DEMO" : cfg.accountType,
    marketType,
    asset,
    direction: rawDir,
    strategy: "webhook_signal",
    stakeAmount: risk.stakeAmount,
    balanceBefore: cfg.currentBalance,
    payoutPct: Math.max(cfg.minPayout, 85),
    entryPrice,
    expirationMinutes,
    martingaleStep: risk.martingaleStep,
    status: "OPEN",
    profit: 0,
    indicatorsSnapshot: {
      close: entryPrice,
      reason: `Señal externa recibida vía Webhook API (${body.source || "TradingView"})`,
    },
    openedAt: new Date(),
  });

  await db
    .update(botConfig)
    .set({
      workerMessage: `Señal Webhook recibida: ${rawDir} en ${asset} por ${risk.stakeAmount.toFixed(2)} USD`,
      updatedAt: new Date(),
    })
    .where(eq(botConfig.userId, cfg.userId));

  return NextResponse.json({
    ok: true,
    tradeId,
    asset,
    direction: rawDir,
    stakeAmount: risk.stakeAmount,
  });
}
