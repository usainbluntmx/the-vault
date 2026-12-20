import { PublicKey } from "@solana/web3.js";
import { getAuthToken } from "@magicblock-labs/ephemeral-rollups-sdk";
import nacl from "tweetnacl";

/**
 * Private Ephemeral Rollup (PER) wiring shared by browser and server.
 *
 * A private run lives inside MagicBlock's TEE rollup. Reading or writing it
 * requires an auth token bound to a wallet that is a member of the run's
 * `EphemeralPermission`. Tokens are credentials: they are cached in memory only
 * and never written to storage, logs or a RunView.
 */
export const TEE_ENDPOINT = process.env.NEXT_PUBLIC_TEE_RPC ?? "https://devnet-tee.magicblock.app";

/** MagicBlock TEE validator (same identity on devnet and mainnet). */
export const TEE_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
export const PERMISSION_PROGRAM_ID = new PublicKey("ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1");
export const EPHEMERAL_VAULT_ID = new PublicKey("MagicVau1t999999999999999999999999999999999");

const PERMISSION_SEED = Buffer.from("permission:");

/** EphemeralPermission PDA of a run: ["permission:", run] under the permission program. */
export function permissionPda(run: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([PERMISSION_SEED, run.toBuffer()], PERMISSION_PROGRAM_ID)[0];
}

/**
 * True when an ER endpoint is the TEE (private) rollup rather than a public
 * one: the configured TEE endpoint (`NEXT_PUBLIC_TEE_RPC`), a `*-tee*.magicblock.app`
 * host or the local QFS emulator.
 */
export function isTeeEndpoint(url: string, teeEndpoint: string = TEE_ENDPOINT): boolean {
  const clean = url.replace(/\/+$/, "");
  if (clean === teeEndpoint.replace(/\/+$/, "")) return true;
  return /(^|\.|\/\/)[a-z0-9-]*tee[a-z0-9-]*\.magicblock\.app/i.test(clean) || clean.includes("localhost:6699");
}

/** Attach an auth token to an endpoint URL (tokens are credentials: never log the result). */
export function withToken(endpoint: string, token: string): string {
  return `${endpoint.replace(/\/+$/, "")}?token=${encodeURIComponent(token)}`;
}

type Cached = { token: string; exp: number };
const TOKENS = new Map<string, Cached>();

/** Same signing helper everywhere: ed25519 detached signature over the TEE challenge. */
export function secretKeySigner(secretKey: Uint8Array): (message: Uint8Array) => Promise<Uint8Array> {
  return async (message) => nacl.sign.detached(message, secretKey);
}

/**
 * Auth token for `pubkey` against the TEE endpoint. Cached per endpoint+wallet
 * until shortly before it expires.
 */
export async function authToken(
  endpoint: string,
  pubkey: PublicKey,
  signMessage: (message: Uint8Array) => Promise<Uint8Array>,
): Promise<{ token: string; exp: number }> {
  const base = endpoint.replace(/\/+$/, "");
  const key = `${base}|${pubkey.toBase58()}`;
  const hit = TOKENS.get(key);
  if (hit && hit.exp - 60_000 > Date.now()) return hit;
  const got = await getAuthToken(base, pubkey, signMessage);
  // SDK returns ms; guard against a seconds value just in case.
  const exp = got.expiresAt > 1e12 ? got.expiresAt : got.expiresAt * 1000;
  const entry = { token: got.token, exp };
  TOKENS.set(key, entry);
  return entry;
}

/**
 * Endpoint URL ready to use: the TEE needs `?token=`; public rollups are left
 * untouched. `secretKey` is the signer that authenticates (session key in the
 * browser, player/faucet key on the server).
 */
export async function erEndpoint(
  endpoint: string,
  pubkey: PublicKey,
  signMessage: (message: Uint8Array) => Promise<Uint8Array>,
): Promise<string> {
  const base = endpoint.replace(/\/+$/, "");
  if (!isTeeEndpoint(base)) return base;
  const { token } = await authToken(base, pubkey, signMessage);
  return withToken(base, token);
}
