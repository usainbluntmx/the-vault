import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { currentUser } from "@/lib/server/session";
import { boardRows } from "@/lib/server/users";
import { progressForMany } from "@/lib/server/chain";

export const dynamic = "force-dynamic";

const short = (addr: string) => `${addr.slice(0, 4)}…${addr.slice(-4)}`;

type Cached = { at: number; wallets: string[]; progress: unknown };
let cache: Cached | null = null;
const CACHE_MS = 15_000;

/** GET: global season standings, ranked by net SOL (paid out - entries). */
export async function GET() {
  try {
    const me = await currentUser().catch(() => null);
    const rows = await boardRows();

    // Chain progress is read in batches of 100 with a short cache: the board is
    // visited often and the per-wallet RPC fan-out grew with every signup.
    const wallets = rows.map((r) => r.wallet);
    const fresh =
      cache &&
      Date.now() - cache.at < CACHE_MS &&
      cache.wallets.length === wallets.length &&
      cache.wallets.every((w, i) => w === wallets[i]);
    let progress: Awaited<ReturnType<typeof progressForMany>>;
    if (fresh && cache) {
      progress = cache.progress as Awaited<ReturnType<typeof progressForMany>>;
    } else {
      progress = await progressForMany(wallets.map((w) => new PublicKey(w)));
      cache = { at: Date.now(), wallets, progress };
    }

    const enriched = rows.map((r, idx) => {
      let chainRuns = 0;
      let clearedCount = 0;
      const prog = progress[idx];
      if (prog) {
        chainRuns = prog.runs;
        for (let i = 0; i < 8; i++) if ((prog.cleared >> i) & 1) clearedCount++;
      }
      const runs = Math.max(r.runs, chainRuns);
      return { ...r, runs, clearedCount, net: r.banked - r.spent };
    });

    const active = enriched.filter((r) => r.runs > 0 || r.banked > 0 || r.spent > 0);
    const list = active.map((r, i) => ({
      rank: i + 1,
      tag: short(r.wallet),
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
