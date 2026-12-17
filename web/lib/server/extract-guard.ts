import { createHash } from "node:crypto";
import type { PublicKey, Transaction } from "@solana/web3.js";

/** Anchor discriminator for `extract` (sha256("global:extract")[0..8]). */
export const EXTRACT_DISC = createHash("sha256").update("global:extract").digest().subarray(0, 8);

export type ExtractTxExpectation = {
  programId: PublicKey;
  player: PublicKey;
  nonce: bigint;
  run: PublicKey;
  /** Session key registered in the run account; also pays the fee. */
  session: PublicKey;
};

/**
 * The custodial key only signs a client-built `extract` instruction — never an
 * arbitrary transaction. Returns null when the tx is exactly that instruction
 * and an error code otherwise. Checked before partialSign:
 *   - fee payer and signer #1 == the run's session; single instruction, our program;
 *   - data == discriminator + this nonce, nothing else;
 *   - accounts == [payer=session, player=custodial wallet, run=PDA, feed];
 *   - only those two signers, no extras.
 */
export function validateExtractTx(
  tx: Transaction,
  exp: ExtractTxExpectation,
): "bad_tx" | null {
  if (!tx.feePayer?.equals(exp.session)) return "bad_tx";
  if (tx.instructions.length !== 1) return "bad_tx";
  const ix = tx.instructions[0];
  if (!ix.programId.equals(exp.programId)) return "bad_tx";
  const data = Buffer.from(ix.data);
  if (data.length !== 16 || !data.subarray(0, 8).equals(EXTRACT_DISC)) return "bad_tx";
  if (data.readBigUInt64LE(8) !== exp.nonce) return "bad_tx";
  if (ix.keys.length !== 4) return "bad_tx";
  const [payerKey, playerKey, runKey, feedKey] = ix.keys;
  if (!payerKey.isSigner || !payerKey.pubkey.equals(exp.session)) return "bad_tx";
  if (!playerKey.isSigner || !playerKey.pubkey.equals(exp.player)) return "bad_tx";
  if (runKey.isSigner || !runKey.pubkey.equals(exp.run)) return "bad_tx";
  if (!feedKey || feedKey.isSigner) return "bad_tx";
  if (ix.keys.filter((k) => k.isSigner).length !== 2) return "bad_tx";
  return null;
}
