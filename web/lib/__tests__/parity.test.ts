/**
 * Parity between the client mock and the program math.
 * The vectors are the same ones in `programs/the-vault/src/state.rs` and
 * `programs/the-vault/tests/flow.rs`, scaled from 1e9 to credits.
 *
 *   node --test lib/__tests__/parity.test.ts   (or `npm test`)
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  BANKROLL,
  bestMultiplier,
  closePosition,
  createRun,
  equityOf,
  extractRun,
  isCleared,
  openPosition,
  outcomeOf,
  pnlOf,
  type Run,
} from "../game.ts";
import {
  CUSTOM_LEVERAGES,
  MOD_CUSTOM,
  MOD_HIDDEN_LOOT,
  MOD_HOLD_DRAIN,
  MOD_PRIVATE,
  modifiersOf,
  VAULTS,
} from "../vaults.ts";
import { clearsVault, payoutLamports } from "../settle-math.ts";

function runOf(vaultId: number, overrides: Partial<Run> = {}): Run {
  return { ...createRun(VAULTS[vaultId], 0), ...overrides };
}

test("the vault table mirrors the on-chain VaultConfig seed", () => {
  const expected = [
    { id: 0, duration: 90, cost: 5, leverage: 25, entryLamports: 10_000_000, capBps: 11_000, clearBps: 10_000, modifiers: 0 },
    { id: 1, duration: 70, cost: 10, leverage: 100, entryLamports: 20_000_000, capBps: 15_000, clearBps: 10_500, modifiers: 0 },
    { id: 2, duration: 100, cost: 6, leverage: 150, entryLamports: 30_000_000, capBps: 20_000, clearBps: 10_500, modifiers: MOD_HIDDEN_LOOT | MOD_PRIVATE },
    { id: 3, duration: 90, cost: 5, leverage: 200, entryLamports: 40_000_000, capBps: 20_000, clearBps: 10_500, modifiers: MOD_HOLD_DRAIN },
    { id: 4, duration: 80, cost: 8, leverage: 250, entryLamports: 50_000_000, capBps: 30_000, clearBps: 11_000, modifiers: MOD_HIDDEN_LOOT | MOD_HOLD_DRAIN },
    { id: 5, duration: 60, cost: 5, leverage: 200, entryLamports: 10_000_000, capBps: 20_000, clearBps: 10_000, modifiers: MOD_CUSTOM },
  ];

  assert.equal(VAULTS.filter((v) => !v.locked).length, 6, "five vaults + the custom forge");
  assert.equal(VAULTS.filter((v) => v.locked).length, 1, "one locked teaser");

  for (const e of expected) {
    const v = VAULTS[e.id];
    assert.equal(v.duration, e.duration, `vault ${e.id} duration`);
    assert.equal(v.cost, e.cost, `vault ${e.id} trade cost`);
    assert.equal(v.leverage, e.leverage, `vault ${e.id} max leverage`);
    assert.equal(v.entryLamports, e.entryLamports, `vault ${e.id} entry lamports`);
    assert.equal(v.entry, e.entryLamports / 1_000_000_000, `vault ${e.id} entry SOL is derived from lamports`);
    assert.equal(v.capBps, e.capBps, `vault ${e.id} payout cap bps`);
    assert.equal(v.clearBps, e.clearBps, `vault ${e.id} clear bps`);
    assert.equal(modifiersOf(v), e.modifiers, `vault ${e.id} modifier bits`);
  }
});

test("each vault trades at a single leverage; only The Forge lets the player pick", () => {
  for (const v of VAULTS.filter((x) => !x.locked && !x.custom)) {
    assert.ok(Number.isInteger(v.leverage) && v.leverage >= 1, `vault ${v.id} has one fixed leverage`);
    assert.ok(v.leverage <= 250, `vault ${v.id} leverage fits the program bound`);
  }
  const forge = VAULTS.find((v) => v.custom);
  assert.ok(forge, "custom vault exists");
  assert.ok(CUSTOM_LEVERAGES.length > 1, "the Forge offers leverage choices");
  for (const x of CUSTOM_LEVERAGES) assert.ok(x <= forge.leverage, "custom choices fit the vault max");
});

test("pnl is symmetric (Rust: pnl_is_symmetric)", () => {
  // 1 credit notional at 100, price 110 => +0.1 credit (Rust: 1e9 notional => 1e8).
  const long = runOf(0, { side: 1, notional: 1, entryPrice: 100 });
  assert.equal(pnlOf(long, 110), 0.1);
  assert.equal(pnlOf({ ...long, side: -1 }, 110), -0.1);
});

test("close marks a 10% gain (Rust: close_marks_a_ten_percent_gain)", () => {
  const next = closePosition(
    runOf(0, { side: 1, notional: 2000, entryPrice: 100, entryAt: 0 }),
    105,
    1000,
  );
  assert.equal(next.realized, 100);
  assert.equal(equityOf(next, 105), 1100);
  assert.equal(next.side, 0);
  assert.equal(next.deadline, VAULTS[0].duration * 1000 - 5_000, "closing burns one order");
});

test("close clamps losses to the bankroll (Rust: close_clamps_losses_to_the_bankroll)", () => {
  const next = closePosition(
    runOf(0, { side: 1, notional: 10_000, entryPrice: 100, entryAt: 0 }),
    1,
    1000,
  );
  assert.equal(next.realized, -BANKROLL);
  assert.equal(equityOf(next, 1), 0);
  assert.equal(next.status, "locked");
  assert.equal(next.equityAtEnd, 0);
});

test("equity floors at zero (Rust: equity_floors_at_zero)", () => {
  assert.equal(equityOf(runOf(0, { realized: -1500 }), 100), 0);
});

test("every order burns the clock (Rust: burn_pulls_the_deadline_closer)", () => {
  const opened = openPosition(runOf(0), 1, 1, 100, 0);
  assert.equal(opened.deadline, VAULTS[0].duration * 1000 - 5_000);
  assert.equal(opened.trades, 1);
  assert.equal(opened.notional, BANKROLL);
});

test("extract with an open position burns one order like a close (Rust: extract_with_open_position_burns_cost_and_drain)", () => {
  const opened = openPosition(runOf(0), 1, 2, 100, 0);
  const extracted = extractRun(opened, 120, 0); // 2x notional, +20% => equity 1400
  assert.equal(extracted.status, "extracted");
  assert.equal(extracted.equityAtEnd, 1400);
  assert.equal(extracted.trades, opened.trades + 1);
  assert.equal(extracted.deadline, opened.deadline - 5_000, "the auto-close is an order");

  const outcome = outcomeOf(extracted, VAULTS[0]);
  assert.ok(Math.abs(outcome.multiplier - 1.1) < 1e-12, "capped at capBps / 10_000");
  assert.ok(Math.abs(outcome.payout - 0.011) < 1e-12);

  // A flat extract charges nothing.
  const flat = extractRun(runOf(0), 120, 0);
  assert.equal(flat.status, "extracted");
  assert.equal(flat.deadline, VAULTS[0].duration * 1000);
});

test("extract with an open position locks when the drain runs the clock out (Rust: extract_with_open_position_locks_when_the_burn_runs_the_clock_out)", () => {
  // The Leak: 90 s vault, 5 s per order, 1 s held drain.
  const run = runOf(3, {
    status: "open",
    side: 1,
    notional: 1_000,
    entryPrice: 100,
    entryAt: 0,
    deadline: 20_000,
    trades: 1,
  });
  const locked = extractRun(run, 101, 40_000); // 40 s held > 20 s left
  assert.equal(locked.status, "locked");
  assert.equal(locked.equityAtEnd, 0);
});

test("isCleared follows clear_bps exactly", () => {
  const vault = VAULTS[1]; // clear 1.05x
  const at = (equity: number, trades = 1) =>
    isCleared({ ...runOf(1), status: "extracted", equityAtEnd: equity, trades });
  assert.equal(at(1040), false);
  assert.equal(at(1050), true, "equality clears");
  assert.equal(at(1060), true);
  assert.equal(at(1200, 0), false, "no trade, no clear (A1)");
  assert.equal(isCleared(runOf(1, { status: "locked", equityAtEnd: 1200 })), false);
});

test("best is stored as equity and displayed as a multiplier", () => {
  assert.equal(bestMultiplier(1120), 1.12);
  assert.equal(bestMultiplier(BANKROLL), 1);
});

test("progress persists equity (not the multiplier) and the cleared flag", async () => {
  const store = new Map<string, string>();
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    },
  };
  const progress = await import("../progress.ts");
  const saved = progress.saveResult(1, 1060, true);
  assert.equal(saved.best[1], 1060);
  assert.deepEqual(saved.cleared, [1]);
  const loaded = progress.loadProgress();
  assert.equal(loaded.best[1], 1060);
  assert.deepEqual(loaded.cleared, [1]);
});

test("settle math matches the Rust flow vectors", () => {
  const entry = 10_000_000n;
  const bankroll = 1_000_000_000_000n; // 1000 credits * FIXED

  // flow.rs: settle_above_clear_pays_the_cap_and_marks_progress (1200 credits -> capped 1.10x)
  assert.equal(payoutLamports(entry, 1_200_000_000_000n, bankroll, 11_000), 11_000_000n);
  // flow.rs: settle_below_clear_pays_but_does_not_mark (1040 credits -> 1.04x raw)
  assert.equal(payoutLamports(entry, 1_040_000_000_000n, bankroll, 11_000), 10_400_000n);
  // flow.rs: settle_a_locked_run_pays_nothing
  assert.equal(payoutLamports(entry, 0n, bankroll, 11_000), 0n);
  // clear_bps 10500: 1.04x no, 1.06x yes
  assert.equal(clearsVault(1_040_000_000_000n, bankroll, 10_500, 1), false);
  assert.equal(clearsVault(1_060_000_000_000n, bankroll, 10_500, 1), true);
  assert.equal(clearsVault(1_060_000_000_000n, bankroll, 10_500, 0), false, "no trade, no clear");
});
