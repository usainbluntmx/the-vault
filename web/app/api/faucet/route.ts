import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { recordFaucet } from "@/lib/server/users";
import { currentUser } from "@/lib/server/session";
import { ChainError, faucetFunding } from "@/lib/server/chain";

const FAUCET_LAMPORTS = Number(process.env.FAUCET_LAMPORTS ?? 100_000_000); // 0.1 SOL

// Retry path for the one-time signup faucet: only accounts that never received
// it can call this, so a retry can never drain the faucet.
export async function POST() {
  try {
    const user = await currentUser();
    if (!user) return NextResponse.json({ error: "unauth" }, { status: 401 });
    if (user.faucet_sig) return NextResponse.json({ error: "already_funded" }, { status: 409 });
    const sig = await faucetFunding(new PublicKey(user.wallet), FAUCET_LAMPORTS);
    await recordFaucet(user.id, sig, FAUCET_LAMPORTS);
    return NextResponse.json({ sig });
  } catch (e) {
    const code = e instanceof ChainError ? e.code : "faucet_failed";
    console.error("faucet retry", e);
    return NextResponse.json({ error: code }, { status: 502 });
  }
}
