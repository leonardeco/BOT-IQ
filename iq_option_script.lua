-- ============================================================================
-- BOT-IQ Pro | Indicador Visual de Entradas para IQ Option (Quadcode Script)
-- Como instalarlo dentro de IQ Option:
--   1. Abre IQ Option en tu PC -> haz clic en el icono "Indicadores" (abajo izq.)
--   2. Entra a la pestana "Scripts" -> haz clic en "Add new script"
--   3. Borra todo el texto de ejemplo, pega este codigo completo y pulsa "Save"
--   4. Ve a "Indicadores" -> "Scripts" -> selecciona "BOT-IQ Pro Signals"
-- ============================================================================

instrument {
    name = "BOT-IQ Pro Signals (BB + RSI + EMA)",
    short_name = "BOT_IQ_PRO",
    icon = "indicators:BB",
    overlay = true
}

bb_period    = input(20, "Periodo Bandas de Bollinger", input.integer, 5, 100, 1)
bb_mult      = input(2.0, "Desviacion Estandar BB", input.double, 0.5, 5.0, 0.1)
rsi_period   = input(14, "Periodo RSI", input.integer, 2, 100, 1)
rsi_oversold = input(32, "Nivel RSI Sobreventa (CALL)", input.integer, 5, 48, 1)
rsi_overb    = input(68, "Nivel RSI Sobrecompra (PUT)", input.integer, 52, 95, 1)
ema_fast_len = input(9, "EMA Rapida", input.integer, 2, 50, 1)
ema_slow_len = input(21, "EMA Lenta", input.integer, 5, 200, 1)

input_group {
    "Colores de Bandas y Flechas",
    bb_color   = input { default = "#22d3ee", type = input.color },
    call_color = input { default = "#10b981", type = input.color },
    put_color  = input { default = "#ef4444", type = input.color }
}

-- Calculo de Bandas de Bollinger, RSI y EMAs
basis = sma(close, bb_period)
dev   = bb_mult * stdev(close, bb_period)
upper = basis + dev
lower = basis - dev

rsi_val  = rsi(close, rsi_period)
ema_fast = ema(close, ema_fast_len)
ema_slow = ema(close, ema_slow_len)

-- Dibujar Bandas y EMAs sobre el grafico de IQ Option
plot(upper, "BB Superior", bb_color, 1)
plot(basis, "BB Media", bb_color, 1)
plot(lower, "BB Inferior", bb_color, 1)
plot(ema_fast, "EMA Rapida", "#fbbf24", 1)
plot(ema_slow, "EMA Lenta", "#c084fc", 1)

-- Condicion de Entrada CALL (Sube) y PUT (Baja)
call_signal = (low <= lower or close <= lower) and (rsi_val <= rsi_oversold)
put_signal  = (high >= upper or close >= upper) and (rsi_val >= rsi_overb)

plot_shape(
    call_signal,
    "Entrada CALL",
    shape_style.arrowup,
    shape_size.large,
    call_color,
    shape_location.belowbar,
    0,
    "CALL",
    call_color
)

plot_shape(
    put_signal,
    "Entrada PUT",
    shape_style.arrowdown,
    shape_size.large,
    put_color,
    shape_location.abovebar,
    0,
    "PUT",
    put_color
)
