"""
Comprueba worker/risk.py contra scripts/parity/guard_cases.json (los mismos casos que check_guards.ts).
Uso: python scripts/parity/check_guards.py
"""
import json
import os
import sys

here = os.path.dirname(__file__)
sys.path.insert(0, os.path.join(here, "..", "..", "worker"))
from risk import GuardConfig, GuardState, evaluate_guards, local_day_start_sec, pause_after_loss  # noqa: E402

failures = 0
for case in json.load(open(os.path.join(here, "guard_cases.json"), encoding="utf-8")):
    c, s = case["cfg"], case["st"]
    d = evaluate_guards(
        GuardConfig(c["max"], c["hs"], c["he"], c["tz"], c["dd"]),
        GuardState(s["now"], s["today"], s["paused"], s["bal"], s["peak"]),
    )
    ok = d.action == case["expect"]
    failures += 0 if ok else 1
    print(f"{'OK ' if ok else 'FALLO'} {case['name']}: {d.action} {d.reason or ''}")

extra = [
    ("pausa tras 3 pérdidas (límite 3)", pause_after_loss(3, 3, 30, 1000) == (1000 + 1800, 0)),
    ("sin pausa con 2 pérdidas", pause_after_loss(2, 3, 30, 1000) == (None, 2)),
    ("pausa desactivada", pause_after_loss(9, 0, 30, 1000) == (None, 9)),
    ("inicio del día local UTC-5", local_day_start_sec(1764567600, 300) == 1764565200),
]
for name, ok in extra:
    failures += 0 if ok else 1
    print(f"{'OK ' if ok else 'FALLO'} {name}")

print("\nTodo OK" if not failures else f"\n{failures} FALLO(S)")
sys.exit(1 if failures else 0)
