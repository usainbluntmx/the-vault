import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { currentUser } from "@/lib/server/session";
import { ChainError, crankerKeypair, progressFor, settleRun, userKeypair } from "@/lib/server/chain";
import {
  addRunStats,
  claimRunSpent,
  markRunSettled,
  recordRunResult,
  savedRunResult,
} from "@/lib/server/users";
import { parseNonce, rateLimit } from "@/lib/server/guard";
import { logServerError } from "@/lib/server/errors";

export const dynamic = "force-dynamic";

/** Body: { nonce: string } — waits for undelegation, settles on base, returns the payout. */
export async function POST(req: Request) {
  try {
    const user = await currentUser();
    if (!user) return NextResponse.json({ error: "unauth" }, { status: 401 });
    if (!rateLimit(`run:settle:${user.id}`, 40, 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    const body = (await req.json().catch(() => null)) as { nonce?: unknown } | null;
    const nonce = parseNonce(body?.nonce);
    if (nonce === null) return NextResponse.json({ error: "bad_request" }, { status: 400 });
    // Custodial: the player signs as before. External wallet: the server cannot
    // sign for them, but `settle` is permissionless — the faucet key cranks it
    // and the payout still goes to run.player.
    const player = new PublicKey(user.wallet);
    const signer = user.custodial ? userKeypair(user.secret_enc as string) : crankerKeypair();
    let result;
    try {
      result = await settleRun(player, nonce, signer);
    } catch (e) {
      // The abandoned-run sweep can settle first. The chain has nothing left
      // to do, but the player still deserves to see what was paid.
      if (e instanceof ChainError && e.code === "already_settled") {
        const saved = await savedRunResult(user.id, nonce.toString()).catch(() => null);
        if (saved) {
          await markRunSettled(user.id, nonce.toString()).catch(() => {});
          const prog = await progressFor(player).catch(() => null);
          return NextResponse.json({
            paid: saved.paid,
            payout: saved.paid - saved.bonus,
            bonus: saved.bonus,
            entryFee: saved.entry_fee,
            cleared: saved.cleared,
            best: prog?.best?.[saved.vault_id] ?? 0,
            runs: prog?.runs ?? 0,
            status: saved.equity > 0 ? "extracted" : "locked",
            equity: saved.equity,
            sig: saved.sig ?? "",
          });
        }
      }
      throw e;
    }
    await markRunSettled(user.id, nonce.toString()).catch(() => {});
    // The entry is booked as spent at start (custodial); an external-wallet run
    // that confirmed without the server hook books it here, exactly once.
    const owed = await claimRunSpent(user.id, nonce.toString()).catch(() => false);
    await addRunStats(user.id, result.paid, owed ? result.entryFee : 0, 1).catch((e) =>
      logServerError("api/run/settle stats", e),
    );
    await recordRunResult(
      user.id,
      result.vaultId,
      result.equity,
      result.paid,
      result.entryFee,
      result.cleared,
      nonce.toString(),
      result.bonus,
      result.sig,
    ).catch((e) => logServerError("api/run/settle result", e));
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof ChainError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: 400 });
    }
    logServerError("api/run/settle", e, { route: "/api/run/settle" });
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
