"use client";

import { useEffect } from "react";

type Props = {
  open: boolean;
  onClose: () => void;
};

const STEPS = [
  { n: "01", t: "PICK A VAULT", d: "Your entry is the stake. Each vault has its own entry, leverage, rule and clock. Clear The Auditor to unlock The Forge." },
  { n: "02", t: "LONG OR SHORT", d: "Every order burns clock. Closing early saves seconds." },
  { n: "03", t: "STAKE MOVES", d: "Your stake follows the price at the vault's leverage while you hold: it grows or shrinks, never below zero." },
  { n: "04", t: "EXTRACT TO BANK", d: "Extract to take back your stake ± PnL. If the vault locks, the stake stays with the house." },
];

export default function Guide({ open, onClose }: Props) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="guide" role="dialog" aria-modal="true" aria-labelledby="guide-title">
      <div className="guide-backdrop" onClick={onClose} />
      <section className="guide-card">
        <header className="guide-head">
          <span className="guide-kicker mono">THE VAULT</span>
          <h2 id="guide-title">HOW IT WORKS</h2>
        </header>

        <div className="guide-body">
        <p className="guide-status mono">
          LIVE ON SOLANA DEVNET · REAL ON-CHAIN RUNS · TEST SOL ONLY, NO REAL MONEY · PRACTICE HAS NO STAKE
        </p>
        <ol className="guide-steps">
          {STEPS.map((s, i) => (
            <li key={s.n} className="guide-step" style={{ animationDelay: `${0.06 + i * 0.05}s` }}>
              <span className="guide-n mono">{s.n}</span>
              <span className="guide-copy">
                <span className="guide-t">{s.t}</span>
                <span className="guide-d">{s.d}</span>
              </span>
            </li>
          ))}
        </ol>

        <p className="guide-note mono">
          YOUR STAKE DOES NOT CARRY OVER: EXTRACTED SOL LANDS IN YOUR WALLET. FIRST CLEAR OF EACH VAULT PAYS A BONUS OF 2× THE ENTRY.
        </p>
        </div>

        <button type="button" className="cta guide-ok" onClick={onClose}>
          GOT IT
        </button>
      </section>
    </div>
  );
}
