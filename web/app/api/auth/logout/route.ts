import { NextResponse } from "next/server";
import { clearSessionCookie, sessionToken } from "@/lib/server/session";
import { destroySession } from "@/lib/server/users";

export async function POST() {
  try {
    const token = await sessionToken();
    if (token) await destroySession(token).catch(() => {});
  } finally {
    await clearSessionCookie();
  }
  return NextResponse.json({ ok: true });
}
