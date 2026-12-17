/**
 * Tuning scan: where does the game get real tension (clears and liquidations)?
 *
 *   node scripts/scan.mts
 */
import { VAULTS, type Vault } from "../lib/vaults.ts";
import { simulateVault } from "../lib/sim.ts";

const RUNS = 4000;
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

console.log("A) Clear / liquidation rate by leverage (current clear thresholds, active policy)");
for (const vault of VAULTS.filter((v) => !v.locked && !v.custom)) {
  const row: string[] = [];
  for (const lev of [2, 10, 50, 100, 200, 300, 500, 1000]) {
    const v: Vault = { ...vault, leverage: lev };
    const s = simulateVault(v, { runs: RUNS, policy: "active", leverage: lev });
    row.push(
      `${lev}×: clear ${pct(s.cleared / s.runs)} / liq ${pct(s.liquidated / s.runs)}`,
    );
  }
  console.log(
    `  ${vault.name.padEnd(13)} clear ${(vault.clearBps / 10000).toFixed(2)}× dur ${vault.duration}s cost ${vault.cost}s\n    ${row.join("\n    ")}`,
  );
}

console.log("\nB) Clear threshold reachable at current max leverage (median / p95 loot)");
for (const vault of VAULTS.filter((v) => !v.locked && !v.custom)) {
  const s = simulateVault(vault, { runs: RUNS, policy: "active" });
  console.log(
    `  ${vault.name.padEnd(13)} lev ${String(vault.leverage).padStart(2)}× | ` +
      `median ${s.median.toFixed(3)}×  p95 ${s.p95.toFixed(3)}×  EV ${s.expectedPayout.toFixed(3)}×  ` +
      `break-even ${pct(s.breakEvenRate)}`,
  );
}

console.log("\nC) Clear rate by threshold at current max leverage (active policy)");
for (const vault of VAULTS.filter((v) => !v.locked && !v.custom)) {
  const row: string[] = [];
  for (const bp of [10_000, 10_010, 10_025, 10_050, 10_100]) {
    const v: Vault = { ...vault, clearBps: bp };
    const s = simulateVault(v, { runs: RUNS, policy: "active", leverage: vault.leverage });
    row.push(`${(bp / 10000).toFixed(3)}×:${pct(s.cleared / s.runs)}`);
  }
  console.log(`  ${vault.name.padEnd(13)} lev ${String(vault.leverage).padStart(2)}× | ${row.join("  ")}`);
}
