import * as anchor from "@anchor-lang/core";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import {
  DELEGATION_PROGRAM_ID,
  MAGIC_CONTEXT_ID,
  MAGIC_PROGRAM_ID,
  delegateBufferPdaFromDelegatedAccountAndOwnerProgram,
  delegationMetadataPdaFromDelegatedAccount,
  delegationRecordPdaFromDelegatedAccount,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import { decryptSecret } from "./crypto";
import { validateExtractTx } from "./extract-guard";
import {
  BASE_RPC,
  IDL,
  PROGRAM_ID,
  baseConnection,
  getDelegationStatus,
  housePda,
  normaliseFqdn,
  progressPda,
  runPda,
  vaultPda,
} from "@/lib/program";

export class ChainError extends Error {
  code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.code = code;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function keypairFromEnv(name: string): Keypair {
  const raw = process.env[name];
  if (!raw) throw new ChainError("missing_key", `${name} is not set`);
  const trimmed = raw.trim();
  if (trimmed.startsWith("[")) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(trimmed)));
  }
  return Keypair.fromSecretKey(Buffer.from(trimmed, "base64"));
}

export function userKeypair(secretEnc: string): Keypair {
  return Keypair.fromSecretKey(decryptSecret(secretEnc));
}

let faucetCache: Keypair | null = null;
function faucetKeypair(): Keypair {
  if (!faucetCache) faucetCache = keypairFromEnv("FAUCET_SECRET_KEY");
  return faucetCache;
}

function signingWallet(kp: Keypair) {
  return {
    publicKey: kp.publicKey,
    signTransaction: async <T>(tx: T) => {
      (tx as Transaction).partialSign(kp);
      return tx;
    },
    signAllTransactions: async <T>(txs: T[]) => {
      (txs as Transaction[]).forEach((tx) => tx.partialSign(kp));
      return txs;
    },
  };
}

function programFor(connection: Connection, kp: Keypair): any {
  const provider = new anchor.AnchorProvider(connection, signingWallet(kp) as never, {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  return new anchor.Program(IDL, provider);
}

async function send(
  connection: Connection,
  feePayer: Keypair,
  builder: { transaction: () => Promise<Transaction> },
  extraSigners: Keypair[] = [],
  skipPreflight = false,
): Promise<string> {
  const tx = await builder.transaction();
  tx.feePayer = feePayer.publicKey;
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.partialSign(feePayer, ...extraSigners);
  const sig = await connection.sendRawTransaction(tx.serialize(), {
    skipPreflight,
    preflightCommitment: "confirmed",
  });
  const conf = await connection.confirmTransaction(
    { signature: sig, blockhash, lastValidBlockHeight },
    "confirmed",
  );
  if (conf.value.err) throw new ChainError("tx_failed", `${sig}: ${JSON.stringify(conf.value.err)}`);
  return sig;
}

/* --------------------------------- faucet --------------------------------- */

export async function faucetFunding(dest: PublicKey, lamports: number): Promise<string> {
  const kp = faucetKeypair();
  const connection = baseConnection();
  const balance = await connection.getBalance(kp.publicKey);
  if (balance < lamports + 50_000_000) throw new ChainError("faucet_low");
  const program = programFor(connection, kp);
  return send(
    connection,
    kp,
    {
      transaction: async () => {
        const tx = new Transaction().add(
          SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: dest, lamports }),
        );
        return tx;
      },
    },
  );
}

/* ------------------------------- run lifecycle ----------------------------- */

