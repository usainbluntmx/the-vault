/**
 * THE VAULT — full lifecycle on devnet (no UI, no API).
 *
 *   start_run -> delegate_run -> ER open/close -> extract (commit+undelegate)
 *   -> settle on base, payout == formula (±1 lamport)
 *   optional: lockdown path pays 0.
 *
 * Usage: node scripts/e2e-devnet.mts [--lockdown]
 * Env:   E2E_WALLET (default ~/.config/solana/id.json), E2E_VAULT (default 0)
 */
import fs from "node:fs";
import path from "node:path";
import * as anchor from "@anchor-lang/core";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import {
  DELEGATION_PROGRAM_ID,
  MAGIC_CONTEXT_ID,
  MAGIC_PROGRAM_ID,
  delegateBufferPdaFromDelegatedAccountAndOwnerProgram,
  delegationMetadataPdaFromDelegatedAccount,
  delegationRecordPdaFromDelegatedAccount,
  getAuthToken,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import nacl from "tweetnacl";
import { payoutLamports, clearsVault } from "../lib/settle-math.ts";
import { VAULTS } from "../lib/vaults.ts";

const HOME = process.env.HOME!;
const BASE_RPC = process.env.BASE_RPC ?? "https://rpc.magicblock.app/devnet";
const ROUTER = process.env.ROUTER ?? "https://devnet-router.magicblock.app/";
const FEEDS: Record<string, string> = {
  SOL: "ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu",
  BTC: "71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr",
  ETH: "5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG",
};
const LOCKDOWN_MODE = process.argv.includes("--lockdown");
const VAULT_ID = Number(process.env.E2E_VAULT ?? 0);
const TEE_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
const TEE_URL = "https://devnet-tee.magicblock.app";
const PERMISSION_PROGRAM_ID = new PublicKey("ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1");
const EPHEMERAL_VAULT_ID = new PublicKey("MagicVau1t999999999999999999999999999999999");

const idl = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "../lib/idl/the_vault.json"), "utf8"),
);
const PROGRAM_ID = new PublicKey(idl.address);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sol = (lamports: number | bigint) => `${(Number(lamports) / 1e9).toFixed(6)} SOL`;

function loadKeypair(file: string) {
  return Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))),
  );
}

function programAt(connection: Connection, keypair: Keypair) {
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(keypair), {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  return new anchor.Program(idl, provider);
}

async function send(
  connection: Connection,
  builder: { transaction: () => Promise<Transaction> },
  signers: Keypair[],
  skipPreflight = false,
) {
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

async function delegation(account: PublicKey) {
  const res = await fetch(ROUTER, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getDelegationStatus",
      params: [account.toBase58()],
    }),
  });
  const body = (await res.json()) as { result?: { isDelegated: boolean; fqdn?: string }; error?: { message: string } };
  if (body.error) {
    // TEE-delegated (private) runs: the router does not resolve an fqdn.
    if (String(body.error.message).includes("unknown ER node") && String(body.error.message).includes(TEE_VALIDATOR.toBase58())) {
      return { isDelegated: true, fqdn: TEE_URL };
    }
    throw new Error(`router: ${body.error.message}`);
  }
  return body.result ?? { isDelegated: false };
}

async function tokenUrl(url: string, kp: Keypair): Promise<string> {
  if (!/tee/.test(url)) return url;
  const { token } = await getAuthToken(url, kp.publicKey, (m) =>
    Promise.resolve(nacl.sign.detached(m, kp.secretKey)),
  );
  return `${url}?token=${token}`;
}

async function waitDelegated(account: PublicKey, want: boolean, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const st = await delegation(account).catch(() => null);
    if (st && st.isDelegated === want) return st;
    await sleep(1000);
  }
  throw new Error(`timeout waiting for isDelegated=${want}`);
}

/* ------------------------------- run the flow ------------------------------ */

const payer = loadKeypair(
  process.env.E2E_WALLET ?? path.join(HOME, ".config/solana/id.json"),
);
const base = new Connection(BASE_RPC, "confirmed");
const vault = VAULTS.find((v) => v.id === VAULT_ID)!;
const feed = new PublicKey(FEEDS[vault.asset]);

const nonce = BigInt(Date.now());
const nonceBn = new anchor.BN(nonce.toString());
const session = Keypair.generate();

