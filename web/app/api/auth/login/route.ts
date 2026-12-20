import { NextResponse } from "next/server";
import { logServerError } from "@/lib/server/errors";
import { createSession, login } from "@/lib/server/users";
import { setSessionCookie } from "@/lib/server/session";
import { MAX_PASSWORD, clientIp, rateLimit } from "@/lib/server/guard";

export async function POST(req: Request) {
  try {
    if (!process.env.DATABASE_URL) return NextResponse.json({ error: "no_db" }, { status: 503 });
    if (!rateLimit(`login:${clientIp(req)}`, 12, 5 * 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    const body = (await req.json().catch(() => null)) as { email?: unknown; password?: unknown } | null;
    const email = typeof body?.email === "string" ? body.email : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!email || !password || password.length > MAX_PASSWORD) {
      return NextResponse.json({ error: "bad_credentials" }, { status: 400 });
    }
    // Per-account limit: a distributed brute force still hits one bucket.
    if (!rateLimit(`login:acct:${email.trim().toLowerCase()}`, 10, 15 * 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    const user = await login(email, password);
    if (!user) return NextResponse.json({ error: "bad_credentials" }, { status: 401 });
    const token = await createSession(user.id);
    await setSessionCookie(token);
    return NextResponse.json({ address: user.wallet });
  } catch (e) {
    logServerError("api/auth/login", e, { route: "/api/auth/login" });
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