export async function startRun(opts: {
  player: Keypair;
  vaultId: number;
  sessionPubkey: PublicKey;
  custom?: { leverage: number; durationSecs: number; entryLamports: number };
  /** The nonce is known before sending: record it so the sweep can find the run. */
  onPrepared?: (nonce: bigint) => Promise<void> | void;
  /** The start tx is confirmed on base (delegation may still be pending). */
  onSent?: (nonce: bigint, sig: string) => Promise<void> | void;
}): Promise<{ nonce: string; run: string; erUrl: string; sigStart: string; sigDelegate: string }> {
  const { player, vaultId, sessionPubkey, custom } = opts;
  const connection = baseConnection();
  const program = programFor(connection, player);
  const vault = vaultPda(vaultId);

  const vaultInfo = await connection.getAccountInfo(vault);
  if (!vaultInfo) throw new ChainError("vault_missing");
  const house = housePda();
  // Same worst-case reserve the program enforces: capped payout + first-clear
  // bonus + rent-exempt minimum, using the vault's real on-chain numbers.
  const vaultAcc: any = await program.account.vaultConfig.fetch(vault);
  const entry = custom ? custom.entryLamports : Number(vaultAcc.entryFee);
  const capBps = Number(vaultAcc.payoutCapBps);
  const reserve = Math.floor((entry * capBps) / 10_000) + entry * 2 + 890_880;
  const houseBalance = await connection.getBalance(house);
  if (houseBalance < reserve) throw new ChainError("house_low");

  let nonce = BigInt(Date.now());
  let run = runPda(player.publicKey, nonce);
  while (await connection.getAccountInfo(run)) {
    nonce += 1n;
    run = runPda(player.publicKey, nonce);
  }
  const nonceBn = new anchor.BN(nonce.toString());
  // Register the run before the tx leaves, not after the delegation timer:
  // a confirmed start whose delegation times out must still be sweepable.
  await opts.onPrepared?.(nonce);

  // start_run + delegate_run in ONE transaction: if delegation failed after a
  // confirmed start, the Open run would be stranded on base (settle rejects
  // Open, lockdown is ER-only). One tx makes that window disappear.
  const startIx = custom
    ? await program.methods
        .startRunCustom(
          vaultId,
          nonceBn,
          custom.leverage,
          new anchor.BN(custom.durationSecs),
          new anchor.BN(custom.entryLamports),
        )
        .accounts({
          player: player.publicKey,
          vault,
          run,
          session: sessionPubkey,
          house,
          progress: progressPda(player.publicKey),
          systemProgram: SystemProgram.programId,
        })
        .instruction()
    : await program.methods
        .startRun(vaultId, nonceBn)
        .accounts({
          player: player.publicKey,
          vault,
          run,
          session: sessionPubkey,
          house,
          systemProgram: SystemProgram.programId,
        })
        .instruction();

  const delegateIx = await program.methods
    .delegateRun(nonceBn)
    .accounts({
      payer: player.publicKey,
      bufferRun: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(run, PROGRAM_ID),
      delegationRecordRun: delegationRecordPdaFromDelegatedAccount(run),
      delegationMetadataRun: delegationMetadataPdaFromDelegatedAccount(run),
      run,
      ownerProgram: PROGRAM_ID,
      delegationProgram: DELEGATION_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();

  const sigStart = await send(connection, player, {
    transaction: async () => new Transaction().add(startIx, delegateIx),
  });
  const sigDelegate = sigStart;
  // The entry is really paid once the start tx confirmed: book it now, even
  // if the delegation poll below times out.
  await opts.onSent?.(nonce, sigStart);

  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const st = await getDelegationStatus(run).catch(() => null);
    if (st?.isDelegated && st.fqdn) {
      return { nonce: nonce.toString(), run: run.toBase58(), erUrl: normaliseFqdn(st.fqdn), sigStart, sigDelegate };
    }
    await sleep(400);
  }
  throw new ChainError("delegation_timeout");
}

function readProgram(connection: Connection): any {
  const wallet = {
    publicKey: PublicKey.default,
    signTransaction: async <T>(tx: T) => tx,
    signAllTransactions: async <T>(txs: T[]) => txs,
  };
  return new anchor.Program(
    IDL,
    new anchor.AnchorProvider(connection, wallet as never, { commitment: "confirmed" }),
  );
}

/** Adds the player signature to an extract tx built by the client, then submits it to the ER. */
export async function cosignExtract(
  player: Keypair,
  nonce: bigint,
  txBase64: string,
): Promise<string> {
  const run = runPda(player.publicKey, nonce);
  const st = await getDelegationStatus(run);
  if (!st.isDelegated || !st.fqdn) throw new ChainError("not_delegated");
  const er = new Connection(normaliseFqdn(st.fqdn), "confirmed");
  let tx: Transaction;
  try {
    tx = Transaction.from(Buffer.from(txBase64, "base64"));
  } catch {
    throw new ChainError("bad_tx");
  }
  const runAcc: any = await readProgram(er)
    .account.run.fetch(run)
    .catch(() => null);
  if (!runAcc) throw new ChainError("bad_tx");
  const bad = validateExtractTx(tx, {
    programId: PROGRAM_ID,
    player: player.publicKey,
    nonce,
    run,
    session: runAcc.session as PublicKey,
  });
  if (bad) throw new ChainError(bad);
  tx.partialSign(player);
  const sig = await er.sendRawTransaction(tx.serialize(), { skipPreflight: true, preflightCommitment: "confirmed" });
  const blockHeight = await er.getBlockHeight("confirmed");
  const conf = await er.confirmTransaction(
    { signature: sig, blockhash: tx.recentBlockhash!, lastValidBlockHeight: blockHeight + 150 },
    "confirmed",
  );
  if (conf.value.err) throw new ChainError("tx_failed", `${sig}: ${JSON.stringify(conf.value.err)}`);
  return sig;
}

export async function waitUndelegated(player: PublicKey, nonce: bigint, timeoutMs = 60_000): Promise<PublicKey> {
  const run = runPda(player, nonce);
  const connection = baseConnection();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const st = await getDelegationStatus(run).catch(() => null);
    if (st && !st.isDelegated) {
      const info = await connection.getAccountInfo(run);
      if (info && info.owner.equals(PROGRAM_ID)) return run;
    }
    await sleep(900);
  }
  throw new ChainError("settle_timeout");
}

