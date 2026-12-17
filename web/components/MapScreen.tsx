"use client";

import { useEffect, useState } from "react";
import { bestMultiplier } from "@/lib/game";
import { dailyInfo, formatCountdown } from "@/lib/daily";
import type { Progress } from "@/lib/progress";
import { VAULTS, type Vault } from "@/lib/vaults";
import Dock from "./Dock";
import { InstallChip } from "./PWA";
import SoundToggle from "./SoundToggle";
import WalletChip from "./WalletChip";

type Props = {
  progress: Progress;
  address?: string;
  lamports?: number;
  stats?: { banked: number; spent: number };
  runs?: number;
  onPick: (vault: Vault) => void;
  onGuide: () => void;
  onProfile: () => void;
  onBoard: () => void;
};

const RANKS = ["ROOKIE", "THIEF", "CRACKSMAN", "SAFECRACKER", "MASTER THIEF", "VAULT LEGEND"];

function Skull({ on }: { on: boolean }) {
  return (
    <svg
      className={`skull${on ? " on" : ""}`}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M8 1.3C4.8 1.3 2.5 3.5 2.5 6.4c0 1.9 1 3.4 2.4 4.3l.2 2.6c0 .6.5 1 1.1 1h3.6c.6 0 1.1-.4 1.1-1l.2-2.6c1.4-.9 2.4-2.4 2.4-4.3 0-2.9-2.3-5.1-5.5-5.1Z"
        fill="currentColor"
      />
      <circle cx="5.9" cy="6.7" r="1.35" fill="var(--bg)" />
      <circle cx="10.1" cy="6.7" r="1.35" fill="var(--bg)" />
      <path d="M8 8.4l.8 1.6H7.2L8 8.4Z" fill="var(--bg)" />
      <path d="M6.6 11.4v1.6M8 11.4v1.6M9.4 11.4v1.6" stroke="var(--bg)" strokeWidth="0.7" />
    </svg>
  );
}

export default function MapScreen({
  progress,
  address,
  lamports,
  stats,
  onPick,
  onGuide,
  onProfile,
  onBoard,
}: Props) {
  const clearedCount = progress.cleared.length;
  const rank = RANKS[Math.min(clearedCount, RANKS.length - 1)];
  const bankedSol = ((stats?.banked ?? 0) / 1e9).toFixed(3);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const daily = dailyInfo(now);
  const dailyUnlocked =
    !daily.vault.locked &&
    (daily.vault.requires == null || progress.cleared.includes(daily.vault.requires));
  const resetsIn = formatCountdown(daily.resetsAt - now);

  return (
    <main className="shell">
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand">
            THE <span>VAULT</span>
          </div>
          <div className="meta">Season 1 · Devnet</div>
        </div>
        <WalletChip address={address} lamports={lamports} />
      </header>

      <section className="season" aria-label="Season progress">
        <div>
          <span className="k">RANK</span>
          <span className="v">{rank}</span>
        </div>
        <div>
          <span className="k">CLEARED</span>
          <span className="v mono">{clearedCount}/5</span>
        </div>
        <div>
          <span className="k">BANKED</span>
          <span className="v mono">{bankedSol} SOL</span>
        </div>
      </section>

      <section className="daily" aria-label="Daily vault">
        <div className="daily-info">
          <span className="daily-k mono">
            DAILY VAULT {dailyUnlocked ? "" : "· LOCKED"} · RESETS IN {resetsIn}
          </span>
          <span className="daily-name">{daily.vault.name}</span>
          <span className="daily-sub mono">{daily.vault.rule}</span>
        </div>
        <div className="daily-actions">
          <button
            type="button"
            className="daily-play"
            onClick={() => dailyUnlocked && onPick(daily.vault)}
            disabled={!dailyUnlocked}
          >
            {dailyUnlocked ? "PLAY" : "LOCKED"}
          </button>
          <button type="button" className="daily-rank" onClick={onBoard}>
            RANK
          </button>
        </div>
      </section>

      <section className="map" aria-label="Vault map">
        {VAULTS.map((vault) => {
          const best = progress.best[vault.id] ?? 0;
          const cleared = progress.cleared.includes(vault.id);
          const unlocked = vault.requires == null || progress.cleared.includes(vault.requires);
          const locked = Boolean(vault.locked) || !unlocked;
          const live = !locked && !cleared && (vault.id === 0 || Boolean(vault.custom));
          const state = locked ? "locked" : live ? "live" : cleared ? "cleared" : "";

          return (
            <button
              key={vault.id}
              type="button"
              className={`node ${state}`}
              onClick={() => !locked && onPick(vault)}
              disabled={locked}
            >
              <span className="door">
                {locked ? "×" : String(vault.id + 1).padStart(2, "0")}
              </span>
              <span className="node-copy">
                <span className="name">{vault.name}</span>
                <span className="rule">{vault.rule}</span>
                {vault.id === daily.vault.id && (
                  <span className="daily-tag mono">DAILY · {resetsIn} LEFT</span>
                )}
              </span>
              <span className="right">
                {locked ? (
                  <span className="lock">Locked</span>
                ) : (
                  <>
                    <span className="difficulty" aria-label={`difficulty ${vault.skulls} of 3`}>
                      {[0, 1, 2].map((i) => (
                        <Skull key={i} on={i < vault.skulls} />
                      ))}
                    </span>
                    <span className={`best ${cleared ? "done" : ""}`}>
                      {cleared
                        ? "CLEARED"
                        : best > 0
                          ? `${bestMultiplier(best).toFixed(2)}×`
                          : vault.custom
                            ? "CUSTOM"
                            : `${vault.entry.toFixed(2)} SOL`}
                    </span>
                  </>
                )}
              </span>
            </button>
          );
        })}
      </section>

      <div className="map-tools">
        <InstallChip />
        <SoundToggle />
      </div>
      <Dock active="map" onProfile={onProfile} onBoard={onBoard} onGuide={onGuide} />
    </main>
  );
}
