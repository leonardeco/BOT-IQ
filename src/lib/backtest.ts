/**
 * Motor de backtest para opciones binarias/digitales.
 *
 * Mide la VENTAJA de una estrategia, no la gestión de capital: cada operación arriesga
 * 1 unidad (gana `payout` o pierde 1). Martingala o Soros no crean ventaja; solo cambian
 * el tamaño de las ganancias y de las pérdidas.
 *
 * Reglas de simulación:
 * - La señal se evalúa al cierre de la vela i (mismas reglas que worker/strategy.py).
 * - La entrada es el cierre de i y la salida el cierre de i + expBars.
 * - Si salida == entrada es empate (IQ Option devuelve la inversión).
 * - No se abren operaciones solapadas: tras una entrada se saltan expBars velas.
 */
import { analyzeCandles, type Candle } from "./indicators";
import type { StrategyParams } from "@/db/schema";

/** Velas de contexto por análisis: suficientes para BB/RSI/EMA sin recalcular todo el histórico. */
export const ANALYSIS_WINDOW = 150;
export const WARMUP_CANDLES = 60;

export interface BacktestTrade {
  timestamp: number; // segundos Unix de la vela de la señal
  direction: "CALL" | "PUT";
  entry: number;
  exit: number;
  result: "WIN" | "LOSS" | "TIE";
  pnl: number; // en unidades de 1 USD apostado
}

export interface BacktestMetrics {
  trades: number;
  wins: number;
  losses: number;
  ties: number;
  winRate: number; // % sobre ganadas + perdidas
  winRateLow: number; // intervalo de confianza 95 % (Wilson)
  winRateHigh: number;
  breakEvenWinRate: number;
  pValue: number | null; // P(acertar tanto o más por azar, si no hubiera ventaja)
  netUnits: number;
  expectancy: number; // ganancia media por operación, por cada 1 USD apostado
  profitFactor: number | null;
  maxDrawdownUnits: number;
  maxConsecWins: number;
  maxConsecLosses: number;
}

export function breakEvenWinRate(payoutPct: number): number {
  return 100 / (100 + payoutPct);
}

// ---------------------------------------------------------------- estadística

