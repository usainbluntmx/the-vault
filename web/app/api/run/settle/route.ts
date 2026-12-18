import { NextResponse } from "next/server";
import { currentUser } from "@/lib/server/session";
import { ChainError, progressFor, settleRun, userKeypair } from "@/lib/server/chain";
import { addRunStats, markRunSettled, recordRunResult, savedRunResult } from "@/lib/server/users";
import { parseNonce, rateLimit } from "@/lib/server/guard";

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
    const player = userKeypair(user.secret_enc);
    let result;
    try {
      result = await settleRun(player, nonce);
    } catch (e) {
      // The abandoned-run sweep can settle first. The chain has nothing left
      // to do, but the player still deserves to see what was paid.
      if (e instanceof ChainError && e.code === "already_settled") {
        const saved = await savedRunResult(user.id, nonce.toString()).catch(() => null);
        if (saved) {
          await markRunSettled(user.id, nonce.toString()).catch(() => {});
          const prog = await progressFor(player.publicKey).catch(() => null);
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
    // Entry was already booked as spent at start; only the payout is new.
    await addRunStats(user.id, result.paid, 0, 1).catch((e) => console.error("stats", e));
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
    ).catch((e) => console.error("result", e));
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof ChainError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: 400 });
    }
    console.error("run/settle", e);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
