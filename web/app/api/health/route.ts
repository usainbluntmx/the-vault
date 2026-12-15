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
  } catch (e) {
    out.db = `error: ${(e as Error).message}`;
    out.ok = false;
  }
  try {
    out.house = `${(await houseBalance()) / 1e9} SOL`;
  } catch (e) {
    out.house = `error: ${(e as Error).message}`;
    out.ok = false;
  }
  out.env = {
    faucet: Boolean(process.env.FAUCET_SECRET_KEY),
    master: Boolean(process.env.VAULT_MASTER_KEY),
  };
  return NextResponse.json(out, { status: out.ok ? 200 : 500 });
}
