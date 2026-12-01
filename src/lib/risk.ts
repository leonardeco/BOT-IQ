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

// ============================================================================
// Controles de riesgo adicionales (deben coincidir con worker/risk.py)
// ============================================================================

export interface GuardConfig {
  maxTradesPerDay: number; // 0 = sin límite
  tradingHoursStart: number; // 0-23, hora local
  tradingHoursEnd: number; // 0-23; si inicio == fin se opera todo el día
  tzOffsetMinutes: number; // como Date.getTimezoneOffset() (UTC-5 → 300)
  maxDrawdownPct: number; // 0 = sin tope; caída desde el saldo máximo
}

export interface GuardState {
  nowSec: number;
  tradesToday: number;
  pausedUntilSec: number | null;
  balance: number;
  peakBalance: number;
}

export interface GuardDecision {
  allowed: boolean;
  /** "wait": no abre operaciones pero sigue encendido. "stop": apaga el bot. */
  action: "trade" | "wait" | "stop";
  reason?: string;
}

/** Hora local (0-23) para un instante Unix según el desfase del navegador. */
export function localHour(nowSec: number, tzOffsetMinutes: number): number {
  const local = nowSec - tzOffsetMinutes * 60;
  return Math.floor((((local % 86400) + 86400) % 86400) / 3600);
}

/** Instante Unix (s) en que empezó el día local actual. */
export function localDayStartSec(nowSec: number, tzOffsetMinutes: number): number {
  const local = nowSec - tzOffsetMinutes * 60;
  return Math.floor(local / 86400) * 86400 + tzOffsetMinutes * 60;
}

export function isWithinTradingHours(hour: number, start: number, end: number): boolean {
  if (start === end) return true;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

export function evaluateGuards(cfg: GuardConfig, st: GuardState): GuardDecision {
  if (cfg.maxDrawdownPct > 0 && st.peakBalance > 0) {
    const floor = st.peakBalance * (1 - cfg.maxDrawdownPct / 100);
    if (st.balance <= floor) {
      const dd = ((st.peakBalance - st.balance) / st.peakBalance) * 100;
      return {
        allowed: false,
        action: "stop",
        reason: `Tope de caída total alcanzado: -${dd.toFixed(1)}% desde el máximo (${st.peakBalance.toFixed(2)}). Bot detenido.`,
      };
    }
  }
  if (st.pausedUntilSec !== null && st.pausedUntilSec > st.nowSec) {
    const mins = Math.ceil((st.pausedUntilSec - st.nowSec) / 60);
    return {
      allowed: false,
      action: "wait",
      reason: `En pausa por racha de pérdidas: se reanuda en ${mins} min.`,
    };
  }
  const hour = localHour(st.nowSec, cfg.tzOffsetMinutes);
  if (!isWithinTradingHours(hour, cfg.tradingHoursStart, cfg.tradingHoursEnd)) {
    return {
      allowed: false,
      action: "wait",
      reason: `Fuera del horario permitido (${cfg.tradingHoursStart}:00–${cfg.tradingHoursEnd}:00). Esperando.`,
    };
  }
  if (cfg.maxTradesPerDay > 0 && st.tradesToday >= cfg.maxTradesPerDay) {
    return {
      allowed: false,
      action: "wait",
      reason: `Límite diario alcanzado (${st.tradesToday}/${cfg.maxTradesPerDay} operaciones). Se reanuda mañana.`,
    };
  }
  return { allowed: true, action: "trade" };
}

/**
 * Tras una pérdida: si la racha llega al límite, pausa N minutos y reinicia la racha
 * (también corta la progresión de martingala).
 */
export function pauseAfterLoss(
  consecutiveLosses: number,
  lossStreakPause: number,
  pauseMinutes: number,
  nowSec: number
): { pausedUntilSec: number | null; consecutiveLosses: number } {
  if (lossStreakPause > 0 && consecutiveLosses >= lossStreakPause) {
    return { pausedUntilSec: nowSec + Math.max(1, pauseMinutes) * 60, consecutiveLosses: 0 };
  }
  return { pausedUntilSec: null, consecutiveLosses };
}

/** El máximo se mide por cuenta: al cambiar PRACTICE/REAL/simulador empieza de nuevo. */
export function nextPeak(
  peakBalance: number,
  peakAccountType: string | null,
  balance: number,
  accountType: string
): number {
  return peakAccountType === accountType ? Math.max(peakBalance, balance) : balance;
}
