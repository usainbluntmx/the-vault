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

export function clientIp(req: Request): string {
  const xf = req.headers.get("x-forwarded-for") ?? "";
  const first = xf.split(",")[0]?.trim();
  return first || req.headers.get("x-real-ip") || "local";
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
