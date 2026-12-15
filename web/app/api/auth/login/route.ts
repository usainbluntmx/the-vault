import { NextResponse } from "next/server";
import { createSession, login } from "@/lib/server/users";
import { setSessionCookie } from "@/lib/server/session";

export async function POST(req: Request) {
  try {
    if (!process.env.DATABASE_URL) return NextResponse.json({ error: "no_db" }, { status: 503 });
    const body = (await req.json().catch(() => null)) as { email?: unknown; password?: unknown } | null;
    const email = typeof body?.email === "string" ? body.email : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!email || !password) return NextResponse.json({ error: "bad_credentials" }, { status: 400 });
    const user = await login(email, password);
    if (!user) return NextResponse.json({ error: "bad_credentials" }, { status: 401 });
    const token = await createSession(user.id);
    await setSessionCookie(token);
    return NextResponse.json({ address: user.wallet });
  } catch (e) {
    console.error("login", e);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
