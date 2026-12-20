import { NextResponse } from "next/server";
import { logServerError } from "@/lib/server/errors";
import { PublicKey } from "@solana/web3.js";
import { currentUser } from "@/lib/server/session";
import { ChainError, confirmStartRun } from "@/lib/server/chain";
import { parseNonce, rateLimit } from "@/lib/server/guard";

export const dynamic = "force-dynamic";

/**
 * Body: { nonce: string, sig: string } — external wallet path. The browser
 * already signed and sent the start+delegate tx; here we check it landed and
 * wait for the delegation. The run was registered when the tx was prepared.
 */
export async function POST(req: Request) {
  try {
    const user = await currentUser();
    if (!user) return NextResponse.json({ error: "unauth" }, { status: 401 });
    if (user.custodial) return NextResponse.json({ error: "bad_request" }, { status: 400 });
    if (!rateLimit(`run:confirm:${user.id}`, 30, 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    const body = (await req.json().catch(() => null)) as { nonce?: unknown; sig?: unknown } | null;
    const nonce = parseNonce(body?.nonce);
    const sig = typeof body?.sig === "string" ? body.sig : "";
    if (nonce === null || !sig || sig.length > 100) {
      return NextResponse.json({ error: "bad_request" }, { status: 400 });
    }
    const player = new PublicKey(user.wallet);
    const result = await confirmStartRun(player, nonce, sig);
    return NextResponse.json({ nonce: nonce.toString(), ...result, sigStart: sig });
  } catch (e) {
    if (e instanceof ChainError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: 400 });
    }
    logServerError("api/run/confirm", e, { route: "/api/run/confirm" });
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
