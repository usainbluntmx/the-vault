"use client";

import { formatPnl, outcomeOf, pnlOfEquity, type Run } from "@/lib/game";
import type { Vault } from "@/lib/vaults";

type Props = {
  vault: Vault;
  mine: Run;
  bot: Run;
  onRetry: () => void;
  onMap: () => void;
};

export default function PracticeResult({ vault, mine, bot, onRetry, onMap }: Props) {
  const m = outcomeOf(mine, vault);
  const b = outcomeOf(bot, vault);
  const mineLoot = m.equity;
  const botLoot = b.equity;
  const won = mineLoot > botLoot;
  const tie = mineLoot === botLoot && mineLoot > 0;

  return (
    <main className="result practice-result">
      <div className="verdict good">PRACTICE</div>
      <div className={`big mono ${won ? "good" : "bad"}`}>{formatPnl(pnlOfEquity(mineLoot))}</div>
      <p className="reason">YOUR ROUND · {vault.name}</p>

      <dl className="ledger mono">
        <div>
          <dt>YOU</dt>
          <dd>{formatPnl(pnlOfEquity(mineLoot))}</dd>
        </div>
        <div>
          <dt>BOT</dt>
          <dd>{formatPnl(pnlOfEquity(botLoot))}</dd>
        </div>
        <div className={`net ${won ? "up" : tie ? "" : "down"}`}>
          <dt>RESULT</dt>
          <dd>{won ? "YOU WIN" : tie ? "TIE" : "BOT WINS"}</dd>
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

      <p className="fine">PRACTICE · NO ENTRY · NO PAYOUT</p>
    </main>
  );
}
