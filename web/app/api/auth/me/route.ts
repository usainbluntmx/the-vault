import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { currentUser } from "@/lib/server/session";
import { progressFor } from "@/lib/server/chain";
import { baseConnection } from "@/lib/program";
import { maybeSweep } from "@/lib/server/sweep";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await currentUser();
    if (!user) return NextResponse.json({ signedIn: false });
    const wallet = new PublicKey(user.wallet);
    const [balance, progress] = await Promise.all([
      baseConnection().getBalance(wallet).catch(() => 0),
      progressFor(wallet),
    ]);
    // Fire-and-forget: close any run the player abandoned (lost tab/session).
    maybeSweep(user);
    return NextResponse.json({
      signedIn: true,
      address: user.wallet,
      balance,
      funded: Boolean(user.faucet_sig),
      faucetAt: user.faucet_at ?? null,
      email: user.email,
      stats: {
        banked: Number(user.banked ?? 0),
        spent: Number(user.spent ?? 0),
        runs: Number(user.runs ?? 0),
      },
      progress: progress ?? { best: Array(8).fill(0), cleared: 0, runs: 0 },
    });
  } catch (e) {
    console.error("me", e);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
