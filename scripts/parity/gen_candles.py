"""
Genera velas sintéticas (paseo aleatorio con semilla fija) para las pruebas de paridad.
Uso: python scripts/parity/gen_candles.py salida.json
"""
import json
import random
import sys

random.seed(42)
price = 1.0850
candles = []
ts = 1_700_000_000
for _ in range(3000):
    o = price
    c = o + random.gauss(0, 0.00025)
    h = max(o, c) + abs(random.gauss(0, 0.00012))
    l = min(o, c) - abs(random.gauss(0, 0.00012))
    candles.append({"timestamp": ts, "open": o, "high": h, "low": l, "close": c, "volume": 0})
    price = c
    ts += 60

with open(sys.argv[1], "w", encoding="utf-8") as fh:
    json.dump(candles, fh)
print(f"{len(candles)} velas -> {sys.argv[1]}")
