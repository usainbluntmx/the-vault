import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { sha256Hex } from "@/lib/server/crypto";
import { errorCount24h, errorsSummary, recordError } from "@/lib/server/errors";
import { sanitizeErrorReport } from "@/lib/server/errorIntake";
import { currentUser } from "@/lib/server/session";
import { clientIp, rateLimit } from "@/lib/server/guard";

export const dynamic = "force-dynamic";

/**
 * Client error intake: small, allow-listed fields, never blocks the UI.
 * Errors land in `vault_errors` and are read back with `GET /api/errors`
 * using the same `x-analytics-token` as the analytics summary.
 */
export async function POST(req: Request) {
  try {
    if (!process.env.DATABASE_URL) return NextResponse.json({ ok: false }, { status: 503 });
    if (!rateLimit(`errors:${clientIp(req)}`, 30, 60_000)) {
      return NextResponse.json({ ok: false }, { status: 429 });
    }
    const clean = sanitizeErrorReport(await req.json().catch(() => null));
    if (!clean) return NextResponse.json({ ok: false }, { status: 400 });
    const user = await currentUser().catch(() => null);
    await recordError({
      source: "client",
      scope: clean.scope,
      message: clean.message,
      stack: clean.stack,
      route: clean.route,
      meta: clean.meta,
      userId: user?.id ?? null,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("errors POST", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

/** Operator view: same bearer token as `/api/analytics` (header only). */
export async function GET(req: Request) {
  try {
    if (!process.env.DATABASE_URL) return NextResponse.json({ error: "no_db" }, { status: 503 });
    const master = process.env.VAULT_MASTER_KEY?.trim();
    if (!master) return NextResponse.json({ error: "no_key" }, { status: 503 });
    if (!rateLimit(`errors:get:${clientIp(req)}`, 30, 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    const given = req.headers.get("x-analytics-token") ?? "";
    const expected = sha256Hex(`vault-analytics:${master}`);
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    const hours = Number(new URL(req.url).searchParams.get("hours") ?? 24);
    const summary = await errorsSummary(Number.isFinite(hours) ? hours : 24);
    return NextResponse.json({ ...summary, total24h: await errorCount24h() });
  } catch (e) {
    console.error("errors GET", e);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
