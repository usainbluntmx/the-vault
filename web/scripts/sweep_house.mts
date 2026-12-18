// ADMIN. Sweep the house's net losses to the faucet (losses accumulate in the
// house PDA; the faucet is the bank that funds users and absorbs the net).
// The house is left above the worst-case payout reserve of every vault plus a
// working buffer so a run started right after the sweep can still be paid.
// Usage: node scripts/sweep_house.mts [--keep 0.5] [--to <faucet pubkey>] [--rpc URL]

import fs from "node:fs";
import path from "node:path";
import { AnchorProvider, BN, Program, Wallet, web3 } from "@anchor-lang/core";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import { VAULTS } from "../lib/vaults.ts";

const arg = (name: string, fallback: string) =>
  process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback;
const RPC = arg("--rpc", "https://api.devnet.solana.com");
const KEEP_SOL = Number(arg("--keep", "0.5"));
const HOME = process.env.HOME!;

const IDL = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "../lib/idl/the_vault.json"), "utf8"),
);
const PROGRAM_ID = new PublicKey(IDL.address);
const housePda = () => PublicKey.findProgramAddressSync([Buffer.from("house")], PROGRAM_ID)[0];
const vaultPda = (id: number) =>
  PublicKey.findProgramAddressSync([Buffer.from("vault"), Buffer.from([id])], PROGRAM_ID)[0];

function authority(): Keypair {
  return Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(path.join(HOME, ".config/solana/id.json"), "utf8"))),
  );
}

/** Faucet pubkey from the env file (only the public half is used). */
function faucetPubkey(): PublicKey {
  const file = path.join(HOME, ".config/solana/the-vault-env.txt");
  const line = fs
    .readFileSync(file, "utf8")
    .split("\n")
    .find((l) => l.startsWith("FAUCET_SECRET_KEY="));
  if (!line) throw new Error("FAUCET_SECRET_KEY not found in env file; pass --to");
  const secret = Uint8Array.from(Buffer.from(line.slice("FAUCET_SECRET_KEY=".length).trim(), "base64"));
  return Keypair.fromSecretKey(secret).publicKey;
}

const RENT = 890_880;
/** Worst-case lamports the house needs for one run of `v` (cap + bonus + rent). */
function reserveOf(v: (typeof VAULTS)[number]): number {
  return Math.floor((v.entryLamports * v.capBps) / 10_000) + v.entryLamports * 2 + RENT;
}

const wallet = authority();
const connection = new Connection(RPC, "confirmed");
const program = new Program(IDL, new AnchorProvider(connection, new Wallet(wallet), { commitment: "confirmed" }));

const house = housePda();
const faucet = arg("--to", "") ? new PublicKey(arg("--to", "")) : faucetPubkey();
const floor = Math.max(...VAULTS.filter((v) => !v.locked).map(reserveOf));
const keep = Math.max(floor, Math.floor(KEEP_SOL * LAMPORTS_PER_SOL));
const before = await connection.getBalance(house);
const amount = before - keep;

console.log(`authority ${wallet.publicKey.toBase58()}`);
console.log(`house     ${house.toBase58()}  ${(before / LAMPORTS_PER_SOL).toFixed(6)} SOL`);
console.log(`faucet    ${faucet.toBase58()}  ${(await connection.getBalance(faucet)) / LAMPORTS_PER_SOL} SOL`);
console.log(`floor ${(floor / LAMPORTS_PER_SOL).toFixed(3)} SOL · keeping ${(keep / LAMPORTS_PER_SOL).toFixed(3)} SOL`);

if (amount <= 0) {
  console.log("nothing to sweep");
  process.exit(0);
}

// Any vault works as the reserve reference; The Auditor is the most expensive.
const ref = VAULTS.find((v) => v.id === 4)!;
const tx = await program.methods
  .sweepHouse(new BN(amount))
  .accounts({
    authority: wallet.publicKey,
    vault: vaultPda(ref.id),
    house,
    faucet,
    systemProgram: SystemProgram.programId,
  } as any)
  .transaction();
const sig = await web3.sendAndConfirmTransaction(connection, tx, [wallet], { commitment: "confirmed" });
console.log(`swept ${(amount / LAMPORTS_PER_SOL).toFixed(6)} SOL  ${sig}`);
console.log(`house after  ${(await connection.getBalance(house)) / LAMPORTS_PER_SOL} SOL`);
console.log(`faucet after ${(await connection.getBalance(faucet)) / LAMPORTS_PER_SOL} SOL`);
