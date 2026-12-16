// Authority-only retune: pushes the numbers from lib/vaults.ts onto the vault
// accounts that are already live on devnet (duration, costs, caps, leverage,
// modifiers, entry fee). Only affects new runs; live runs keep their numbers.
// Usage: node scripts/retune-vaults.mts [--rpc URL]

import fs from "node:fs";
import path from "node:path";
import { AnchorProvider, BN, Program, Wallet, web3 } from "@anchor-lang/core";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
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
const BANKROLL = new BN(1000).mul(new BN(1_000_000_000));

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

console.log("authority", keypair.publicKey.toBase58(), "rpc", RPC);

for (const v of VAULTS.filter((x) => !x.locked)) {
  const pda = vaultPda(v.id);
  const params = {
    feed: new PublicKey(FEEDS[v.asset]),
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
    .updateVault(params)
    .accounts({ authority: keypair.publicKey, vault: pda } as any)
    .transaction();
  const sig = await web3.sendAndConfirmTransaction(connection, tx, [keypair], {
    commitment: "confirmed",
  });
  console.log(`vault ${v.id} ${v.name}: duration=${v.duration}s cost=${v.cost}s  ${sig}`);
  await sleep(600);
}

for (const v of VAULTS.filter((x) => !x.locked)) {
  const acc = await program.account.vaultConfig.fetch(vaultPda(v.id));
  console.log(
    `readback vault ${v.id}: duration=${acc.durationSecs} cost=${acc.tradeCostSecs} drain=${acc.holdDrainSecs} lev=${acc.maxLeverage} mod=${acc.modifiers} cap=${acc.payoutCapBps} clear=${acc.clearBps}`,
  );
  await sleep(400);
}
