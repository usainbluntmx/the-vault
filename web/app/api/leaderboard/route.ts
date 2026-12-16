import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { currentUser } from "@/lib/server/session";
import { boardRows } from "@/lib/server/users";
import { progressFor } from "@/lib/server/chain";

export const dynamic = "force-dynamic";

const short = (addr: string) => `${addr.slice(0, 4)}…${addr.slice(-4)}`;

/** GET: global season standings, ranked by net SOL (paid out - entries). */
export async function GET() {
  try {
    const me = await currentUser().catch(() => null);
    const rows = await boardRows();

    const enriched = await Promise.all(
      rows.map(async (r) => {
        let chainRuns = 0;
        let clearedCount = 0;
        try {
          const prog = await progressFor(new PublicKey(r.wallet));
          if (prog) {
            chainRuns = prog.runs;
            for (let i = 0; i < 8; i++) if ((prog.cleared >> i) & 1) clearedCount++;
          }
        } catch {
          /* chain read is best effort */
        }
        const runs = Math.max(r.runs, chainRuns);
        return { ...r, runs, clearedCount, net: r.banked - r.spent };
      }),
    );

    const active = enriched.filter((r) => r.runs > 0 || r.banked > 0 || r.spent > 0);
    const list = active.map((r, i) => ({
      rank: i + 1,
      tag: short(r.wallet),
      wallet: r.wallet,
      net: r.net,
      banked: r.banked,
      spent: r.spent,
      runs: r.runs,
      cleared: r.clearedCount,
      you: Boolean(me && me.id === r.id),
    }));

    const mine = list.find((x) => x.you) ?? null;
    return NextResponse.json({
      rows: list.slice(0, 20),
      total: list.length,
      you: mine
        ? { rank: mine.rank, net: mine.net, runs: mine.runs, cleared: mine.cleared }
        : null,
    });
  } catch (e) {
    console.error("leaderboard", e);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
