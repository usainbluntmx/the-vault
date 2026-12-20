import { NextResponse } from "next/server";
import { logServerError } from "@/lib/server/errors";
import { PublicKey } from "@solana/web3.js";
import { currentUser } from "@/lib/server/session";
import { ChainError, prepareStartRun, progressFor, startRun, userKeypair } from "@/lib/server/chain";
import {
  addRunStats,
  claimRunSpent,
  recordRunStart,
} from "@/lib/server/users";
import { baseConnection } from "@/lib/program";
import { clientIp, rateLimit } from "@/lib/server/guard";
import {
  CUSTOM_DURATIONS,
  CUSTOM_ENTRIES,
  CUSTOM_LEVERAGES,
  VAULTS,
  type CustomConfig,
} from "@/lib/vaults";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const user = await currentUser();
    if (!user) return NextResponse.json({ error: "unauth" }, { status: 401 });
    if (!rateLimit(`run:start:${user.id}`, 20, 60_000) || !rateLimit(`run:start:ip:${clientIp(req)}`, 40, 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    const body = (await req.json().catch(() => null)) as {
      vaultId?: unknown;
      session?: unknown;
      custom?: unknown;
    } | null;
    const vaultId = Number(body?.vaultId);
    const session = typeof body?.session === "string" ? body.session : "";
    const vault = VAULTS.find((v) => v.id === vaultId && !v.locked);
    if (!vault) return NextResponse.json({ error: "vault_missing" }, { status: 400 });
    let sessionPubkey: PublicKey;
    try {
      sessionPubkey = new PublicKey(session);
    } catch {
      return NextResponse.json({ error: "bad_session" }, { status: 400 });
    }
    if (sessionPubkey.toBase58() === user.wallet) {
      return NextResponse.json({ error: "bad_session" }, { status: 400 });
    }
    const external = !user.custodial;
    const playerPubkey = new PublicKey(user.wallet);

    let custom: CustomConfig | undefined;
    const neededEntry = vault.custom ? undefined : vault.entryLamports;
    if (vault.custom) {
      const raw = (body?.custom ?? null) as {
        leverage?: unknown;
        durationSecs?: unknown;
        entryLamports?: unknown;
      } | null;
      const leverage = Number(raw?.leverage);
      const durationSecs = Number(raw?.durationSecs);
      const entryLamports = Number(raw?.entryLamports);
      if (
        !(CUSTOM_LEVERAGES as readonly number[]).includes(leverage) ||
        !(CUSTOM_DURATIONS as readonly number[]).includes(durationSecs) ||
        !(CUSTOM_ENTRIES as readonly number[]).includes(entryLamports)
      ) {
        return NextResponse.json({ error: "bad_custom" }, { status: 400 });
      }
      custom = { leverage, durationSecs, entryLamports };
    }
    if (vault.requires != null) {
      const prog = await progressFor(playerPubkey);
      if (!prog || ((prog.cleared >> vault.requires) & 1) !== 1) {
        return NextResponse.json({ error: "locked" }, { status: 403 });
      }
    }
    const entryNeeded = custom ? custom.entryLamports : (neededEntry as number);
    const balance = await baseConnection()
      .getBalance(playerPubkey)
      .catch(() => 0);
    if (balance < entryNeeded + 5_000_000) {
      return NextResponse.json({ error: "low_balance" }, { status: 400 });
    }

    const entryLamports = custom ? custom.entryLamports : vault.entryLamports;

    // External wallet: the server builds the tx, the browser signs it, then
    // `/api/run/confirm` waits for the delegation. No key is ever custodied.
    if (external) {
      const prepared = await prepareStartRun({
        player: playerPubkey,
        vaultId,
        sessionPubkey,
        custom,
        privateVault: Boolean(vault.privateRun),
        onPrepared: async (n) => {
          await recordRunStart(user.id, n.toString()).catch((e) => logServerError("api/run/start record", e));
        },
      });
      return NextResponse.json({ ...prepared, unsigned: prepared.tx, external: true, feed: vault.asset });
    }

    const player = userKeypair(user.secret_enc as string);
    const result = await startRun({
      player,
      vaultId,
      sessionPubkey,
      custom,
      privateVault: Boolean(vault.privateRun),
      // Both hooks fire around the tx itself, so a delegation timeout leaves
      // the run registered (sweepable) and the entry booked as spent.
      onPrepared: async (n) => {
        await recordRunStart(user.id, n.toString()).catch((e) => logServerError("api/run/start record", e));
      },
      onSent: async (n) => {
        try {
          if (await claimRunSpent(user.id, n.toString())) {
            await addRunStats(user.id, 0, entryLamports);
          }
        } catch (e) {
          logServerError("api/run/start stats", e);
        }
      },
    });
    return NextResponse.json({ ...result, feed: vault.asset });
  } catch (e) {
    if (e instanceof ChainError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: 400 });
    }
    logServerError("api/run/start", e, { route: "/api/run/start" });
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
