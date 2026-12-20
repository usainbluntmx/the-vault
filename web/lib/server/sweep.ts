import { PublicKey } from "@solana/web3.js";
import type { UserRow } from "./db";
import { crankerKeypair, rescueRun, userKeypair } from "./chain";
import { addRunStats, claimRunSpent, markRunSettled, pendingRuns, recordRunResult } from "./users";

const lastSweep = new Map<number, number>();
const THROTTLE_MS = 30_000;

/**
 * Best-effort cleanup of runs the player left behind (closed tab, lost session
 * key). Runs in the background after a map load; `settle` is permissionless
 * and pays the player, so the payout is never lost to an abandoned run.
 *
 * Custodial accounts: the player key signs. External wallets: the faucet
 * recovery key signs (it is a member of a private run's permission too), and
 * `settle` still pays the wallet.
 */
export function maybeSweep(user: UserRow): void {
  const now = Date.now();
  if (now - (lastSweep.get(user.id) ?? 0) < THROTTLE_MS) return;
  lastSweep.set(user.id, now);
  void (async () => {
    try {
      const nonces = await pendingRuns(user.id, 20_000);
      if (nonces.length === 0) return;
      const player = new PublicKey(user.wallet);
      const signer = user.custodial ? userKeypair(user.secret_enc as string) : crankerKeypair();
      for (const n of nonces) {
        const res = await rescueRun(player, BigInt(n), signer);
        if (res.status === "gone") {
          await markRunSettled(user.id, n);
        } else if (res.status === "settled") {
          // Only the caller that flips the flag books the payout (entry was
          // already counted as spent when the run started).
          const first = await markRunSettled(user.id, n);
          if (first) {
            // If the start confirmation never booked the entry as spent, book
            // it here; the payout is always new at this point.
            const owed = await claimRunSpent(user.id, n).catch(() => false);
            await addRunStats(user.id, res.paid ?? 0, owed ? (res.entryFee ?? 0) : 0, 1);
            if (res.vaultId != null && res.equity != null) {
              await recordRunResult(
                user.id,
                res.vaultId,
                res.equity,
                res.paid ?? 0,
                res.entryFee ?? 0,
                Boolean(res.cleared),
                n,
                res.bonus ?? 0,
                res.sig,
              ).catch(() => {});
            }
          }
        }
      }
    } catch (e) {
      console.error("sweep", e);
    }
  })();
}
