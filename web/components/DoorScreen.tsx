"use client";

import { useState } from "react";
import { formatPnl, formatSol, pnlOfEquity } from "@/lib/game";
import {
  CUSTOM_DURATIONS,
  CUSTOM_ENTRIES,
  CUSTOM_LEVERAGES,
  clearBonusLamports,
  type CustomConfig,
  type Vault,
} from "@/lib/vaults";
import { dailyInfo, formatCountdown } from "@/lib/daily";
import WalletChip from "./WalletChip";

type Props = {
  vault: Vault;
  best: number;
  address?: string;
  lamports?: number;
  onEnter: (custom?: CustomConfig) => void;
  /** Free off-chain practice run against the bot (no SOL, no payout). */
  onPractice?: (custom?: CustomConfig) => void;
  onBack: () => void;
  /** start_run + delegate are in flight. */
  busy?: boolean;
};

export default function DoorScreen({
  vault,
  best,
  address,
  lamports,
  onEnter,
  onPractice,
  onBack,
  busy = false,
}: Props) {
  const isCustom = Boolean(vault.custom);
  const [lev, setLev] = useState<number>(CUSTOM_LEVERAGES[CUSTOM_LEVERAGES.length - 1]);
  const [entry, setEntry] = useState<number>(CUSTOM_ENTRIES[0]);
  const [dur, setDur] = useState<number>(CUSTOM_DURATIONS[1]);

  const daily = dailyInfo();
  const isDaily = daily.vault.id === vault.id;
  const balance = typeof lamports === "number" ? lamports : 0;
  const affordable = !isCustom || balance >= entry + 5_000_000;

  const time = isCustom ? dur : vault.duration;
  const maxLev = isCustom ? lev : vault.leverage;
  const entryLamports = isCustom ? entry : vault.entryLamports;
  const entrySol = entryLamports / 1e9;
  const bonusLamports = clearBonusLamports({ entryLamports });

  function enter() {
    if (!affordable || busy) return;
    onEnter(isCustom ? { leverage: lev, durationSecs: dur, entryLamports: entry } : undefined);
  }

  return (
    <main className="door-screen">
      <section className="door-card">
        <div className="door-head">
          <div className="door-num">{String(vault.id + 1).padStart(2, "0")}</div>
          <button type="button" className="back-pill" onClick={onBack} aria-label="Back to the map">
            <span aria-hidden="true">←</span> MAP
          </button>
        </div>
        <h1>{vault.name}</h1>
        <p className="door-rule">{vault.rule}</p>
        <p className="door-asset mono">TRADES {vault.asset} · USD</p>
        {vault.privateRun && (
          <p className="door-daily mono">PRIVATE EPHEMERAL ROLLUP · TEE · ONLY YOU CAN READ IT</p>
        )}
        {isDaily && (
          <p className="door-daily mono">
            DAILY VAULT · RESETS IN {formatCountdown(daily.resetsAt - Date.now())}
          </p>
        )}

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
            <dd>{time}s</dd>
          </div>
          <div>
            <dt>ORDER</dt>
            <dd>−{vault.cost}s</dd>
          </div>
          <div>
            <dt>LEVERAGE</dt>
            <dd>{maxLev}×</dd>
          </div>
          <div>
            <dt>STAKE AT RISK</dt>
            <dd>{entrySol.toFixed(2)} SOL</dd>
          </div>
        </dl>

        {isCustom && (
          <section className="custom" aria-label="Custom terms">
            <div className="custom-group">
              <span className="custom-k mono">LEVERAGE</span>
              <div className="lev">
                {CUSTOM_LEVERAGES.map((x) => (
                  <button
                    key={x}
                    type="button"
                    className={`chip compact ${x === lev ? "on" : ""}`}
                    onClick={() => setLev(x)}
                  >
                    {x}×
                  </button>
                ))}
              </div>
            </div>
            <div className="custom-group">
              <span className="custom-k mono">ENTRY</span>
              <div className="lev">
                {CUSTOM_ENTRIES.map((lamports) => {
                  const ok = balance >= lamports + 5_000_000;
                  return (
                    <button
                      key={lamports}
                      type="button"
                      className={`chip compact ${lamports === entry ? "on" : ""}`}
                      onClick={() => setEntry(lamports)}
                      disabled={!ok}
                    >
                      {(lamports / 1e9).toFixed(2)} SOL
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="custom-group">
              <span className="custom-k mono">TIME</span>
              <div className="lev">
                {CUSTOM_DURATIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={`chip compact ${s === dur ? "on" : ""}`}
                    onClick={() => setDur(s)}
                  >
                    {s}s
                  </button>
                ))}
              </div>
            </div>
            {!affordable && <p className="custom-warn mono">ENTRY ABOVE YOUR BALANCE</p>}
          </section>
        )}

        <p className="door-bonus mono">FIRST CLEAR BONUS +{formatSol(bonusLamports / 1e9)}</p>

        <WalletChip address={address} lamports={lamports} />

        <button
          type="button"
          className="cta"
          onClick={enter}
          disabled={!affordable || busy}
          aria-busy={busy || undefined}
        >
          {busy ? "OPENING THE VAULT…" : "ENTER"}
        </button>

        {onPractice && (
          <button
            type="button"
            className="ghost practice-btn"
            onClick={() =>
              onPractice(
                isCustom ? { leverage: lev, durationSecs: dur, entryLamports: entry } : undefined,
              )
            }
            disabled={busy}
          >
            PRACTICE · FREE
          </button>
        )}

        <p className="fine">
          {best > 0 ? `BEST ${formatPnl(pnlOfEquity(best))}` : "DEVNET · TEST FUNDS"}
        </p>
      </section>
    </main>
  );
}
