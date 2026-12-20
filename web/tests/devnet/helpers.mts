/**
 * Shared plumbing for the devnet integration tests (ER + Private ER).
 * These tests spend real devnet SOL from `E2E_WALLET` (~0.01–0.03 per run),
 * so they only run with RUN_DEVNET_E2E=1 (`npm run test:devnet`).
 */
import fs from "node:fs";
import path from "node:path";
import * as anchor from "@anchor-lang/core";
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import {
  DELEGATION_PROGRAM_ID,
  EPHEMERAL_VAULT_ID,
  MAGIC_CONTEXT_ID,
  MAGIC_PROGRAM_ID,
  PERMISSION_PROGRAM_ID,
  delegateBufferPdaFromDelegatedAccountAndOwnerProgram,
  delegationMetadataPdaFromDelegatedAccount,
  delegationRecordPdaFromDelegatedAccount,
  getAuthToken,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import nacl from "tweetnacl";

export const RUN_DEVNET = process.env.RUN_DEVNET_E2E === "1";
export const BASE_RPC = process.env.BASE_RPC ?? "https://rpc.magicblock.app/devnet";
export const ROUTER = process.env.ROUTER ?? "https://devnet-router.magicblock.app/";
export const TEE_URL = "https://devnet-tee.magicblock.app";
export const TEE_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");

export const FEEDS: Record<string, PublicKey> = {
  SOL: new PublicKey("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu"),
  BTC: new PublicKey("71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr"),
  ETH: new PublicKey("5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG"),
};

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const idlPath = path.join(import.meta.dirname, "../../lib/idl/the_vault.json");
export const idl = JSON.parse(fs.readFileSync(idlPath, "utf8"));
export const PROGRAM_ID = new PublicKey(idl.address);

export function loadPayer(): Keypair {
  const file = process.env.E2E_WALLET ?? path.join(process.env.HOME!, ".config/solana/id.json");
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
}

export function programAt(connection: Connection, signer: Keypair) {
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(signer), {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  return new anchor.Program(idl, provider);
}

export function runPda(player: PublicKey, nonce: bigint | anchor.BN): PublicKey {
  const bytes = anchor.BN.isBN(nonce) ? nonce.toArrayLike(Buffer, "le", 8) : new anchor.BN(nonce.toString()).toArrayLike(Buffer, "le", 8);
  return PublicKey.findProgramAddressSync([Buffer.from("run"), player.toBuffer(), bytes], PROGRAM_ID)[0];
}

export function vaultPda(id: number): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("vault"), Buffer.from([id])], PROGRAM_ID)[0];
}

export function housePda(): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("house")], PROGRAM_ID)[0];
}

export function progressPda(player: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("progress"), player.toBuffer()], PROGRAM_ID)[0];
}

export function permissionPda(run: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("permission:"), run.toBuffer()], PERMISSION_PROGRAM_ID)[0];
}

export async function send(
  connection: Connection,
  builder: { transaction: () => Promise<Transaction> },
  signers: Keypair[],
  skipPreflight = false,
): Promise<string> {
  const tx = await builder.transaction();
  tx.feePayer = signers[0].publicKey;
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.sign(...signers);
  const sig = await connection.sendRawTransaction(tx.serialize(), {
    skipPreflight,
    preflightCommitment: "confirmed",
  });
  const conf = await connection.confirmTransaction(
    { signature: sig, blockhash, lastValidBlockHeight },
    "confirmed",
  );
  if (conf.value.err) throw new Error(`tx ${sig} failed: ${JSON.stringify(conf.value.err)}`);
  return sig;
}

/** start_run + delegate_run as ONE base transaction (the production path). */
export async function startAndDelegate(
  connection: Connection,
  program: anchor.Program,
  payer: Keypair,
  args: {
    vaultId: number;
    run: PublicKey;
    session: PublicKey;
    nonce: anchor.BN;
    privateRun?: boolean;
  },
): Promise<string> {
  const { vaultId, run, session, nonce, privateRun } = args;
  const startIx = await program.methods
    .startRun(vaultId, nonce)
    .accounts({
      player: payer.publicKey,
      vault: vaultPda(vaultId),
      run,
      session,
      house: housePda(),
      systemProgram: anchor.web3.SystemProgram.programId,
    })
    .instruction();

  let delegate = program.methods.delegateRun(nonce).accounts({
    payer: payer.publicKey,
    bufferRun: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(run, PROGRAM_ID),
    delegationRecordRun: delegationRecordPdaFromDelegatedAccount(run),
    delegationMetadataRun: delegationMetadataPdaFromDelegatedAccount(run),
    run,
    ownerProgram: PROGRAM_ID,
    delegationProgram: DELEGATION_PROGRAM_ID,
    systemProgram: anchor.web3.SystemProgram.programId,
  });
  if (privateRun) {
    delegate = delegate.remainingAccounts([{ pubkey: TEE_VALIDATOR, isWritable: false, isSigner: false }]);
  }
  const delegateIx = await delegate.instruction();

  const tx = new Transaction().add(startIx, delegateIx);
  tx.feePayer = payer.publicKey;
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.sign(payer);
  const sig = await connection.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed" });
  const conf = await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  if (conf.value.err) throw new Error(`start+delegate ${sig} failed: ${JSON.stringify(conf.value.err)}`);
  return sig;
}

export type Delegation = { isDelegated: boolean; fqdn?: string };

/** Router status, mapping a TEE delegation ("unknown ER node: MTEW…") to the TEE endpoint. */
export async function delegation(account: PublicKey): Promise<Delegation> {
  const res = await fetch(ROUTER, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getDelegationStatus", params: [account.toBase58()] }),
  });
  const body = (await res.json()) as { result?: Delegation; error?: { message?: string } };
  if (body.error) {
    const msg = body.error.message ?? "";
    if (msg.includes("unknown ER node") && msg.includes(TEE_VALIDATOR.toBase58())) {
      return { isDelegated: true, fqdn: TEE_URL };
    }
    throw new Error(`router: ${msg}`);
  }
  return body.result ?? { isDelegated: false };
}

export async function waitDelegated(account: PublicKey, want: boolean, timeoutMs = 60_000): Promise<Delegation> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const st = await delegation(account).catch(() => null);
    if (st && st.isDelegated === want) return st;
    await sleep(1000);
  }
  throw new Error(`timeout waiting for isDelegated=${want}`);
}

/** Base URL of a delegation status, normalised. */
export function fqdnUrl(st: Delegation): string {
  const f = st.fqdn ?? "";
  return (f.startsWith("http") ? f : `https://${f}`).replace(/\/+$/, "");
}

/** Tokenized TEE URL for a permission member (the TEE challenge signs with `kp`). */
export async function tokenUrl(base: string, kp: Keypair): Promise<string> {
  const { token } = await getAuthToken(base, kp.publicKey, (m) =>
    Promise.resolve(nacl.sign.detached(Uint8Array.from(Array.from(m)), kp.secretKey)),
  );
  return `${base}?token=${token}`;
}

export { MAGIC_CONTEXT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID, EPHEMERAL_VAULT_ID, DELEGATION_PROGRAM_ID };
export { getAuthToken };
