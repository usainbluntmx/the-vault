"use client";

import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { MAGIC_CONTEXT_ID, MAGIC_PROGRAM_ID } from "@magicblock-labs/ephemeral-rollups-sdk";
import { api, ApiError } from "./api";
import { FEEDS, IDL, baseConnection, readPriceAt, readPriceLive } from "./program";
import type { CustomConfig, Vault } from "./vaults";

export { ApiError };

import * as anchor from "@anchor-lang/core";
const FIXED = 1_000_000_000;

/** Reuse one client Connection per ER endpoint across run actions. */
const erCons = new Map<string, Connection>();
function erConnection(url: string): Connection {
  let c = erCons.get(url);
  if (!c) {
    c = new Connection(url, "confirmed");
    erCons.set(url, c);
  }
  return c;
}

export type RunView = {
  /** Vault row this run belongs to (for resuming after a reload). */
  vaultId?: number;
  nonce: string;
  run: string;
  erUrl: string;
  feed: PublicKey;
  session: Keypair;
  /** base58 of the custodial player wallet (signer for extract) */
  player: string;
  status: "open" | "extracted" | "locked";
  bankroll: number;
  realized: number;
  side: 0 | 1 | -1;
  notional: number;
  entryPrice: number;
  startTs: number;
  deadline: number;
  trades: number;
  costSecs: number;
  drainSecs: number;
  capBps: number;
  clearBps: number;
  maxLeverage: number;
  modifiers: number;
  /** Base tx that created + delegated the run (explorer proof). */
  startSig?: string;
  /** ER tx signatures of the orders placed in this run (explorer proof). */
  orderSigs?: string[];
  /** Leverage and side of the last position opened (the run zeroes them on close). */
  leverage?: number;
  sideUsed?: 1 | -1;
};

