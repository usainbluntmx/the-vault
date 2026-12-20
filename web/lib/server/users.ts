import {
  db,
  ensureSchema,
  type UserRow,
} from "./db";
import { encryptSecret, hashPassword, sha256Hex, verifyPassword } from "./crypto";
import { Keypair, PublicKey } from "@solana/web3.js";
import { randomBytes, timingSafeEqual } from "node:crypto";

const SESSION_DAYS = 30;

export type NewUser = { user: UserRow; keypair: Keypair; recoveryCode: string };

/** Human-typed, no 0/O/1/I/L: 12 chars = ~59 bits, grouped 4-4-4. */
const RECOVERY_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function generateRecoveryCode(): string {
  let out = "";
  while (out.length < 12) {
    const b = randomBytes(1)[0];
    if (b >= 248) continue; // 31 × 8: reject to keep the draw uniform
    out += RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length];
  }
  return `${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8, 12)}`;
}

export function normalizeRecoveryCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function recoveryHash(code: string): string {
  return sha256Hex(normalizeRecoveryCode(code));
}

export async function createUser(emailRaw: string, password: string): Promise<NewUser> {
  await ensureSchema();
  const email = emailRaw.trim().toLowerCase();
  const keypair = Keypair.generate();
  const passwordHash = await hashPassword(password);
  const enc = encryptSecret(keypair.secretKey);
  const recoveryCode = generateRecoveryCode();
  const sql = db();
  const rows = await sql<UserRow[]>`
    insert into vault_users (email, password_hash, recovery_hash, wallet, secret_enc)
    values (${email}, ${passwordHash}, ${recoveryHash(recoveryCode)}, ${keypair.publicKey.toBase58()}, ${enc})
    returning id, email, password_hash, wallet, secret_enc, custodial, faucet_sig, faucet_at, upfront_lamports, banked, spent, runs, created_at
  `;
  return { user: rows[0], keypair, recoveryCode };
}

/**
 * Find or create the account for an external wallet (Phantom/Solflare). No
 * email, no password, no server-held key: the user signs every transaction.
 */
export async function walletUser(walletRaw: string): Promise<UserRow> {
  await ensureSchema();
  const wallet = new PublicKey(walletRaw).toBase58();
  const sql = db();
  await sql`
    insert into vault_users (email, password_hash, wallet, secret_enc, custodial)
    values (null, null, ${wallet}, null, false)
    on conflict (wallet) do nothing
  `;
  const rows = await sql<UserRow[]>`
    select id, email, password_hash, wallet, secret_enc, custodial, faucet_sig, faucet_at,
           upfront_lamports, banked, spent, runs, created_at
    from vault_users where wallet = ${wallet} limit 1
  `;
  return rows[0];
}

/**
 * Reset with the recovery code shown at signup. On success the code is
 * rotated (a used code never works twice), every session is revoked, and the
 * new code is returned once.
 */
