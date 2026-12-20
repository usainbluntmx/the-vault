/**
 * Injected wallet bridge (Phantom / Solflare) with a fake `window`.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { getWallet, hasWallet, walletLabel } from "../wallet.ts";

const g = globalThis as unknown as { window?: unknown };

function fakeWindow(w: unknown) {
  g.window = w;
}

test.afterEach(() => {
  delete g.window;
});

test("getWallet: no window (SSR) → null, hasWallet false", () => {
  delete g.window;
  assert.equal(getWallet(), null);
  assert.equal(hasWallet(), false);
  assert.equal(walletLabel(), "WALLET");
});

test("getWallet: prefers Phantom, then Solflare, then window.solana", () => {
  const phantom = { isPhantom: true };
  const solflare = { isSolflare: true };
  const generic = { isGeneric: true };
  fakeWindow({ phantom: { solana: phantom }, solflare, solana: generic });
  assert.equal(getWallet(), phantom);
  assert.equal(walletLabel(), "PHANTOM");

  fakeWindow({ solflare, solana: generic });
  assert.equal(getWallet(), solflare);
  assert.equal(walletLabel(), "SOLFLARE");

  fakeWindow({ solana: generic });
  assert.equal(getWallet(), generic);
  assert.equal(walletLabel(), "WALLET");
});

test("hasWallet requires both signMessage and signTransaction", () => {
  fakeWindow({ solana: { isPhantom: true, connect: async () => ({}) } });
  assert.equal(hasWallet(), false, "connect-only wallet cannot sign in");

  fakeWindow({ solana: { isPhantom: true, signMessage: async () => ({}), signTransaction: async (t: unknown) => t } });
  assert.equal(hasWallet(), true);
});
