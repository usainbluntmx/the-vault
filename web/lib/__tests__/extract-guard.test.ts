import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { validateExtractTx } from "../server/extract-guard.ts";

const PROGRAM_ID = new PublicKey("99rXRBwxDR3PLFzWT4AoEM2xsoXEAtL75dgPz7ebU1k1");
const player = Keypair.generate().publicKey;
const session = Keypair.generate().publicKey;
const run = Keypair.generate().publicKey;
const feed = Keypair.generate().publicKey;
const nonce = 42n;

const disc = createHash("sha256").update("global:extract").digest().subarray(0, 8);

function extractIx(over: Partial<{ programId: PublicKey; data: Buffer; keys: ReturnType<typeof keys> }> = {}) {
  const data = Buffer.alloc(16);
  disc.copy(data);
  data.writeBigUInt64LE(nonce, 8);
  return new TransactionInstruction({
    programId: over.programId ?? PROGRAM_ID,
    keys: over.keys ?? keys(),
    data: over.data ?? data,
  });
}

function keys() {
  return [
    { pubkey: session, isSigner: true, isWritable: true },
    { pubkey: player, isSigner: true, isWritable: false },
    { pubkey: run, isSigner: false, isWritable: true },
    { pubkey: feed, isSigner: false, isWritable: false },
  ];
}

function txWith(ixs: TransactionInstruction[], feePayer = session) {
  return new Transaction({ feePayer, recentBlockhash: SystemProgram.programId.toBase58() }).add(
    ...ixs,
  );
}

const exp = { programId: PROGRAM_ID, player, nonce, run, session };

test("accepts the exact extract instruction", () => {
  assert.equal(validateExtractTx(txWith([extractIx()]), exp), null);
});

test("rejects another program", () => {
  const ix = extractIx({ programId: SystemProgram.programId });
  assert.equal(validateExtractTx(txWith([ix]), exp), "bad_tx");
});

test("rejects a transfer disguised with the same nonce", () => {
  const ix = new TransactionInstruction({
    programId: SystemProgram.programId,
    keys: [
      { pubkey: session, isSigner: true, isWritable: true },
      { pubkey: Keypair.generate().publicKey, isSigner: false, isWritable: true },
    ],
    data: Buffer.alloc(12),
  });
  assert.equal(validateExtractTx(txWith([ix]), exp), "bad_tx");
});

test("rejects wrong nonce, extra data or extra instructions", () => {
  const wrongNonce = Buffer.alloc(16);
  disc.copy(wrongNonce);
  wrongNonce.writeBigUInt64LE(43n, 8);
  assert.equal(validateExtractTx(txWith([extractIx({ data: wrongNonce })]), exp), "bad_tx");

  const extra = Buffer.concat([Buffer.alloc(16), Buffer.from([0])]);
  assert.equal(validateExtractTx(txWith([extractIx({ data: extra })]), exp), "bad_tx");

  assert.equal(
    validateExtractTx(txWith([extractIx(), extractIx()]), exp),
    "bad_tx",
  );
});

test("rejects a third signer, a swapped player or wrong fee payer", () => {
  const third = Keypair.generate().publicKey;
  const withThird = keys();
  withThird.push({ pubkey: third, isSigner: true, isWritable: false });
  assert.equal(validateExtractTx(txWith([extractIx({ keys: withThird })]), exp), "bad_tx");

  const swapped = keys();
  swapped[1] = { pubkey: Keypair.generate().publicKey, isSigner: true, isWritable: false };
  assert.equal(validateExtractTx(txWith([extractIx({ keys: swapped })]), exp), "bad_tx");

  assert.equal(
    validateExtractTx(txWith([extractIx()], Keypair.generate().publicKey), exp),
    "bad_tx",
  );
});
