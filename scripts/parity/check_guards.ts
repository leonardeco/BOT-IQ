/**
 * Comprueba src/lib/risk.ts contra scripts/parity/guard_cases.json (los mismos casos que check_guards.py).
 * Uso: npx esbuild scripts/parity/check_guards.ts --bundle --platform=node --format=esm --outfile=tmp_guards.mjs
 *      node tmp_guards.mjs scripts/parity/guard_cases.json
 */
import { readFileSync } from "node:fs";
import { evaluateGuards, localDayStartSec, pauseAfterLoss } from "../../src/lib/risk";

interface Case {
  name: string;
  cfg: { max: number; hs: number; he: number; tz: number; dd: number };
  st: { now: number; today: number; paused: number | null; bal: number; peak: number };
  expect: "trade" | "wait" | "stop";
}

const cases: Case[] = JSON.parse(readFileSync(process.argv[2], "utf-8"));
let failures = 0;
for (const c of cases) {
  const d = evaluateGuards(
    {
      maxTradesPerDay: c.cfg.max,
      tradingHoursStart: c.cfg.hs,
      tradingHoursEnd: c.cfg.he,
      tzOffsetMinutes: c.cfg.tz,
      maxDrawdownPct: c.cfg.dd,
    },
    {
      nowSec: c.st.now,
      tradesToday: c.st.today,
      pausedUntilSec: c.st.paused,
      balance: c.st.bal,
      peakBalance: c.st.peak,
    }
  );
  const ok = d.action === c.expect;
  if (!ok) failures++;
  console.log(`${ok ? "OK " : "FALLO"} ${c.name}: ${d.action} ${d.reason ?? ""}`);
}

const p1 = pauseAfterLoss(3, 3, 30, 1000);
const p2 = pauseAfterLoss(2, 3, 30, 1000);
const p3 = pauseAfterLoss(9, 0, 30, 1000);
const extra: [string, boolean][] = [
  ["pausa tras 3 pérdidas (límite 3)", p1.pausedUntilSec === 2800 && p1.consecutiveLosses === 0],
  ["sin pausa con 2 pérdidas", p2.pausedUntilSec === null && p2.consecutiveLosses === 2],
  ["pausa desactivada", p3.pausedUntilSec === null && p3.consecutiveLosses === 9],
  ["inicio del día local UTC-5", localDayStartSec(1764567600, 300) === 1764565200],
];
for (const [name, ok] of extra) {
  if (!ok) failures++;
  console.log(`${ok ? "OK " : "FALLO"} ${name}`);
}
console.log(failures ? `\n${failures} FALLO(S)` : "\nTodo OK");
process.exit(failures ? 1 : 0);
