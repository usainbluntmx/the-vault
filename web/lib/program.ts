import * as anchor from "@anchor-lang/core";
import { Connection, PublicKey, Transaction } from "@solana/web3.js";
import idlJson from "./idl/the_vault.json";
import { TEE_ENDPOINT, TEE_VALIDATOR } from "./tee";
export { clearsVault, payoutLamports } from "./settle-math";

/**
 * Wiring primitives for THE VAULT. Nothing here signs or sends by itself: the
 * screens keep their mock mode and swap the price source and the handlers for
 * these functions once the program is deployed.
 */

export const IDL = idlJson as anchor.Idl;
export const PROGRAM_ID = new PublicKey(
  (idlJson as { address?: string }).address ?? "99rXRBwxDR3PLFzWT4AoEM2xsoXEAtL75dgPz7ebU1k1",
);

export const BASE_RPC = process.env.NEXT_PUBLIC_BASE_RPC ?? "https://rpc.magicblock.app/devnet";
export const ROUTER = process.env.NEXT_PUBLIC_ROUTER ?? "https://devnet-router.magicblock.app/";

export const DELEGATION_PROGRAM_ID = new PublicKey(
  "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh",
);

/**
 * The price feeds are delegated (router answers "delegated to unknown ER node:
 * 1111…"), so `getDelegationStatus` does not give an fqdn for them. Read the
 * price from the rollup endpoints directly, like the-pit does.
 */
export const ER_SCAN = [
  "https://devnet-as.magicblock.app",
  "https://devnet-eu.magicblock.app",
  "https://devnet-us.magicblock.app",
  "https://devnet-tee.magicblock.app",
];

/** MagicBlock price feed accounts on devnet (PDA ["price_feed","pyth-lazer",<id>]). */
export const FEEDS: Record<string, { name: string; address: PublicKey }> = {
  SOL: { name: "SOL / USD", address: new PublicKey("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu") },
  BTC: { name: "BTC / USD", address: new PublicKey("71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr") },
  ETH: { name: "ETH / USD", address: new PublicKey("5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG") },
};

export function feedNameOf(feed: PublicKey | string): string {
  const address = typeof feed === "string" ? feed : feed.toBase58();
  for (const key of Object.keys(FEEDS)) {
    if (FEEDS[key].address.toBase58() === address) return FEEDS[key].name;
  }
  return "CUSTOM / USD";
}

/** Fixed-point scale used by the program for prices, notional, equity and pnl. */
export const FIXED = 1_000_000_000;

/* ---------------------------------- PDAs ---------------------------------- */

const SEED_VAULT = Buffer.from("vault");
const SEED_RUN = Buffer.from("run");
const SEED_PROGRESS = Buffer.from("progress");
const SEED_HOUSE = Buffer.from("house");

export function vaultPda(id: number): PublicKey {
  return PublicKey.findProgramAddressSync([SEED_VAULT, Buffer.from([id])], PROGRAM_ID)[0];
}

export function runPda(player: PublicKey, nonce: number | bigint): PublicKey {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(nonce));
  return PublicKey.findProgramAddressSync([SEED_RUN, player.toBuffer(), bytes], PROGRAM_ID)[0];
}

export function progressPda(player: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([SEED_PROGRESS, player.toBuffer()], PROGRAM_ID)[0];
}

export function housePda(): PublicKey {
  return PublicKey.findProgramAddressSync([SEED_HOUSE], PROGRAM_ID)[0];
}

/* ------------------------------ connections ------------------------------- */

const CONNECTIONS = new Map<string, Connection>();

/** One Connection per endpoint: polling must not open a fresh client each tick. */
export function connectionFor(url: string): Connection {
  let c = CONNECTIONS.get(url);
  if (!c) {
    c = new Connection(url, { commitment: "confirmed" });
    CONNECTIONS.set(url, c);
  }
  return c;
}

export function baseConnection(): Connection {
  return connectionFor(BASE_RPC);
}

