import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scrypt as scryptCb,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCb) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: { N: number; r: number; p: number },
) => Promise<Buffer>;

const SCRYPT = { N: 16384, r: 8, p: 1 };
const KEY_LEN = 32;

// Async scrypt: hashing on the libuv pool instead of blocking the event loop
// (a burst of logins must not freeze in-flight runs).
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const dk = await scrypt(password, salt, KEY_LEN, SCRYPT);
  return `s1$${salt.toString("hex")}$${dk.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "s1" || !saltHex || !hashHex) return false;
  const dk = await scrypt(password, Buffer.from(saltHex, "hex"), KEY_LEN, SCRYPT);
  const expected = Buffer.from(hashHex, "hex");
  return dk.length === expected.length && timingSafeEqual(dk, expected);
}

let cachedKey: Buffer | null = null;

/** 32-byte key from the server master secret (VAULT_MASTER_KEY, base64). */
function masterKey(): Buffer {
  if (cachedKey) return cachedKey;
  const raw = process.env.VAULT_MASTER_KEY?.trim();
  if (!raw) throw new Error("VAULT_MASTER_KEY is not set");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error(`VAULT_MASTER_KEY must be 32 bytes in base64 (got ${key.length} bytes)`);
  }
  cachedKey = key;
  return key;
}

/**
 * Legacy derivation: sha256 of the raw env string. Wallets created before the
 * base64 check were encrypted with this key, so decrypt falls back to it.
 * Never used for new encryptions.
 */
function legacyKey(): Buffer {
  const raw = process.env.VAULT_MASTER_KEY?.trim();
  if (!raw) throw new Error("VAULT_MASTER_KEY is not set");
  return createHash("sha256").update(raw).digest();
}

/** AES-256-GCM. Format: base64(iv[12] | tag[16] | ciphertext). */
export function encryptSecret(secret: Uint8Array): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey(), iv);
  const ct = Buffer.concat([cipher.update(Buffer.from(secret)), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ct]).toString("base64");
}

function decryptWith(enc: string, key: Buffer): Uint8Array {
  const raw = Buffer.from(enc, "base64");
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ct = raw.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return new Uint8Array(Buffer.concat([decipher.update(ct), decipher.final()]));
}

export function decryptSecret(enc: string): Uint8Array {
  try {
    return decryptWith(enc, masterKey());
  } catch (e) {
    // Accounts created before the base64 key check used sha256(raw). Retry
    // with that key; if it also fails, surface the original error.
    try {
      return decryptWith(enc, legacyKey());
    } catch {
      throw e;
    }
  }
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
