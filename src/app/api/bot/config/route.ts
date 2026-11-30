import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { botConfig, tradeLog } from "@/db/schema";
import { encryptSecret } from "@/lib/crypto";
import { getOrCreateBotConfig } from "../state/route";
import { getAuthenticatedUserWithRole } from "@/lib/admin";

export async function POST(request: NextRequest) {
  const authUser = await getAuthenticatedUserWithRole();
  if (!authUser) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  if (authUser.isSuspended) {
    return NextResponse.json(
      { error: "Tu cuenta ha sido suspendida por el administrador." },
      { status: 403 }
    );
  }
  const session = { user: authUser };

  const body = await request.json();
  const db = getDb();
  const current = await getOrCreateBotConfig(session.user.id);

  // Action: Reset Demo Balance
  if (body.action === "reset_demo") {
    const rawAmount = Number(body.demoBalance ?? 10000);
    const cleanAmount = Math.max(10, Math.min(1000000, rawAmount));
    const clearHistory = Boolean(body.clearHistory);

    if (clearHistory) {
      await db.delete(tradeLog).where(eq(tradeLog.userId, session.user.id));
    }

    await db
      .update(botConfig)
      .set({
        currentBalance: cleanAmount,
        startingDayBalance: cleanAmount,
        consecutiveLosses: 0,
        consecutiveWins: 0,
        lastWinProfit: 0,
        workerStatus: current.isRunning ? "connected" : "offline",
        workerMessage: `Balance Demo ajustado a ${cleanAmount.toLocaleString("en-US")} USD.`,
        updatedAt: new Date(),
      })
      .where(eq(botConfig.userId, session.user.id));

    return NextResponse.json({ ok: true });
  }

  // Action: Toggle Bot On/Off
  if (body.action === "toggle_bot") {
    const nextRun =
      typeof body.isRunning === "boolean" ? body.isRunning : !current.isRunning;

    if (
      nextRun &&
      current.executionMode === "IQ_WORKER" &&
      (!current.iqEmail || !current.iqPasswordEncrypted)
    ) {
      return NextResponse.json(
        {
          error:
            "Guarda primero tu correo y clave de IQ Option en la pestaña 'Conexión IQ Option', o usa el Modo Simulador Demo Web.",
        },
        { status: 400 }
      );
    }

    await db
      .update(botConfig)
      .set({
        isRunning: nextRun,
        workerStatus: nextRun
          ? current.executionMode === "CLOUD_DEMO"
            ? "connected"
            : "connecting"
          : "offline",
        workerMessage: nextRun
          ? current.executionMode === "CLOUD_DEMO"
            ? "Simulador Demo en vivo activo: escaneando velas e indicadores..."
            : "Esperando conexión del Motor Python de IQ Option..."
          : "Bot detenido manualmente por el usuario.",
        updatedAt: new Date(),
      })
      .where(eq(botConfig.userId, session.user.id));

    return NextResponse.json({ ok: true, isRunning: nextRun });
  }

  // General configuration update
  const updates: Record<string, unknown> = {
    updatedAt: new Date(),
  };

  if (typeof body.iqEmail === "string") {
    updates.iqEmail = body.iqEmail.trim();
  }
  if (typeof body.iqPassword === "string" && body.iqPassword.trim().length > 0) {
    updates.iqPasswordEncrypted = encryptSecret(body.iqPassword.trim());
  }
  if (body.accountType === "PRACTICE" || body.accountType === "REAL") {
    updates.accountType = body.accountType;
  }
  if (
    body.executionMode === "CLOUD_DEMO" ||
    body.executionMode === "IQ_WORKER"
  ) {
    updates.executionMode = body.executionMode;
  }
  if (Array.isArray(body.marketTypes) && body.marketTypes.length > 0) {
    updates.marketTypes = body.marketTypes;
  }
  if (Array.isArray(body.activePairs) && body.activePairs.length > 0) {
    updates.activePairs = body.activePairs;
  }
  if (typeof body.preferOtc === "boolean") {
    updates.preferOtc = body.preferOtc;
  }
  if (typeof body.timeframeSeconds === "number") {
    updates.timeframeSeconds = body.timeframeSeconds;
  }
  if (typeof body.expirationMinutes === "number") {
    updates.expirationMinutes = body.expirationMinutes;
  }
  if (typeof body.minPayout === "number") {
    updates.minPayout = Math.max(50, Math.min(98, body.minPayout));
  }
  if (typeof body.strategy === "string") {
    updates.strategy = body.strategy;
  }
  if (body.strategyParams && typeof body.strategyParams === "object") {
    updates.strategyParams = {
      ...current.strategyParams,
      ...body.strategyParams,
    };
  }
  if (typeof body.sizingMode === "string") {
    updates.sizingMode = body.sizingMode;
  }
  if (typeof body.riskPercent === "number") {
    updates.riskPercent = Math.max(0.1, Math.min(25, body.riskPercent));
  }
  if (typeof body.fixedAmount === "number") {
    updates.fixedAmount = Math.max(1, body.fixedAmount);
  }
  if (typeof body.maxMartingaleSteps === "number") {
    updates.maxMartingaleSteps = Math.max(0, Math.min(4, body.maxMartingaleSteps));
  }
  if (typeof body.martingaleMultiplier === "number") {
    updates.martingaleMultiplier = Math.max(1.5, Math.min(3.5, body.martingaleMultiplier));
  }
  if (typeof body.sorosLevels === "number") {
    updates.sorosLevels = Math.max(1, Math.min(5, body.sorosLevels));
  }
  if (typeof body.dailyStopWinPct === "number") {
    updates.dailyStopWinPct = Math.max(1, Math.min(100, body.dailyStopWinPct));
  }
  if (typeof body.dailyStopLossPct === "number") {
    updates.dailyStopLossPct = Math.max(1, Math.min(50, body.dailyStopLossPct));
  }

  await db
    .update(botConfig)
    .set(updates)
    .where(eq(botConfig.userId, session.user.id));

  return NextResponse.json({ ok: true });
}
