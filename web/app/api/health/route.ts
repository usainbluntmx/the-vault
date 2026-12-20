import { NextResponse } from "next/server";
import { db } from "@/lib/server/db";
import { houseBalance } from "@/lib/server/chain";
import { errorCount24h } from "@/lib/server/errors";

export const dynamic = "force-dynamic";

export async function GET() {
  const out: Record<string, unknown> = { ok: true };
  try {
    if (!process.env.DATABASE_URL) {
      out.db = "missing DATABASE_URL";
      out.ok = false;
    } else {
      const sql = db();
      await sql`select 1`;
      out.db = "ok";
    }
  } catch {
    out.db = "error";
    out.ok = false;
  }
  try {
    const house = await houseBalance();
    out.house = `${house / 1e9} SOL`;
    // The house sweeps net losses to the faucet and must keep the program-wide
    // worst-case reserve (0.351 SOL: 0.05 entry × 5× cap + 2× bonus + rent).
    if (house < 400_000_000) out.ok = false;
  } catch {
    out.house = "error";
    out.ok = false;
  }
  out.env = {
    faucet: Boolean(process.env.FAUCET_SECRET_KEY),
    master: Boolean(process.env.VAULT_MASTER_KEY),
  };
  // Last 24h of client + server errors (see `GET /api/errors` for details).
  try {
    out.errors24h = await errorCount24h();
  } catch {
    out.errors24h = "error";
  }
  return NextResponse.json(out, { status: out.ok ? 200 : 500 });
}
