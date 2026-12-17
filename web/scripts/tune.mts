/**
 * Tuning report: clear rate and payout distribution per vault.
 *
 *   node scripts/tune.mts                      # 10k runs per vault, all policies
 *   node scripts/tune.mts --runs 20000 --vol 2 # stress test at double volatility
 *   node scripts/tune.mts --vault 4 --leverage 20
 */
import { VAULTS } from "../lib/vaults.ts";
import { simulateVault, type Policy, type SimOptions } from "../lib/sim.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const runs = Number(arg("runs") ?? 10_000);
const volMult = Number(arg("vol") ?? 1);
const onlyVault = arg("vault");
const fixedLev = arg("leverage");
const policies: Policy[] = (arg("policy")?.split(",") as Policy[]) ?? ["oneshot", "active", "target"];

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const x = (n: number) => `${n.toFixed(3)}×`;

console.log(
  `THE VAULT tuning — ${runs} runs/vault · vol×${volMult} · sigma/s SOL ${(0.000087 * volMult * 100).toFixed(4)}%`,
);

for (const vault of VAULTS.filter((v) => !v.locked)) {
  if (onlyVault != null && vault.id !== Number(onlyVault)) continue;
  console.log(
    `\n${String(vault.id).padStart(2, "0")} ${vault.name} (${vault.asset}) ` +
      `dur ${vault.duration}s · cost ${vault.cost}s · lev ${vault.leverage}× · ` +
      `clear ${(vault.clearBps / 10_000).toFixed(2)}× · cap ${(vault.capBps / 10_000).toFixed(2)}×`,
  );
  console.log("   policy    clear  extract  locked  liq   median  medianX  p95    EV/entry  ≥1×");
  for (const policy of policies) {
    const opts: SimOptions = {
      runs,
      volMult,
      policy,
      leverage: fixedLev != null ? Number(fixedLev) : undefined,
    };
    const s = simulateVault(vault, opts);
    console.log(
      `   ${policy.padEnd(8)} ${pct(s.cleared / s.runs).padStart(6)} ` +
        `${pct(s.extracted / s.runs).padStart(7)} ${pct(s.lockedTime / s.runs).padStart(7)} ` +
        `${pct(s.liquidated / s.runs).padStart(5)}  ${x(s.median).padStart(6)} ` +
        `${x(s.medianExtracted).padStart(7)} ${x(s.p95).padStart(6)} ` +
        `${x(s.expectedPayout).padStart(8)}  ${pct(s.breakEvenRate).padStart(5)}`,
    );
  }
}
