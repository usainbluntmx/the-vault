"use client";

import { bestMultiplier, formatCredits, formatSol, outcomeOf, type Run } from "@/lib/game";
import type { Vault } from "@/lib/vaults";

type Props = {
  vault: Vault;
  run: Run;
  cleared: boolean;
  best: number;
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
  onRetry,
  onMap,
}: Props) {
  const outcome = outcomeOf(run, vault);
  const extracted = outcome.status === "extracted";

  return (
    <main className="result">
      <div className={`verdict ${extracted ? "good" : "bad"}`}>
        {extracted ? "EXTRACTED" : "VAULT LOCKED"}
      </div>

      <div className={`big mono ${extracted ? "good" : "bad"}`}>
        {outcome.multiplier.toFixed(2)}×
      </div>

      <div className="payout mono">
        {extracted ? formatSol(outcome.payout) : "0.000 SOL"}
      </div>

      <p className="reason">
        {REASON[outcome.reason] ?? ""} · {formatCredits(outcome.equity)} LOOT
      </p>

      {cleared && <div className="badge">VAULT CLEARED</div>}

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