export async function resetWithRecovery(
  emailRaw: string,
  codeRaw: string,
  newPassword: string,
): Promise<{ user: UserRow; recoveryCode: string } | null> {
  await ensureSchema();
  const email = emailRaw.trim().toLowerCase();
  const normalized = normalizeRecoveryCode(codeRaw);
  if (normalized.length !== 12) return null;
  const sql = db();
  const rows = await sql<UserRow[]>`
    select id, email, password_hash, recovery_hash, wallet, secret_enc, custodial, faucet_sig, faucet_at,
           upfront_lamports, banked, spent, runs, created_at
    from vault_users where email = ${email} limit 1
  `;
  const user = rows[0];
  const stored = user?.recovery_hash ?? null;
  if (!user || !stored) return null;
  const given = Buffer.from(recoveryHash(normalized), "hex");
  const expected = Buffer.from(stored, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  const passwordHash = await hashPassword(newPassword);
  const nextCode = generateRecoveryCode();
  await sql`
    update vault_users
    set password_hash = ${passwordHash}, recovery_hash = ${recoveryHash(nextCode)}
    where id = ${user.id}
  `;
  await sql`delete from vault_sessions where user_id = ${user.id}`;
  return { user, recoveryCode: nextCode };
}

/** Fresh recovery code for a signed-in account (invalidates the old one). */
export async function rotateRecovery(userId: number): Promise<string> {
  await ensureSchema();
  const code = generateRecoveryCode();
  const sql = db();
  await sql`update vault_users set recovery_hash = ${recoveryHash(code)} where id = ${userId}`;
  return code;
}

export async function login(emailRaw: string, password: string): Promise<UserRow | null> {
  await ensureSchema();
  const email = emailRaw.trim().toLowerCase();
  const sql = db();
  const rows = await sql<UserRow[]>`
    select id, email, password_hash, wallet, secret_enc, custodial, faucet_sig, faucet_at, upfront_lamports, banked, spent, runs, created_at
    from vault_users where email = ${email} limit 1
  `;
  const user = rows[0];
  if (!user || !user.password_hash || !(await verifyPassword(password, user.password_hash))) return null;
  return user;
}

/**
 * Atomically reserve a faucet claim. Without `reclaimBefore` it only fires for
 * an account that never received the faucet; with it, it also allows a refill
 * when the last funding is older than that cutoff. `faucet_pending` keeps
 * parallel requests from draining the faucet twice.
 */
export async function claimFaucet(userId: number, reclaimBefore: Date | null = null): Promise<boolean> {
  const sql = db();
  const rows = reclaimBefore
    ? await sql<{ id: number }[]>`
        update vault_users set faucet_pending = true
        where id = ${userId} and faucet_pending = false
          and faucet_sig is not null and faucet_sig <> 'pending'
          and (faucet_at is null or faucet_at <= ${reclaimBefore})
        returning id
      `
    : await sql<{ id: number }[]>`
        update vault_users set faucet_pending = true
        where id = ${userId} and faucet_pending = false and faucet_sig is null
        returning id
      `;
  return rows.length > 0;
}

export async function releaseFaucet(userId: number): Promise<void> {
  const sql = db();
  await sql`update vault_users set faucet_pending = false where id = ${userId} and faucet_pending = true`;
}

export async function recordFaucet(userId: number, sig: string, lamports: number): Promise<void> {
  const sql = db();
  await sql`
    update vault_users
    set faucet_sig = ${sig}, faucet_at = now(), faucet_pending = false,
        upfront_lamports = upfront_lamports + ${lamports}
    where id = ${userId}
  `;
}

/**
 * Flip the run's "entry booked as spent" flag. True only for the caller that
 * actually books it, so a run whose start confirmation timed out is counted
 * once by the sweep instead of never (or twice).
 */
export async function claimRunSpent(userId: number, nonce: string): Promise<boolean> {
  await ensureSchema();
  const sql = db();
  const rows = await sql<{ id: number }[]>`
    update vault_runs set spent = true
    where user_id = ${userId} and nonce = ${nonce} and spent = false
    returning id
  `;
  return rows.length > 0;
}

/** Remember a started run so a server sweep can close it if the tab is lost. */
export async function recordRunStart(userId: number, nonce: string): Promise<void> {
  await ensureSchema();
  const sql = db();
  await sql`
    insert into vault_runs (user_id, nonce) values (${userId}, ${nonce})
    on conflict (user_id, nonce) do nothing
  `;
}

export async function pendingRuns(userId: number, minAgeMs: number): Promise<string[]> {
  await ensureSchema();
  const sql = db();
  const rows = await sql<{ nonce: string }[]>`
    select nonce from vault_runs
    where user_id = ${userId} and settled = false
      and created_at < now() - (${Math.floor(minAgeMs / 1000)} * interval '1 second')
    order by created_at asc
    limit 10
  `;
  return rows.map((r) => String(r.nonce));
}

export async function markRunSettled(userId: number, nonce: string): Promise<boolean> {
  await ensureSchema();
  const sql = db();
  const rows = await sql<{ id: number }[]>`
    update vault_runs set settled = true
    where user_id = ${userId} and nonce = ${nonce} and settled = false
    returning id
  `;
  return rows.length > 0;
}

/** Running totals shown on the map: gross SOL paid out and entries spent. */
/** `runsDelta` is 1 only when the run actually settled (not when it started). */
export async function addRunStats(
  userId: number,
  bankedLamports: number,
  spentLamports: number,
  runsDelta: 0 | 1 = 0,
): Promise<void> {
  const sql = db();
  await sql`update vault_users set banked = banked + ${bankedLamports}, spent = spent + ${spentLamports}, runs = runs + ${runsDelta} where id = ${userId}`;
}

/** One settled run: feeds the daily leaderboard (best multiplier of the day). */
export async function recordRunResult(
  userId: number,
  vaultId: number,
  equity: number,
  paid: number,
  entryFee: number,
  cleared: boolean,
  nonce?: string,
  bonus = 0,
  sig?: string,
): Promise<void> {
  await ensureSchema();
  const sql = db();
  await sql`
    insert into vault_results (user_id, vault_id, equity, paid, entry_fee, cleared, nonce, bonus, sig)
    values (${userId}, ${vaultId}, ${equity}, ${paid}, ${entryFee}, ${cleared}, ${nonce ?? null}, ${bonus}, ${sig ?? null})
  `;
}

/** Stored result of a run already settled (e.g. by the sweep) — lets the client show it. */
export async function savedRunResult(
  userId: number,
  nonce: string,
): Promise<{
  vault_id: number;
  equity: number;
  paid: number;
  entry_fee: number;
  cleared: boolean;
  bonus: number;
  sig: string | null;
} | null> {
  const sql = db();
  const rows = await sql<{
    vault_id: number;
    equity: string;
    paid: string;
    entry_fee: string;
    cleared: boolean;
    bonus: string;
    sig: string | null;
  }[]>`
    select vault_id, equity, paid, entry_fee, cleared, bonus, sig from vault_results
    where user_id = ${userId} and nonce = ${nonce}
    order by id desc limit 1
  `;
  const r = rows[0];
  if (!r) return null;
  return {
    vault_id: Number(r.vault_id),
    equity: Number(r.equity),
    paid: Number(r.paid),
    entry_fee: Number(r.entry_fee),
    cleared: Boolean(r.cleared),
    bonus: Number(r.bonus ?? 0),
    sig: r.sig ?? null,
  };
}

export type DailyRow = {
  id: number;
  wallet: string;
  best: number;
  runs: number;
};

/** Today's (UTC) best run per player on the daily vault. */
export async function dailyBoard(
  vaultId: number,
  fromSec: number,
  toSec: number,
): Promise<DailyRow[]> {
  await ensureSchema();
  const sql = db();
  const rows = await sql<DailyRow[]>`
    select r.user_id as id, u.wallet, max(r.equity) as best, count(*)::int as runs
    from vault_results r
    join vault_users u on u.id = r.user_id
    where r.vault_id = ${vaultId}
      and r.equity > 0
      and r.created_at >= to_timestamp(${fromSec})
      and r.created_at < to_timestamp(${toSec})
    group by r.user_id, u.wallet, u.created_at
    order by best desc, runs desc, u.created_at asc
    limit 200
  `;
  return rows.map((r) => ({
    id: Number(r.id),
    wallet: r.wallet,
    best: Number(r.best ?? 0),
    runs: Number(r.runs ?? 0),
  }));
}

export type BoardRow = {
  id: number;
  wallet: string;
  banked: number;
  spent: number;
  runs: number;
};

/** Every account ordered by net result, for the leaderboard (limited in memory). */
export async function boardRows(): Promise<BoardRow[]> {
  await ensureSchema();
  const sql = db();
  const rows = await sql<BoardRow[]>`
    select id, wallet, banked, spent, runs from vault_users
    where runs > 0 or banked > 0 or spent > 0
    order by (banked - spent) desc, banked desc, created_at asc
    limit 200
  `;
  return rows.map((r) => ({
    id: Number(r.id),
    wallet: r.wallet,
    banked: Number(r.banked ?? 0),
    spent: Number(r.spent ?? 0),
    runs: Number(r.runs ?? 0),
  }));
}

export async function createSession(userId: number): Promise<string> {
  await ensureSchema();
  const token = randomBytes(32).toString("hex");
  const sql = db();
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 3600 * 1000);
  await sql`
    insert into vault_sessions (token_hash, user_id, expires_at)
    values (${sha256Hex(token)}, ${userId}, ${expires})
  `;
  return token;
}

