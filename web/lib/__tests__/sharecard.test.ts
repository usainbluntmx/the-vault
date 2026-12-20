/**
 * Share card copy: the card and the native caption must name the asset that
 * was traded (not only the vault).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { assetPair, shareCaption } from "../sharecard.ts";

test("assetPair maps vault asset codes to the pair label shown on the door", () => {
  assert.equal(assetPair("SOL"), "SOL / USD");
  assert.equal(assetPair("BTC"), "BTC / USD");
  assert.equal(assetPair("ETH"), "ETH / USD");
  assert.equal(assetPair("?"), "", "the locked teaser has no asset");
  assert.equal(assetPair(undefined), "");
  assert.equal(assetPair(""), "");
});

test("shareCaption: winning run names the asset with leverage and side", () => {
  const text = shareCaption({
    vaultName: "The Fog",
    asset: "BTC / USD",
    extracted: true,
    pnl: 0.0198,
    leverage: 150,
    sideUsed: 1,
  });
  assert.match(text, /^\+1\.98%/);
  assert.match(text, /150× LONG/);
  assert.match(text, /BTC \/ USD/);
  assert.match(text, /on The Fog in THE VAULT/);
});

test("shareCaption: short side and a loss are shown as-is", () => {
  const text = shareCaption({
    vaultName: "The Auditor",
    asset: "SOL / USD",
    extracted: true,
    pnl: -0.041,
    leverage: 250,
    sideUsed: -1,
  });
  assert.match(text, /^−4\.10%/, "formatPnl uses the Unicode minus sign");
  assert.match(text, /250× SHORT/);
  assert.match(text, /SOL \/ USD/);
});

test("shareCaption: a locked run still tells which asset was traded", () => {
  const text = shareCaption({ vaultName: "The Leak", asset: "ETH / USD", extracted: false, pnl: -1 });
  assert.match(text, /locked on me in The Leak \(ETH \/ USD\)/);
  assert.doesNotMatch(text, /NaN/);
});

test("shareCaption: no asset → legacy wording without an empty separator", () => {
  const text = shareCaption({ vaultName: "The Till", extracted: true, pnl: 0.0023, leverage: 25, sideUsed: 1 });
  assert.equal(
    text,
    "+0.23% · 25× LONG on The Till in THE VAULT. Extract before the clock hits zero.",
  );
  const locked = shareCaption({ vaultName: "The Till", extracted: false, pnl: -1 });
  assert.equal(locked, "The vault locked on me in The Till. Extract before the clock hits zero.");
});
