import { NextResponse } from "next/server";
import { logServerError } from "@/lib/server/errors";
import { currentUser } from "@/lib/server/session";
import { rotateRecovery } from "@/lib/server/users";
import { rateLimit } from "@/lib/server/guard";
import { verifyPassword } from "@/lib/server/crypto";

/**
 * Issue a fresh recovery code for the signed-in account (old one stops working).
 * Body: { password } — a stolen session alone must not be able to rotate it.
 */
export async function POST(req: Request) {
  try {
    if (!process.env.DATABASE_URL) return NextResponse.json({ error: "no_db" }, { status: 503 });
    const user = await currentUser();
    if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    if (!rateLimit(`recovery:${user.id}`, 6, 60 * 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    const body = (await req.json().catch(() => null)) as { password?: unknown } | null;
    const password = typeof body?.password === "string" ? body.password : "";
    if (!password || !user.password_hash || !(await verifyPassword(password, user.password_hash))) {
      return NextResponse.json({ error: "bad_credentials" }, { status: 401 });
    }
    const recoveryCode = await rotateRecovery(user.id);
    return NextResponse.json({ recoveryCode });
  } catch (e) {
    logServerError("api/auth/recovery", e, { route: "/api/auth/recovery" });
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
