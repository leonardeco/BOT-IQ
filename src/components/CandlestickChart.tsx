"use client";

import type { Candle } from "@/lib/indicators";
import { calcBollingerBands, calcEMA } from "@/lib/indicators";

interface CandlestickChartProps {
  candles: Candle[];
  pair: string;
  bbPeriod?: number;
  bbStd?: number;
  emaFastPeriod?: number;
  emaSlowPeriod?: number;
}

export function CandlestickChart({
  candles,
  pair,
  bbPeriod = 20,
  bbStd = 2.0,
  emaFastPeriod = 9,
  emaSlowPeriod = 21,
}: CandlestickChartProps) {
  if (!candles || candles.length < 5) {
    return (
      <div className="h-[290px] flex items-center justify-center text-sm text-slate-500">
        Cargando gráfico de velas...
      </div>
    );
  }

  const visible = candles.slice(-36);
  const allCloses = candles.map((c) => c.close);
  const emaFastAll = calcEMA(allCloses, emaFastPeriod);
  const emaSlowAll = calcEMA(allCloses, emaSlowPeriod);

  const offset = candles.length - visible.length;
  const bbSeries = visible.map((_, idx) => {
    const slice = allCloses.slice(0, offset + idx + 1);
    return calcBollingerBands(slice, Math.min(bbPeriod, slice.length), bbStd);
  });

  const emaFast = emaFastAll.slice(offset);
  const emaSlow = emaSlowAll.slice(offset);

  let minPrice = Infinity;
  let maxPrice = -Infinity;

  visible.forEach((c, idx) => {
    minPrice = Math.min(minPrice, c.low, bbSeries[idx].lower);
    maxPrice = Math.max(maxPrice, c.high, bbSeries[idx].upper);
  });

  const pad = (maxPrice - minPrice) * 0.08 || 0.0005;
  const lowBound = minPrice - pad;
  const highBound = maxPrice + pad;
  const range = highBound - lowBound || 1;

  const width = 760;
  const height = 260;
  const rightAxisWidth = 68;
  const plotWidth = width - rightAxisWidth;

  const toY = (price: number) =>
    height - 14 - ((price - lowBound) / range) * (height - 28);
  const stepX = plotWidth / visible.length;
  const toX = (i: number) => stepX * i + stepX / 2;

  const upperPath = bbSeries
    .map((b, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(b.upper).toFixed(1)}`)
    .join(" ");
  const middlePath = bbSeries
    .map((b, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(b.middle).toFixed(1)}`)
    .join(" ");
  const lowerPath = bbSeries
    .map((b, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(b.lower).toFixed(1)}`)
    .join(" ");

  const bandPolygon = [
    ...bbSeries.map((b, i) => `${toX(i).toFixed(1)},${toY(b.upper).toFixed(1)}`),
    ...[...bbSeries]
      .reverse()
      .map((b, revIdx) => {
        const origIdx = bbSeries.length - 1 - revIdx;
        return `${toX(origIdx).toFixed(1)},${toY(b.lower).toFixed(1)}`;
      }),
  ].join(" ");

  const emaFastPath = emaFast
    .map((v, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(v).toFixed(1)}`)
    .join(" ");
  const emaSlowPath = emaSlow
    .map((v, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(v).toFixed(1)}`)
    .join(" ");

  const decimals = maxPrice > 500 ? 2 : maxPrice > 20 ? 3 : 5;
  const lastClose = visible[visible.length - 1].close;
  const lastY = toY(lastClose);

  const gridLevels = [0.15, 0.38, 0.62, 0.85].map(
    (pct) => lowBound + range * pct
  );

  return (
    <div className="w-full">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs text-slate-400">
        <div className="flex items-center gap-3">
          <span className="font-bold text-slate-200 text-sm">{pair}</span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-0.5 bg-cyan-400 inline-block" /> BB({bbPeriod},{" "}
            {bbStd})
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-0.5 bg-amber-400 inline-block" /> EMA {emaFastPeriod}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-0.5 bg-purple-400 inline-block" /> EMA {emaSlowPeriod}
          </span>
        </div>
        <span className="font-mono text-emerald-400 font-semibold">
          Precio: {lastClose.toFixed(decimals)}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-[260px] rounded-xl bg-[#070b14] border border-slate-800/80 select-none"
      >
        {/* Horizontal Grid */}
        {gridLevels.map((lvl, idx) => {
          const y = toY(lvl);
          return (
            <g key={idx}>
              <line
                x1={0}
                y1={y}
                x2={plotWidth}
                y2={y}
                stroke="#162036"
                strokeDasharray="3 3"
              />
              <text
                x={plotWidth + 6}
                y={y + 3}
                fill="#64748b"
                fontSize="10"
                fontFamily="monospace"
              >
                {lvl.toFixed(decimals)}
              </text>
            </g>
          );
        })}

        {/* Bollinger Shaded Channel */}
        <polygon points={bandPolygon} fill="#06b6d4" fillOpacity="0.06" />
        <path
          d={upperPath}
          fill="none"
          stroke="#22d3ee"
          strokeOpacity="0.55"
          strokeWidth="1.2"
        />
        <path
          d={middlePath}
          fill="none"
          stroke="#38bdf8"
          strokeOpacity="0.35"
          strokeDasharray="4 3"
          strokeWidth="1"
        />
        <path
          d={lowerPath}
          fill="none"
          stroke="#22d3ee"
          strokeOpacity="0.55"
          strokeWidth="1.2"
        />

        {/* EMAs */}
        <path
          d={emaFastPath}
          fill="none"
          stroke="#fbbf24"
          strokeOpacity="0.8"
          strokeWidth="1.3"
        />
        <path
          d={emaSlowPath}
          fill="none"
          stroke="#c084fc"
          strokeOpacity="0.75"
          strokeWidth="1.3"
        />

        {/* Candlesticks */}
        {visible.map((c, i) => {
          const x = toX(i);
          const isBull = c.close >= c.open;
          const color = isBull ? "#10b981" : "#ef4444";
          const yHigh = toY(c.high);
          const yLow = toY(c.low);
          const yTop = toY(Math.max(c.open, c.close));
          const yBottom = toY(Math.min(c.open, c.close));
          const bodyHeight = Math.max(2, yBottom - yTop);
          const candleWidth = Math.max(4, stepX * 0.56);

          return (
            <g key={c.timestamp + "-" + i}>
              <line
                x1={x}
                y1={yHigh}
                x2={x}
                y2={yLow}
                stroke={color}
                strokeWidth="1.3"
              />
              <rect
                x={x - candleWidth / 2}
                y={yTop}
                width={candleWidth}
                height={bodyHeight}
                rx={1}
                fill={color}
              />
            </g>
          );
        })}

        {/* Current Price Line */}
        <line
          x1={0}
          y1={lastY}
          x2={plotWidth}
          y2={lastY}
          stroke="#10b981"
          strokeDasharray="2 2"
          strokeOpacity="0.8"
        />
        <rect
          x={plotWidth + 2}
          y={lastY - 9}
          width={rightAxisWidth - 4}
          height={18}
          rx={4}
          fill="#10b981"
        />
        <text
          x={plotWidth + 6}
          y={lastY + 3.5}
          fill="#022c22"
          fontSize="9.5"
          fontWeight="bold"
          fontFamily="monospace"
        >
          {lastClose.toFixed(decimals)}
        </text>
      </svg>
    </div>
  );
}
