import { NextResponse } from "next/server";
import { currentUser } from "@/lib/server/session";
import { ChainError, cosignExtract, userKeypair } from "@/lib/server/chain";
import { parseNonce, rateLimit } from "@/lib/server/guard";

export const dynamic = "force-dynamic";

/** Body: { nonce: string, tx: base64 } — the client-signed extract tx; we add the player signature. */
export async function POST(req: Request) {
  try {
    const user = await currentUser();
    if (!user) return NextResponse.json({ error: "unauth" }, { status: 401 });
    if (!rateLimit(`run:extract:${user.id}`, 40, 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    const body = (await req.json().catch(() => null)) as { nonce?: unknown; tx?: unknown } | null;
    const nonce = parseNonce(body?.nonce);
    const tx = typeof body?.tx === "string" ? body.tx : "";
    if (nonce === null || !tx) return NextResponse.json({ error: "bad_request" }, { status: 400 });
    const player = userKeypair(user.secret_enc);
    const sig = await cosignExtract(player, nonce, tx);
    return NextResponse.json({ sig });
  } catch (e) {
    if (e instanceof ChainError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: 400 });
    }
    console.error("run/extract", e);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
