import { NextResponse } from "next/server";
import { logServerError } from "@/lib/server/errors";
import { createSession, resetWithRecovery } from "@/lib/server/users";
import { setSessionCookie } from "@/lib/server/session";
import { MAX_PASSWORD, clientIp, rateLimit } from "@/lib/server/guard";

export async function POST(req: Request) {
  try {
    if (!process.env.DATABASE_URL) return NextResponse.json({ error: "no_db" }, { status: 503 });
    if (!rateLimit(`recover:${clientIp(req)}`, 12, 15 * 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    const body = (await req.json().catch(() => null)) as
      | { email?: unknown; code?: unknown; password?: unknown }
      | null;
    const email = typeof body?.email === "string" ? body.email : "";
    const code = typeof body?.code === "string" ? body.code : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!email || !code) return NextResponse.json({ error: "bad_recovery" }, { status: 400 });
    if (password.length < 8 || password.length > MAX_PASSWORD) {
      return NextResponse.json({ error: "weak_password" }, { status: 400 });
    }
    // Per-account limiter: guessing codes from many IPs still hits one bucket.
    if (!rateLimit(`recover:acct:${email.trim().toLowerCase()}`, 6, 15 * 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    const out = await resetWithRecovery(email, code, password);
    if (!out) return NextResponse.json({ error: "bad_recovery" }, { status: 401 });
    const token = await createSession(out.user.id);
    await setSessionCookie(token);
    return NextResponse.json({ address: out.user.wallet, recoveryCode: out.recoveryCode });
  } catch (e) {
    logServerError("api/auth/recover", e, { route: "/api/auth/recover" });
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
