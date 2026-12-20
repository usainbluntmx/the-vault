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
import { TEE_VALIDATOR, erEndpoint, isTeeEndpoint, secretKeySigner } from "@/lib/tee";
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

/**
 * ER endpoint ready to use: a private run lives in the TEE rollup, which needs
 * the `?token=` of a permission member; public rollups are left untouched.
 */
async function erEndpointFor(fqdn: string, signer: Keypair): Promise<string> {
  const base = normaliseFqdn(fqdn);
  if (!isTeeEndpoint(base)) return base;
  return erEndpoint(base, signer.publicKey, secretKeySigner(signer.secretKey));
}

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

/**
 * Server-held signer that cranks permissionless settlement (and the recovery
 * path of an abandoned private run) for external-wallet accounts: the server
 * never holds their key, and `settle` always pays `run.player`.
 */
export function crankerKeypair(): Keypair {
  return faucetKeypair();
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

export type StartCustom = { leverage: number; durationSecs: number; entryLamports: number };

/** Read-only Anchor program: building an instruction needs a payer, not a signer. */
function builderFor(connection: Connection, payer: PublicKey): any {
  const wallet = {
    publicKey: payer,
    signTransaction: async <T>(tx: T) => tx,
    signAllTransactions: async <T>(txs: T[]) => txs,
  };
  return new anchor.Program(
    IDL,
    new anchor.AnchorProvider(connection, wallet as never, { commitment: "confirmed" }),
  );
}

async function awaitDelegation(run: PublicKey, timeoutMs = 45_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const st = await getDelegationStatus(run).catch(() => null);
    if (st?.isDelegated && st.fqdn) return normaliseFqdn(st.fqdn);
    await sleep(400);
  }
  throw new ChainError("delegation_timeout");
}

/**
 * Shared start path: reserve the house, pick a nonce, record the run, and build
 * `start_run` + `delegate_run` as ONE transaction. One tx makes the window where
 * a confirmed start has no delegation disappear (settle rejects Open, lockdown
 * is ER-only).
 */
async function buildStart(opts: {
  player: PublicKey;
  vaultId: number;
  sessionPubkey: PublicKey;
  custom?: StartCustom;
  privateVault?: boolean;
  onPrepared?: (nonce: bigint) => Promise<void> | void;
}): Promise<{ nonce: bigint; run: PublicKey; connection: Connection; startIx: any; delegateIx: any }> {
  const { player, vaultId, sessionPubkey, custom, privateVault } = opts;
  const connection = baseConnection();
  const program = builderFor(connection, player);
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
  let run = runPda(player, nonce);
  while (await connection.getAccountInfo(run)) {
    nonce += 1n;
    run = runPda(player, nonce);
  }
  const nonceBn = new anchor.BN(nonce.toString());
  // Register the run before the tx leaves, not after the delegation timer:
  // a confirmed start whose delegation times out must still be sweepable.
  await opts.onPrepared?.(nonce);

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
          player,
          vault,
          run,
          session: sessionPubkey,
          house,
          progress: progressPda(player),
          systemProgram: SystemProgram.programId,
        })
        .instruction()
    : await program.methods
        .startRun(vaultId, nonceBn)
        .accounts({
          player,
          vault,
          run,
          session: sessionPubkey,
          house,
          systemProgram: SystemProgram.programId,
        })
        .instruction();

  let delegateBuilder = program.methods.delegateRun(nonceBn).accounts({
    payer: player,
    bufferRun: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(run, PROGRAM_ID),
    delegationRecordRun: delegationRecordPdaFromDelegatedAccount(run),
    delegationMetadataRun: delegationMetadataPdaFromDelegatedAccount(run),
    run,
    ownerProgram: PROGRAM_ID,
    delegationProgram: DELEGATION_PROGRAM_ID,
    systemProgram: SystemProgram.programId,
  });
  // A private vault pins the TEE validator: the run (and its price reads) live
  // inside the enclave from the first order.
  if (privateVault) {
    delegateBuilder = delegateBuilder.remainingAccounts([
      { pubkey: TEE_VALIDATOR, isWritable: false, isSigner: false },
    ]);
  }
  const delegateIx = await delegateBuilder.instruction();
  return { nonce, run, connection, startIx, delegateIx };
}

export async function startRun(opts: {
  player: Keypair;
  vaultId: number;
  sessionPubkey: PublicKey;
  custom?: StartCustom;
  /** True for a PRIVATE vault: delegate the run to the TEE validator. */
  privateVault?: boolean;
  /** The nonce is known before sending: record it so the sweep can find the run. */
  onPrepared?: (nonce: bigint) => Promise<void> | void;
  /** The start tx is confirmed on base (delegation may still be pending). */
  onSent?: (nonce: bigint, sig: string) => Promise<void> | void;
}): Promise<{ nonce: string; run: string; erUrl: string; sigStart: string; sigDelegate: string }> {
  const built = await buildStart({
    player: opts.player.publicKey,
    vaultId: opts.vaultId,
    sessionPubkey: opts.sessionPubkey,
    custom: opts.custom,
    privateVault: opts.privateVault,
    onPrepared: opts.onPrepared,
  });
  const sigStart = await send(built.connection, opts.player, {
    transaction: async () => new Transaction().add(built.startIx, built.delegateIx),
  });
  // The entry is really paid once the start tx confirmed: book it now, even
  // if the delegation poll below times out.
  await opts.onSent?.(built.nonce, sigStart);
  const erUrl = await awaitDelegation(built.run);
  return {
    nonce: built.nonce.toString(),
    run: built.run.toBase58(),
    erUrl,
    sigStart,
    sigDelegate: sigStart,
  };
}