function readOnlyWallet(pubkey: PublicKey) {
  return {
    publicKey: pubkey,
    signTransaction: async <T,>(tx: T) => tx,
    signAllTransactions: async <T,>(txs: T[]) => txs,
  };
}

export function programAt(connection: Connection, pubkey: PublicKey) {
  const provider = new anchor.AnchorProvider(connection, readOnlyWallet(pubkey) as never, {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  return new anchor.Program(IDL, provider);
}

export type DelegationStatus = {
  isDelegated: boolean;
  fqdn?: string;
  delegationRecord?: { authority: string; owner: string; delegationSlot: number };
};

export async function getDelegationStatus(account: PublicKey): Promise<DelegationStatus> {
  const res = await fetch(ROUTER, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getDelegationStatus",
      params: [account.toBase58()],
    }),
  });
  const body = (await res.json()) as { result?: DelegationStatus; error?: { message: string } };
  if (body.error) {
    // A private run is delegated to the TEE validator, which the router does
    // not resolve into an fqdn ("delegated to unknown ER node: MTEW…"). It is
    // still delegated: the endpoint is the documented TEE rollup.
    if (body.error.message.includes("unknown ER node") && body.error.message.includes(TEE_VALIDATOR.toBase58())) {
      return { isDelegated: true, fqdn: TEE_ENDPOINT };
    }
    throw new Error(body.error.message);
  }
  return body.result ?? { isDelegated: false };
}

export function normaliseFqdn(fqdn: string): string {
  const withScheme = fqdn.startsWith("http") ? fqdn : `https://${fqdn}`;
  return withScheme.replace(/\/+$/, "");
}

/** Connection to the rollup that currently owns the account, or null if it lives on base. */
export async function erConnection(
  account: PublicKey,
): Promise<{ connection: Connection; url: string; status: DelegationStatus } | null> {
  const status = await getDelegationStatus(account);
  if (!status.isDelegated || !status.fqdn) return null;
  const url = normaliseFqdn(status.fqdn);
  return { connection: connectionFor(url), url, status };
}

/** Polls the router until the account is delegated (or back on base). */
export async function waitForDelegation(
  account: PublicKey,
  delegated = true,
  timeoutMs = 45_000,
): Promise<DelegationStatus> {
  return waitFor(
    async () => {
      const status = await getDelegationStatus(account).catch(() => null);
      if (!status) return null;
      return status.isDelegated === delegated ? status : null;
    },
    timeoutMs,
  );
}

/* ------------------------------- transaction ------------------------------ */

export type Signer = {
  publicKey: PublicKey;
  signTransaction: (tx: Transaction) => Promise<Transaction>;
};

export async function sendTx(
  connection: Connection,
  tx: Transaction,
  signer: Signer,
  opts: { skipPreflight?: boolean } = {},
): Promise<string> {
  tx.feePayer = signer.publicKey;
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  const signed = await signer.signTransaction(tx);
  const sig = await connection.sendRawTransaction(signed.serialize(), {
    skipPreflight: opts.skipPreflight ?? false,
    preflightCommitment: "confirmed",
  });
  const conf = await connection.confirmTransaction(
    { signature: sig, blockhash, lastValidBlockHeight },
    "confirmed",
  );
  if (conf.value.err) throw new Error(`tx failed: ${JSON.stringify(conf.value.err)}`);
  return sig;
}

export async function waitFor<T>(
  fn: () => Promise<T | null>,
  timeoutMs = 45_000,
  intervalMs = 1_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value !== null) return value;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error("timeout");
}

/* --------------------------------- pricing -------------------------------- */

/** PriceUpdateV3 offsets: price i64 @73, exponent i32 @89, publish_time i64 @93. */
export const PRICE_OFFSET = 73;
export const EXPONENT_OFFSET = 89;
export const PUBLISH_TIME_OFFSET = 93;
export const MIN_FEED_LEN = 101;

export type FeedPrice = {
  /** Price in 1e9 fixed point, the unit the program compares against. */
  price1e9: bigint;
  /** Price as a display number (USD). */
  price: number;
  exponent: number;
  publishTime: number;
  ageSecs: number;
};

