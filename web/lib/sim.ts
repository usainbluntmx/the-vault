/**
 * Tuning simulator: plays thousands of runs per vault against the real client
 * engine (`lib/game.ts`) on a seeded price walk, so vault parameters are
 * balanced with measured clear rates instead of feel.
 *
 * Volatility per asset comes from `scripts/sample-vol.mts` (live devnet feeds):
 * per-second log-return sigma ≈ 0.0087% SOL, 0.0059% BTC, 0.0058% ETH.
 */
import {
  BANKROLL,
  closePosition,
  createRun,
  equityOf,
  extractRun,
  openPosition,
  outcomeOf,
  type Run,
  type Side,
} from "./game.ts";
import { leverageOptions, type Vault } from "./vaults.ts";

/** Per-second log-return sigma measured on devnet feeds (fraction, not %). */
export const SIGMA_PER_SEC: Record<string, number> = {
  SOL: 0.000087,
  BTC: 0.000059,
  ETH: 0.000058,
};

export type Policy = "oneshot" | "active" | "target" | "greedy";

export type SimOptions = {
  runs?: number;
  seed?: number;
  /** Multiplier on the measured volatility (stress test: 2 = double vol). */
  volMult?: number;
  policy?: Policy;
  /** Fixed leverage; by default a chip is picked at random per run. */
  leverage?: number;
};

export type SimStats = {
  runs: number;
  cleared: number;
  extracted: number;
  lockedTime: number;
  liquidated: number;
  /** Median loot multiplier across all runs (locked runs count as 0). */
  median: number;
  /** Median multiplier among extracted runs only. */
  medianExtracted: number;
  mean: number;
  p95: number;
  /** Median payout as a fraction of the entry (capped multiplier, all runs). */
  medianPayout: number;
  /** Expected payout per entry (house edge = 1 − this). */
  expectedPayout: number;
  /** Share of runs that at least got the entry back (payout ≥ 1×). */
  breakEvenRate: number;
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Box-Muller standard normal from a uniform generator. */
function gauss(rand: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function pick<T>(arr: readonly T[], rand: () => number): T {
  return arr[Math.floor(rand() * arr.length)];
}

/** One simulated run. Returns the final Run (status tells how it ended). */
export function simulateRun(vault: Vault, rand: () => number, opts: SimOptions = {}): Run {
  const sigma = (SIGMA_PER_SEC[vault.asset] ?? SIGMA_PER_SEC.SOL) * (opts.volMult ?? 1);
  const policy = opts.policy ?? "active";
  const chips = leverageOptions(vault);
  const leverage = opts.leverage ?? pick(chips, rand);
  // Side is a coin flip: the price walk has no drift, so there is no edge.
  const side: Side = rand() < 0.5 ? 1 : -1;
  const holdSecs =
    policy === "greedy"
      ? vault.duration // hold until the clock itself kills the run
      : policy === "oneshot"
        ? Math.min(vault.duration - 2 * vault.cost, 8 + Math.floor(rand() * 22))
        : 6 + Math.floor(rand() * 13);

  let run = createRun(vault, 0);
  let now = 0;
  let price = 100;
  const step = (secs = 1) => {
    for (let i = 0; i < secs; i++) {
      now += 1000;
      price *= Math.exp(sigma * gauss(rand));
    }
  };
  const left = () => run.deadline - now;
  const safety = 200; // ms of slack before the clock becomes lethal

  while (run.status === "open") {
    // Can we even afford a fresh order (open + eventual close)?
    if (left() <= 2 * run.costMs + safety) break;

    if (policy === "target") {
      // Already sitting on a clear after at least one trade? Bank it.
      if (
        run.side === 0 &&
        run.trades > 0 &&
        equityOf(run, price) * 10_000 >= run.bankroll * run.clearBps
      ) {
        run = extractRun(run, price, now);
        break;
      }
    }

    run = openPosition(run, side, leverage, price, now);
    if (run.side === 0) break; // could not open (clock won)

    for (let held = 0; held < holdSecs && run.status === "open"; held++) {
      step();
      if (run.deadline - now <= safety) break;
    }
    if (policy === "greedy") break; // leave it open; the final extract handles the clock
    if (run.status !== "open") break;

    run = closePosition(run, price, now);
    if (run.status !== "open") break;

    if (policy === "oneshot") break;
  }

  if (run.status === "open") {
    if (run.deadline - now <= safety) {
      // Position still open with no clock left: nothing can be extracted.
      // Mirror the chain: flat extract when out of time locks the run.
      return extractRun(run, price, now);
    }
    return extractRun(run, price, now);
  }
  return run;
}

export function simulateVault(vault: Vault, opts: SimOptions = {}): SimStats {
  const runs = opts.runs ?? 10_000;
  const rand = mulberry32((opts.seed ?? 12345) + vault.id * 7919);
  const mults: number[] = [];
  const extractedMults: number[] = [];
  let cleared = 0;
  let extracted = 0;
  let lockedTime = 0;
  let liquidated = 0;
  let payoutSum = 0;

  for (let i = 0; i < runs; i++) {
    const run = simulateRun(vault, rand, opts);
    const o = outcomeOf(run, vault);
    const m = o.status === "extracted" ? o.multiplier : 0;
    mults.push(m);
    if (o.status === "extracted") {
      extracted++;
      extractedMults.push(m);
      if (run.trades > 0 && run.equityAtEnd * 10_000 >= run.bankroll * run.clearBps) cleared++;
    } else if (run.endReason === "liquidation") {
      liquidated++;
    } else {
      lockedTime++;
    }
    payoutSum += m;
  }

  mults.sort((a, b) => a - b);
  extractedMults.sort((a, b) => a - b);
  const q = (arr: number[], p: number) =>
    arr.length ? arr[Math.min(arr.length - 1, Math.max(0, Math.floor(p * (arr.length - 1))))] : 0;
  const sum = mults.reduce((a, b) => a + b, 0);

  return {
    runs,
    cleared,
    extracted,
    lockedTime,
    liquidated,
    median: q(mults, 0.5),
    medianExtracted: q(extractedMults, 0.5),
    mean: sum / runs,
    p95: q(mults, 0.95),
    medianPayout: q(mults, 0.5),
    expectedPayout: payoutSum / runs,
    breakEvenRate: mults.filter((m) => m >= 1).length / runs,
  };
}

/** Theoretical payout cap (in entry multiples) a vault allows. */
export function capOf(vault: Vault): number {
  return vault.capBps / 10_000;
}

/** Clear threshold (in entry multiples). */
export function clearOf(vault: Vault): number {
  return vault.clearBps / 10_000;
}

/** Starting loot in credits — kept here so reports can say "loot ÷ 1,000". */
export const START_LOOT = BANKROLL;
