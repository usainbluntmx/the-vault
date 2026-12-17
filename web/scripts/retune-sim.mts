/**
 * Before/after of the proposed leverage retune (same clear/cap thresholds).
 *
 *   node scripts/retune-sim.mts
 */
import { VAULTS, type Vault } from "../lib/vaults.ts";
import { simulateVault, type Policy } from "../lib/sim.ts";

const PROPOSED: Record<number, number> = { 0: 50, 1: 200, 2: 200, 3: 200, 4: 200, 5: 200 };
const RUNS = 10_000;
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const x = (n: number) => `${n.toFixed(3)}×`;

function row(label: string, v: Vault, policy: Policy, lev: number) {
  const s = simulateVault(v, { runs: RUNS, policy, leverage: lev });
  console.log(
    `   ${label.padEnd(7)} lev ${String(lev).padStart(3)}× | clear ${pct(s.cleared / s.runs).padStart(6)} ` +
      `extract ${pct(s.extracted / s.runs).padStart(6)} locked ${pct(s.lockedTime / s.runs).padStart(5)} ` +
      `liq ${pct(s.liquidated / s.runs).padStart(5)} | med ${x(s.median)} p95 ${x(s.p95)} ` +
      `EV ${x(s.expectedPayout)} ≥1× ${pct(s.breakEvenRate).padStart(5)}`,
  );
}

for (const vault of VAULTS.filter((v) => !v.locked && !v.custom)) {
  const target = PROPOSED[vault.id] ?? vault.leverage;
  console.log(
    `\n${vault.name} (${vault.asset}) clear ${(vault.clearBps / 10_000).toFixed(2)}× cap ${(vault.capBps / 10_000).toFixed(2)}×`,
  );
  row("before", vault, "active", vault.leverage);
  row("after", vault, "active", target);
  const v2 = { ...vault, leverage: target };
  row("after", v2, "target", target);
  row("greedy", v2, "greedy", target);
  row("greedy", vault, "greedy", vault.leverage);
}
