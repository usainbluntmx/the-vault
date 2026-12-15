// One-shot devnet bootstrap: init_vault x5 + fund the house.
// Usage: node scripts/init-devnet.mts [--rpc URL]
// Reads the same table the UI uses (lib/vaults.ts) so the chain cannot drift.

import fs from "node:fs";
import path from "node:path";
import {
  AnchorProvider,
  BN,
  Program,
  Wallet,
  web3,
} from "@anchor-lang/core";
import { Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { VAULTS, modifiersOf, HOLD_DRAIN_SECS } from "../lib/vaults.ts";

const RPC = process.argv.includes("--rpc")
  ? process.argv[process.argv.indexOf("--rpc") + 1]
  : "https://api.devnet.solana.com";

const HOME = process.env.HOME!;
const IDL = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "../lib/idl/the_vault.json"), "utf8"),
);
const FEEDS: Record<string, string> = {
  SOL: "ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu",
  BTC: "71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr",
  ETH: "5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG",
};
const BANKROLL = new BN(1000).mul(new BN(1_000_000_000)); // 1000 credits * FIXED
const HOUSE_FUNDING = 500_000_000; // 0.5 SOL, ~8 max-payout runs of the boss

const keypair = Keypair.fromSecretKey(
  Uint8Array.from(JSON.parse(fs.readFileSync(path.join(HOME, ".config/solana/id.json"), "utf8"))),
);
const connection = new Connection(RPC, "confirmed");
const provider = new AnchorProvider(connection, new Wallet(keypair), {
  commitment: "confirmed",
  skipPreflight: false,
});
const program = new Program(IDL, provider);
const PROGRAM_ID = new PublicKey(IDL.address);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const vaultPda = (id: number) =>
  PublicKey.findProgramAddressSync([Buffer.from("vault"), Buffer.from([id])], PROGRAM_ID)[0];
const housePda = () =>
  PublicKey.findProgramAddressSync([Buffer.from("house")], PROGRAM_ID)[0];

console.log("wallet", keypair.publicKey.toBase58(), "rpc", RPC);

// 1. Vaults 0..4
for (const v of VAULTS.filter((x) => !x.locked)) {
  const pda = vaultPda(v.id);
  const existing = await connection.getAccountInfo(pda);
  if (existing) {
    console.log(`vault ${v.id} ${v.name}: already exists (${pda.toBase58()})`);
    continue;
  }
  const feed = new PublicKey(FEEDS[v.asset]);
  const params = {
    feed,
    durationSecs: new BN(v.duration),
    tradeCostSecs: new BN(v.cost),
    holdDrainSecs: new BN(v.holdDrain ? HOLD_DRAIN_SECS : 0),
    maxLeverage: v.leverage,
    modifiers: modifiersOf(v),
    startBankroll: BANKROLL,
    entryFee: new BN(v.entryLamports),
    payoutCapBps: v.capBps,
    clearBps: v.clearBps,
  };
  const tx = await program.methods
    .initVault(v.id, params)
    .accounts({
      authority: keypair.publicKey,
      vault: pda,
      systemProgram: SystemProgram.programId,
    } as any)
    .transaction();
  const sig = await web3.sendAndConfirmTransaction(connection, tx, [keypair], {
    commitment: "confirmed",
  });
  console.log(`vault ${v.id} ${v.name}: init_vault ok  ${sig}`);
  await sleep(700);
}

// 2. House funding
const house = housePda();
const before = await connection.getBalance(house);
if (before < HOUSE_FUNDING) {
  const tx = new web3.Transaction().add(
    SystemProgram.transfer({
      fromPubkey: keypair.publicKey,
      toPubkey: house,
      lamports: HOUSE_FUNDING - before,
    }),
  );
  const sig = await web3.sendAndConfirmTransaction(connection, tx, [keypair], {
    commitment: "confirmed",
  });
  console.log(`house ${house.toBase58()}: funded to ${(await connection.getBalance(house)) / 1e9} SOL  ${sig}`);
} else {
  console.log(`house ${house.toBase58()}: already has ${before / 1e9} SOL`);
}

// 3. Read back
for (const v of VAULTS.filter((x) => !x.locked)) {
  const pda = vaultPda(v.id);
  const acc = await program.account.vaultConfig.fetch(pda);
  console.log(
    `readback vault ${v.id}: feed=${acc.feed.toBase58().slice(0, 8)}… duration=${acc.durationSecs} cost=${acc.tradeCostSecs} lev=${acc.maxLeverage} mod=${acc.modifiers} entry=${acc.entryFee} cap=${acc.payoutCapBps} clear=${acc.clearBps}`,
  );
  await sleep(400);
}
console.log("house balance", (await connection.getBalance(house)) / 1e9, "SOL");
console.log("wallet balance", (await connection.getBalance(keypair.publicKey)) / 1e9, "SOL");
