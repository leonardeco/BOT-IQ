import type { IndicatorsSnapshot, StrategyParams } from "@/db/schema";

export interface Candle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface SignalAnalysis {
  signal: "CALL" | "PUT" | null;
  confidence: number;
  reason: string;
  indicators: IndicatorsSnapshot;
}

export function calcSMA(values: number[], period: number): number {
  if (values.length < period) return values[values.length - 1] ?? 0;
  const slice = values.slice(-period);
  return slice.reduce((acc, v) => acc + v, 0) / period;
}

export function calcEMA(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const ema: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    ema.push(values[i] * k + ema[i - 1] * (1 - k));
  }
  return ema;
}

export function calcRSI(closes: number[], period = 14): number {
  if (closes.length <= period) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }

  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function calcBollingerBands(
  closes: number[],
  period = 20,
  stdMult = 2.0
): { upper: number; middle: number; lower: number } {
  const middle = calcSMA(closes, period);
  const slice = closes.slice(-period);
  const variance =
    slice.reduce((sum, val) => sum + Math.pow(val - middle, 2), 0) /
    Math.max(1, slice.length);
  const std = Math.sqrt(variance);
  return {
    upper: middle + stdMult * std,
    middle,
    lower: middle - stdMult * std,
  };
}

export function analyzeCandles(
  candles: Candle[],
  strategy: string,
  params: StrategyParams
): SignalAnalysis {
  if (candles.length < 25) {
    return {
      signal: null,
      confidence: 0,
      reason: "Recopilando suficientes velas históricas...",
      indicators: {},
    };
  }

  const closes = candles.map((c) => c.close);
  const lastCandle = candles[candles.length - 1];
  const prevCandle = candles[candles.length - 2];

  const rsi = calcRSI(closes, params.rsiPeriod || 14);
  const bb = calcBollingerBands(
    closes,
    params.bbPeriod || 20,
    params.bbStd || 2.0
  );
  const emaFastArr = calcEMA(closes, params.emaFast || 9);
  const emaSlowArr = calcEMA(closes, params.emaSlow || 21);

  const emaFast = emaFastArr[emaFastArr.length - 1];
  const emaSlow = emaSlowArr[emaSlowArr.length - 1];
  const prevEmaFast = emaFastArr[emaFastArr.length - 2];
  const prevEmaSlow = emaSlowArr[emaSlowArr.length - 2];

  const snapshot: IndicatorsSnapshot = {
    close: Number(lastCandle.close.toFixed(5)),
    rsi: Number(rsi.toFixed(2)),
    bbUpper: Number(bb.upper.toFixed(5)),
    bbMiddle: Number(bb.middle.toFixed(5)),
    bbLower: Number(bb.lower.toFixed(5)),
    emaFast: Number(emaFast.toFixed(5)),
    emaSlow: Number(emaSlow.toFixed(5)),
  };

  // 1. Bollinger Bands + RSI Reversal (Principal para Binarias y Digitales)
  if (strategy === "bollinger_rsi") {
    if (lastCandle.close <= bb.lower && rsi <= params.rsiOversold) {
      const reason = `Reversión alcista: Precio (${snapshot.close}) tocó Banda Inferior (${snapshot.bbLower}) con RSI en sobreventa (${snapshot.rsi} <= ${params.rsiOversold})`;
      return {
        signal: "CALL",
        confidence: Math.min(96, Math.round(75 + (params.rsiOversold - rsi))),
        reason,
        indicators: { ...snapshot, reason },
      };
    }
    if (lastCandle.close >= bb.upper && rsi >= params.rsiOverbought) {
      const reason = `Reversión bajista: Precio (${snapshot.close}) tocó Banda Superior (${snapshot.bbUpper}) con RSI en sobrecompra (${snapshot.rsi} >= ${params.rsiOverbought})`;
      return {
        signal: "PUT",
        confidence: Math.min(96, Math.round(75 + (rsi - params.rsiOverbought))),
        reason,
        indicators: { ...snapshot, reason },
      };
    }
    return {
      signal: null,
      confidence: 40,
      reason: `Esperando extremo BB+RSI (RSI=${snapshot.rsi}, Precio dentro de bandas)`,
      indicators: snapshot,
    };
  }

  // 2. EMA Trend Crossover + RSI Filter (Ideal para Tendencia / Forex / Crypto)
  if (strategy === "ema_rsi") {
    const crossedUp = prevEmaFast <= prevEmaSlow && emaFast > emaSlow;
    const trendUpPullback =
      emaFast > emaSlow &&
      prevCandle.close <= emaFast &&
      lastCandle.close > emaFast;
    if ((crossedUp || trendUpPullback) && rsi > 48 && rsi < 72) {
      const reason = `Tendencia alcista EMA(${params.emaFast}/${params.emaSlow}) confirmada con RSI=${snapshot.rsi}`;
      return {
        signal: "CALL",
        confidence: 82,
        reason,
        indicators: { ...snapshot, reason },
      };
    }

    const crossedDown = prevEmaFast >= prevEmaSlow && emaFast < emaSlow;
    const trendDownPullback =
      emaFast < emaSlow &&
      prevCandle.close >= emaFast &&
      lastCandle.close < emaFast;
    if ((crossedDown || trendDownPullback) && rsi < 52 && rsi > 28) {
      const reason = `Tendencia bajista EMA(${params.emaFast}/${params.emaSlow}) confirmada con RSI=${snapshot.rsi}`;
      return {
        signal: "PUT",
        confidence: 82,
        reason,
        indicators: { ...snapshot, reason },
      };
    }

    return {
      signal: null,
      confidence: 35,
      reason: `Sin cruce/pullback claro en EMAs (RSI=${snapshot.rsi})`,
      indicators: snapshot,
    };
  }

  // 3. MHI (Mayoría/Minoría de las últimas 3 velas — Clásica de Binarias/OTC)
  if (strategy === "mhi") {
    const last3 = candles.slice(-3);
    const hasDoji = last3.some(
      (c) => Math.abs(c.close - c.open) <= (c.high - c.low) * 0.05
    );
    if (hasDoji) {
      return {
        signal: null,
        confidence: 20,
        reason: "Filtro MHI activo: Doji detectado en cuadrante, evitando entrada.",
        indicators: snapshot,
      };
    }
    const bulls = last3.filter((c) => c.close > c.open).length;
    const bears = 3 - bulls;
    // MHI entra a favor de la minoría del cuadrante
    if (bulls > bears && rsi > 45) {
      const reason = `Patrón MHI: Mayoría alcista (${bulls}/3 verdes) -> Entrada minoría PUT`;
      return {
        signal: "PUT",
        confidence: 78,
        reason,
        indicators: { ...snapshot, reason },
      };
    }
    if (bears > bulls && rsi < 55) {
      const reason = `Patrón MHI: Mayoría bajista (${bears}/3 rojas) -> Entrada minoría CALL`;
      return {
        signal: "CALL",
        confidence: 78,
        reason,
        indicators: { ...snapshot, reason },
      };
    }
  }

  // 4. Confluence (Multi-estrategia: BB + Rechazo de mecha + RSI)
  const body = Math.abs(lastCandle.close - lastCandle.open);
  const lowerWick = Math.min(lastCandle.open, lastCandle.close) - lastCandle.low;
  const upperWick = lastCandle.high - Math.max(lastCandle.open, lastCandle.close);

  if (
    lastCandle.low <= bb.lower &&
    rsi <= params.rsiOversold + 4 &&
    lowerWick >= body * 0.8
  ) {
    const reason = `Confluencia VIP: Mecha de rechazo en Banda Inferior + RSI (${snapshot.rsi})`;
    return {
      signal: "CALL",
      confidence: 90,
      reason,
      indicators: { ...snapshot, reason },
    };
  }
  if (
    lastCandle.high >= bb.upper &&
    rsi >= params.rsiOverbought - 4 &&
    upperWick >= body * 0.8
  ) {
    const reason = `Confluencia VIP: Mecha de rechazo en Banda Superior + RSI (${snapshot.rsi})`;
    return {
      signal: "PUT",
      confidence: 90,
      reason,
      indicators: { ...snapshot, reason },
    };
  }

  return {
    signal: null,
    confidence: 30,
    reason: `Analizando mercado en vivo (RSI=${snapshot.rsi})`,
    indicators: snapshot,
  };
}

