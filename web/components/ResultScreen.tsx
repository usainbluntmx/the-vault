"use client";

import {
  bestMultiplier,
  formatCredits,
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

  return (
    <main className="result">
      <div className={`verdict ${extracted ? "good" : "bad"}`}>
        {extracted ? "EXTRACTED" : "VAULT LOCKED"}
      </div>

      <div className={`big mono ${extracted ? "good" : "bad"}`}>
        {outcome.multiplier.toFixed(2)}×
      </div>

      <div className="payout mono">{extracted ? formatSolExact(paidSol) : "0.0000 SOL"}</div>

      <p className="reason">
        {REASON[outcome.reason] ?? ""} · {formatCredits(outcome.equity)} LOOT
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

      <div className="actions">
        <button type="button" className="cta" onClick={onRetry}>
          RETRY
        </button>
        <button type="button" className="ghost" onClick={onMap}>
          MAP
        </button>
      </div>

      <p className="fine">{best > 0 ? `BEST ${bestMultiplier(best).toFixed(2)}×` : "DEVNET · TEST FUNDS"}</p>
    </main>
  );
}