type SettledEvent = { payout: number; bonus: number; cleared: boolean };

/** Reads the `Settled` event for `run` from the settle tx logs (retries briefly). */
async function settledEvent(
  connection: Connection,
  program: any,
  sig: string,
  run: PublicKey,
): Promise<SettledEvent | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const tx = await connection.getTransaction(sig, {
        commitment: "confirmed",
        maxSupportedTransactionVersion: 0,
      });
      const logs = tx?.meta?.logMessages ?? [];
      for (const line of logs) {
        const m = /^Program data: (.+)$/.exec(line);
        if (!m) continue;
        const ev: any = program.coder.events.decode(m[1]);
        // The coder hands back the IDL name as-is ("Settled" -> "settled" in anchor 1.x).
        if (String(ev?.name ?? "").toLowerCase() !== "settled") continue;
        if (ev.data.run?.toBase58?.() !== run.toBase58()) continue;
        return {
          payout: Number(ev.data.payout),
          bonus: Number(ev.data.bonus),
          cleared: Boolean(ev.data.cleared),
        };
      }
      if (tx) return null;
    } catch {
      /* tx not indexed yet */
    }
    await sleep(400);
  }
  return null;
}

export async function settleRun(
  player: Keypair,
  nonce: bigint,
): Promise<{
  sig: string;
  paid: number;
  payout: number;
  bonus: number;
  entryFee: number;
  cleared: boolean;
  best: number;
  runs: number;
  status: string;
  equity: number;
  vaultId: number;
}> {
  const connection = baseConnection();
  // Already settled (e.g. by the abandoned-run sweep): the account is closed.
  // Check before waiting on undelegation so the caller gets an instant answer
  // instead of a 60 s timeout.
  const runKey = runPda(player.publicKey, nonce);
  const st0 = await getDelegationStatus(runKey).catch(() => null);
  if (st0 && !st0.isDelegated) {
    const info0 = await connection.getAccountInfo(runKey).catch(() => null);
    if (!info0 || !info0.owner.equals(PROGRAM_ID)) throw new ChainError("already_settled");
  }
  const run = await waitUndelegated(player.publicKey, nonce);
  const program = programFor(connection, player);
  const house = housePda();
  const progress = progressPda(player.publicKey);

  const runAccount: any = await program.account.run.fetch(run);
  const status = Object.keys(runAccount.status)[0];
  const vaultId = Number(runAccount.vaultId);
  const entryFee = Number(runAccount.entryFee);
  let wasCleared = false;
  try {
    const before: any = await program.account.playerProgress.fetch(progress);
    wasCleared = ((Number(before.cleared) >> vaultId) & 1) === 1;
  } catch {
    wasCleared = false;
  }
  const houseBefore = await connection.getBalance(house);

  const sig = await send(
    connection,
    player,
    program.methods.settle(new anchor.BN(nonce.toString())).accounts({
      cranker: player.publicKey,
      player: player.publicKey,
      run,
      house,
      progress,
      systemProgram: SystemProgram.programId,
    }),
  );
  const houseAfter = await connection.getBalance(house);
  const progressAccount: any = await program.account.playerProgress.fetch(progress);
  const id = vaultId;
  let cleared = ((Number(progressAccount.cleared) >> id) & 1) === 1;
  // Did THIS run clear? Mirrors the program: extracted with trades and equity
  // at or above the vault's clear threshold. (The progress bit only says the
  // vault was cleared at some point, so it cannot drive the badge or bonus.)
  const clearedNow =
    status === "extracted" &&
    Number(runAccount.trades ?? 0) > 0 &&
    Number(runAccount.equityAtEnd ?? 0) > 0 &&
    BigInt(Number(runAccount.equityAtEnd ?? 0)) * 10_000n >=
      BigInt(Number(runAccount.bankroll ?? 1000)) * BigInt(Number(runAccount.clearBps ?? 10_000));

  // Preferred source: the `Settled` event in this tx's logs (exact amounts,
  // immune to other players settling or paying entries at the same time).
  const ev = await settledEvent(connection, program, sig, run);
  let paid: number;
  let payout: number;
  let bonus: number;
  if (ev) {
    payout = ev.payout;
    bonus = ev.bonus;
    paid = payout + bonus;
    cleared = ev.cleared;
  } else {
    // Fallback: house balance delta (racy with concurrent settles).
    paid = Math.max(0, houseBefore - houseAfter);
    cleared = clearedNow;
    // Must mirror CLEAR_BONUS_MULT in the program.
    bonus = clearedNow && !wasCleared ? entryFee * 2 : 0;
    payout = Math.max(0, paid - bonus);
  }
  return {
    sig,
    paid,
    payout,
    bonus,
    entryFee,
    cleared,
    best: Number(progressAccount.best[id] ?? 0),
    runs: Number(progressAccount.runs ?? 0),
    status,
    equity: Number(runAccount.equityAtEnd),
    vaultId,
  };
}

