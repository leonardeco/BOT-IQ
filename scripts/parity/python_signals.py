"""
Señales del motor real (worker/strategy.py) vela a vela, para compararlas con el panel.
Uso: python scripts/parity/python_signals.py velas.json salida.json
"""
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "worker"))
from strategy import analyze_candles  # noqa: E402

WINDOW = 150
PARAMS = {"bbPeriod": 20, "bbStd": 2.0, "rsiPeriod": 14, "rsiOversold": 30, "rsiOverbought": 70, "emaFast": 9, "emaSlow": 21}

candles = json.load(open(sys.argv[1], encoding="utf-8"))
out = {}
for strategy in ("bollinger_rsi", "ema_rsi", "mhi", "confluence"):
    sigs = []
    for i in range(60, len(candles)):
        window = candles[max(0, i - WINDOW + 1): i + 1]
        sig, _, _ = analyze_candles(window, strategy, PARAMS)
        sigs.append(sig)
    out[strategy] = sigs
json.dump(out, open(sys.argv[2], "w", encoding="utf-8"))
print("ok")
