import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import crypto from "node:crypto";
import { getDb } from "@/db";
import { botConfig, tradeLog } from "@/db/schema";
import { encryptSecret } from "@/lib/crypto";
import { getOrCreateBotConfig } from "../state/route";
import { getAuthenticatedUserWithRole } from "@/lib/admin";

function sanitizeSsid(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/\["ssid"\s*,\s*"([^"]+)"\]/);
  if (match) return match[1].trim();
  return trimmed.replace(/^["']|["']$/g, "");
}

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

  // Action: Regenerate Webhook Token
  if (body.action === "regenerate_webhook") {
    const newToken = `wh_${crypto.randomBytes(16).toString("hex")}`;
    await db
      .update(botConfig)
      .set({ webhookToken: newToken, updatedAt: new Date() })
      .where(eq(botConfig.userId, session.user.id));
    return NextResponse.json({ ok: true, webhookToken: newToken });
  }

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

  // Action: Enviar el código 2FA que IQ Option acaba de mandar por SMS/app.
  // El motor lo lee en su siguiente ciclo y lo borra después de usarlo.
  if (body.action === "submit_2fa") {
    const code = String(body.code ?? "").replace(/\s+/g, "");
    if (!/^\d{4,8}$/.test(code)) {
      return NextResponse.json(
        { error: "El código 2FA debe tener entre 4 y 8 dígitos." },
        { status: 400 }
      );
    }
    await db
      .update(botConfig)
      .set({
        iqTwoFactorCode: code,
        workerMessage: "Código 2FA enviado. Validando con IQ Option...",
        updatedAt: new Date(),
      })
      .where(eq(botConfig.userId, session.user.id));
    return NextResponse.json({ ok: true });
  }

  // Action: Cambio rápido de cuenta / método desde el recuadro de conexión.
  if (body.action === "quick_set") {
    const quick: Record<string, unknown> = { updatedAt: new Date() };
    if (body.accountType === "PRACTICE" || body.accountType === "REAL") {
      quick.accountType = body.accountType;
    }
    if (body.iqAuthMethod === "PASSWORD" || body.iqAuthMethod === "SSID") {
      quick.iqAuthMethod = body.iqAuthMethod;
    }
    await db
      .update(botConfig)
      .set(quick)
      .where(eq(botConfig.userId, session.user.id));
    return NextResponse.json({ ok: true });
  }

  // Action: reanudar ya, sin esperar a que termine la pausa por racha de pérdidas.
  if (body.action === "clear_pause") {
    await db
      .update(botConfig)
      .set({ pausedUntil: null, workerMessage: "Pausa cancelada manualmente.", updatedAt: new Date() })
      .where(eq(botConfig.userId, session.user.id));
    return NextResponse.json({ ok: true });
  }

  // Action: tomar el saldo actual como nuevo máximo (reinicia el tope de caída total).
  if (body.action === "reset_peak") {
    await db
      .update(botConfig)
      .set({
        peakBalance: current.currentBalance,
        peakAccountType:
          current.executionMode === "CLOUD_DEMO" ? "CLOUD_DEMO" : current.accountType,
        workerMessage: `Saldo máximo reiniciado a ${current.currentBalance.toFixed(2)}.`,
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
      (current.executionMode === "IQ_WORKER" ||
        current.executionMode === "IQ_SIGNAL_ONLY")
    ) {
      let method = current.iqAuthMethod || "PASSWORD";
      const hasPassword = Boolean(current.iqEmail && current.iqPasswordEncrypted);
      const hasSsid = Boolean(current.iqSsidEncrypted);

      // Si el método elegido no tiene datos pero el otro sí, usa el que funciona
      // en lugar de bloquear al usuario.
      if (method === "SSID" && !hasSsid && hasPassword) method = "PASSWORD";
      if (method === "PASSWORD" && !hasPassword && hasSsid) method = "SSID";
      if (method !== current.iqAuthMethod) {
        await db
          .update(botConfig)
          .set({ iqAuthMethod: method })
          .where(eq(botConfig.userId, session.user.id));
        current.iqAuthMethod = method;
      }

      if (method === "SSID" && !current.iqSsidEncrypted) {
        return NextResponse.json(
          {
            error:
              "Guarda primero tu Token SSID en la pestaña 'IQ Option', o cambia a Simulador Demo en Nube.",
          },
          { status: 400 }
        );
      }
      if (
        method === "PASSWORD" &&
        (!current.iqEmail || !current.iqPasswordEncrypted)
      ) {
        return NextResponse.json(
          {
            error:
              "Guarda primero tu correo y clave de IQ Option en la pestaña 'IQ Option', o usa el Simulador Demo en Nube.",
          },
          { status: 400 }
        );
      }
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
            ? "Simulador Demo activo: analizando velas + Traders Mood..."
            : current.executionMode === "IQ_SIGNAL_ONLY"
              ? "Modo Radar Manual activo: esperando Motor Python para enviar pre-alertas de IQ Option..."
              : "Esperando conexión del Motor Python v2 de IQ Option..."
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

  if (body.iqAuthMethod === "PASSWORD" || body.iqAuthMethod === "SSID") {
    updates.iqAuthMethod = body.iqAuthMethod;
  }
  if (typeof body.iqEmail === "string") {
    updates.iqEmail = body.iqEmail.trim();
  }
  if (typeof body.iqPassword === "string" && body.iqPassword.trim().length > 0) {
    updates.iqPasswordEncrypted = encryptSecret(body.iqPassword.trim());
  }
  if (typeof body.iqSsid === "string" && body.iqSsid.trim().length > 0) {
    updates.iqSsidEncrypted = encryptSecret(sanitizeSsid(body.iqSsid));
  }
  if (body.accountType === "PRACTICE" || body.accountType === "REAL") {
    updates.accountType = body.accountType;
  }
  if (
    body.executionMode === "CLOUD_DEMO" ||
    body.executionMode === "IQ_WORKER" ||
    body.executionMode === "IQ_SIGNAL_ONLY"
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
  if (typeof body.useTradersMood === "boolean") {
    updates.useTradersMood = body.useTradersMood;
  }
  if (typeof body.minMoodPct === "number") {
    updates.minMoodPct = Math.max(50, Math.min(90, body.minMoodPct));
  }
  if (typeof body.candleSyncMode === "boolean") {
    updates.candleSyncMode = body.candleSyncMode;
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
    updates.martingaleMultiplier = Math.max(
      1.5,
      Math.min(3.5, body.martingaleMultiplier)
    );
  }
  if (typeof body.sorosLevels === "number") {
    updates.sorosLevels = Math.max(1, Math.min(5, body.sorosLevels));
  }
  if (typeof body.dailyStopWinPct === "number") {
    updates.dailyStopWinPct = Math.max(1, Math.min(100, body.dailyStopWinPct));
  }
  const intIn = (v: unknown, min: number, max: number) =>
    typeof v === "number" && Number.isFinite(v)
      ? Math.max(min, Math.min(max, Math.round(v)))
      : undefined;
  const guardUpdates = {
    maxTradesPerDay: intIn(body.maxTradesPerDay, 0, 500),
    lossStreakPause: intIn(body.lossStreakPause, 0, 20),
    pauseMinutes: intIn(body.pauseMinutes, 1, 1440),
    tradingHoursStart: intIn(body.tradingHoursStart, 0, 23),
    tradingHoursEnd: intIn(body.tradingHoursEnd, 0, 23),
    tzOffsetMinutes: intIn(body.tzOffsetMinutes, -840, 840),
  };
  for (const [k, v] of Object.entries(guardUpdates)) {
    if (v !== undefined) updates[k] = v;
  }
  if (typeof body.maxDrawdownPct === "number" && Number.isFinite(body.maxDrawdownPct)) {
    updates.maxDrawdownPct = Math.max(0, Math.min(90, body.maxDrawdownPct));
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