type ProgressView = { best: number[]; cleared: number; runs: number };

/** Batched progress read (one getMultipleAccountsInfo per 100 wallets). */
export async function progressForMany(players: PublicKey[]): Promise<(ProgressView | null)[]> {
  const out: (ProgressView | null)[] = new Array(players.length).fill(null);
  if (players.length === 0) return out;
  const program = readProgram(baseConnection());
  const pdas = players.map((p) => progressPda(p));
  for (let i = 0; i < pdas.length; i += 100) {
    const chunk = pdas.slice(i, i + 100);
    try {
      const accs: any[] = await program.account.playerProgress.fetchMultiple(chunk);
      accs.forEach((acc, j) => {
        if (!acc) return;
        out[i + j] = {
          best: (acc.best as unknown[]).map((x) => Number(x)),
          cleared: Number(acc.cleared),
          runs: Number(acc.runs),
        };
      });
    } catch (e) {
      console.error("progress batch", e);
    }
  }
  return out;
}

/**
 * Close an abandoned run without the client: if it is still delegated, read it
 * on the ER and (only when the clock already expired) lockdown + commit; then
 * settle on base. `settle` is permissionless and pays `run.player`, so this is
 * safe for custodial wallets. Returns "active" while the run still has time.
 */
export async function rescueRun(
  player: Keypair,
  nonce: bigint,
): Promise<{
  status: "settled" | "gone" | "active";
  paid?: number;
  paidPayout?: number;
  bonus?: number;
  sig?: string;
  vaultId?: number;
  equity?: number;
  entryFee?: number;
  cleared?: boolean;
}> {
  const run = runPda(player.publicKey, nonce);
  const st = await getDelegationStatus(run).catch(() => null);
  // The router is the only source of truth on delegation. Unknown state is
  // never treated as "gone": it is retried on the next sweep.
  if (!st) return { status: "active" };
  if (st.isDelegated) {
    if (!st.fqdn) return { status: "active" };
    const er = new Connection(normaliseFqdn(st.fqdn), "confirmed");
    const prog = readProgram(er);
    const acc: any = await prog.account.run.fetch(run).catch(() => null);
    // ER unreachable or the account is not visible there yet: leave it alone.
    if (!acc) return { status: "active" };
    const status = Object.keys(acc.status)[0];
    if (status === "open") {
      const now = Math.floor(Date.now() / 1000);
      if (now < Number(acc.deadline)) return { status: "active" };
      await send(
        er,
        player,
        prog.methods.lockdown(new anchor.BN(nonce.toString())).accounts({
          payer: player.publicKey,
          run,
        }),
        [],
        true,
      );
    }
    await send(
      er,
      player,
      prog.methods.commitRun(new anchor.BN(nonce.toString())).accounts({
        payer: player.publicKey,
        run,
        magicProgram: MAGIC_PROGRAM_ID,
        magicContext: MAGIC_CONTEXT_ID,
      }),
      [],
      true,
    ).catch(() => null);
    await waitUndelegated(player.publicKey, nonce, 30_000).catch(() => null);
    // commit_run sent is not enough: wait for the router to confirm the run
    // is back on base; otherwise retry on the next sweep.
    const after = await getDelegationStatus(run).catch(() => null);
    if (!after || after.isDelegated) return { status: "active" };
  }
  const info = await baseConnection()
    .getAccountInfo(run)
    .catch(() => null);
  if (!info) return { status: "gone" };
  // Still parked on the delegation program: the undelegation has not closed.
  if (!info.owner.equals(PROGRAM_ID)) return { status: "active" };
  try {
    const result = await settleRun(player, nonce);
    return {
      status: "settled",
      paid: result.paid,
      paidPayout: result.payout,
      bonus: result.bonus,
      sig: result.sig,
      vaultId: result.vaultId,
      equity: result.equity,
      entryFee: result.entryFee,
      cleared: result.cleared,
    };
  } catch {
    return { status: "active" };
  }
}

export async function progressFor(player: PublicKey): Promise<ProgressView | null> {
  try {
    const connection = baseConnection();
    const program = new anchor.Program(
      IDL,
      new anchor.AnchorProvider(
        connection,
        { publicKey: player, signTransaction: async <T>(t: T) => t, signAllTransactions: async <T>(t: T[]) => t } as never,
        { commitment: "confirmed" },
      ),
    );
    const acc: any = await (program.account as any).playerProgress.fetch(progressPda(player));
    return {
      best: (acc.best as unknown[]).map((x) => Number(x)),
      cleared: Number(acc.cleared),
      runs: Number(acc.runs),
    };
  } catch {
    return null;
  }
}

export async function houseBalance(): Promise<number> {
  return baseConnection().getBalance(housePda());
}

export function rpcUrl(): string {
  return BASE_RPC;
}
