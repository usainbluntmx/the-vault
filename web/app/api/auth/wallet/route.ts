import { NextResponse } from "next/server";
import { logServerError } from "@/lib/server/errors";
import { PublicKey } from "@solana/web3.js";
import nacl from "tweetnacl";
import { randomBytes } from "node:crypto";
import {
  claimFaucet,
  createSession,
  recordFaucet,
  releaseFaucet,
  walletUser,
} from "@/lib/server/users";
import { setSessionCookie } from "@/lib/server/session";
import { ChainError, faucetFunding } from "@/lib/server/chain";
import {
  clientIp,
  faucetBudgetAvailable,
  faucetBudgetRefund,
  faucetBudgetTake,
  rateLimit,
} from "@/lib/server/guard";

const FAUCET_LAMPORTS = Number(process.env.FAUCET_LAMPORTS ?? 100_000_000); // 0.1 SOL
const NONCE_TTL_MS = 10 * 60_000;

type Pending = { message: string; exp: number };
const NONCES = new Map<string, Pending>();

/**
 * Non-custodial sign-in, step 1: issue the challenge the wallet must sign.
 * The challenge is bound to the wallet, single-use, and expires in 10 minutes.
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const raw = url.searchParams.get("wallet") ?? "";
    let wallet: string;
    try {
      wallet = new PublicKey(raw).toBase58();
    } catch {
      return NextResponse.json({ error: "bad_wallet" }, { status: 400 });
    }
    if (!rateLimit(`wallet:nonce:${clientIp(req)}`, 30, 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    const nonce = randomBytes(16).toString("hex");
    const issued = new Date().toISOString();
    const message = [
      "THE VAULT · SIGN IN",
      `wallet: ${wallet}`,
      `nonce: ${nonce}`,
      `issued: ${issued}`,
    ].join("\n");
    if (NONCES.size > 5000) {
      const now = Date.now();
      for (const [k, v] of NONCES) if (v.exp < now) NONCES.delete(k);
    }
    NONCES.set(wallet, { message, exp: Date.now() + NONCE_TTL_MS });
    return NextResponse.json({ message, nonce });
  } catch (e) {
    logServerError("api/auth/wallet GET", e, { route: "/api/auth/wallet" });
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}

/** Step 2: verify the signature, create/find the wallet account and sign in. */
export async function POST(req: Request) {
  try {
    if (!process.env.DATABASE_URL) {
      return NextResponse.json({ error: "no_db" }, { status: 503 });
    }
    if (!rateLimit(`wallet:login:${clientIp(req)}`, 10, 60_000)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 });
    }
    const body = (await req.json().catch(() => null)) as
      | { wallet?: unknown; signature?: unknown }
      | null;
    const raw = typeof body?.wallet === "string" ? body.wallet : "";
    const signature = typeof body?.signature === "string" ? body.signature : "";
    let pubkey: PublicKey;
    try {
      pubkey = new PublicKey(raw);
    } catch {
      return NextResponse.json({ error: "bad_wallet" }, { status: 400 });
    }
    const wallet = pubkey.toBase58();
    const pending = NONCES.get(wallet);
    if (!pending || pending.exp < Date.now()) {
      return NextResponse.json({ error: "expired" }, { status: 401 });
    }
    let sigBytes: Buffer;
    try {
      sigBytes = Buffer.from(signature, "base64");
    } catch {
      return NextResponse.json({ error: "bad_signature" }, { status: 400 });
    }
    const ok =
      sigBytes.length === 64 &&
      nacl.sign.detached.verify(Buffer.from(pending.message, "utf8"), sigBytes, pubkey.toBuffer());
    if (!ok) return NextResponse.json({ error: "bad_signature" }, { status: 401 });
    NONCES.delete(wallet);

    const user = await walletUser(wallet);

    // First sign-in funds the wallet once (same faucet as custodial accounts).
    let faucetSig: string | null = null;
    let faucetErr: string | null = null;
    if (!user.faucet_sig) {
      try {
        if (!faucetBudgetAvailable()) {
          faucetErr = "faucet_busy";
        } else if (await claimFaucet(user.id)) {
          faucetBudgetTake();
          try {
            faucetSig = await faucetFunding(pubkey, FAUCET_LAMPORTS);
            await recordFaucet(user.id, faucetSig, FAUCET_LAMPORTS);
          } catch (e) {
            faucetBudgetRefund();
            await releaseFaucet(user.id).catch(() => {});
            throw e;
          }
        }
      } catch (e) {
        faucetErr = e instanceof ChainError ? e.code : "faucet_failed";
        logServerError("api/auth/wallet faucet", e);
      }
    }

    const token = await createSession(user.id);
    await setSessionCookie(token);
    return NextResponse.json({ address: wallet, faucetSig, faucetErr });
  } catch (e) {
    logServerError("api/auth/wallet POST", e, { route: "/api/auth/wallet" });
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
