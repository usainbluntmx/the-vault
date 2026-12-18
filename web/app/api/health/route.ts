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
    // The house sweeps net losses to the faucet and keeps the worst-case
    // payout reserve (0.251 SOL at Auditor's 0.05 entry × 3×) plus a buffer.
    if (house < 300_000_000) out.ok = false;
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
