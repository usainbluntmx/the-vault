import { NextResponse } from "next/server";
import { logServerError } from "@/lib/server/errors";
import { PublicKey } from "@solana/web3.js";
import { currentUser } from "@/lib/server/session";
import { boardRows, dailyBoard } from "@/lib/server/users";
import { progressForMany } from "@/lib/server/chain";
import { dailyInfo, dayNumber } from "@/lib/daily";

export const dynamic = "force-dynamic";

const short = (addr: string) => `${addr.slice(0, 4)}…${addr.slice(-4)}`;

type Cached = { at: number; wallets: string[]; progress: unknown };
let cache: Cached | null = null;
const CACHE_MS = 15_000;

/**
 * GET: global season standings (default) or ?period=day for today's Daily Vault
 * board, ranked by best multiplier (equity / 1,000) on that vault.
 */
export async function GET(req: Request) {
  try {
    const me = await currentUser().catch(() => null);
    const period = new URL(req.url).searchParams.get("period") === "day" ? "day" : "season";
    if (period === "day") {
      const daily = dailyInfo();
      const n = dayNumber();
      const rows = await dailyBoard(daily.vault.id, n * 86_400, (n + 1) * 86_400);
      const list = rows.map((r, i) => ({
        rank: i + 1,
        tag: short(r.wallet),
        // equity is 1e9-fixed credits; the bankroll is 1,000 credits.
        multiplier: r.best / 1e12,
        runs: r.runs,
        you: Boolean(me && me.id === r.id),
      }));
      const mine = list.find((x) => x.you) ?? null;
      return NextResponse.json({
        period: "day",
        vaultId: daily.vault.id,
        vaultName: daily.vault.name,
        dayKey: daily.dayKey,
        resetsAt: daily.resetsAt,
        rows: list.slice(0, 20),
        total: list.length,
        you: mine ? { rank: mine.rank, multiplier: mine.multiplier, runs: mine.runs } : null,
      });
    }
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
    logServerError("api/leaderboard", e, { route: "/api/leaderboard" });
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
