import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { analyzeCandles, generateDemoCandles } from "@/lib/indicators";
import { evaluateRisk } from "@/lib/risk";
import { getOrCreateBotConfig } from "../state/route";

export async function POST(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const cfg = await getOrCreateBotConfig(session.user.id);

  const pair = String(body.pair || cfg.activePairs?.[0] || "EURUSD-OTC");
  const strategy = String(body.strategy || cfg.strategy || "bollinger_rsi");
  const initialCapital = Math.max(
    10,
    Number(body.initialCapital || cfg.currentBalance || 1000)
  );
  const candleCount = Math.min(260, Math.max(80, Number(body.candles || 160)));

  const allCandles = generateDemoCandles(
    pair,
    candleCount,
    cfg.timeframeSeconds || 60,
    false
  );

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
    const analysis = analyzeCandles(
      windowCandles,
      strategy,
      cfg.strategyParams
    );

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
      dailyStopWinPct: 100, // Uncapped during full historical simulation
      dailyStopLossPct: 95,
      consecutiveLosses: consLosses,
      consecutiveWins: consWins,
      lastWinProfit,
    });

    if (!risk.allowed) break;

    const entryClose = allCandles[i].close;
    const exitClose = allCandles[i + expBars].close;
    const won =
      analysis.signal === "CALL"
        ? exitClose > entryClose
        : exitClose < entryClose;

    const payoutPct = Math.max(cfg.minPayout, 85);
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
    // Skip candles while trade was open
    i += expBars - 1;
  }

  const totalTrades = wins + losses;
  const winRate =
    totalTrades > 0 ? Math.round((wins / totalTrades) * 1000) / 10 : 0;
  const netProfit = Math.round((balance - initialCapital) * 100) / 100;
  const roiPct = Math.round((netProfit / initialCapital) * 10000) / 100;

  return NextResponse.json({
    pair,
    strategy,
    candlesEvaluated: candleCount,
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
