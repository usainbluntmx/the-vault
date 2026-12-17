import * as anchor from "@anchor-lang/core";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import {
  DELEGATION_PROGRAM_ID,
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
}): Promise<{ nonce: string; run: string; erUrl: string; sigStart: string; sigDelegate: string }> {
  const { player, vaultId, sessionPubkey, custom } = opts;
  const connection = baseConnection();
  const program = programFor(connection, player);
  const vault = vaultPda(vaultId);

  const vaultInfo = await connection.getAccountInfo(vault);
  if (!vaultInfo) throw new ChainError("vault_missing");
  const house = housePda();
  const houseBalance = await connection.getBalance(house);
  if (houseBalance < 20_000_000) throw new ChainError("house_low");

  let nonce = BigInt(Date.now());
  let run = runPda(player.publicKey, nonce);
  while (await connection.getAccountInfo(run)) {
    nonce += 1n;
    run = runPda(player.publicKey, nonce);
  }
  const nonceBn = new anchor.BN(nonce.toString());

  const sigStart = custom
    ? await send(
        connection,
        player,
        program.methods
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
          }),
      )
    : await send(
        connection,
        player,
        program.methods.startRun(vaultId, nonceBn).accounts({
          player: player.publicKey,
          vault,
          run,
          session: sessionPubkey,
          house,
          systemProgram: SystemProgram.programId,
        }),
      );

  const sigDelegate = await send(
    connection,
    player,
    program.methods.delegateRun(nonceBn).accounts({
      payer: player.publicKey,
      bufferRun: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(run, PROGRAM_ID),
      delegationRecordRun: delegationRecordPdaFromDelegatedAccount(run),
      delegationMetadataRun: delegationMetadataPdaFromDelegatedAccount(run),
      run,
      ownerProgram: PROGRAM_ID,
      delegationProgram: DELEGATION_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    }),
  );

  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const st = await getDelegationStatus(run).catch(() => null);
    if (st?.isDelegated && st.fqdn) {
      return { nonce: nonce.toString(), run: run.toBase58(), erUrl: normaliseFqdn(st.fqdn), sigStart, sigDelegate };
    }
    await sleep(800);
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
}> {
  const connection = baseConnection();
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
  const cleared = ((Number(progressAccount.cleared) >> id) & 1) === 1;
  const paid = Math.max(0, houseBefore - houseAfter);
  // Must mirror CLEAR_BONUS_MULT in the program.
  const bonus = cleared && !wasCleared ? entryFee * 2 : 0;
  return {
    sig,
    paid,
    payout: paid,
    bonus,
    entryFee,
    cleared,
    best: Number(progressAccount.best[id] ?? 0),
    runs: Number(progressAccount.runs ?? 0),
    status,
    equity: Number(runAccount.equityAtEnd),
  };
}

export async function progressFor(player: PublicKey): Promise<{ best: number[]; cleared: number; runs: number } | null> {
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
