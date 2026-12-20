import nacl from "tweetnacl";
import { PublicKey } from "@solana/web3.js";

/**
 * Non-custodial sign-in helpers (challenge → signature → verify). Pure and
 * server-only; kept in its own module so `walletAuth.test.ts` can exercise it
 * without Next or a database.
 */
export function buildChallenge(wallet: string, nonce: string, issued: string): string {
  return [
    "THE VAULT · SIGN IN",
    `wallet: ${wallet}`,
    `nonce: ${nonce}`,
    `issued: ${issued}`,
  ].join("\n");
}

/** Canonical base58 of a wallet address, or null when it is not a valid key. */
export function parseWallet(raw: string): string | null {
  try {
    return new PublicKey(raw.trim()).toBase58();
  } catch {
    return null;
  }
}

/**
 * True only for a 64-byte ed25519 detached signature (base64) over `message`
 * made by `wallet`. Rejects malformed keys, signatures and tampered text.
 */
export function verifyWalletSignature(
  message: string,
  signatureB64: string,
  wallet: string,
): boolean {
  if (!message || !signatureB64 || signatureB64.length > 200) return false;
  let pubkey: PublicKey;
  try {
    pubkey = new PublicKey(wallet);
  } catch {
    return false;
  }
  let sig: Buffer;
  try {
    sig = Buffer.from(signatureB64, "base64");
  } catch {
    return false;
  }
  if (sig.length !== 64) return false;
  try {
    return nacl.sign.detached.verify(Buffer.from(message, "utf8"), sig, pubkey.toBuffer());
  } catch {
    return false;
  }
}
