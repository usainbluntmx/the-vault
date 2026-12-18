"use client";

import { useState } from "react";
import { shareRunCard } from "@/lib/sharecard";
import { track } from "@/lib/analytics";
import {
  bestMultiplier,
  formatCredits,
  formatMultiplier,
  formatSolExact,
  outcomeOf,
  type Run,
} from "@/lib/game";
import type { Vault } from "@/lib/vaults";

type Props = {
  vault: Vault;
  run: Run;
  cleared: boolean;
  best: number;
  /** Lamports the house actually paid (payout + bonus). */
  paid: number;
  /** Lamports of the first-clear bonus included in `paid`. */
  bonus: number;
  /** Lamports the player paid to enter. */
  entry: number;
  /** Leverage/side of the last position (kept client-side: the run zeroes them on close). */
  leverage?: number;
  sideUsed?: 1 | -1;
  /** Entry price of the last position and the price at exit (for the share card). */
  lastEntry?: number;
  exitPrice?: number;
  /** On-chain proof: base txs get an explorer link, order sigs are ER txs. */
  links: { start?: string; settle?: string; orders: string[] };
  onRetry: () => void;
  onMap: () => void;
};

const REASON: Record<string, string> = {
  time: "THE CLOCK RAN OUT",
  liquidation: "LIQUIDATED",
  manual: "BANKED",
};

export default function ResultScreen({
  vault,
  run,
  cleared,
  best,
  paid,
  bonus,
  entry,
  leverage,
  sideUsed,
  lastEntry,
  exitPrice,
  links,
  onRetry,
  onMap,
}: Props) {
  const outcome = outcomeOf(run, vault);
  const extracted = outcome.status === "extracted";
  const paidSol = paid / 1e9;
  const bonusSol = bonus / 1e9;
  const entrySol = entry / 1e9;
  const baseSol = Math.max(0, paidSol - bonusSol);
  const net = paidSol - entrySol;
  const levLabel = leverage && leverage > 0 ? `${leverage}× ${sideUsed === -1 ? "SHORT" : "LONG"}` : "";
  const [shareState, setShareState] = useState<"idle" | "busy" | "shared" | "saved" | "error">(
    "idle",
  );

  async function share() {
    if (shareState === "busy") return;
    setShareState("busy");
    track("share_click");
    const res = await shareRunCard({
      vaultName: vault.name,
      vaultNum: String(vault.id + 1).padStart(2, "0"),
      extracted,
      reason: REASON[outcome.reason] ?? "BANKED",
      multiplier: outcome.multiplier,
      leverage,
      sideUsed,
      entryPrice: lastEntry,
      exitPrice,
      cleared,
      dateLabel: new Date().toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      }),
    });
    track("share_done", { result: res });
    setShareState(res === "shared" || res === "saved" ? res : "error");
  }

  return (
    <main className="result">
      <div className={`verdict ${extracted ? "good" : "bad"}`}>
        {extracted ? "EXTRACTED" : "VAULT LOCKED"}
      </div>

      <div className={`big mono ${extracted ? "good" : "bad"}`}>
        {formatMultiplier(outcome.multiplier)}×
      </div>

      <div className="payout mono">{extracted ? formatSolExact(paidSol) : "0.0000 SOL"}</div>

      <p className="reason">
        {REASON[outcome.reason] ?? ""} · {formatCredits(outcome.equity)} LOOT
        {levLabel ? ` · ${levLabel}` : ""}
      </p>

      {cleared && <div className="badge">VAULT CLEARED</div>}

      <dl className="ledger mono">
        <div>
          <dt>ENTRY</dt>
          <dd>−{formatSolExact(entrySol)}</dd>
        </div>
        <div>
          <dt>PAYOUT</dt>
          <dd>+{formatSolExact(baseSol)}</dd>
        </div>
        {bonus > 0 && (
          <div className="bonus">
            <dt>FIRST CLEAR BONUS</dt>
            <dd>+{formatSolExact(bonusSol)}</dd>
          </div>
        )}
        <div className={`net ${net >= 0 ? "up" : "down"}`}>
          <dt>NET</dt>
          <dd>
            {net >= 0 ? "+" : "−"}
            {formatSolExact(Math.abs(net))}
          </dd>
        </div>
      </dl>

      {(links.start || links.settle || links.orders.length > 0) && (
        <details className="proof">
          <summary>RUN PROOF ON-CHAIN</summary>
          <dl className="proof-list mono">
            {links.start && (
              <div>
                <dt>START + DELEGATE · BASE</dt>
                <dd>
                  <a
                    href={`https://explorer.solana.com/tx/${links.start}?cluster=devnet`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {links.start.slice(0, 10)}…
                  </a>
                </dd>
              </div>
            )}
            {links.orders.length > 0 && (
              <div>
                <dt>ORDERS · ER ({links.orders.length})</dt>
                <dd title={links.orders.join("\n")}>{links.orders[0].slice(0, 10)}…</dd>
              </div>
            )}
            {links.settle && (
              <div>
                <dt>SETTLE · BASE</dt>
                <dd>
                  <a
                    href={`https://explorer.solana.com/tx/${links.settle}?cluster=devnet`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {links.settle.slice(0, 10)}…
                  </a>
                </dd>
              </div>
            )}
          </dl>
        </details>
      )}

      <div className="actions">
        <button type="button" className="cta" onClick={onRetry}>
          RETRY
        </button>
        <button type="button" className="ghost" onClick={onMap}>
          MAP
        </button>
      </div>

      <button
        type="button"
        className="ghost share-btn"
        onClick={share}
        disabled={shareState === "busy"}
      >
        {shareState === "busy"
          ? "PREPARING CARD…"
          : shareState === "shared"
            ? "SHARED"
            : shareState === "saved"
              ? "CARD SAVED"
              : shareState === "error"
                ? "TRY SHARE AGAIN"
                : "SHARE RESULT"}
      </button>

      <p className="fine">{best > 0 ? `BEST ${formatMultiplier(bestMultiplier(best))}×` : "DEVNET · TEST FUNDS"}</p>
    </main>
  );
}
