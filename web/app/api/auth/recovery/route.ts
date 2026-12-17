import { NextResponse } from "next/server";
import { currentUser } from "@/lib/server/session";
import { rotateRecovery } from "@/lib/server/users";
import { rateLimit } from "@/lib/server/guard";

/** Issue a fresh recovery code for the signed-in account (old one stops working). */
export async function POST() {
  try {
    if (!process.env.DATABASE_URL) return NextResponse.json({ error: "no_db" }, { status: 503 });
    const user = await currentUser();
    if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    if (!rateLimit(`recovery:${user.id}`, 6, 60 * 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    const recoveryCode = await rotateRecovery(user.id);
    return NextResponse.json({ recoveryCode });
  } catch (e) {
    console.error("recovery", e);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
