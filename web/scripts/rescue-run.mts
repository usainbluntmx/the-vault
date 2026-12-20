/**
 * Rescue a run left behind (abandoned tab, lost session key): read its real
 * state, lockdown only if it is still Open (and the clock already expired),
 * commit if delegated, then settle on base. `settle` is permissionless and
 * always pays `run.player`, so this works for custodial players too.
 *
 * Private runs (The Fog) live in the TEE rollup: the router answers "delegated
 * to unknown ER node" and reading/sending needs a member's token. The faucet
 * key is a member of every private run's permission, so for those pass:
 *
 * Usage: RUN=<run pda> NONCE=<u64> [RESCUE_KEYPAIR=<file>] node scripts/rescue-run.mts
 */
import fs from "node:fs";
import path from "node:path";
import * as anchor from "@anchor-lang/core";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import {
  MAGIC_CONTEXT_ID,
  MAGIC_PROGRAM_ID,
  getAuthToken,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import nacl from "tweetnacl";

const HOME = process.env.HOME!;
const ROUTER = process.env.ROUTER ?? "https://devnet-router.magicblock.app/";
const BASE_RPC = process.env.BASE_RPC ?? "https://rpc.magicblock.app/devnet";
const idl = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "../lib/idl/the_vault.json"), "utf8"),
);
const PROGRAM_ID = new PublicKey(idl.address);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const payer = Keypair.fromSecretKey(
  Uint8Array.from(
    JSON.parse(
      fs.readFileSync(
        process.env.RESCUE_KEYPAIR ?? path.join(HOME, ".config/solana/id.json"),
        "utf8",
      ),
    ),
  ),
);
const TEE_VALIDATOR = "MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo";
const TEE_URL = "https://devnet-tee.magicblock.app";
const run = new PublicKey(process.env.RUN!);
const nonce = new anchor.BN(process.env.NONCE!);
const programAt = (c: Connection) =>
  new anchor.Program(
    idl,
    new anchor.AnchorProvider(c, new anchor.Wallet(payer), {
      commitment: "confirmed",
      preflightCommitment: "confirmed",
    }),
  );

async function send(c: Connection, b: { transaction: () => Promise<Transaction> }, skip = false) {
  const tx = await b.transaction();
  tx.feePayer = payer.publicKey;
  const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.sign(payer);
  const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: skip, preflightCommitment: "confirmed" });
  const conf = await c.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  if (conf.value.err) throw new Error(`tx ${sig} failed: ${JSON.stringify(conf.value.err)}`);
  return sig;
}

const status = async () => {
  const r = await fetch(ROUTER, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getDelegationStatus", params: [run.toBase58()] }),
  });
  const body = (await r.json()) as any;
  if (body.error) {
    // TEE-delegated account: the router does not resolve its fqdn.
    if (String(body.error.message).includes("unknown ER node") && String(body.error.message).includes(TEE_VALIDATOR)) {
      return { isDelegated: true, fqdn: TEE_URL };
    }
    throw new Error(`router: ${body.error.message}`);
  }
  return body.result ?? { isDelegated: false };
};

const st = await status();
console.log("delegation:", st.isDelegated, st.fqdn);

let player: PublicKey | null = null;

if (st.isDelegated) {
  const plain = (st.fqdn.startsWith("http") ? st.fqdn : `https://${st.fqdn}`).replace(/\/+$/, "");
  let url = plain;
  if (/tee/.test(plain)) {
    const { token } = await getAuthToken(plain, payer.publicKey, (m) =>
      Promise.resolve(nacl.sign.detached(m, payer.secretKey)),
    );
    url = `${plain}?token=${token}`;
  }
  const er = new Connection(url, "confirmed");
  const prog = programAt(er);
  const acc: any = await prog.account.run.fetch(run);
  player = acc.player as PublicKey;
  const runState = Object.keys(acc.status)[0];
  const deadline = Number(acc.deadline);
  console.log(
    `run on ER: status=${runState} player=${player.toBase58()} deadline=${new Date(deadline * 1000).toISOString()}`,
  );

  if (runState === "open") {
    if (Date.now() / 1000 < deadline) {
      throw new Error("run is still Open with time left: only the session key can lock it down");
    }
    const sigLock = await send(
      er,
      prog.methods.lockdown(nonce).accounts({ payer: payer.publicKey, run }),
      true,
    );
    console.log("[ER] lockdown", sigLock);
  } else {
    console.log("[ER] run already finished, skipping lockdown");
  }

  const sigCommit = await send(
    er,
    prog.methods.commitRun(nonce).accounts({
      payer: payer.publicKey,
      run,
      magicProgram: MAGIC_PROGRAM_ID,
      magicContext: MAGIC_CONTEXT_ID,
    }),
    true,
  );
  console.log("[ER] commit_run", sigCommit);
  for (let i = 0; i < 40; i++) {
    const s = await status();
    if (!s.isDelegated) break;
    await sleep(1000);
  }
}

const base = new Connection(BASE_RPC, "confirmed");
const programBase = programAt(base);
for (let i = 0; i < 20; i++) {
  const info = await base.getAccountInfo(run);
  if (info && info.owner.equals(PROGRAM_ID)) break;
  await sleep(1000);
}
if (!player) {
  const acc: any = await programBase.account.run.fetch(run);
  player = acc.player as PublicKey;
  console.log(`run on base: status=${Object.keys(acc.status)[0]} player=${player.toBase58()}`);
}

const housePda = PublicKey.findProgramAddressSync([Buffer.from("house")], PROGRAM_ID)[0];
const progressPda = PublicKey.findProgramAddressSync(
  [Buffer.from("progress"), player.toBuffer()],
  PROGRAM_ID,
)[0];
const playerBefore = await base.getBalance(player);
const sig = await send(
  base,
  programBase.methods.settle(nonce).accounts({
    cranker: payer.publicKey,
    player,
    run,
    house: housePda,
    progress: progressPda,
    systemProgram: SystemProgram.programId,
  }),
);
console.log("[base] settle", sig);
console.log("paid to player:", ((await base.getBalance(player)) - playerBefore) / 1e9, "SOL");
