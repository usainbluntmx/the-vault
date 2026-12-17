import test from "node:test";
import assert from "node:assert/strict";
import { createRun, equityOf } from "../game.ts";
import { PracticeBot } from "../bot.ts";
import { VAULTS } from "../vaults.ts";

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

test("practice bot stays inside the vault rules and ends in a final state", () => {
  for (const vault of VAULTS.filter((v) => !v.locked && !v.custom)) {
    const rand = mulberry32(7 + vault.id);
    const start = 0;
    let price = 100;
    for (let n = 0; n < 40; n++) {
      const bot = new PracticeBot(vault, createRun(vault, start), start, n + 1);
      let now = start;
      const sigma = 0.00009;
      while (now - start < vault.duration * 1000 + 5000) {
        now += 500;
        price *= Math.exp(sigma * (rand() - 0.5));
        const r = bot.onPrice(price, now);
        if (r.side !== 0) assert.ok(r.notional > 0, "open positions always carry notional");
        if (r.trades > 0) assert.ok(r.maxLeverage >= 1);
      }
      const end = bot.finish(price, now);
      assert.notEqual(end.status, "open", `${vault.name} bot must end the run`);
      assert.ok(equityOf(end, price) >= 0);
    }
  }
});

test("practice bot never opens leverage above the vault max", () => {
  for (const vault of VAULTS.filter((v) => !v.locked && !v.custom)) {
    const bot = new PracticeBot(vault, createRun(vault, 0), 0, 42);
    assert.ok(bot.leverage <= vault.leverage);
    assert.ok(bot.leverage >= 1);
  }
});