function sessionProgram(connection: Connection, session: Keypair): any {
  const wallet = {
    publicKey: session.publicKey,
    signTransaction: async <T>(tx: T) => {
      (tx as Transaction).partialSign(session);
      return tx;
    },
    signAllTransactions: async <T>(txs: T[]) => {
      (txs as Transaction[]).forEach((tx) => tx.partialSign(session));
      return txs;
    },
  };
  const provider = new anchor.AnchorProvider(connection, wallet as never, {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  return new anchor.Program(IDL, provider);
}

async function sendEr(
  er: Connection,
  session: Keypair,
  builder: { transaction: () => Promise<Transaction> },
  skipPreflight = true,
): Promise<string> {
  const tx = await builder.transaction();
  tx.feePayer = session.publicKey;
  const { blockhash } = await er.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.partialSign(session);
  const sig = await er.sendRawTransaction(tx.serialize(), {
    skipPreflight,
    preflightCommitment: "confirmed",
  });
  for (let i = 0; i < 25; i++) {
    const st = await er.getSignatureStatuses([sig]);
    const v = st.value[0];
    if (v && (v.confirmationStatus === "confirmed" || v.confirmationStatus === "finalized")) {
      if (v.err) throw new ApiError("tx_failed", JSON.stringify(v.err));
      return sig;
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new ApiError("tx_unconfirmed");
}

function mapRun(raw: any, base: Omit<RunView, "status" | "bankroll" | "realized" | "side" | "notional" | "entryPrice" | "startTs" | "deadline" | "trades" | "costSecs" | "drainSecs" | "capBps" | "clearBps" | "maxLeverage" | "modifiers">): RunView {
  return {
    ...base,
    status: Object.keys(raw.status)[0] as RunView["status"],
    bankroll: Number(raw.bankroll) / FIXED,
    realized: Number(raw.realized) / FIXED,
    side: Number(raw.side) as 0 | 1 | -1,
    notional: Number(raw.notional) / FIXED,
    entryPrice: Number(raw.entryPrice) / FIXED,
    startTs: Number(raw.startTs) * 1000,
    deadline: Number(raw.deadline) * 1000,
    trades: Number(raw.trades),
    costSecs: Number(raw.tradeCostSecs),
    drainSecs: Number(raw.holdDrainSecs),
    capBps: Number(raw.payoutCapBps),
    clearBps: Number(raw.clearBps),
    maxLeverage: Number(raw.maxLeverage),
    modifiers: Number(raw.modifiers),
  };
}

async function fetchRunView(ctx: Omit<RunView, "status" | "bankroll" | "realized" | "side" | "notional" | "entryPrice" | "startTs" | "deadline" | "trades" | "costSecs" | "drainSecs" | "capBps" | "clearBps" | "maxLeverage" | "modifiers">): Promise<RunView> {
  const er = erConnection(ctx.erUrl);
  const program = sessionProgram(er, ctx.session);
  const raw: any = await program.account.run.fetch(new PublicKey(ctx.run));
  return mapRun(raw, ctx);
}

export async function startLiveRun(
  vault: Vault,
  player: string,
  custom?: CustomConfig,
): Promise<RunView> {
  const session = Keypair.generate();
  const started = await api<{ nonce: string; run: string; erUrl: string; sigStart?: string }>(
    "/api/run/start",
    {
      vaultId: vault.id,
      session: session.publicKey.toBase58(),
      ...(custom ? { custom } : {}),
    },
  );
  const base = {
    vaultId: vault.id,
    nonce: started.nonce,
    run: started.run,
    erUrl: started.erUrl,
    session,
    player,
    feed: FEEDS[vault.asset].address,
    startSig: started.sigStart,
    orderSigs: [] as string[],
  };
  const view = await fetchRunView(base);
  saveRun(view);
  return view;
}

/* --------------------------- run persistence ------------------------------ */
// The session key only exists in memory; without this a reload mid-run loses
// the run (the entry is already paid). sessionStorage is per-tab and cleared
// on exit; the key can only trade/close this single run, never extract funds.

const RUN_KEY = "vault_run_v1";

export function saveRun(ctx: RunView): void {
  try {
    sessionStorage.setItem(
      RUN_KEY,
      JSON.stringify({
        ...ctx,
        feed: ctx.feed.toBase58(),
        session: Array.from(ctx.session.secretKey),
      }),
    );
  } catch {
    /* private mode: resume just won't be available */
  }
}

export function loadRun(): RunView | null {
  try {
    const raw = sessionStorage.getItem(RUN_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw);
    return {
      ...o,
      feed: new PublicKey(o.feed),
      session: Keypair.fromSecretKey(Uint8Array.from(o.session)),
    } as RunView;
  } catch {
    return null;
  }
}

export function clearRun(): void {
  try {
    sessionStorage.removeItem(RUN_KEY);
  } catch {
    /* ignore */
  }
}

/** Re-read the run from the ER (used when resuming after a reload). */
export async function refreshRunView(ctx: RunView): Promise<RunView> {
  const view = await fetchRunView(ctx);
  saveRun(view);
  return view;
}

export async function liveOpen(ctx: RunView, side: 1 | -1, leverage: number): Promise<RunView> {
  const er = erConnection(ctx.erUrl);
  const program = sessionProgram(er, ctx.session);
  const sig = await sendEr(
    er,
    ctx.session,
    program.methods.openPosition(new anchor.BN(ctx.nonce), side, leverage).accounts({
      session: ctx.session.publicKey,
      run: new PublicKey(ctx.run),
      feed: ctx.feed,
    }),
  );
  const view = {
    ...(await fetchRunView(ctx)),
    orderSigs: [...(ctx.orderSigs ?? []), sig],
    leverage,
    sideUsed: side,
  };
  saveRun(view);
  return view;
}

export async function liveClose(ctx: RunView): Promise<RunView> {
  const er = erConnection(ctx.erUrl);
  const program = sessionProgram(er, ctx.session);
  const sig = await sendEr(
    er,
    ctx.session,
    program.methods.closePosition(new anchor.BN(ctx.nonce)).accounts({
      session: ctx.session.publicKey,
      run: new PublicKey(ctx.run),
      feed: ctx.feed,
    }),
  );
  const view = {
    ...(await fetchRunView(ctx)),
    orderSigs: [...(ctx.orderSigs ?? []), sig],
    leverage: ctx.leverage,
    sideUsed: ctx.sideUsed,
  };
  saveRun(view);
  return view;
}

async function commitRun(ctx: RunView): Promise<void> {
  const er = erConnection(ctx.erUrl);
  const program = sessionProgram(er, ctx.session);
  await sendEr(
    er,
    ctx.session,
    program.methods.commitRun(new anchor.BN(ctx.nonce)).accounts({
      payer: ctx.session.publicKey,
      run: new PublicKey(ctx.run),
      magicProgram: MAGIC_PROGRAM_ID,
      magicContext: MAGIC_CONTEXT_ID,
    }),
  );
}

export type SettleResult = {
  sig: string;
  /** Total lamports the house paid out (base payout + bonus). */
  paid: number;
  /** Same as `paid`; kept for older callers. */
  payout: number;
  /** One-time first-clear bonus included in `paid`. */
  bonus: number;
  entryFee: number;
  cleared: boolean;
  best: number;
  runs: number;
  status: string;
  equity: number;
  /** ER signatures of the closing order / lockdown, for the explorer proof. */
  erSigs?: string[];
};

/** Extract: the client builds + signs the ER tx, the API adds the player signature. */
export async function liveExtract(ctx: RunView): Promise<SettleResult> {
  const er = erConnection(ctx.erUrl);
  const program = sessionProgram(er, ctx.session);
  const tx: Transaction = await program.methods
    .extract(new anchor.BN(ctx.nonce))
    .accounts({
      payer: ctx.session.publicKey,
      player: new PublicKey(ctx.player),
      run: new PublicKey(ctx.run),
      feed: ctx.feed,
    })
    .transaction();
  tx.feePayer = ctx.session.publicKey;
  tx.recentBlockhash = (await er.getLatestBlockhash("confirmed")).blockhash;
  tx.partialSign(ctx.session);
  const got = await api<{ sig: string }>("/api/run/extract", {
    nonce: ctx.nonce,
    tx: tx.serialize({ requireAllSignatures: false }).toString("base64"),
  });
  await commitRun(ctx);
  const settled = await api<SettleResult>("/api/run/settle", { nonce: ctx.nonce });
  void refundSession(ctx);
  clearRun();
  return { ...settled, erSigs: [...(ctx.orderSigs ?? []), got.sig] };
}

/**
 * After an ambiguous EXTRACT failure, look at the run on chain and finish the
 * right way: settle it if it already extracted, lock it down only if the clock
 * expired while it was still open. Returns null when the run is still open
 * with time left (the player can just tap EXTRACT again).
 */
export async function liveResume(ctx: RunView): Promise<SettleResult | null> {
  let view: RunView;
  try {
    view = await fetchRunView(ctx);
  } catch {
    // Already committed back to base (or gone): try settling directly.
    return api<SettleResult>("/api/run/settle", { nonce: ctx.nonce }).catch(() => null);
  }
  if (view.status === "open") {
    if (Date.now() < view.deadline) return null;
    return liveLockdown(view);
  }
  try {
    await commitRun(view);
  } catch {
    // Already committed/undelegated.
  }
  const settled = await api<SettleResult>("/api/run/settle", { nonce: view.nonce });
  void refundSession(view);
  clearRun();
  return settled;
}

/** Clock ran out or liquidated: session locks the run, no player signature needed. */
export async function liveLockdown(ctx: RunView): Promise<SettleResult> {
  const er = erConnection(ctx.erUrl);
  const program = sessionProgram(er, ctx.session);
  const sig = await sendEr(
    er,
    ctx.session,
    program.methods.lockdown(new anchor.BN(ctx.nonce)).accounts({
      payer: ctx.session.publicKey,
      run: new PublicKey(ctx.run),
    }),
  );
  await commitRun(ctx);
  const settled = await api<SettleResult>("/api/run/settle", { nonce: ctx.nonce });
  void refundSession(ctx);
  clearRun();
  return { ...settled, erSigs: [...(ctx.orderSigs ?? []), sig] };
}

/**
 * The session key is funded once per run and never used again after settle:
 * send what is left back to the player so a run does not silently burn the
 * session rent+fee (~0.002 SOL) out of the entry.
 */
async function refundSession(ctx: RunView): Promise<void> {
  try {
    const base = baseConnection();
    const lamports = await base.getBalance(ctx.session.publicKey, "confirmed");
    const fee = 5_000;
    if (lamports <= fee) return;
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: ctx.session.publicKey,
        toPubkey: new PublicKey(ctx.player),
        lamports: lamports - fee,
      }),
    );
    tx.feePayer = ctx.session.publicKey;
    tx.recentBlockhash = (await base.getLatestBlockhash("confirmed")).blockhash;
    tx.sign(ctx.session);
    await base.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  } catch {
    /* best effort: the run already settled */
  }
}

export async function readLivePrice(asset: string, erUrl?: string): Promise<number | null> {
  const feed = FEEDS[asset];
  if (!feed) return null;
  // During a run, read the same rollup the run is delegated to, so the price
  // on screen is the one the order will execute against.
  if (erUrl) {
    const p = await readPriceAt(erUrl, feed.address);
    if (p && p.price > 0) return p.price;
  }
  return readPriceLive(feed.address);
}
