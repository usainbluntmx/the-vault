import { NextResponse } from "next/server";
import { logServerError } from "@/lib/server/errors";
import { PublicKey } from "@solana/web3.js";
import { claimFaucet, recordFaucet, releaseFaucet } from "@/lib/server/users";
import { currentUser } from "@/lib/server/session";
import { ChainError, faucetFunding } from "@/lib/server/chain";
import {
  clientIp,
  faucetBudgetAvailable,
  faucetBudgetRefund,
  faucetBudgetTake,
  rateLimit,
} from "@/lib/server/guard";
import { baseConnection } from "@/lib/program";

const FAUCET_LAMPORTS = Number(process.env.FAUCET_LAMPORTS ?? 100_000_000); // 0.1 SOL
const COOLDOWN_MS = 24 * 3600_000;
/** Cheapest vault entry (The Till): refills only when the wallet can't afford it. */
const MIN_ENTRY_LAMPORTS = 10_000_000;

// First claim: funds new accounts once. After that, a refill is allowed only
// when 24h have passed since the last funding AND the wallet is below the
// cheapest entry, so the faucet can't be farmed by idling accounts.
export async function POST(req: Request) {
  try {
    const user = await currentUser();
    if (!user) return NextResponse.json({ error: "unauth" }, { status: 401 });

    let reclaimBefore: Date | null = null;
    if (user.faucet_sig) {
      const last = user.faucet_at ? new Date(user.faucet_at).getTime() : 0;
      const next = last + COOLDOWN_MS;
      const now = Date.now();
      if (now < next) {
        return NextResponse.json(
          { error: "cooldown", nextAt: new Date(next).toISOString() },
          { status: 409 },
        );
      }
      const balance = await baseConnection()
        .getBalance(new PublicKey(user.wallet))
        .catch(() => 0);
      if (balance >= MIN_ENTRY_LAMPORTS) {
        return NextResponse.json({ error: "balance_ok" }, { status: 409 });
      }
      reclaimBefore = new Date(now - COOLDOWN_MS);
    }

    if (!rateLimit(`faucet:${clientIp(req)}`, 6, 10 * 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    if (!faucetBudgetAvailable()) {
      return NextResponse.json({ error: "faucet_low" }, { status: 503 });
    }
    if (!(await claimFaucet(user.id, reclaimBefore))) {
      return NextResponse.json(
        { error: user.faucet_sig ? "not_eligible" : "already_funded" },
        { status: 409 },
      );
    }
    // The hourly budget only counts a real send: reserve it after the claim
    // and give it back if the transfer fails.
    faucetBudgetTake();
    try {
      const sig = await faucetFunding(new PublicKey(user.wallet), FAUCET_LAMPORTS);
      await recordFaucet(user.id, sig, FAUCET_LAMPORTS);
      return NextResponse.json({ sig });
    } catch (e) {
      faucetBudgetRefund();
      await releaseFaucet(user.id).catch(() => {});
      throw e;
    }
  } catch (e) {
    const code = e instanceof ChainError ? e.code : "faucet_failed";
    logServerError("api/faucet", e, { route: "/api/faucet" });
    return NextResponse.json({ error: code }, { status: 502 });
  }
}
