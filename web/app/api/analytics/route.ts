import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { sha256Hex } from "@/lib/server/crypto";
import { analyticsSummary } from "@/lib/server/events";
import { clientIp, rateLimit } from "@/lib/server/guard";

/**
 * Analytics summary. The token is derived from VAULT_MASTER_KEY so no extra
 * env var is needed: `sha256("vault-analytics:" + VAULT_MASTER_KEY)`.
 * Send it as `x-analytics-token` or `?token=`.
 */
export async function GET(req: Request) {
  try {
    if (!process.env.DATABASE_URL) return NextResponse.json({ error: "no_db" }, { status: 503 });
    const master = process.env.VAULT_MASTER_KEY?.trim();
    if (!master) return NextResponse.json({ error: "no_key" }, { status: 503 });
    if (!rateLimit(`analytics:${clientIp(req)}`, 30, 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    const url = new URL(req.url);
    const given = req.headers.get("x-analytics-token") ?? url.searchParams.get("token") ?? "";
    const expected = sha256Hex(`vault-analytics:${master}`);
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    const summary = await analyticsSummary();
    return NextResponse.json(summary);
  } catch (e) {
    console.error("analytics", e);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
