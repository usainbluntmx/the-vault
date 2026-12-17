/** Small server helpers shared by the API routes. */

export function parseNonce(value: unknown): bigint | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  try {
    const n = BigInt(value);
    if (n < 0n || n > 0xffff_ffff_ffff_ffffn) return null;
    return n;
  } catch {
    return null;
  }
}

/**
 * Client IP behind Cloudflare Tunnel + Traefik. Cloudflare sets
 * `cf-connecting-ip`; without it, take the LAST X-Forwarded-For hop (the one
 * our own proxy appended) — the first entry is client-controlled and lets a
 * script rotate its rate-limit bucket per request.
 */
export function clientIp(req: Request): string {
  const cf = req.headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const hops = (req.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (hops.length) return hops[hops.length - 1];
  return req.headers.get("x-real-ip")?.trim() || "local";
}

/** Global hourly faucet budget (covers signup + retry, across all IPs). */
export function faucetGlobalBudget(): boolean {
  const max = Number(process.env.FAUCET_MAX_PER_HOUR ?? 20);
  return rateLimit("faucet:global", max, 60 * 60_000);
}

const BUCKETS = new Map<string, number[]>();

/**
 * In-memory fixed-window limiter. Good enough for one Dokploy container;
 * returns false when the caller is over the limit.
 */
export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (BUCKETS.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= max) {
    BUCKETS.set(key, hits);
    return false;
  }
  hits.push(now);
  BUCKETS.set(key, hits);
  if (BUCKETS.size > 5000) {
    for (const [k, v] of BUCKETS) {
      if (!v.length || now - v[v.length - 1] > 3600_000) BUCKETS.delete(k);
    }
  }
  return true;
}

export const MAX_PASSWORD = 128;
