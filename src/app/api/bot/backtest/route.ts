import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { and, eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { getDb } from "@/db";
import { candleHistory } from "@/db/schema";
import { generateDemoCandles, type Candle } from "@/lib/indicators";
import {
  byDay,
  byHour,
  computeMetrics,
  equityCurve,
  outOfSampleTest,
  simulateTrades,
  verdictFor,
  WARMUP_CANDLES,
} from "@/lib/backtest";
import { getOrCreateBotConfig } from "../state/route";

const MIN_REAL_CANDLES = 300;
const STRATEGIES = new Set(["bollinger_rsi", "ema_rsi", "mhi", "confluence", "macd", "donchian"]);

export async function POST(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const cfg = await getOrCreateBotConfig(session.user.id);
  const isIqMode = cfg.executionMode !== "CLOUD_DEMO";

  const requestedPair = String(body.pair || cfg.activePairs?.[0] || "EURUSD");
  const strategy = STRATEGIES.has(String(body.strategy)) ? String(body.strategy) : cfg.strategy;
  const expBars = Math.max(1, Math.min(5, Number(body.expirationMinutes || cfg.expirationMinutes || 1)));
  const optimize = Boolean(body.optimize);
  const tzOffsetMinutes = Math.max(-840, Math.min(840, Number(body.tzOffsetMinutes || 0)));
  const timeframe = cfg.timeframeSeconds || 60;

  // ---- Datos: velas reales acumuladas por el motor; en el simulador, velas simuladas.
  let candles: Candle[] = [];
  let pair = requestedPair;
  let dataSource: "iq_real" | "simulated" = "simulated";

  const base = requestedPair.replace("-OTC", "");
  const rows = await getDb()
    .select()
    .from(candleHistory)
    .where(
      and(eq(candleHistory.userId, session.user.id), eq(candleHistory.timeframeSeconds, timeframe))
    );
  const row =
    rows.find((r) => r.pair === requestedPair) ??
    rows.find((r) => r.pair === `${base}-OTC`) ??
    rows.find((r) => r.pair === base) ??
    null;

  if (row && row.candleCount >= MIN_REAL_CANDLES) {
    candles = row.candles.map(([timestamp, open, high, low, close]) => ({
      timestamp,
      open,
      high,
      low,
      close,
      volume: 0,
    }));
    pair = row.pair;
    dataSource = "iq_real";
  } else if (isIqMode) {
    // En modo IQ no se inventan velas: un resultado simulado engañaría al elegir estrategia.
    const have = row?.candleCount ?? 0;
    return NextResponse.json(
      {
        error: `Aún no hay suficientes velas reales de ${requestedPair} (${have}/${MIN_REAL_CANDLES}). Deja el motor encendido con el bot iniciado: al conectar descarga hasta 4000 velas por par.`,
      },
      { status: 409 }
    );
  } else {
    candles = generateDemoCandles(pair, 1500, timeframe, false);
  }

  // ---- Payout real si el motor lo informó; si no, el mínimo configurado.
  const livePayout =
    cfg.liveSnapshot?.pair === pair ? Number(cfg.liveSnapshot?.payoutPct || 0) : 0;
  const payoutPct = livePayout > 0 ? livePayout : Math.max(cfg.minPayout, 70);

  // ---- Simulación completa + validación fuera de muestra
  const split = outOfSampleTest(candles, strategy, cfg.strategyParams, expBars, payoutPct, optimize);
  const trades = simulateTrades(candles, strategy, split.params, expBars, payoutPct, WARMUP_CANDLES);
  const full = computeMetrics(trades, payoutPct);

  return NextResponse.json({
    dataSource,
    pair,
    strategy,
    timeframeSeconds: timeframe,
    expirationMinutes: expBars,
    payoutPct,
    payoutSource: livePayout > 0 ? "iq_live" : "config",
    candlesEvaluated: candles.length,
    fromTs: candles[0]?.timestamp ?? null,
    toTs: candles[candles.length - 1]?.timestamp ?? null,
    full,
    inSample: split.inSample,
    outOfSample: split.outOfSample,
    splitTs: split.splitTimestamp,
    optimization: {
      enabled: optimize,
      combosTested: split.combosTested,
      params: split.params,
    },
    verdict: verdictFor(full, split),
    byHour: byHour(trades, tzOffsetMinutes),
    byDay: byDay(trades, tzOffsetMinutes),
    equity: equityCurve(trades),
    recentTrades: trades.slice(-200).reverse(),
  });
}
