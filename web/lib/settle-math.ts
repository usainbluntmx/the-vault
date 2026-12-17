/**
 * Pure settle math, mirroring `settle` in programs/the-vault/src/lib.rs.
 * Kept free of Solana imports so the node test runner can check the same
 * vectors as the Rust tests without a bundler.
 */

/** `payout = min(entry_fee * equity / bankroll, entry_fee * cap_bps / 10_000)`. */
export function payoutLamports(
  entryFee: bigint,
  equity: bigint,
  bankroll: bigint,
  capBps: number,
): bigint {
  if (equity <= 0n || bankroll <= 0n) return 0n;
  const raw = (entryFee * equity) / bankroll;
  const cap = (entryFee * BigInt(capBps)) / 10_000n;
  return raw < cap ? raw : cap;
}

/** `cleared = extracted && trades > 0 && equity * 10_000 >= bankroll * clear_bps`. */
export function clearsVault(
  equity: bigint,
  bankroll: bigint,
  clearBps: number,
  trades = 0,
): boolean {
  return trades > 0 && equity * 10_000n >= bankroll * BigInt(clearBps);
}
