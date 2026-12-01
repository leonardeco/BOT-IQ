/**
 * Prueba de paridad + sanidad del backtester.
 * 1) Las señales del panel (src/lib/indicators.ts) deben ser idénticas a las del motor (worker/strategy.py).
 * 2) Con un paseo aleatorio (sin ventaja posible) el backtest debe decir "sin ventaja".
 *
 * Uso (desde la raíz):
 *   python scripts/parity/gen_candles.py tmp_velas.json
 *   python scripts/parity/python_signals.py tmp_velas.json tmp_py.json
 *   npx esbuild scripts/parity/check.ts --bundle --platform=node --format=esm --outfile=tmp_check.mjs
 *   node tmp_check.mjs tmp_velas.json tmp_py.json
 */
import { readFileSync } from "node:fs";
import { analyzeCandles, type Candle } from "../../src/lib/indicators";
import {
  binomialTailAtLeast,
  computeMetrics,
  outOfSampleTest,
  simulateTrades,
  verdictFor,
  wilsonInterval,
} from "../../src/lib/backtest";

const [candlesPath, pyPath] = process.argv.slice(2);
const candles: Candle[] = JSON.parse(readFileSync(candlesPath, "utf-8"));
const py: Record<string, (string | null)[]> = JSON.parse(readFileSync(pyPath, "utf-8"));
import type { StrategyParams } from "../../src/db/schema";

const params: StrategyParams = { bbPeriod: 20, bbStd: 2.0, rsiPeriod: 14, rsiOversold: 30, rsiOverbought: 70, emaFast: 9, emaSlow: 21 };
const FILTERS: Record<string, Partial<StrategyParams>> = {
  "": {},
  "+adx_trend": { adxFilter: "trend", adxThreshold: 25 },
  "+adx_range": { adxFilter: "range", adxThreshold: 20 },
};
const STRATEGIES = ["bollinger_rsi", "ema_rsi", "mhi", "confluence", "macd", "donchian"];

let failures = 0;
for (const key of Object.keys(py)) {
  const suffix = Object.keys(FILTERS).find((f) => f && key.endsWith(f)) ?? "";
  const strategy = suffix ? key.slice(0, -suffix.length) : key;
  const p2 = { ...params, ...FILTERS[suffix] };
  let mismatches = 0;
  let signals = 0;
  for (let i = 60; i < candles.length; i++) {
    const window = candles.slice(Math.max(0, i - 150 + 1), i + 1);
    const ts = analyzeCandles(window, strategy, p2).signal;
    const p = py[key][i - 60];
    if (ts) signals++;
    if (ts !== p) {
      mismatches++;
      if (mismatches <= 3) console.log(`  ${key} vela ${i}: panel=${ts} motor=${p}`);
    }
  }
  console.log(`${mismatches === 0 ? "OK " : "FALLO"} paridad ${key}: ${signals} señales, ${mismatches} diferencias`);
  if (mismatches) failures++;
}

// Estadística básica
const close = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) < tol;
const checks: [string, boolean][] = [
  ["P(X>=5 | n=10, p=0.5) = 0.623047", close(binomialTailAtLeast(5, 10, 0.5), 0.623046875)],
  ["P(X>=0) = 1", binomialTailAtLeast(0, 10, 0.5) === 1],
  ["Wilson 50/100 ≈ [0.404, 0.596]", close(wilsonInterval(50, 100)[0], 0.4038, 1e-3) && close(wilsonInterval(50, 100)[1], 0.5962, 1e-3)],
];
for (const [name, ok] of checks) {
  console.log(`${ok ? "OK " : "FALLO"} ${name}`);
  if (!ok) failures++;
}

// Paseo aleatorio: no debe declarar ventaja
for (const strategy of STRATEGIES) {
  for (const optimize of [false, true]) {
    const t0 = Date.now();
    const split = outOfSampleTest(candles, strategy, params, 1, 85, optimize);
    const full = computeMetrics(simulateTrades(candles, strategy, split.params, 1, 85), 85);
    const v = verdictFor(full, split);
    const ok = v.level !== "promising";
    console.log(
      `${ok ? "OK " : "FALLO"} azar ${strategy}${optimize ? " (optimizado)" : ""}: ${full.trades} ops, ${full.winRate}% (IS ${split.inSample.winRate}% / OOS ${split.outOfSample.winRate}%), p=${full.pValue} → ${v.level} [${Date.now() - t0} ms]`
    );
    if (!ok) failures++;
  }
}

console.log(failures ? `\n${failures} FALLO(S)` : "\nTodo OK");
process.exit(failures ? 1 : 0);