function logGamma(x: number): number {
  // Aproximación de Lanczos (g = 7), precisión ~1e-15.
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  x -= 1;
  let a = c[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** P(X >= k) para X ~ Binomial(n, p). Prueba unilateral exacta. */
export function binomialTailAtLeast(k: number, n: number, p: number): number {
  if (n <= 0) return 1;
  if (k <= 0) return 1;
  if (k > n) return 0;
  const lnP = Math.log(p);
  const lnQ = Math.log(1 - p);
  const lnFactN = logGamma(n + 1);
  let total = 0;
  for (let i = k; i <= n; i++) {
    const lnTerm = lnFactN - logGamma(i + 1) - logGamma(n - i + 1) + i * lnP + (n - i) * lnQ;
    total += Math.exp(lnTerm);
  }
  return Math.min(1, Math.max(0, total));
}

/** Intervalo de confianza de Wilson al 95 % para una proporción. */
export function wilsonInterval(successes: number, n: number): [number, number] {
  if (n === 0) return [0, 0];
  const z = 1.96;
  const phat = successes / n;
  const denom = 1 + (z * z) / n;
  const center = (phat + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((phat * (1 - phat)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

// ---------------------------------------------------------------- simulación

export function simulateTrades(
  candles: Candle[],
  strategy: string,
  params: StrategyParams,
  expBars: number,
  payoutPct: number,
  fromIndex = WARMUP_CANDLES,
  toIndex = candles.length
): BacktestTrade[] {
  const trades: BacktestTrade[] = [];
  const payout = payoutPct / 100;
  const start = Math.max(WARMUP_CANDLES, fromIndex);
  const end = Math.min(candles.length - expBars, toIndex);

  for (let i = start; i < end; i++) {
    const window = candles.slice(Math.max(0, i - ANALYSIS_WINDOW + 1), i + 1);
    const { signal } = analyzeCandles(window, strategy, params);
    if (!signal) continue;

    const entry = candles[i].close;
    const exit = candles[i + expBars].close;
    let result: BacktestTrade["result"];
    if (exit === entry) result = "TIE";
    else if (signal === "CALL") result = exit > entry ? "WIN" : "LOSS";
    else result = exit < entry ? "WIN" : "LOSS";

    trades.push({
      timestamp: candles[i].timestamp,
      direction: signal,
      entry,
      exit,
      result,
      pnl: result === "WIN" ? payout : result === "LOSS" ? -1 : 0,
    });
    // La operación ocupa hasta el cierre de i + expBars; la siguiente señal puede darse ahí.
    i += expBars - 1;
  }
  return trades;
}

export function computeMetrics(trades: BacktestTrade[], payoutPct: number): BacktestMetrics {
  const wins = trades.filter((t) => t.result === "WIN").length;
  const losses = trades.filter((t) => t.result === "LOSS").length;
  const ties = trades.length - wins - losses;
  const decided = wins + losses;
  const be = breakEvenWinRate(payoutPct);
  const [lo, hi] = wilsonInterval(wins, decided);

  let equity = 0;
  let peak = 0;
  let maxDd = 0;
  let consW = 0;
  let consL = 0;
  let maxW = 0;
  let maxL = 0;
  let grossWin = 0;
  let grossLoss = 0;
  for (const t of trades) {
    equity += t.pnl;
    peak = Math.max(peak, equity);
    maxDd = Math.max(maxDd, peak - equity);
    if (t.result === "WIN") {
      grossWin += t.pnl;
      consW += 1;
      consL = 0;
    } else if (t.result === "LOSS") {
      grossLoss += -t.pnl;
      consL += 1;
      consW = 0;
    }
    maxW = Math.max(maxW, consW);
    maxL = Math.max(maxL, consL);
  }

  const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
  return {
    trades: trades.length,
    wins,
    losses,
    ties,
    winRate: decided ? round((wins / decided) * 100, 1) : 0,
    winRateLow: round(lo * 100, 1),
    winRateHigh: round(hi * 100, 1),
    breakEvenWinRate: round(be * 100, 1),
    pValue: decided ? Number(binomialTailAtLeast(wins, decided, be).toPrecision(3)) : null,
    netUnits: round(equity),
    expectancy: trades.length ? round(equity / trades.length, 4) : 0,
    profitFactor: grossLoss > 0 ? round(grossWin / grossLoss) : null,
    maxDrawdownUnits: round(maxDd),
    maxConsecWins: maxW,
    maxConsecLosses: maxL,
  };
}

// ---------------------------------------------------------------- desgloses

export interface BucketStat {
  key: string;
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  netUnits: number;
}

function bucketize(
  trades: BacktestTrade[],
  keyOf: (t: BacktestTrade) => string
): Map<string, BucketStat> {
  const map = new Map<string, BucketStat>();
  for (const t of trades) {
    const key = keyOf(t);
    const b = map.get(key) ?? { key, trades: 0, wins: 0, losses: 0, winRate: 0, netUnits: 0 };
    b.trades += 1;
    if (t.result === "WIN") b.wins += 1;
    if (t.result === "LOSS") b.losses += 1;
    b.netUnits = Math.round((b.netUnits + t.pnl) * 100) / 100;
    map.set(key, b);
  }
  for (const b of map.values()) {
    const decided = b.wins + b.losses;
    b.winRate = decided ? Math.round((b.wins / decided) * 1000) / 10 : 0;
  }
  return map;
}

/** tzOffsetMinutes: como Date.getTimezoneOffset() del navegador (UTC-5 → 300). */
function localDate(t: BacktestTrade, tzOffsetMinutes: number): Date {
  return new Date((t.timestamp - tzOffsetMinutes * 60) * 1000);
}

export function byHour(trades: BacktestTrade[], tzOffsetMinutes: number): BucketStat[] {
  const map = bucketize(trades, (t) => String(localDate(t, tzOffsetMinutes).getUTCHours()));
  return Array.from({ length: 24 }, (_, h) =>
    map.get(String(h)) ?? { key: String(h), trades: 0, wins: 0, losses: 0, winRate: 0, netUnits: 0 }
  );
}

export function byDay(trades: BacktestTrade[], tzOffsetMinutes: number): BucketStat[] {
  const map = bucketize(trades, (t) => localDate(t, tzOffsetMinutes).toISOString().slice(0, 10));
  return Array.from(map.values()).sort((a, b) => a.key.localeCompare(b.key));
}

/** Curva de unidades acumuladas, reducida a ~maxPoints puntos para el gráfico. */
export function equityCurve(trades: BacktestTrade[], maxPoints = 160): number[] {
  const points: number[] = [0];
  let eq = 0;
  for (const t of trades) {
    eq += t.pnl;
    points.push(Math.round(eq * 100) / 100);
  }
  if (points.length <= maxPoints) return points;
  const step = (points.length - 1) / (maxPoints - 1);
  return Array.from({ length: maxPoints }, (_, i) => points[Math.round(i * step)]);
}

// ---------------------------------------------------------------- optimización

/** Combinaciones de parámetros a probar por estrategia (pocas a propósito: más combinaciones = más sobreajuste). */
export function parameterGrid(strategy: string, base: StrategyParams): StrategyParams[] {
  const grid: StrategyParams[] = [];
  if (strategy === "ema_rsi") {
    for (const [f, s] of [[5, 13], [9, 21], [12, 26], [20, 50]]) {
      for (const rsiPeriod of [7, 14]) grid.push({ ...base, emaFast: f, emaSlow: s, rsiPeriod });
    }
  } else if (strategy === "mhi") {
    for (const rsiPeriod of [7, 14, 21]) grid.push({ ...base, rsiPeriod });
  } else if (strategy === "macd") {
    for (const [macdFast, macdSlow, macdSignal] of [[12, 26, 9], [8, 21, 5], [5, 35, 5], [19, 39, 9]]) {
      grid.push({ ...base, macdFast, macdSlow, macdSignal });
    }
  } else if (strategy === "donchian") {
    for (const donchianPeriod of [10, 15, 20, 30, 55]) grid.push({ ...base, donchianPeriod });
  } else {
    for (const bbStd of [1.8, 2.0, 2.2, 2.5]) {
      for (const [os, ob] of [[25, 75], [30, 70], [35, 65]]) {
        grid.push({ ...base, bbStd, rsiOversold: os, rsiOverbought: ob });
      }
    }
  }
  return grid;
}

export interface SplitResult {
  params: StrategyParams;
  combosTested: number;
  inSample: BacktestMetrics;
  outOfSample: BacktestMetrics;
  splitTimestamp: number;
}

/**
 * Validación fuera de muestra: el 70 % inicial (in-sample) sirve para elegir parámetros
 * (si optimize=true) y el 30 % final (out-of-sample) los prueba con datos no vistos.
 */
export function outOfSampleTest(
  candles: Candle[],
  strategy: string,
  baseParams: StrategyParams,
  expBars: number,
  payoutPct: number,
  optimize: boolean,
  minTradesInSample = 20
): SplitResult {
  const split = Math.floor(candles.length * 0.7);
  const candidates = optimize ? parameterGrid(strategy, baseParams) : [baseParams];

  let best = candidates[0];
  let bestTrades = simulateTrades(candles, strategy, best, expBars, payoutPct, WARMUP_CANDLES, split);
  let bestScore = computeMetrics(bestTrades, payoutPct).netUnits;

  for (const params of candidates.slice(1)) {
    const trades = simulateTrades(candles, strategy, params, expBars, payoutPct, WARMUP_CANDLES, split);
    if (trades.length < minTradesInSample) continue;
    const score = computeMetrics(trades, payoutPct).netUnits;
    if (score > bestScore) {
      best = params;
      bestTrades = trades;
      bestScore = score;
    }
  }

  const oosTrades = simulateTrades(candles, strategy, best, expBars, payoutPct, split, candles.length);
  return {
    params: best,
    combosTested: candidates.length,
    inSample: computeMetrics(bestTrades, payoutPct),
    outOfSample: computeMetrics(oosTrades, payoutPct),
    splitTimestamp: candles[split]?.timestamp ?? 0,
  };
}

// ---------------------------------------------------------------- veredicto

export interface Verdict {
  level: "insufficient" | "no_edge" | "overfit" | "promising";
  title: string;
  detail: string;
}

export function verdictFor(full: BacktestMetrics, split: SplitResult): Verdict {
  const oos = split.outOfSample;
  if (full.trades < 30 || oos.trades < 10) {
    return {
      level: "insufficient",
      title: "Datos insuficientes",
      detail: `Solo ${full.trades} operaciones (${oos.trades} fuera de muestra). Hacen falta muchas más para sacar conclusiones; deja el motor acumulando velas.`,
    };
  }
  if (split.combosTested > 1 && split.inSample.winRate - oos.winRate >= 5) {
    return {
      level: "overfit",
      title: "Probable sobreajuste",
      detail: `Con los parámetros elegidos acierta ${split.inSample.winRate}% en el tramo de ajuste pero solo ${oos.winRate}% en datos nuevos. Los parámetros se adaptaron al pasado, no al mercado.`,
    };
  }
  // Si se optimizó, el tramo de ajuste está "contaminado": la prueba honesta es solo fuera de muestra.
  const basis = split.combosTested > 1 ? oos : full;
  const basisLabel = split.combosTested > 1 ? "fuera de muestra" : "en total";
  const significant = basis.pValue !== null && basis.pValue < 0.05;
  if (significant && oos.winRate > oos.breakEvenWinRate) {
    return {
      level: "promising",
      title: "Posible ventaja: confírmala en PRACTICE",
      detail: `Acierta ${basis.winRate}% ${basisLabel} (necesitas ${basis.breakEvenWinRate}%) y se mantiene en datos nuevos (${oos.winRate}%). p-value ${basis.pValue}: es poco probable que sea solo suerte, pero el pasado no garantiza el futuro.`,
    };
  }
  return {
    level: "no_edge",
    title: "Sin ventaja demostrada",
    detail: `Acierta ${basis.winRate}% ${basisLabel} y necesitas más de ${basis.breakEvenWinRate}% para no perder${
      basis.pValue !== null ? ` (p-value ${basis.pValue}: el resultado es compatible con el azar)` : ""
    }. Con estos datos no hay evidencia de que la estrategia gane dinero.`,
  };
}
