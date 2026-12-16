"use client";

import { useEffect, useRef, useState } from "react";
import Chart, { type PriceSample } from "./Chart";
import {
  BANKROLL,
  equityOf,
  formatCredits,
  formatLoot,
  formatSolExact,
  timeLeftOf,
  type Run,
  type Side,
} from "@/lib/game";
import { leverageOptionsFor, type Vault } from "@/lib/vaults";

type Props = {
  vault: Vault;
  run: Run;
  price: number;
  samples: PriceSample[];
  onOpen: (side: Side, leverage: number) => void;
  onClose: () => void;
  onExtract: () => void;
  onExpire: () => void;
  onExit: () => void;
};

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** Eases a number toward its target every frame so readouts glide instead of snap. */
function useSmoothValue(target: number) {
  const [shown, setShown] = useState(target);
  const cur = useRef(target);
  const tgt = useRef(target);
  tgt.current = target;

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const t = tgt.current;
      const c = cur.current;
      const eps = Math.max(0.005, Math.abs(t) * 1e-5);
      if (Math.abs(t - c) > eps) {
        cur.current = c + (t - c) * 0.16;
        setShown(cur.current);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return shown;
}

export default function RunScreen({
  vault,
  run,
  price,
  samples,
  onOpen,
  onClose,
  onExtract,
  onExpire,
  onExit,
}: Props) {
  const now = useNow(100);
  const fired = useRef(false);
  const options = leverageOptionsFor(run.maxLeverage);
  const [leverage, setLeverage] = useState(options[0]);

  const shownPrice = useSmoothValue(price);
  const prevPrice = useRef(price);
  const tickDir = price > prevPrice.current ? "up" : price < prevPrice.current ? "down" : "";
  useEffect(() => {
    prevPrice.current = price;
  }, [price]);

  const left = timeLeftOf(run, now);
  const pct = Math.max(0, Math.min(1, left / run.totalMs));
  const equity = equityOf(run, shownPrice);
  const open = run.side !== 0;
  const hidden = Boolean(vault.hiddenLoot);
  const multiplier = Math.min(equity / BANKROLL, vault.capBps / 10_000);
  const payout = vault.entry * multiplier;
  const delta = equity - run.bankroll;

  useEffect(() => {
    if (left <= 0 && run.status === "open" && !fired.current) {
      fired.current = true;
      onExpire();
    }
  }, [left, run.status, onExpire]);

  const locked = left <= 0 || run.status !== "open";

  return (
    <main className="run">
      <header className="run-top">
        <button type="button" className="back" onClick={onExit} aria-label="Leave the vault">
          ←
        </button>
        <div className="run-title">
          <span className="vm-name">{vault.name}</span>
          <span className="vm-asset mono">{vault.asset}</span>
        </div>
        <div className="run-clock mono" data-danger={pct < 0.25 || undefined}>
          {Math.ceil(left / 1000)}s
        </div>
      </header>

      <Chart
        samples={samples}
        entry={open ? run.entryPrice : 0}
        side={run.side}
        asset={vault.asset}
      />

      <section className="readout">
        <div className="loot">
          <span className="loot-top">
            <span className="k">LOOT</span>
            {!hidden && delta !== 0 && (
              <span
                key={Math.round(delta * 100)}
                className={`loot-delta mono ${delta > 0 ? "up" : "down"}`}
              >
                {delta > 0 ? "+" : "−"}
                {Math.abs(delta).toFixed(2)}
              </span>
            )}
          </span>
          <span
            className={`v mono ${hidden ? "hidden" : delta > 0 ? "up" : delta < 0 ? "down" : ""}`}
          >
            {hidden ? "???" : formatLoot(equity)}
          </span>
        </div>
        <div className="readout-right">
          <span key={price} className={`price mono ${tickDir}`}>
            {shownPrice.toFixed(2)}
          </span>
          <span className="burn mono">−{vault.cost}s / order</span>
        </div>
      </section>

      <div className="clockbar" data-danger={pct < 0.25 || undefined}>
        <i key={run.trades} style={{ width: `${pct * 100}%` }} />
      </div>

      <section className="pad">
        {open ? (
          <div className="position">
            <div className="position-copy">
              <span className={`side ${run.side === 1 ? "long" : "short"}`}>
                {run.side === 1 ? "LONG" : "SHORT"}
              </span>
              <span className="mono pos-meta">
                {Math.round(run.notional / run.bankroll)}× @ {run.entryPrice.toFixed(2)}
              </span>
            </div>
            <button type="button" className="close" onClick={onClose} disabled={locked}>
              CLOSE
            </button>
          </div>
        ) : (
          <>
            <div className="lev" role="group" aria-label="Leverage">
              {options.map((x) => (
                <button
                  key={x}
                  type="button"
                  className={`chip ${x === leverage ? "on" : ""}`}
                  onClick={() => setLeverage(x)}
                >
                  {x}×
                </button>
              ))}
            </div>
            <div className="sides">
              <button
                type="button"
                className="side-btn long"
                onClick={() => onOpen(1, leverage)}
                disabled={locked}
              >
                LONG
              </button>
              <button
                type="button"
                className="side-btn short"
                onClick={() => onOpen(-1, leverage)}
                disabled={locked}
              >
                SHORT
              </button>
            </div>
          </>
        )}

        <button type="button" className="extract" onClick={onExtract} disabled={locked}>
          <span>EXTRACT</span>
          <span className="mono pay">{hidden ? "???" : formatSolExact(payout)}</span>
        </button>
      </section>
    </main>
  );
}
