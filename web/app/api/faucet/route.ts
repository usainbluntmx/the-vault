import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { claimFaucet, recordFaucet, releaseFaucet } from "@/lib/server/users";
import { currentUser } from "@/lib/server/session";
import { ChainError, faucetFunding } from "@/lib/server/chain";
import { clientIp, faucetGlobalBudget, rateLimit } from "@/lib/server/guard";

const FAUCET_LAMPORTS = Number(process.env.FAUCET_LAMPORTS ?? 100_000_000); // 0.1 SOL

// Retry path for the one-time signup faucet: only accounts that never received
// it can call this, so a retry can never drain the faucet.
export async function POST(req: Request) {
  try {
    const user = await currentUser();
    if (!user) return NextResponse.json({ error: "unauth" }, { status: 401 });
    if (user.faucet_sig) return NextResponse.json({ error: "already_funded" }, { status: 409 });
    if (!rateLimit(`faucet:${clientIp(req)}`, 6, 10 * 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    if (!faucetGlobalBudget()) {
      return NextResponse.json({ error: "faucet_low" }, { status: 503 });
    }
    if (!(await claimFaucet(user.id))) {
      return NextResponse.json({ error: "already_funded" }, { status: 409 });
    }
    try {
      const sig = await faucetFunding(new PublicKey(user.wallet), FAUCET_LAMPORTS);
      await recordFaucet(user.id, sig, FAUCET_LAMPORTS);
      return NextResponse.json({ sig });
    } catch (e) {
      await releaseFaucet(user.id).catch(() => {});
      throw e;
    }
  } catch (e) {
    const code = e instanceof ChainError ? e.code : "faucet_failed";
    console.error("faucet retry", e);
    return NextResponse.json({ error: code }, { status: 502 });
  }
}