/**
 * External wallet path, step 1: build the start+delegate transaction with the
 * user's wallet as payer so the browser can sign it (the server never holds
 * their key).
 */
export async function prepareStartRun(opts: {
  player: PublicKey;
  vaultId: number;
  sessionPubkey: PublicKey;
  custom?: StartCustom;
  privateVault?: boolean;
  onPrepared?: (nonce: bigint) => Promise<void> | void;
}): Promise<{ nonce: string; run: string; tx: string }> {
  const built = await buildStart(opts);
  const tx = new Transaction().add(built.startIx, built.delegateIx);
  tx.feePayer = opts.player;
  tx.recentBlockhash = (await built.connection.getLatestBlockhash("confirmed")).blockhash;
  return {
    nonce: built.nonce.toString(),
    run: built.run.toBase58(),
    tx: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"),
  };
}

/** External wallet path, step 2: the signed start landed; wait for delegation. */
export async function confirmStartRun(
  player: PublicKey,
  nonce: bigint,
  sig: string,
): Promise<{ erUrl: string; run: string }> {
  const connection = baseConnection();
  const run = runPda(player, nonce);
  const status = await connection
    .getSignatureStatuses([sig], { searchTransactionHistory: true })
    .catch(() => null);
  const s = status?.value?.[0];
  if (!s) throw new ChainError("tx_not_found");
  if (s.err) throw new ChainError("tx_failed", JSON.stringify(s.err));
  if (s.confirmationStatus !== "confirmed" && s.confirmationStatus !== "finalized") {
    throw new ChainError("tx_unconfirmed");
  }
  // The transaction must really carry this run: a signature for anything else
  // never starts the delegation wait.
  const txInfo: any = await connection
    .getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 })
    .catch(() => null);
  const keys: PublicKey[] =
    txInfo?.transaction?.message?.staticAccountKeys ??
    txInfo?.transaction?.message?.accountKeys ??
    [];
  if (!keys.some((k) => k.equals(run))) throw new ChainError("bad_tx");
  const erUrl = await awaitDelegation(run);
  return { erUrl, run: run.toBase58() };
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
  const er = new Connection(await erEndpointFor(st.fqdn, player), "confirmed");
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
  player: PublicKey,
  nonce: bigint,
  signer: Keypair,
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
  const runKey = runPda(player, nonce);
  const st0 = await getDelegationStatus(runKey).catch(() => null);
  if (st0 && !st0.isDelegated) {
    const info0 = await connection.getAccountInfo(runKey).catch(() => null);
    if (!info0 || !info0.owner.equals(PROGRAM_ID)) throw new ChainError("already_settled");
  }
  const run = await waitUndelegated(player, nonce);
  const program = programFor(connection, signer);
  const house = housePda();
  const progress = progressPda(player);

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
    signer,
    program.methods.settle(new anchor.BN(nonce.toString())).accounts({
      cranker: signer.publicKey,
      player,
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
 * settle on base. `settle` is permissionless and pays `run.player`, so the
 * `signer` (the player, or the faucet recovery key for an external wallet) only
 * pays the fee. Private runs need the TEE token of a permission member; both
 * signers are members. Returns "active" while the run still has time.
 */
export async function rescueRun(
  player: PublicKey,
  nonce: bigint,
  signer: Keypair,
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
  const run = runPda(player, nonce);
  const st = await getDelegationStatus(run).catch(() => null);
  // The router is the only source of truth on delegation. Unknown state is
  // never treated as "gone": it is retried on the next sweep.
  if (!st) return { status: "active" };
  if (st.isDelegated) {
    if (!st.fqdn) return { status: "active" };
    const er = new Connection(await erEndpointFor(st.fqdn, signer), "confirmed");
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
        signer,
        prog.methods.lockdown(new anchor.BN(nonce.toString())).accounts({
          payer: signer.publicKey,
          run,
        }),
        [],
        true,
      );
    }
    await send(
      er,
      signer,
      prog.methods.commitRun(new anchor.BN(nonce.toString())).accounts({
        payer: signer.publicKey,
        run,
        magicProgram: MAGIC_PROGRAM_ID,
        magicContext: MAGIC_CONTEXT_ID,
      }),
      [],
      true,
    ).catch(() => null);
    await waitUndelegated(player, nonce, 30_000).catch(() => null);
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
    const result = await settleRun(player, nonce, signer);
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
