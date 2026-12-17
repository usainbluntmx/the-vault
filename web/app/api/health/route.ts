import { NextResponse } from "next/server";
import { db } from "@/lib/server/db";
import { houseBalance } from "@/lib/server/chain";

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
    // Below ~1 SOL the house cannot back several worst-case runs in a row.
    if (house < 1_000_000_000) out.ok = false;
  } catch {
    out.house = "error";
    out.ok = false;
  }
  out.env = {
    faucet: Boolean(process.env.FAUCET_SECRET_KEY),
    master: Boolean(process.env.VAULT_MASTER_KEY),
  };
  return NextResponse.json(out, { status: out.ok ? 200 : 500 });
}