const BASE_PRICES: Record<string, number> = {
  EURUSD: 1.0845,
  "EURUSD-OTC": 1.0852,
  GBPUSD: 1.2735,
  "GBPUSD-OTC": 1.2741,
  USDJPY: 151.42,
  "USDJPY-OTC": 151.55,
  EURJPY: 164.18,
  BTCUSD: 94250.0,
  ETHUSD: 3420.0,
  XAUUSD: 2655.4,
};

/**
 * Generates realistic OHLCV series for Cloud Demo visualization & strategy simulation
 */
export function generateDemoCandles(
  asset: string,
  count = 50,
  timeframeSeconds = 60,
  forceSignalBias = false
): Candle[] {
  const cleanAsset = asset.replace("-OTC", "");
  const base = BASE_PRICES[asset] ?? BASE_PRICES[cleanAsset] ?? 1.1;
  const vol = base > 1000 ? base * 0.0022 : base > 50 ? base * 0.0012 : base * 0.0008;

  const nowSec =
    Math.floor(Date.now() / 1000 / timeframeSeconds) * timeframeSeconds;
  const candles: Candle[] = [];
  let price = base;

  for (let i = count - 1; i >= 0; i--) {
    const ts = nowSec - i * timeframeSeconds;
    // Deterministic + time-varying wave + random micro-structure
    const wave = Math.sin(ts / (timeframeSeconds * 6)) * vol * 0.9;
    const noise = (Math.random() - 0.5) * vol * 1.4;
    let delta = wave * 0.35 + noise;

    // On the last 4 candles during demo tick, occasionally create realistic band touches
    if (forceSignalBias && i <= 3) {
      const dir = ts % (timeframeSeconds * 2) === 0 ? -1 : 1;
      delta = dir * vol * 1.55;
    }

    const open = price;
    const close = Math.max(base * 0.5, open + delta);
    const high = Math.max(open, close) + Math.random() * vol * 0.7;
    const low = Math.min(open, close) - Math.random() * vol * 0.7;
    price = close;

    candles.push({
      timestamp: ts,
      open,
      high,
      low,
      close,
      volume: Math.round(120 + Math.random() * 480),
    });
  }

  return candles;
}