const programBase = programAt(base, payer);
const run = PublicKey.findProgramAddressSync(
  [Buffer.from("run"), payer.publicKey.toBuffer(), nonceBn.toArrayLike(Buffer, "le", 8)],
  PROGRAM_ID,
)[0];
const vaultPda = PublicKey.findProgramAddressSync(
  [Buffer.from("vault"), Buffer.from([vault.id])],
  PROGRAM_ID,
)[0];
const housePda = PublicKey.findProgramAddressSync([Buffer.from("house")], PROGRAM_ID)[0];
const progressPda = PublicKey.findProgramAddressSync(
  [Buffer.from("progress"), payer.publicKey.toBuffer()],
  PROGRAM_ID,
)[0];

console.log(`mode      ${LOCKDOWN_MODE ? "lockdown (expect payout 0)" : "extract (expect payout = formula)"}`);
console.log(`vault     ${vault.id} ${vault.name} · ${vault.asset} · ${vault.duration}s · cost ${vault.cost}s · lev ${vault.leverage}× · entry ${vault.entry} SOL`);
console.log(`player    ${payer.publicKey.toBase58()}`);
console.log(`session   ${session.publicKey.toBase58()}`);
console.log(`run       ${run.toBase58()}  nonce ${nonce}\n`);

const houseBefore = await base.getBalance(housePda);

// 1. start_run + delegate_run
const sigStart = await send(
  base,
  programBase.methods.startRun(vault.id, nonceBn).accounts({
    player: payer.publicKey,
    vault: vaultPda,
    run,
    session: session.publicKey,
    house: housePda,
    systemProgram: SystemProgram.programId,
  }),
  [payer],
);
console.log("[base] start_run      ", sigStart);

let delegateBuilder = programBase.methods.delegateRun(nonceBn).accounts({
  payer: payer.publicKey,
  bufferRun: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(run, PROGRAM_ID),
  delegationRecordRun: delegationRecordPdaFromDelegatedAccount(run),
  delegationMetadataRun: delegationMetadataPdaFromDelegatedAccount(run),
  run,
  ownerProgram: PROGRAM_ID,
  delegationProgram: DELEGATION_PROGRAM_ID,
  systemProgram: SystemProgram.programId,
});
// A private vault pins the TEE validator.
if (vault.privateRun) {
  delegateBuilder = delegateBuilder.remainingAccounts([
    { pubkey: TEE_VALIDATOR, isWritable: false, isSigner: false },
  ]);
}
const sigDel = await send(base, delegateBuilder, [payer]);
console.log("[base] delegate_run   ", sigDel);

const st = await waitDelegated(run, true);
const erUrl = (st.fqdn!.startsWith("http") ? st.fqdn! : `https://${st.fqdn}`).replace(/\/+$/, "");
console.log("ER endpoint           ", erUrl);

const er = new Connection(await tokenUrl(erUrl, session), "confirmed");
const programEr = programAt(er, session);
if (vault.privateRun) {
  const permission = PublicKey.findProgramAddressSync(
    [Buffer.from("permission:"), run.toBuffer()],
    PERMISSION_PROGRAM_ID,
  )[0];
  const sigPerm = await send(
    er,
    programEr.methods.initPermission(nonceBn).accounts({
      session: session.publicKey,
      run,
      permission,
      ephemeralVault: EPHEMERAL_VAULT_ID,
      magicProgram: MAGIC_PROGRAM_ID,
      permissionProgram: PERMISSION_PROGRAM_ID,
    }),
    [session],
    true,
  );
  console.log("[ER]   init_permission", sigPerm);
}

// 2. ER: open + close (or let the clock die)
const sigOpen = await send(
  er,
  programEr.methods.openPosition(nonceBn, 1, vault.leverage).accounts({
    session: session.publicKey,
    run,
    feed,
  }),
  [session],
  true,
);
console.log("[ER]   open_position  ", sigOpen);

let runData: any = await (programEr.account as any).run.fetch(run);
console.log(`[ER]   entry ${Number(runData.entryPrice) / 1e9} · deadline ${new Date(Number(runData.deadline) * 1000).toISOString()}`);

