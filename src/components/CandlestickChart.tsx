"use client";

import type { Candle, ChartSignalMarker } from "@/lib/indicators";
import { calcBollingerBands, calcEMA } from "@/lib/indicators";

interface CandlestickChartProps {
  candles: Candle[];
  pair: string;
  markers?: ChartSignalMarker[];
  bbPeriod?: number;
  bbStd?: number;
  emaFastPeriod?: number;
  emaSlowPeriod?: number;
}

export function CandlestickChart({
  candles,
  pair,
  markers = [],
  bbPeriod = 20,
  bbStd = 2.0,
  emaFastPeriod = 9,
  emaSlowPeriod = 21,
}: CandlestickChartProps) {
  if (!candles || candles.length < 5) {
    return (
      <div className="h-[210px] sm:h-[260px] flex items-center justify-center text-xs sm:text-sm text-slate-500">
        Cargando gráfico de velas...
      </div>
    );
  }

  const visible = candles.slice(-34);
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

  const pad = (maxPrice - minPrice) * 0.13 || 0.0005;
  const lowBound = minPrice - pad;
  const highBound = maxPrice + pad;
  const range = highBound - lowBound || 1;

  const width = 760;
  const height = 270;
  const rightAxisWidth = 72;
  const plotWidth = width - rightAxisWidth;

  const toY = (price: number) =>
    height - 16 - ((price - lowBound) / range) * (height - 32);
  const stepX = plotWidth / visible.length;
  const toX = (i: number) => stepX * i + stepX / 2;

  const upperPath = bbSeries
    .map(
      (b, i) =>
        `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(b.upper).toFixed(1)}`
    )
    .join(" ");
  const middlePath = bbSeries
    .map(
      (b, i) =>
        `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(b.middle).toFixed(1)}`
    )
    .join(" ");
  const lowerPath = bbSeries
    .map(
      (b, i) =>
        `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(b.lower).toFixed(1)}`
    )
    .join(" ");

  const bandPolygon = [
    ...bbSeries.map(
      (b, i) => `${toX(i).toFixed(1)},${toY(b.upper).toFixed(1)}`
    ),
    ...[...bbSeries].reverse().map((b, revIdx) => {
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

  const validMarkers = markers.filter(
    (m) => m.index >= 0 && m.index < visible.length
  );

  return (
    <div className="w-full">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-2 text-[11px] sm:text-xs text-slate-400">
        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          <span className="font-bold text-slate-100 text-xs sm:text-sm">
            {pair}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-0.5 bg-cyan-400 inline-block" /> BB({bbPeriod})
          </span>
          <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold">
            ▲ CALL
          </span>
          <span className="inline-flex items-center gap-1 text-red-400 font-semibold">
            ▼ PUT
          </span>
        </div>
        <span className="font-mono text-emerald-400 font-semibold text-xs">
          {lastClose.toFixed(decimals)}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="w-full h-[215px] sm:h-[265px] rounded-xl bg-[#070b14] border border-slate-800/80 select-none"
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
                x={plotWidth + 5}
                y={y + 3}
                fill="#64748b"
                fontSize="10.5"
                fontFamily="monospace"
              >
                {lvl.toFixed(decimals)}
              </text>
            </g>
          );
        })}

        {/* Bollinger Shaded Channel */}
        <polygon points={bandPolygon} fill="#06b6d4" fillOpacity="0.07" />
        <path
          d={upperPath}
          fill="none"
          stroke="#22d3ee"
          strokeOpacity="0.6"
          strokeWidth="1.3"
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
          strokeOpacity="0.6"
          strokeWidth="1.3"
        />

        {/* EMAs */}
        <path
          d={emaFastPath}
          fill="none"
          stroke="#fbbf24"
          strokeOpacity="0.85"
          strokeWidth="1.4"
        />
        <path
          d={emaSlowPath}
          fill="none"
          stroke="#c084fc"
          strokeOpacity="0.8"
          strokeWidth="1.4"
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
          const candleWidth = Math.max(4.5, stepX * 0.58);

          return (
            <g key={c.timestamp + "-" + i}>
              <line
                x1={x}
                y1={yHigh}
                x2={x}
                y2={yLow}
                stroke={color}
                strokeWidth="1.4"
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

        {/* Entry Signal Arrows & Labels on Chart */}
        {validMarkers.map((m, idx) => {
          const c = visible[m.index];
          if (!c) return null;
          const x = toX(m.index);
          const isCall = m.direction === "CALL";
          const isLatestBar = m.index === visible.length - 1;
          const anchorY = isCall ? toY(c.low) + 14 : toY(c.high) - 14;
          const badgeColor = isCall ? "#10b981" : "#ef4444";

          return (
            <g key={`sig-${m.timestamp}-${idx}`}>
              {/* Vertical guide highlight on latest live signal */}
              {isLatestBar && (
                <line
                  x1={x}
                  y1={10}
                  x2={x}
                  y2={height - 10}
                  stroke={badgeColor}
                  strokeDasharray="3 3"
                  strokeOpacity="0.6"
                />
              )}

              {/* Arrow Triangle */}
              <polygon
                points={
                  isCall
                    ? `${x},${anchorY - 9} ${x - 6},${anchorY + 2} ${x + 6},${anchorY + 2}`
                    : `${x},${anchorY + 9} ${x - 6},${anchorY - 2} ${x + 6},${anchorY - 2}`
                }
                fill={badgeColor}
              />

              {/* Pill Tag */}
              <rect
                x={Math.max(4, Math.min(plotWidth - 46, x - 22))}
                y={isCall ? anchorY + 4 : anchorY - 19}
                width={44}
                height={15}
                rx={4}
                fill={badgeColor}
              />
              <text
                x={Math.max(26, Math.min(plotWidth - 24, x))}
                y={isCall ? anchorY + 14.5 : anchorY - 8.5}
                textAnchor="middle"
                fill={isCall ? "#022c22" : "#ffffff"}
                fontSize="9"
                fontWeight="bold"
                fontFamily="sans-serif"
              >
                {isCall ? "CALL" : "PUT"}
              </text>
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
          strokeOpacity="0.85"
        />
        <rect
          x={plotWidth + 2}
          y={lastY - 9.5}
          width={rightAxisWidth - 4}
          height={19}
          rx={4}
          fill="#10b981"
        />
        <text
          x={plotWidth + 5}
          y={lastY + 3.5}
          fill="#022c22"
          fontSize="10"
          fontWeight="bold"
          fontFamily="monospace"
        >
          {lastClose.toFixed(decimals)}
        </text>
      </svg>
    </div>
  );
}
