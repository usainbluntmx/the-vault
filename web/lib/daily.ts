import { VAULTS, type Vault } from "./vaults";

/**
 * Daily Vault: one campaign vault is featured each UTC day, the same for
 * everyone. The on-chain rules do not change; the daily board ranks the best
 * multiplier on that vault during the day.
 */

const DAY_MS = 86_400_000;

/** Campaign vaults that rotate (excludes the custom Forge and the locked teaser). */
export const DAILY_POOL = [0, 1, 2, 3, 4];

export function dayNumber(now = Date.now()): number {
  return Math.floor(now / DAY_MS);
}

export type DailyInfo = {
  vault: Vault;
  dayNumber: number;
  /** UTC day key, e.g. 2026-12-17 */
  dayKey: string;
  /** Epoch ms when the daily resets (UTC midnight). */
  resetsAt: number;
};

export function dailyInfo(now = Date.now()): DailyInfo {
  const n = dayNumber(now);
  const id = DAILY_POOL[n % DAILY_POOL.length];
  const vault = VAULTS.find((v) => v.id === id) ?? VAULTS[0];
  return {
    vault,
    dayNumber: n,
    dayKey: new Date(n * DAY_MS).toISOString().slice(0, 10),
    resetsAt: (n + 1) * DAY_MS,
  };
}

/** "7h 12m" / "12m" countdown for the daily reset. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 60_000));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}
