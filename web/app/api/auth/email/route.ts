import { NextResponse } from "next/server";
import { logServerError } from "@/lib/server/errors";
import { changeEmail, isEmail } from "@/lib/server/users";
import { currentUser } from "@/lib/server/session";
import { MAX_PASSWORD, clientIp, rateLimit } from "@/lib/server/guard";

/** Change the sign-in email (password required; session stays valid). */
export async function POST(req: Request) {
  try {
    if (!process.env.DATABASE_URL) return NextResponse.json({ error: "no_db" }, { status: 503 });
    const user = await currentUser();
    if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    if (!rateLimit(`email:${clientIp(req)}`, 20, 60 * 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    if (!rateLimit(`email:user:${user.id}`, 6, 60 * 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    const body = (await req.json().catch(() => null)) as
      | { email?: unknown; password?: unknown }
      | null;
    const email = typeof body?.email === "string" ? body.email : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!isEmail(email)) return NextResponse.json({ error: "bad_email" }, { status: 400 });
    if (!password || password.length > MAX_PASSWORD) {
      return NextResponse.json({ error: "bad_credentials" }, { status: 400 });
    }
    if (email.trim().toLowerCase() === (user.email ?? "").toLowerCase()) {
      return NextResponse.json({ email: user.email });
    }
    const out = await changeEmail(user.id, email, password);
    if (!out.ok) {
      const status = out.error === "email_taken" ? 409 : 401;
      return NextResponse.json({ error: out.error }, { status });
    }
    return NextResponse.json({ email: out.email });
  } catch (e) {
    logServerError("api/auth/email", e, { route: "/api/auth/email" });
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