export async function userFromToken(token: string): Promise<UserRow | null> {
  await ensureSchema();
  const sql = db();
  const rows = await sql<UserRow[]>`
    select u.id, u.email, u.password_hash, u.wallet, u.secret_enc, u.custodial, u.faucet_sig, u.faucet_at, u.upfront_lamports, u.banked, u.spent, u.runs, u.created_at
    from vault_sessions s
    join vault_users u on u.id = s.user_id
    where s.token_hash = ${sha256Hex(token)} and s.expires_at > now()
    limit 1
  `;
  return rows[0] ?? null;
}

export async function destroySession(token: string): Promise<void> {
  const sql = db();
  await sql`delete from vault_sessions where token_hash = ${sha256Hex(token)}`;
}

/** Change the sign-in email after re-checking the password. */
export async function changeEmail(
  userId: number,
  newEmailRaw: string,
  password: string,
): Promise<{ ok: true; email: string } | { ok: false; error: "bad_credentials" | "email_taken" }> {
  await ensureSchema();
  const email = newEmailRaw.trim().toLowerCase();
  const sql = db();
  const rows = await sql<{ id: number; email: string; password_hash: string }[]>`
    select id, email, password_hash from vault_users where id = ${userId} limit 1
  `;
  const user = rows[0];
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return { ok: false, error: "bad_credentials" };
  }
  try {
    await sql`update vault_users set email = ${email} where id = ${userId}`;
  } catch (e) {
    const msg = (e as Error)?.message ?? "";
    if (msg.includes("duplicate key") || msg.includes("unique")) {
      return { ok: false, error: "email_taken" };
    }
    throw e;
  }
  return { ok: true, email };
}

export function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}