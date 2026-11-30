export interface RiskInput {
  currentBalance: number;
  startingDayBalance: number;
  sizingMode: "percent_balance" | "fixed" | "soros" | "martingale" | string;
  riskPercent: number;
  fixedAmount: number;
  maxMartingaleSteps: number;
  martingaleMultiplier: number;
  sorosLevels: number;
  dailyStopWinPct: number;
  dailyStopLossPct: number;
  consecutiveLosses: number;
  consecutiveWins: number;
  lastWinProfit: number;
}

export interface RiskDecision {
  allowed: boolean;
  reason?: string;
  stakeAmount: number;
  martingaleStep: number;
  dailyPnlPct: number;
  remainingLossBudget: number;
}

const MIN_IQ_STAKE = 1.0;

/**
 * Calculates position size proportional to account balance ("acorde al monto")
 * and enforces Daily Stop Win / Daily Stop Loss limits.
 */
export function evaluateRisk(input: RiskInput): RiskDecision {
  const baseStart = Math.max(input.startingDayBalance, 1);
  const dailyPnl = input.currentBalance - baseStart;
  const dailyPnlPct = (dailyPnl / baseStart) * 100;

  if (input.currentBalance < MIN_IQ_STAKE) {
    return {
      allowed: false,
      reason: "Saldo insuficiente (< 1.00 USD) para abrir operaciones.",
      stakeAmount: 0,
      martingaleStep: 0,
      dailyPnlPct,
      remainingLossBudget: 0,
    };
  }

  if (input.dailyStopWinPct > 0 && dailyPnlPct >= input.dailyStopWinPct) {
    return {
      allowed: false,
      reason: `Meta diaria alcanzada (+${dailyPnlPct.toFixed(2)}% >= +${input.dailyStopWinPct}%). Bot pausado para proteger ganancias.`,
      stakeAmount: 0,
      martingaleStep: 0,
      dailyPnlPct,
      remainingLossBudget: 0,
    };
  }

  const maxLossAmount = baseStart * (Math.max(input.dailyStopLossPct, 0.5) / 100);
  const floorBalance = baseStart - maxLossAmount;
  const remainingLossBudget = Math.max(0, input.currentBalance - floorBalance);

  if (input.dailyStopLossPct > 0 && remainingLossBudget < MIN_IQ_STAKE) {
    return {
      allowed: false,
      reason: `Stop Loss diario activado (${dailyPnlPct.toFixed(2)}% <= -${input.dailyStopLossPct}%). Capital protegido.`,
      stakeAmount: 0,
      martingaleStep: 0,
      dailyPnlPct,
      remainingLossBudget: 0,
    };
  }

  // Base stake proportional to current balance or fixed
  const pctBase = input.currentBalance * (Math.max(0.1, input.riskPercent) / 100);
  const baseStake =
    input.sizingMode === "fixed"
      ? Math.max(MIN_IQ_STAKE, input.fixedAmount)
      : Math.max(MIN_IQ_STAKE, pctBase);

  let rawStake = baseStake;
  let martingaleStep = 0;

  if (input.sizingMode === "martingale" && input.consecutiveLosses > 0) {
    martingaleStep =
      input.consecutiveLosses <= input.maxMartingaleSteps
        ? input.consecutiveLosses
        : 0;
    if (martingaleStep > 0) {
      rawStake =
        baseStake * Math.pow(Math.max(1.5, input.martingaleMultiplier), martingaleStep);
    }
  } else if (
    input.sizingMode === "soros" &&
    input.consecutiveWins > 0 &&
    input.consecutiveWins < input.sorosLevels &&
    input.lastWinProfit > 0
  ) {
    // Reinvest base stake + previous profit
    rawStake = baseStake + input.lastWinProfit;
  }

  // Never exceed remaining daily loss allowance or 25% of current balance
  const hardCap = Math.min(remainingLossBudget, input.currentBalance * 0.25);
  const finalStake = Math.max(
    MIN_IQ_STAKE,
    Math.round(Math.min(rawStake, Math.max(MIN_IQ_STAKE, hardCap)) * 100) / 100
  );

  if (finalStake > input.currentBalance) {
    return {
      allowed: false,
      reason: "El monto calculado supera el balance disponible.",
      stakeAmount: 0,
      martingaleStep: 0,
      dailyPnlPct,
      remainingLossBudget,
    };
  }

  return {
    allowed: true,
    stakeAmount: finalStake,
    martingaleStep,
    dailyPnlPct,
    remainingLossBudget: Math.round(remainingLossBudget * 100) / 100,
  };
}
