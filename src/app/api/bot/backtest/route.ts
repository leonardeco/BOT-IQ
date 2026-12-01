import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import {
  analyzeCandles,
  generateDemoCandles,
  type Candle,
} from "@/lib/indicators";
import { evaluateRisk } from "@/lib/risk";
import { getOrCreateBotConfig } from "../state/route";

const MIN_REAL_CANDLES = 80;

export async function POST(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const cfg = await getOrCreateBotConfig(session.user.id);

  const requestedPair = String(body.pair || cfg.activePairs?.[0] || "EURUSD-OTC");
  const strategy = String(body.strategy || cfg.strategy || "bollinger_rsi");
  const isIqMode = cfg.executionMode !== "CLOUD_DEMO";

  // 1) Velas reales que el motor descargó de IQ Option (prioridad absoluta).
  const history = cfg.candleHistory ?? {};
  const base = requestedPair.replace("-OTC", "");
  const realEntry =
    history[requestedPair] ?? history[`${base}-OTC`] ?? history[base] ?? null;
  const hasReal =
    realEntry !== null && (realEntry.candles?.length ?? 0) >= MIN_REAL_CANDLES;

  let allCandles: Candle[];
  let dataSource: "iq_real" | "simulated";
  let pair = requestedPair;
  let historyAgeSec: number | null = null;

  if (hasReal && realEntry) {
    allCandles = realEntry.candles;
    dataSource = "iq_real";
    pair = realEntry.pair;
    historyAgeSec = Math.max(
      0,
      Math.round((Date.now() - Date.parse(realEntry.updatedAt)) / 1000)
    );
  } else if (isIqMode) {
    // En modo IQ no se inventan velas: un resultado simulado engañaría al elegir estrategia.
    return NextResponse.json(
      {
        error: `Aún no hay velas reales de ${requestedPair}. Deja el motor encendido con el bot iniciado: descarga 300 velas de cada par cada 5 minutos.`,
      },
      { status: 409 }
    );
  } else {
    const candleCount = Math.min(260, Math.max(80, Number(body.candles || 180)));
    allCandles = generateDemoCandles(pair, candleCount, cfg.timeframeSeconds || 60, false);
    dataSource = "simulated";
  }

  const initialCapital = Math.max(
    10,
    Number(body.initialCapital || cfg.currentBalance || 1000)
  );
  // Payout real del par si el motor lo informó; si no, el mínimo configurado.
  const livePayout =
    cfg.liveSnapshot?.pair === pair ? Number(cfg.liveSnapshot?.payoutPct || 0) : 0;
  const payoutPct = livePayout > 0 ? livePayout : Math.max(cfg.minPayout, 80);
  const breakEvenWinRate = Math.round((100 / (100 + payoutPct)) * 1000) / 10;

  let balance = initialCapital;
  let peakBalance = initialCapital;
  let maxDrawdownPct = 0;
  let wins = 0;
  let losses = 0;
  let consWins = 0;
  let consLosses = 0;
  let lastWinProfit = 0;
  const equityCurve: { step: number; balance: number }[] = [
    { step: 0, balance: initialCapital },
  ];

  const expBars = Math.max(1, Math.min(5, cfg.expirationMinutes || 1));

  for (let i = 30; i < allCandles.length - expBars; i++) {
    const windowCandles = allCandles.slice(0, i + 1);
    const analysis = analyzeCandles(windowCandles, strategy, cfg.strategyParams);

    if (!analysis.signal) continue;

    const risk = evaluateRisk({
      currentBalance: balance,
      startingDayBalance: initialCapital,
      sizingMode: cfg.sizingMode,
      riskPercent: cfg.riskPercent,
      fixedAmount: cfg.fixedAmount,
      maxMartingaleSteps: cfg.maxMartingaleSteps,
      martingaleMultiplier: cfg.martingaleMultiplier,
      sorosLevels: cfg.sorosLevels,
      dailyStopWinPct: 100, // sin tope durante la simulación histórica
      dailyStopLossPct: 95,
      consecutiveLosses: consLosses,
      consecutiveWins: consWins,
      lastWinProfit,
    });

    if (!risk.allowed) break;

    // Se entra al cierre de la vela de la señal y se compara con el cierre al expirar.
    const entryClose = allCandles[i].close;
    const exitClose = allCandles[i + expBars].close;
    const won =
      analysis.signal === "CALL" ? exitClose > entryClose : exitClose < entryClose;

    const profit = won
      ? Math.round(risk.stakeAmount * (payoutPct / 100) * 100) / 100
      : -risk.stakeAmount;

    balance = Math.round((balance + profit) * 100) / 100;
    if (won) {
      wins += 1;
      consWins += 1;
      consLosses = 0;
      lastWinProfit = profit;
    } else {
      losses += 1;
      consLosses += 1;
      consWins = 0;
      lastWinProfit = 0;
    }

    peakBalance = Math.max(peakBalance, balance);
    const dd = ((peakBalance - balance) / peakBalance) * 100;
    maxDrawdownPct = Math.max(maxDrawdownPct, dd);

    equityCurve.push({ step: wins + losses, balance });
    i += expBars - 1; // velas en las que la operación seguía abierta
  }

  const totalTrades = wins + losses;
  const winRate = totalTrades > 0 ? Math.round((wins / totalTrades) * 1000) / 10 : 0;
  const netProfit = Math.round((balance - initialCapital) * 100) / 100;
  const roiPct = Math.round((netProfit / initialCapital) * 10000) / 100;

  return NextResponse.json({
    pair,
    strategy,
    dataSource,
    historyAgeSec,
    payoutPct,
    breakEvenWinRate,
    candlesEvaluated: allCandles.length,
    initialCapital,
    finalBalance: balance,
    netProfit,
    roiPct,
    totalTrades,
    wins,
    losses,
    winRate,
    maxDrawdownPct: Math.round(maxDrawdownPct * 100) / 100,
    equityCurve,
  });
}
