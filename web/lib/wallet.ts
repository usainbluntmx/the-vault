import type { PublicKey, Transaction } from "@solana/web3.js";

/**
 * Minimal injected-wallet bridge (Phantom / Solflare). The user's key never
 * leaves the extension: we only ask it to sign a login message or a run tx.
 */
export type InjectedWallet = {
  publicKey?: PublicKey | null;
  isPhantom?: boolean;
  isSolflare?: boolean;
  connect: (opts?: { onlyIfTrusted?: boolean }) => Promise<{ publicKey: PublicKey }>;
  disconnect?: () => Promise<void>;
  signMessage?: (message: Uint8Array, display?: "utf8" | "hex") => Promise<{ signature: Uint8Array }>;
  signTransaction?: (tx: Transaction) => Promise<Transaction>;
};

export function getWallet(): InjectedWallet | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    phantom?: { solana?: InjectedWallet };
    solflare?: InjectedWallet;
    solana?: InjectedWallet;
  };
  return w.phantom?.solana ?? w.solflare ?? w.solana ?? null;
}

export function walletLabel(): string {
  const w = getWallet();
  if (!w) return "WALLET";
  if (w.isPhantom) return "PHANTOM";
  if (w.isSolflare) return "SOLFLARE";
  return "WALLET";
}

/** True when a wallet is installed and can sign both messages and txs. */
export function hasWallet(): boolean {
  const w = getWallet();
  return Boolean(w && typeof w.signMessage === "function" && typeof w.signTransaction === "function");
}
