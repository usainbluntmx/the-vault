import type { Vault } from "./vaults";

export type Side = 1 | -1;
export type RunStatus = "open" | "extracted" | "locked";
export type EndReason = "time" | "liquidation" | "manual";

export type Run = {
  vaultId: number;
  status: RunStatus;
  bankroll: number;
  realized: number;
  side: 0 | Side;
  notional: number;
  entryPrice: number;
  entryAt: number;
  deadline: number;
  totalMs: number;
  costMs: number;
  drain: number;
  /** Payout cap in bps of the bankroll (11000 = 1.10x), same unit as on-chain. */
  capBps: number;
  clearBps: number;
  maxLeverage: number;
  trades: number;
  equityAtEnd: number;
  endReason?: EndReason;
};

export type Outcome = {
  status: "extracted" | "locked";
  equity: number;
  multiplier: number;
  payout: number;
  reason: EndReason;
};

export const BANKROLL = 1000;

export function createRun(vault: Vault, now = Date.now()): Run {
  const totalMs = vault.duration * 1000;
  return {
    vaultId: vault.id,
    status: "open",
    bankroll: BANKROLL,
    realized: 0,
    side: 0,
    notional: 0,
    entryPrice: 0,
    entryAt: 0,
    deadline: now + totalMs,
    totalMs,
    costMs: vault.cost * 1000,
    drain: vault.holdDrain ? 1 : 0,
    capBps: vault.capBps,
    clearBps: vault.clearBps,
    maxLeverage: vault.leverage,
    trades: 0,
    equityAtEnd: 0,
  };
}

export function pnlOf(run: Run, price: number): number {
  if (run.side === 0 || run.entryPrice <= 0) return 0;
  return (run.notional * (price - run.entryPrice) * run.side) / run.entryPrice;
}

export function equityOf(run: Run, price: number): number {
  return Math.max(0, run.bankroll + run.realized + pnlOf(run, price));
}

export function timeLeftOf(run: Run, now = Date.now()): number {
  return Math.max(0, run.deadline - now);
}

export function openPosition(
  run: Run,
  side: Side,
  leverage: number,
  price: number,
  now = Date.now(),
): Run {
  if (run.status !== "open" || run.side !== 0 || run.deadline <= now) return run;
  const notional = equityOf(run, price) * leverage;
  return {
    ...run,
    side,
    notional,
    entryPrice: price,
    entryAt: now,
    trades: run.trades + 1,
    deadline: run.deadline - run.costMs,
  };
}

export function closePosition(run: Run, price: number, now = Date.now()): Run {
  if (run.status !== "open" || run.side === 0) return run;
  const heldMs = Math.max(0, now - run.entryAt);
  const realized = Math.max(-run.bankroll, run.realized + pnlOf(run, price));
  const next: Run = {
    ...run,
    realized,
    side: 0,
    notional: 0,
    entryPrice: 0,
    trades: run.trades + 1,
    deadline: run.deadline - run.costMs - heldMs * run.drain,
  };
  if (equityOf(next, price) <= 0) {
    return { ...next, status: "locked", equityAtEnd: 0, endReason: "liquidation" };
  }
  return next;
}

/**
 * Auto-close and bank. Matches the program: with a position open the auto-close
 * is still an order, so it burns the trade cost and the hold drain. If that
 * runs the clock out, the vault locks. A flat extract charges nothing.
 */
export function extractRun(run: Run, price: number, now = Date.now()): Run {
  if (run.status !== "open") return run;
  let next = run;
  if (run.side !== 0) {
    const heldMs = Math.max(0, now - run.entryAt);
    const realized = Math.max(-run.bankroll, run.realized + pnlOf(run, price));
    next = {
      ...run,
      realized,
      side: 0,
      notional: 0,
      entryPrice: 0,
      trades: run.trades + 1,
      deadline: run.deadline - run.costMs - heldMs * run.drain,
    };
    if (next.deadline <= now) {
      return { ...next, status: "locked", equityAtEnd: 0, endReason: "time" };
    }
  }
  const equity = equityOf(next, price);
  return {
    ...next,
    equityAtEnd: equity,
    status: equity > 0 ? "extracted" : "locked",
    endReason: equity > 0 ? "manual" : "liquidation",
  };
}

export function lockdownRun(run: Run, reason: EndReason): Run {
  return { ...run, status: "locked", equityAtEnd: 0, endReason: reason, side: 0, notional: 0 };
}

export function outcomeOf(run: Run, vault: Vault): Outcome {
  const equity = run.status === "extracted" ? run.equityAtEnd : 0;
  const multiplier = Math.min(equity / run.bankroll, run.capBps / 10_000);
  return {
    status: run.status === "extracted" ? "extracted" : "locked",
    equity,
    multiplier: Number.isFinite(multiplier) ? multiplier : 0,
    payout: Number.isFinite(multiplier) ? vault.entry * multiplier : 0,
    reason: run.endReason ?? "manual",
  };
}

/** Multiplier shown on the map and result screens: best equity / starting bankroll. */
export function bestMultiplier(bestEquity: number): number {
  return bestEquity / BANKROLL;
}

/** PnL as a fraction of the stake: +0.0055 is +0.55%. Locked runs return −1. */
export function pnlOfEquity(equity: number): number {
  return equity / BANKROLL - 1;
}

/** Player's money in SOL for a given equity (credits): the entry is the stake. */
export function stakeOf(vault: Pick<Vault, "entry">, equity: number): number {
  return (vault.entry * equity) / BANKROLL;
}

/** "+0.55%" / "−1.39%" / "−100%". */
export function formatPnl(frac: number): string {
  const p = frac * 100;
  const abs = Math.abs(p);
  const digits = abs >= 100 ? 0 : abs < 10 ? 2 : 1;
  return `${p >= 0 ? "+" : "−"}${abs.toFixed(digits)}%`;
}

export function isCleared(run: Run): boolean {
  return (
    run.status === "extracted" &&
    run.trades > 0 &&
    run.equityAtEnd > 0 &&
    run.equityAtEnd * 10_000 >= run.bankroll * run.clearBps
  );
}

export function formatCredits(n: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n);
}

export function formatSol(n: number): string {
  return `${n.toFixed(4)} SOL`;
}

/** Multiplier label: 2 decimals, plus a third when it's non-zero (1.004×, not 1.00×). */
export function formatMultiplier(m: number): string {
  let s = m.toFixed(3);
  while (s.endsWith("0") && s.split(".")[1].length > 2) s = s.slice(0, -1);
  return s;
}

/** Loot is equity in credits: two decimals so sub-credit moves are visible. */
export function formatLoot(n: number): string {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

/** SOL amount with enough precision to show small real gains (6 decimals under 0.001). */
export function formatSolExact(n: number): string {
  const abs = Math.abs(n);
  const digits = abs > 0 && abs < 0.001 ? 6 : 4;
  return `${n.toFixed(digits)} SOL`;
}