export function decodePrice(
  data: Buffer,
  now = Math.floor(Date.now() / 1000),
): FeedPrice | null {
  if (data.length < MIN_FEED_LEN) return null;
  const raw = data.readBigInt64LE(PRICE_OFFSET);
  const exponent = data.readInt32LE(EXPONENT_OFFSET);
  const publishTime = Number(data.readBigInt64LE(PUBLISH_TIME_OFFSET));
  if (raw <= 0n || publishTime <= 0) return null;

  const mag = Math.abs(exponent);
  const price1e9 = mag <= 9 ? raw * 10n ** BigInt(9 - mag) : raw / 10n ** BigInt(mag - 9);
  return {
    price1e9,
    price: Number(price1e9) / FIXED,
    exponent,
    publishTime,
    ageSecs: now - publishTime,
  };
}

export async function readPrice1e9(
  connection: Connection,
  feed: PublicKey,
): Promise<bigint | null> {
  const info = await connection.getAccountInfo(feed);
  if (!info) return null;
  return decodePrice(Buffer.from(info.data))?.price1e9 ?? null;
}

export async function readPrice(
  connection: Connection,
  feed: PublicKey,
): Promise<number | null> {
  const value = await readPrice1e9(connection, feed);
  return value === null ? null : Number(value) / FIXED;
}

/**
 * Newest price across the devnet rollups + base layer. All endpoints are read
 * in parallel and the freshest `publishTime` wins, so one lagging rollup can't
 * freeze the chart. Prices older than STALE_SECS are dropped unless every
 * source is stale (then the freshest of those is returned).
 */
/** Price from one specific rollup (the one the player's run is delegated to). */
export async function readPriceAt(url: string, feed: PublicKey): Promise<FeedPrice | null> {
  try {
    const info = await connectionFor(url).getAccountInfo(feed);
    if (!info) return null;
    return decodePrice(Buffer.from(info.data));
  } catch {
    return null;
  }
}

export async function readPriceLive(feed: PublicKey = FEEDS.SOL.address): Promise<number | null> {
  const read = async (url: string): Promise<FeedPrice | null> => {
    try {
      const info = await connectionFor(url).getAccountInfo(feed);
      if (!info) return null;
      return decodePrice(Buffer.from(info.data));
    } catch {
      return null;
    }
  };
  const results = await Promise.all([...ER_SCAN, BASE_RPC].map(read));
  const freshest = (onlyFresh: boolean): FeedPrice | null => {
    let best: FeedPrice | null = null;
    for (const r of results) {
      if (!r) continue;
      if (onlyFresh && r.ageSecs > 10) continue;
      if (!best || r.publishTime > best.publishTime) best = r;
    }
    return best;
  };
  const p = freshest(true) ?? freshest(false);
  return p ? p.price : null;
}

/* --------------------------------- accounts ------------------------------- */

const READER = PublicKey.default;
const MOD_HIDDEN_LOOT = 1 << 0;
const MOD_HOLD_DRAIN = 1 << 1;

export type VaultAccount = {
  address: PublicKey;
  authority: PublicKey;
  id: number;
  feed: PublicKey;
  durationSecs: number;
  tradeCostSecs: number;
  holdDrainSecs: number;
  maxLeverage: number;
  modifiers: number;
  hiddenLoot: boolean;
  holdDrain: boolean;
  /** Starting bankroll in credits (already divided by FIXED). */
  startBankroll: number;
  /** Entry fee in lamports. */
  entryFee: number;
  payoutCapBps: number;
  clearBps: number;
};

export type RunStatus = "open" | "extracted" | "locked";

