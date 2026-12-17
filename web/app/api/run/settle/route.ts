import { NextResponse } from "next/server";
import { currentUser } from "@/lib/server/session";
import { ChainError, settleRun, userKeypair } from "@/lib/server/chain";
import { addRunStats, markRunSettled, recordRunResult } from "@/lib/server/users";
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
    const result = await settleRun(player, nonce);
    await markRunSettled(user.id, nonce.toString()).catch(() => {});
    // Entry was already booked as spent at start; only the payout is new.
    await addRunStats(user.id, result.paid, 0).catch((e) => console.error("stats", e));
    await recordRunResult(
      user.id,
      result.vaultId,
      result.equity,
      result.paid,
      result.entryFee,
      result.cleared,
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
