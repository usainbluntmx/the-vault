import { NextResponse } from "next/server";
import { logServerError } from "@/lib/server/errors";
import { currentUser } from "@/lib/server/session";
import { EVENT_NAMES, recordEvent } from "@/lib/server/events";
import { clientIp, rateLimit } from "@/lib/server/guard";

const ALLOWED = new Set<string>(EVENT_NAMES);

/** Client analytics events: tiny, allow-listed, never blocks the UI. */
export async function POST(req: Request) {
  try {
    if (!process.env.DATABASE_URL) return NextResponse.json({ ok: false }, { status: 503 });
    if (!rateLimit(`events:${clientIp(req)}`, 120, 60_000)) {
      return NextResponse.json({ ok: false }, { status: 429 });
    }
    const body = (await req.json().catch(() => null)) as
      | { name?: unknown; props?: unknown }
      | null;
    const name = typeof body?.name === "string" ? body.name : "";
    if (!ALLOWED.has(name)) return NextResponse.json({ ok: false }, { status: 400 });
    let props: Record<string, unknown> | null = null;
    if (body?.props && typeof body.props === "object" && !Array.isArray(body.props)) {
      const clean: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(body.props as Record<string, unknown>).slice(0, 8)) {
        if (["string", "number", "boolean"].includes(typeof v)) {
          clean[k] = typeof v === "string" ? v.slice(0, 80) : v;
        }
      }
      props = Object.keys(clean).length ? clean : null;
    }
    const user = await currentUser().catch(() => null);
    await recordEvent(name, user?.id ?? null, props);
    return NextResponse.json({ ok: true });
  } catch (e) {
    logServerError("api/events", e, { route: "/api/events" });
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
