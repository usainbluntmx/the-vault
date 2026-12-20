import { NextResponse } from "next/server";
import { logServerError } from "@/lib/server/errors";
import { createSession, createUser, isEmail, recordFaucet } from "@/lib/server/users";
import { setSessionCookie } from "@/lib/server/session";
import { ChainError, faucetFunding } from "@/lib/server/chain";
import { MAX_PASSWORD, clientIp, faucetBudgetAvailable, faucetBudgetRefund, faucetBudgetTake, rateLimit } from "@/lib/server/guard";

const FAUCET_LAMPORTS = Number(process.env.FAUCET_LAMPORTS ?? 100_000_000); // 0.1 SOL

export async function POST(req: Request) {
  try {
    if (!process.env.DATABASE_URL) {
      return NextResponse.json({ error: "no_db" }, { status: 503 });
    }
    if (!rateLimit(`signup:${clientIp(req)}`, 5, 60 * 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    const body = (await req.json().catch(() => null)) as { email?: unknown; password?: unknown } | null;
    const email = typeof body?.email === "string" ? body.email : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!isEmail(email)) return NextResponse.json({ error: "bad_email" }, { status: 400 });
    if (password.length < 8) return NextResponse.json({ error: "weak_password" }, { status: 400 });
    if (password.length > MAX_PASSWORD) return NextResponse.json({ error: "weak_password" }, { status: 400 });

    let created;
    try {
      created = await createUser(email, password);
    } catch (e) {
      const msg = (e as Error)?.message ?? "";
      if (msg.includes("duplicate key") || msg.includes("unique")) {
        return NextResponse.json({ error: "email_taken" }, { status: 409 });
      }
      throw e;
    }
    const { user, keypair, recoveryCode } = created;

    let faucetSig: string | null = null;
    let faucetErr: string | null = null;
    try {
      if (!faucetBudgetAvailable()) {
        faucetErr = "faucet_busy";
      } else {
        faucetBudgetTake();
        try {
          faucetSig = await faucetFunding(keypair.publicKey, FAUCET_LAMPORTS);
          await recordFaucet(user.id, faucetSig, FAUCET_LAMPORTS);
        } catch (e) {
          faucetBudgetRefund();
          throw e;
        }
      }
    } catch (e) {
      faucetErr = e instanceof ChainError ? e.code : "faucet_failed";
      logServerError("api/auth/signup faucet", e);
    }

    const token = await createSession(user.id);
    await setSessionCookie(token);
    return NextResponse.json(
      { address: user.wallet, faucetSig, faucetErr, recoveryCode },
      { status: 201 },
    );
  } catch (e) {
    logServerError("api/auth/signup", e, { route: "/api/auth/signup" });
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