if (LOCKDOWN_MODE) {
  const waitMs = Number(runData.deadline) * 1000 - Date.now() + 2500;
  console.log(`[ER]   letting the clock die (${Math.ceil(waitMs / 1000)}s)...`);
  await sleep(Math.max(0, waitMs));
  const sigLock = await send(
    er,
    programEr.methods.lockdown(nonceBn).accounts({
      payer: session.publicKey,
      run,
    }),
    [session],
    true,
  );
  console.log("[ER]   lockdown       ", sigLock);
} else {
  await sleep(8_000);
  const feedInfo = await er.getAccountInfo(feed);
  const price = feedInfo
    ? Number(feedInfo.data.readBigInt64LE(73)) / 10 ** Math.abs(feedInfo.data.readInt32LE(89))
    : 0;
  const sigClose = await send(
    er,
    programEr.methods.closePosition(nonceBn).accounts({
      session: session.publicKey,
      run,
      feed,
    }),
    [session],
    true,
  );
  console.log("[ER]   close_position ", sigClose, price ? `(feed ≈ ${price.toFixed(4)})` : "");

  const sigExtract = await send(
    er,
    programEr.methods.extract(nonceBn).accounts({
      payer: session.publicKey,
      player: payer.publicKey,
      run,
      feed,
    }),
    [session, payer],
    true,
  );
  console.log("[ER]   extract        ", sigExtract);
}

// 2b. ER: commit + undelegate (separate instruction: the ER rejects a state
// write and the magic CPI in the same instruction).
const sigCommit = await send(
  er,
  programEr.methods.commitRun(nonceBn).accounts({
    payer: session.publicKey,
    run,
    magicProgram: MAGIC_PROGRAM_ID,
    magicContext: MAGIC_CONTEXT_ID,
  }),
  [session],
  true,
);
console.log("[ER]   commit_run     ", sigCommit);

// 3. wait until the run is back on base and owned by the program again
await waitDelegated(run, false, 60_000);
let backOnBase = false;
for (let i = 0; i < 30 && !backOnBase; i++) {
  const info = await base.getAccountInfo(run);
  if (info && info.owner.equals(PROGRAM_ID)) backOnBase = true;
  else await sleep(1000);
}
if (!backOnBase) throw new Error("run did not return to the program on base");
const finalRun: any = await (programBase.account as any).run.fetch(run);
const status = Object.keys(finalRun.status)[0];
console.log(`[base] run status: ${status} · equity_at_end ${Number(finalRun.equityAtEnd) / 1e9} · trades ${finalRun.trades}`);

// 4. settle on base
const houseBeforeSettle = await base.getBalance(housePda);
const sigSettle = await send(
  base,
  programBase.methods.settle(nonceBn).accounts({
    cranker: payer.publicKey,
    player: payer.publicKey,
    run,
    house: housePda,
    progress: progressPda,
    systemProgram: SystemProgram.programId,
  }),
  [payer],
);
console.log("[base] settle         ", sigSettle);

// 5. checks
const houseAfter = await base.getBalance(housePda);
const expectedPayout =
  status === "extracted"
    ? payoutLamports(
        BigInt(vault.entryLamports),
        BigInt(finalRun.equityAtEnd.toString()),
        BigInt(1000) * 1_000_000_000n,
        vault.capBps,
      )
    : 0n;
const expectedCleared =
  status === "extracted" &&
  clearsVault(
    BigInt(finalRun.equityAtEnd.toString()),
    1000n * 1_000_000_000n,
    vault.clearBps,
    Number(finalRun.trades),
  );

const houseDelta = houseBeforeSettle - houseAfter;
const progress: any = await (programBase.account as any).playerProgress.fetch(progressPda);
const clearedBit = ((Number(progress.cleared) >> vault.id) & 1) === 1;
console.log(`\nexpected payout : ${sol(expectedPayout)} (cleared=${expectedCleared})`);
console.log(`house paid      : ${sol(houseDelta)} (settle delta)`);
console.log(`run closed      : ${(await base.getAccountInfo(run)) === null}`);
console.log(`progress        : best ${Number(progress.best[vault.id] ?? 0)} · cleared bit ${clearedBit} · runs ${progress.runs}`);
console.log(`house total     : ${sol(houseAfter)} (was ${sol(houseBefore)})`);

const ok =
  BigInt(houseDelta) === expectedPayout &&
  (await base.getAccountInfo(run)) === null &&
  (!expectedCleared || clearedBit) &&
  BigInt(Number(progress.best[vault.id] ?? 0)) >= BigInt(finalRun.equityAtEnd.toString());
console.log(ok ? "\nOK — payout matches the formula ±0 and the run is closed." : "\nMISMATCH — review the numbers above.");
process.exit(ok ? 0 : 1);
