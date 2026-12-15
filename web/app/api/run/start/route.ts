import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { currentUser } from "@/lib/server/session";
import { ChainError, startRun, userKeypair } from "@/lib/server/chain";
import { VAULTS } from "@/lib/vaults";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const user = await currentUser();
    if (!user) return NextResponse.json({ error: "unauth" }, { status: 401 });
    const body = (await req.json().catch(() => null)) as { vaultId?: unknown; session?: unknown } | null;
    const vaultId = Number(body?.vaultId);
    const session = typeof body?.session === "string" ? body.session : "";
    const vault = VAULTS.find((v) => v.id === vaultId && !v.locked);
    if (!vault) return NextResponse.json({ error: "vault_missing" }, { status: 400 });
    let sessionPubkey: PublicKey;
    try {
      sessionPubkey = new PublicKey(session);
    } catch {
      return NextResponse.json({ error: "bad_session" }, { status: 400 });
    }
    if (sessionPubkey.toBase58() === user.wallet) {
      return NextResponse.json({ error: "bad_session" }, { status: 400 });
    }
    const player = userKeypair(user.secret_enc);
    const result = await startRun({ player, vaultId, sessionPubkey });
    return NextResponse.json({ ...result, feed: vault.asset });
  } catch (e) {
    if (e instanceof ChainError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: 400 });
    }
    console.error("run/start", e);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
