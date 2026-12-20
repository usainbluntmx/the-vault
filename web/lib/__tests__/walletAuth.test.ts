/**
 * Non-custodial sign-in cryptography: challenge text + ed25519 verification.
 */
import test from "node:test";
import assert from "node:assert/strict";
import nacl from "tweetnacl";
import { Keypair } from "@solana/web3.js";
import { buildChallenge, parseWallet, verifyWalletSignature } from "../server/walletAuth.ts";

const kp = Keypair.generate();
const wallet = kp.publicKey.toBase58();
const message = buildChallenge(wallet, "abc123", "2026-12-20T00:00:00.000Z");
const sign = (text: string, key = kp.secretKey) =>
  Buffer.from(nacl.sign.detached(Buffer.from(text, "utf8"), key)).toString("base64");

test("buildChallenge binds wallet, nonce and issue time", () => {
  assert.equal(
    message,
    `THE VAULT · SIGN IN\nwallet: ${wallet}\nnonce: abc123\nissued: 2026-12-20T00:00:00.000Z`,
  );
  assert.notEqual(message, buildChallenge(wallet, "other-nonce", "2026-12-20T00:00:00.000Z"));
  assert.notEqual(message, buildChallenge(Keypair.generate().publicKey.toBase58(), "abc123", "2026-12-20T00:00:00.000Z"));
});

test("parseWallet canonicalises and rejects garbage", () => {
  assert.equal(parseWallet(wallet), wallet);
  assert.equal(parseWallet("  " + wallet + " "), wallet);
  assert.equal(parseWallet("not-a-pubkey"), null);
  assert.equal(parseWallet(""), null);
});

test("verifyWalletSignature accepts the wallet's own signature", () => {
  assert.equal(verifyWalletSignature(message, sign(message), wallet), true);
});

test("verifyWalletSignature rejects tampered messages, wrong wallets and malformed input", () => {
  const sig = sign(message);
  assert.equal(verifyWalletSignature(message + "!", sig, wallet), false, "tampered message");
  const other = Keypair.generate();
  assert.equal(verifyWalletSignature(message, sign(message, other.secretKey), wallet), false, "signed by another key");
  assert.equal(verifyWalletSignature(message, sign(message), other.publicKey.toBase58()), false, "wrong wallet");
  assert.equal(verifyWalletSignature("", sig, wallet), false, "empty message");
  assert.equal(verifyWalletSignature(message, "", wallet), false, "empty signature");
  assert.equal(verifyWalletSignature(message, "AAAA", wallet), false, "short signature");
  assert.equal(verifyWalletSignature(message, "x".repeat(300), wallet), false, "oversized signature");
  assert.equal(verifyWalletSignature(message, sig, "not-a-wallet"), false, "invalid wallet");
  assert.equal(verifyWalletSignature(message, "%%%%", wallet), false, "non-base64 garbage");
});
