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
  setupState: "ENTER_NOW" | "PREPARE" | "SCANNING";
  confidence: number;
  reason: string;
  indicators: IndicatorsSnapshot;
}

export interface ChartSignalMarker {
  index: number;
  timestamp: number;
  direction: "CALL" | "PUT";
  price: number;
  confidence: number;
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
  // IMPORTANTE: las reglas de señal (CALL/PUT) deben ser idénticas a worker/strategy.py,
  // que es el código que opera de verdad. Así el backtest prueba lo mismo que se ejecuta.
  if (candles.length < 25) {
    return {
      signal: null,
      setupState: "SCANNING",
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

  const decimals = lastCandle.close > 500 ? 2 : lastCandle.close > 20 ? 3 : 5;
  const snapshot: IndicatorsSnapshot = {
    close: Number(lastCandle.close.toFixed(decimals)),
    rsi: Number(rsi.toFixed(2)),
    bbUpper: Number(bb.upper.toFixed(decimals)),
    bbMiddle: Number(bb.middle.toFixed(decimals)),
    bbLower: Number(bb.lower.toFixed(decimals)),
    emaFast: Number(emaFast.toFixed(decimals)),
    emaSlow: Number(emaSlow.toFixed(decimals)),
  };

  const bandWidth = Math.max(bb.upper - bb.lower, 0.00001);
  const distToLower = (lastCandle.close - bb.lower) / bandWidth;
  const distToUpper = (bb.upper - lastCandle.close) / bandWidth;

  // 1. Bollinger Bands + RSI Reversal
  if (strategy === "bollinger_rsi") {
    if (lastCandle.close <= bb.lower && rsi <= params.rsiOversold) {
      const conf = Math.min(
        96,
        Math.max(78, Math.round(80 + (params.rsiOversold - rsi) * 1.4))
      );
      const reason = `¡ENTRADA CALL (SUBE)! Vela tocó Banda Inferior (${snapshot.bbLower}) + RSI en sobreventa (${snapshot.rsi})`;
      return {
        signal: "CALL",
        setupState: "ENTER_NOW",
        confidence: conf,
        reason,
        indicators: { ...snapshot, reason },
      };
    }
    if (lastCandle.close >= bb.upper && rsi >= params.rsiOverbought) {
      const conf = Math.min(
        96,
        Math.max(78, Math.round(80 + (rsi - params.rsiOverbought) * 1.4))
      );
      const reason = `¡ENTRADA PUT (BAJA)! Vela tocó Banda Superior (${snapshot.bbUpper}) + RSI en sobrecompra (${snapshot.rsi})`;
      return {
        signal: "PUT",
        setupState: "ENTER_NOW",
        confidence: conf,
        reason,
        indicators: { ...snapshot, reason },
      };
    }

    // Pre-alert ("PREPARE") when approaching zone closely
    if (distToLower <= 0.16 && rsi <= params.rsiOversold + 8) {
      return {
        signal: null,
        setupState: "PREPARE",
        confidence: 66,
        reason: `Pre-alerta CALL: Precio acercándose a Banda Inferior con RSI=${snapshot.rsi}. ¡Atento al cierre!`,
        indicators: snapshot,
      };
    }
    if (distToUpper <= 0.16 && rsi >= params.rsiOverbought - 8) {
      return {
        signal: null,
        setupState: "PREPARE",
        confidence: 66,
        reason: `Pre-alerta PUT: Precio acercándose a Banda Superior con RSI=${snapshot.rsi}. ¡Atento al cierre!`,
        indicators: snapshot,
      };
    }

    return {
      signal: null,
      setupState: "SCANNING",
      confidence: 42,
      reason: `Esperando toque de banda + RSI extremo (RSI actual ${snapshot.rsi})`,
      indicators: snapshot,
    };
  }

  // 2. EMA Trend Crossover + RSI Filter
  if (strategy === "ema_rsi") {
    const crossedUp = prevEmaFast <= prevEmaSlow && emaFast > emaSlow;
    const trendUpPullback =
      emaFast > emaSlow &&
      prevCandle.close <= emaFast &&
      lastCandle.close > emaFast;
    if ((crossedUp || trendUpPullback) && rsi > 48 && rsi < 72) {
      const reason = `¡ENTRADA CALL (SUBE)! Impulso alcista EMA(${params.emaFast}/${params.emaSlow}) + RSI=${snapshot.rsi}`;
      return {
        signal: "CALL",
        setupState: "ENTER_NOW",
        confidence: 84,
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
      const reason = `¡ENTRADA PUT (BAJA)! Impulso bajista EMA(${params.emaFast}/${params.emaSlow}) + RSI=${snapshot.rsi}`;
      return {
        signal: "PUT",
        setupState: "ENTER_NOW",
        confidence: 84,
        reason,
        indicators: { ...snapshot, reason },
      };
    }

    return {
      signal: null,
      setupState: "SCANNING",
      confidence: 40,
      reason: `Monitoreando cruce/pullback de EMAs (RSI=${snapshot.rsi})`,
      indicators: snapshot,
    };
  }

  // 3. MHI
  if (strategy === "mhi") {
    const last3 = candles.slice(-3);
    const hasDoji = last3.some(
      (c) => Math.abs(c.close - c.open) <= (c.high - c.low) * 0.05
    );
    if (hasDoji) {
      return {
        signal: null,
        setupState: "SCANNING",
        confidence: 25,
        reason: "Filtro Anti-Doji activo en cuadrante MHI: esperando vela limpia.",
        indicators: snapshot,
      };
    }
    const bulls = last3.filter((c) => c.close > c.open).length;
    const bears = 3 - bulls;
    if (bulls > bears && rsi > 45) {
      const reason = `¡ENTRADA PUT (BAJA)! Patrón MHI (${bulls}/3 velas verdes) -> Reversión a minoría`;
      return {
        signal: "PUT",
        setupState: "ENTER_NOW",
        confidence: 81,
        reason,
        indicators: { ...snapshot, reason },
      };
    }
    if (bears > bulls && rsi < 55) {
      const reason = `¡ENTRADA CALL (SUBE)! Patrón MHI (${bears}/3 velas rojas) -> Reversión a minoría`;
      return {
        signal: "CALL",
        setupState: "ENTER_NOW",
        confidence: 81,
        reason,
        indicators: { ...snapshot, reason },
      };
    }
    return {
      signal: null,
      setupState: "SCANNING",
      confidence: 30,
      reason: "Sin patrón MHI válido en las últimas 3 velas.",
      indicators: snapshot,
    };
  }

  // 4. Confluence VIP
  const body = Math.abs(lastCandle.close - lastCandle.open);
  const lowerWick = Math.min(lastCandle.open, lastCandle.close) - lastCandle.low;
  const upperWick = lastCandle.high - Math.max(lastCandle.open, lastCandle.close);

  if (
    lastCandle.low <= bb.lower &&
    rsi <= params.rsiOversold + 4 &&
    lowerWick >= body * 0.8
  ) {
    const reason = `¡ENTRADA VIP CALL! Mecha de rechazo en Banda Inferior + RSI=${snapshot.rsi}`;
    return {
      signal: "CALL",
      setupState: "ENTER_NOW",
      confidence: 91,
      reason,
      indicators: { ...snapshot, reason },
    };
  }
  if (
    lastCandle.high >= bb.upper &&
    rsi >= params.rsiOverbought - 4 &&
    upperWick >= body * 0.8
  ) {
    const reason = `¡ENTRADA VIP PUT! Mecha de rechazo en Banda Superior + RSI=${snapshot.rsi}`;
    return {
      signal: "PUT",
      setupState: "ENTER_NOW",
      confidence: 91,
      reason,
      indicators: { ...snapshot, reason },
    };
  }

  return {
    signal: null,
    setupState: "SCANNING",
    confidence: 38,
    reason: `Analizando confluencia de mercado en vivo (RSI=${snapshot.rsi})`,
    indicators: snapshot,
  };
}

/**
 * Finds historical & live signal points across a candle array to plot entry arrows on the chart
 */
export function scanChartSignalMarkers(
  candles: Candle[],
  strategy: string,
  params: StrategyParams,
  visibleCount = 34
): ChartSignalMarker[] {
  if (candles.length < 25) return [];
  const startOffset = Math.max(22, candles.length - visibleCount);
  const markers: ChartSignalMarker[] = [];

  for (let i = startOffset; i < candles.length; i++) {
    const sub = candles.slice(0, i + 1);
    const res = analyzeCandles(sub, strategy, params);
    if (res.signal) {
      markers.push({
        index: i - (candles.length - visibleCount),
        timestamp: candles[i].timestamp,
        direction: res.signal,
        price: candles[i].close,
        confidence: res.confidence,
      });
      // Avoid cluttering adjacent bars if same signal repeats back-to-back
      if (i < candles.length - 2) {
        i += 1;
      }
    }
  }
  return markers;
}

const BASE_PRICES: Record<string, number> = {
  EURUSD: 1.0845,
  "EURUSD-OTC": 1.0852,
  GBPUSD: 1.2735,
  "GBPUSD-OTC": 1.2741,
  USDJPY: 151.42,
  "USDJPY-OTC": 151.55,
  EURJPY: 164.18,
  "EURJPY-OTC": 164.24,
  BTCUSD: 94250.0,
  ETHUSD: 3420.0,
  XAUUSD: 2655.4,
  "XAUUSD-OTC": 2656.1,
};

function seededNoise(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Generates deterministic time-synced candles per asset so signals remain coherent across 5s polls
 * while producing realistic oscillations, trends, and Bollinger Band touches across pairs.
 */
export function generateDemoCandles(
  asset: string,
  count = 50,
  timeframeSeconds = 60,
  forceSignalBias = false
): Candle[] {
  const cleanAsset = asset.replace("-OTC", "");
  const base = BASE_PRICES[asset] ?? BASE_PRICES[cleanAsset] ?? 1.1;
  const vol =
    base > 1000 ? base * 0.0024 : base > 50 ? base * 0.0014 : base * 0.0009;

  const assetSeed = asset
    .split("")
    .reduce((acc, ch, idx) => acc + ch.charCodeAt(0) * (idx + 3), 0);

  const nowSec =
    Math.floor(Date.now() / 1000 / timeframeSeconds) * timeframeSeconds;
  const candles: Candle[] = [];
  let price = base;

  for (let i = count - 1; i >= 0; i--) {
    const ts = nowSec - i * timeframeSeconds;
    const barSlot = Math.floor(ts / timeframeSeconds) + assetSeed;

    // Multi-frequency market cycle creates realistic impulses & band breakouts
    const cycleSlow = Math.sin(barSlot / 4.2) * vol * 0.95;
    const cycleFast = Math.cos(barSlot / 1.9) * vol * 0.85;
    const micro = (seededNoise(barSlot) - 0.5) * vol * 1.35;
    let delta = cycleSlow * 0.45 + cycleFast * 0.55 + micro;

    if (forceSignalBias && i <= 2) {
      const dir = barSlot % 2 === 0 ? -1 : 1;
      delta = dir * vol * 1.75;
    }

    const open = price;
    const close = Math.max(base * 0.5, open + delta);
    const wickUp = seededNoise(barSlot + 17) * vol * 0.85;
    const wickDown = seededNoise(barSlot + 31) * vol * 0.85;
    const high = Math.max(open, close) + wickUp;
    const low = Math.min(open, close) - wickDown;
    price = close;

    candles.push({
      timestamp: ts,
      open,
      high,
      low,
      close,
      volume: Math.round(120 + seededNoise(barSlot + 99) * 480),
    });
  }

  return candles;
}
