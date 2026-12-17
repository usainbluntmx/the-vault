/**
 * Practice bot: plays the same off-chain engine as the player (`lib/game.ts`)
 * with the same clock, costs, drain and leverage chips. It is a sparring
 * partner for PRACTICE mode — no entry, no payout, its loot is just the bar
 * to beat.
 */
import {
  closePosition,
  equityOf,
  extractRun,
  lockdownRun,
  openPosition,
  type Run,
  type Side,
} from "./game.ts";
import { leverageOptions, type Vault } from "./vaults.ts";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class PracticeBot {
  /** Live bot run (status tells if it already extracted). */
  run: Run;
  readonly leverage: number;
  readonly label: string;
  private rand: () => number;
  private tradesLeft: number;
  private nextDecisionAt: number;
  private holdUntil = 0;
  private side: Side = 1;
  private holdMin = 4_000;
  private holdMax = 10_000;

  constructor(vault: Vault, startRun: Run, now: number, seed = 1) {
    this.run = startRun;
    this.rand = mulberry32(seed);
    const chips = leverageOptions(vault);
    this.leverage = chips[chips.length - 1];
    this.tradesLeft = 2 + Math.floor(this.rand() * 3); // 2–4 setups per run
    this.nextDecisionAt = now + 1_500 + Math.floor(this.rand() * 3_500);
    this.label = "BOT";
  }

  /** Advance the bot to `now` at `price`. Safe to call every tick. */
  onPrice(price: number, now: number): Run {
    const r = this.run;
    if (r.status !== "open" || price <= 0) return r;
    const left = r.deadline - now;

    if (r.side !== 0) {
      const mustClose = now >= this.holdUntil || left <= r.costMs + 900;
      if (mustClose) {
        this.run = closePosition(r, price, now);
        this.nextDecisionAt = now + 2_500 + Math.floor(this.rand() * 4_500);
      }
      return this.run;
    }

    const target = (r.bankroll * r.clearBps) / 10_000;
    const bankedClear = r.trades > 0 && equityOf(r, price) >= target;
    const outOfTime = left <= 4_500;
    if (outOfTime || bankedClear || (this.tradesLeft <= 0 && now >= this.nextDecisionAt)) {
      if (left <= 2 * r.costMs) return this.run; // nothing to do but wait for lockdown
      this.run = extractRun(r, price, now);
      return this.run;
    }

    if (now >= this.nextDecisionAt && left > 2 * r.costMs + 500) {
      this.side = this.rand() < 0.5 ? 1 : -1;
      this.run = openPosition(r, this.side, this.leverage, price, now);
      if (this.run.side !== 0) {
        this.tradesLeft -= 1;
        this.holdUntil =
          now + this.holdMin + Math.floor(this.rand() * (this.holdMax - this.holdMin));
      }
    }
    return this.run;
  }

  /** End the bot at the same instant the player's run ends. */
  finish(price: number, now: number): Run {
    if (this.run.status !== "open") return this.run;
    let r = this.run;
    if (price > 0) {
      if (r.side !== 0) r = closePosition(r, price, now);
      if (r.status === "open" && r.deadline > now) r = extractRun(r, price, now);
    }
    this.run = r.status === "open" ? lockdownRun(r, "time") : r;
    return this.run;
  }
}
