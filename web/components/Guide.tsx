"use client";

import { useEffect } from "react";

type Props = {
  open: boolean;
  onClose: () => void;
};

const STEPS = [
  { n: "01", t: "PICK A VAULT", d: "Each vault has one rule and its own clock. Clear The Auditor to unlock The Forge." },
  { n: "02", t: "LONG OR SHORT", d: "Every order burns clock. Closing early saves seconds." },
  { n: "03", t: "LOOT MOVES", d: "Loot is your run's equity: starts at 1,000 and follows the price while you hold." },
  { n: "04", t: "EXTRACT TO BANK", d: "Payout = entry × loot ÷ 1,000. Extract before zero; if the vault locks, the entry stays with the house." },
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
          LOOT DOES NOT CARRY OVER: EXTRACTED SOL LANDS IN YOUR WALLET. FIRST CLEAR OF EACH VAULT PAYS A BONUS OF 2× ENTRY.
        </p>
        </div>

        <button type="button" className="cta guide-ok" onClick={onClose}>
          GOT IT
        </button>
      </section>
    </div>
  );
}