export type RunAccount = {
  address: PublicKey;
  player: PublicKey;
  vault: PublicKey;
  session: PublicKey;
  feed: PublicKey;
  startTs: number;
  deadline: number;
  entryTs: number;
  /** Credits (already divided by FIXED). */
  bankroll: number;
  entryFee: number;
  realized: number;
  notional: number;
  /** USD (already divided by FIXED). */
  entryPrice: number;
  equityAtEnd: number;
  tradeCostSecs: number;
  holdDrainSecs: number;
  maxLeverage: number;
  modifiers: number;
  side: number;
  status: RunStatus;
  trades: number;
  vaultId: number;
  payoutCapBps: number;
  clearBps: number;
};

export type ProgressAccount = {
  address: PublicKey;
  player: PublicKey;
  cleared: number;
  /** Best equity per vault id, in credits (same unit as `equityAtEnd`). */
  best: number[];
  runs: number;
};

const fixedToNumber = (value: unknown): number => Number(value) / FIXED;

function runStatusOf(raw: unknown): RunStatus {
  if (typeof raw === "string") return raw.toLowerCase() as RunStatus;
  const key = Object.keys(raw as Record<string, unknown>)[0] ?? "open";
  return key.toLowerCase() as RunStatus;
}

export async function fetchVault(
  connection: Connection,
  id: number,
): Promise<VaultAccount | null> {
  const program = programAt(connection, READER);
  try {
    const raw: any = await (program.account as any).vaultConfig.fetch(vaultPda(id));
    return {
      address: vaultPda(id),
      authority: raw.authority,
      id: Number(raw.id),
      feed: raw.feed,
      durationSecs: Number(raw.durationSecs),
      tradeCostSecs: Number(raw.tradeCostSecs),
      holdDrainSecs: Number(raw.holdDrainSecs),
      maxLeverage: Number(raw.maxLeverage),
      modifiers: Number(raw.modifiers),
      hiddenLoot: (Number(raw.modifiers) & MOD_HIDDEN_LOOT) !== 0,
      holdDrain: (Number(raw.modifiers) & MOD_HOLD_DRAIN) !== 0,
      startBankroll: fixedToNumber(raw.startBankroll),
      entryFee: Number(raw.entryFee),
      payoutCapBps: Number(raw.payoutCapBps),
      clearBps: Number(raw.clearBps),
    };
  } catch {
    return null;
  }
}

export async function fetchRun(
  connection: Connection,
  player: PublicKey,
  nonce: number | bigint,
): Promise<RunAccount | null> {
  const program = programAt(connection, READER);
  const address = runPda(player, nonce);
  try {
    const raw: any = await (program.account as any).run.fetch(address);
    return {
      address,
      player: raw.player,
      vault: raw.vault,
      session: raw.session,
      feed: raw.feed,
      startTs: Number(raw.startTs),
      deadline: Number(raw.deadline),
      entryTs: Number(raw.entryTs),
      bankroll: fixedToNumber(raw.bankroll),
      entryFee: Number(raw.entryFee),
      realized: fixedToNumber(raw.realized),
      notional: fixedToNumber(raw.notional),
      entryPrice: fixedToNumber(raw.entryPrice),
      equityAtEnd: fixedToNumber(raw.equityAtEnd),
      tradeCostSecs: Number(raw.tradeCostSecs),
      holdDrainSecs: Number(raw.holdDrainSecs),
      maxLeverage: Number(raw.maxLeverage),
      modifiers: Number(raw.modifiers),
      side: Number(raw.side),
      status: runStatusOf(raw.status),
      trades: Number(raw.trades),
      vaultId: Number(raw.vaultId),
      payoutCapBps: Number(raw.payoutCapBps),
      clearBps: Number(raw.clearBps),
    };
  } catch {
    return null;
  }
}

export async function fetchProgress(
  connection: Connection,
  player: PublicKey,
): Promise<ProgressAccount | null> {
  const program = programAt(connection, READER);
  const address = progressPda(player);
  try {
    const raw: any = await (program.account as any).playerProgress.fetch(address);
    return {
      address,
      player: raw.player,
      cleared: Number(raw.cleared),
      best: (raw.best as unknown[]).map((value) => fixedToNumber(value)),
      runs: Number(raw.runs),
    };
  } catch {
    return null;
  }
}

