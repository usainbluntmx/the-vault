"use client";

import { bestMultiplier, formatSol } from "@/lib/game";
import { clearBonusLamports, type Vault } from "@/lib/vaults";
import WalletChip from "./WalletChip";

type Props = {
  vault: Vault;
  best: number;
  address?: string;
  lamports?: number;
  onEnter: () => void;
  onBack: () => void;
};

export default function DoorScreen({ vault, best, address, lamports, onEnter, onBack }: Props) {
  return (
    <main className="door-screen">
      <button type="button" className="back" onClick={onBack} aria-label="Back to the map">
        ←
      </button>

      <section className="door-card">
        <div className="door-num">{String(vault.id + 1).padStart(2, "0")}</div>
        <h1>{vault.name}</h1>
        <p className="door-rule">{vault.rule}</p>
        <p className="door-asset mono">TRADES {vault.asset} · USD</p>

        {vault.brief && vault.brief.length > 0 && (
          <section className="dynamics" aria-label="Vault dynamics">
            <h2 className="dynamics-title mono">DYNAMICS</h2>
            <ul>
              {vault.brief.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
        )}

        <dl className="stats">
          <div>
            <dt>TIME</dt>
            <dd>{vault.duration}s</dd>
          </div>
          <div>
            <dt>ORDER</dt>
            <dd>−{vault.cost}s</dd>
          </div>
          <div>
            <dt>MAX</dt>
            <dd>{vault.leverage}×</dd>
          </div>
          <div>
            <dt>ENTRY</dt>
            <dd>{vault.entry.toFixed(2)} SOL</dd>
          </div>
        </dl>

        <p className="door-bonus mono">
          FIRST CLEAR BONUS +{formatSol(clearBonusLamports(vault) / 1e9)}
        </p>

        <WalletChip address={address} lamports={lamports} />

        <button type="button" className="cta" onClick={onEnter}>
          ENTER
        </button>

        <p className="fine">
          {best > 0 ? `BEST ${bestMultiplier(best).toFixed(2)}×` : "DEVNET · TEST FUNDS"}
        </p>
      </section>
    </main>
  );
}
