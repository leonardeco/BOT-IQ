from typing import Any, Dict, List, Optional, Tuple
import math


def calc_sma(values: List[float], period: int) -> float:
    if not values:
        return 0.0
    window = values[-period:] if len(values) >= period else values
    return sum(window) / len(window)


def calc_ema(values: List[float], period: int) -> List[float]:
    if not values:
        return []
    k = 2.0 / (period + 1.0)
    ema = [values[0]]
    for val in values[1:]:
        ema.append(val * k + ema[-1] * (1.0 - k))
    return ema


def calc_rsi(closes: List[float], period: int = 14) -> float:
    if len(closes) <= period:
        return 50.0
    gains = 0.0
    losses = 0.0
    for i in range(1, period + 1):
        diff = closes[i] - closes[i - 1]
        if diff >= 0:
            gains += diff
        else:
            losses -= diff

    avg_gain = gains / period
    avg_loss = losses / period

    for i in range(period + 1, len(closes)):
        diff = closes[i] - closes[i - 1]
        gain = diff if diff > 0 else 0.0
        loss = -diff if diff < 0 else 0.0
        avg_gain = (avg_gain * (period - 1) + gain) / period
        avg_loss = (avg_loss * (period - 1) + loss) / period

    if avg_loss == 0:
        return 100.0
    rs = avg_gain / avg_loss
    return 100.0 - (100.0 / (1.0 + rs))


def calc_bollinger(
    closes: List[float], period: int = 20, std_mult: float = 2.0
) -> Tuple[float, float, float]:
    middle = calc_sma(closes, period)
    window = closes[-period:] if len(closes) >= period else closes
    variance = sum((v - middle) ** 2 for v in window) / max(1, len(window))
    std = math.sqrt(variance)
    return middle + std_mult * std, middle, middle - std_mult * std


def analyze_candles(
    candles: List[Dict[str, float]],
    strategy: str,
    params: Dict[str, Any],
) -> Tuple[Optional[str], str, Dict[str, Any]]:
    """
    Expects closed candles with keys: open, close, min (or low), max (or high).
    Returns (signal: 'CALL'|'PUT'|None, reason: str, snapshot: dict).
    """
    if len(candles) < 25:
        return None, "Recopilando velas históricas...", {}

    closes = [float(c["close"]) for c in candles]
    last = candles[-1]
    prev = candles[-2]

    last_open = float(last["open"])
    last_close = float(last["close"])
    last_high = float(last.get("max", last.get("high", last_close)))
    last_low = float(last.get("min", last.get("low", last_close)))
    prev_close = float(prev["close"])

    bb_period = int(params.get("bbPeriod", 20))
    bb_std = float(params.get("bbStd", 2.0))
    rsi_period = int(params.get("rsiPeriod", 14))
    rsi_oversold = float(params.get("rsiOversold", 30))
    rsi_overbought = float(params.get("rsiOverbought", 70))
    ema_fast_p = int(params.get("emaFast", 9))
    ema_slow_p = int(params.get("emaSlow", 21))

    rsi = calc_rsi(closes, rsi_period)
    bb_upper, bb_mid, bb_lower = calc_bollinger(closes, bb_period, bb_std)
    ema_fast_arr = calc_ema(closes, ema_fast_p)
    ema_slow_arr = calc_ema(closes, ema_slow_p)

    ema_fast = ema_fast_arr[-1]
    ema_slow = ema_slow_arr[-1]
    prev_ema_fast = ema_fast_arr[-2]
    prev_ema_slow = ema_slow_arr[-2]

    snapshot: Dict[str, Any] = {
        "close": round(last_close, 5),
        "rsi": round(rsi, 2),
        "bbUpper": round(bb_upper, 5),
        "bbMiddle": round(bb_mid, 5),
        "bbLower": round(bb_lower, 5),
        "emaFast": round(ema_fast, 5),
        "emaSlow": round(ema_slow, 5),
    }

    if strategy == "bollinger_rsi":
        if last_close <= bb_lower and rsi <= rsi_oversold:
            reason = f"BB+RSI Sobreventa: cierre {last_close:.5f} <= banda inf {bb_lower:.5f}, RSI={rsi:.1f}"
            snapshot["reason"] = reason
            return "CALL", reason, snapshot
        if last_close >= bb_upper and rsi >= rsi_overbought:
            reason = f"BB+RSI Sobrecompra: cierre {last_close:.5f} >= banda sup {bb_upper:.5f}, RSI={rsi:.1f}"
            snapshot["reason"] = reason
            return "PUT", reason, snapshot
        return None, f"Sin extremo BB+RSI (RSI={rsi:.1f})", snapshot

    if strategy == "ema_rsi":
        crossed_up = prev_ema_fast <= prev_ema_slow and ema_fast > ema_slow
        pullback_up = ema_fast > ema_slow and prev_close <= ema_fast and last_close > ema_fast
        if (crossed_up or pullback_up) and 48 < rsi < 72:
            reason = f"Tendencia alcista EMA({ema_fast_p}/{ema_slow_p}) + RSI={rsi:.1f}"
            snapshot["reason"] = reason
            return "CALL", reason, snapshot

        crossed_down = prev_ema_fast >= prev_ema_slow and ema_fast < ema_slow
        pullback_down = ema_fast < ema_slow and prev_close >= ema_fast and last_close < ema_fast
        if (crossed_down or pullback_down) and 28 < rsi < 52:
            reason = f"Tendencia bajista EMA({ema_fast_p}/{ema_slow_p}) + RSI={rsi:.1f}"
            snapshot["reason"] = reason
            return "PUT", reason, snapshot
        return None, f"Esperando alineación EMAs (RSI={rsi:.1f})", snapshot

    if strategy == "mhi":
        last3 = candles[-3:]
        bulls = 0
        for c in last3:
            c_o = float(c["open"])
            c_c = float(c["close"])
            c_h = float(c.get("max", c.get("high", c_c)))
            c_l = float(c.get("min", c.get("low", c_c)))
            if abs(c_c - c_o) <= (c_h - c_l) * 0.05:
                return None, "Doji detectado en cuadrante MHI, omitiendo.", snapshot
            if c_c > c_o:
                bulls += 1
        bears = 3 - bulls
        if bulls > bears and rsi > 45:
            reason = f"Patrón MHI ({bulls}/3 verdes) -> Entrada minoría PUT"
            snapshot["reason"] = reason
            return "PUT", reason, snapshot
        if bears > bulls and rsi < 55:
            reason = f"Patrón MHI ({bears}/3 rojas) -> Entrada minoría CALL"
            snapshot["reason"] = reason
            return "CALL", reason, snapshot
        return None, "Sin patrón MHI válido", snapshot

    # Confluence VIP
    body = abs(last_close - last_open)
    lower_wick = min(last_open, last_close) - last_low
    upper_wick = last_high - max(last_open, last_close)

    if last_low <= bb_lower and rsi <= rsi_oversold + 4 and lower_wick >= body * 0.8:
        reason = f"Confluencia VIP alcista (mecha rechazo + BB inf + RSI={rsi:.1f})"
        snapshot["reason"] = reason
        return "CALL", reason, snapshot

    if last_high >= bb_upper and rsi >= rsi_overbought - 4 and upper_wick >= body * 0.8:
        reason = f"Confluencia VIP bajista (mecha rechazo + BB sup + RSI={rsi:.1f})"
        snapshot["reason"] = reason
        return "PUT", reason, snapshot

    return None, f"Escaneando confluencia (RSI={rsi:.1f})", snapshot
