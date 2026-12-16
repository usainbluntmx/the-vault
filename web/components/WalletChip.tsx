"use client";

import { useEffect, useRef, useState } from "react";

type Props = {
  address?: string;
  lamports?: number;
  compact?: boolean;
};

function short(addr: string) {
  return `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}

export default function WalletChip({ address, lamports, compact = false }: Props) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const addr = address;
  if (!addr) return null;
  const sol = typeof lamports === "number" ? (lamports / 1e9).toFixed(3) : "—";

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1400);
    } catch {
      /* clipboard blocked: nothing to do */
    }
  }

  return (
    <button
      type="button"
      className={`wallet${compact ? " compact" : ""}${copied ? " copied" : ""}`}
      onClick={() => copy(addr)}
      aria-label={`Wallet ${addr}, ${sol} SOL. Tap to copy the address`}
    >
      <span className="wallet-dot" aria-hidden="true" />
      <span className="wallet-addr mono">{copied ? "COPIED" : short(addr)}</span>
      <span className="wallet-sep" aria-hidden="true" />
      <span className="wallet-sol mono" key={sol}>
        {sol} SOL
      </span>
    </button>
  );
}
