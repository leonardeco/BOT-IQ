-- ============================================================================
-- BOT-IQ Pro | Script de Pre-Alerta + Entradas Compra/Venta para IQ Option
-- Como conectarlo dentro de IQ Option (PC / Web):
--   1. Abre tu grafico en IQ Option -> clic en "Indicadores" (abajo a la izq.)
--   2. Abre la pestana "Scripts" -> clic en "Add new script" (Anadir script)
--   3. Borra todo el codigo que viene por defecto, pega este script y da "Save"
--   4. Ve a "Indicadores" -> "Scripts" -> agrega "BOT-IQ Pro Pre-Alerta + Señales"
--
-- Como leer las señales en el grafico:
--   * Diamante Amarillo (PREP CALL / PREP PUT): MOMENTO PREVIO — prepara el
--     monto y el reloj en IQ Option porque la entrada esta a punto de darse.
--   * Flecha Verde Grande (COMPRAR) / Roja Grande (VENDER): Momento exacto
--     para entrar hacia la apertura de la siguiente vela (:59s / :00s).
-- ============================================================================

instrument {
    name = "BOT-IQ Pro Pre-Alerta + Compras/Ventas",
    short_name = "BOT_IQ_PRO",
    icon = "indicators:BB",
    overlay = true
}

bb_period    = input(20, "Periodo Bandas de Bollinger", input.integer, 5, 100, 1)
bb_mult      = input(2.0, "Desviacion Estandar BB", input.double, 0.5, 5.0, 0.1)
rsi_period   = input(14, "Periodo RSI", input.integer, 2, 100, 1)
rsi_oversold = input(32, "Nivel RSI Compra (CALL)", input.integer, 5, 48, 1)
rsi_overb    = input(68, "Nivel RSI Venta (PUT)", input.integer, 52, 95, 1)
ema_fast_len = input(9, "EMA Rapida", input.integer, 2, 50, 1)
ema_slow_len = input(21, "EMA Lenta", input.integer, 5, 200, 1)

input_group {
    "Colores de Señales y Pre-Alertas",
    bb_color   = input { default = "#22d3ee", type = input.color },
    prep_color = input { default = "#fbbf24", type = input.color },
    call_color = input { default = "#10b981", type = input.color },
    put_color  = input { default = "#ef4444", type = input.color }
}

-- Calculo de Bandas de Bollinger, RSI y EMAs en tiempo real
basis = sma(close, bb_period)
dev   = bb_mult * stdev(close, bb_period)
upper = basis + dev
lower = basis - dev

rsi_val  = rsi(close, rsi_period)
ema_fast = ema(close, ema_fast_len)
ema_slow = ema(close, ema_slow_len)

-- Trazado visual de Bandas y Medias Moviles
plot(upper, "BB Superior", bb_color, 1)
plot(basis, "BB Media", bb_color, 1)
plot(lower, "BB Inferior", bb_color, 1)
plot(ema_fast, "EMA Rapida", "#fbbf24", 1)
plot(ema_slow, "EMA Lenta", "#c084fc", 1)

-- 1) CONDICION DE ENTRADA CONFIRMADA (Compra CALL / Venta PUT)
raw_call = (low <= lower or close <= lower) and (rsi_val <= rsi_oversold)
raw_put  = (high >= upper or close >= upper) and (rsi_val >= rsi_overb)

call_signal = raw_call and not raw_call[1]
put_signal  = raw_put and not raw_put[1]

-- 2) CONDICION DE MOMENTO PREVIO (Pre-Alerta antes del toque final)
prep_call = (not raw_call) and (close <= lower + dev * 0.28) and (rsi_val <= rsi_oversold + 7) and (close < open)
prep_put  = (not raw_put) and (close >= upper - dev * 0.28) and (rsi_val >= rsi_overb - 7) and (close > open)

-- Dibujar Pre-Alertas (Momento Previo)
plot_shape(
    prep_call,
    "Pre-Alerta Compra",
    shape_style.diamond,
    shape_size.normal,
    prep_color,
    shape_location.belowbar,
    0,
    "PREP COMPRA",
    prep_color
)

plot_shape(
    prep_put,
    "Pre-Alerta Venta",
    shape_style.diamond,
    shape_size.normal,
    prep_color,
    shape_location.abovebar,
    0,
    "PREP VENTA",
    prep_color
)

-- Dibujar Flechas Principales de Entrada (COMPRAR / VENDER)
plot_shape(
    call_signal,
    "Confirmacion Compra CALL",
    shape_style.arrowup,
    shape_size.huge,
    call_color,
    shape_location.belowbar,
    0,
    "COMPRAR",
    call_color
)

plot_shape(
    put_signal,
    "Confirmacion Venta PUT",
    shape_style.arrowdown,
    shape_size.huge,
    put_color,
    shape_location.abovebar,
    0,
    "VENDER",
    put_color
)
