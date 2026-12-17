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
import { play as sfx } from "@/lib/sfx";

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
  /** Action currently in flight, if any. */
  pending?: "open" | "close" | "extract" | null;
  /** Server minus device clock in ms (0 when unknown). */
  clockSkew?: number;
  /** Practice run: no entry, no payout, a sparring bot on the same clock. */
  practice?: boolean;
  /** Bot equity in credits (practice only). */
  botLoot?: number;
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
  pending = null,
  clockSkew = 0,
  practice = false,
  botLoot,
}: Props) {
  const now = useNow(250) + clockSkew;
  const busy = pending !== null;
  const [askExit, setAskExit] = useState(false);
  const options = leverageOptionsFor(run.maxLeverage);
  // Default to the top chip: with real price volatility, low leverage
  // cannot move the loot enough to clear anything.
  const [leverage, setLeverage] = useState(options[options.length - 1]);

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
  // Hidden-loot vaults only hide the readout while a position is open, as the
  // brief promises: close it to see your equity and what EXTRACT pays.
  const hidden = Boolean(vault.hiddenLoot) && open;
  // Extracting with a position open auto-closes it and charges the order
  // (trade cost + hold drain); if that runs the clock out, it locks instead.
  const extractLocks =
    open &&
    now + run.costMs + Math.max(0, now - run.entryAt) * run.drain >= run.deadline;
  const multiplier = extractLocks ? 0 : Math.min(equity / BANKROLL, vault.capBps / 10_000);
  const payout = vault.entry * multiplier;
  const delta = equity - run.bankroll;

  const expired = left <= 0;

  // Countdown ticks for the last 5 seconds (pitch rises as time runs out).
  const lastTick = useRef(-1);
  useEffect(() => {
    if (run.status !== "open") return;
    if (left > 5000 || left <= 0) {
      lastTick.current = -1;
      return;
    }
    const sec = Math.ceil(left / 1000);
    if (sec !== lastTick.current) {
      lastTick.current = sec;
      sfx("tick", Math.max(0, 5 - sec));
    }
  }, [left, run.status]);

  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;
  // Retry until the run actually closes: the parent ignores the call while a
  // transaction is in flight, and a one-shot call would leave the screen stuck.
  useEffect(() => {
    if (!expired || run.status !== "open") return;
    onExpireRef.current();
    const id = setInterval(() => onExpireRef.current(), 700);
    return () => clearInterval(id);
  }, [expired, run.status]);

  const locked = expired || run.status !== "open";

  return (
    <main className="run">
      <header className="run-top">
        <button
          type="button"
          className="back"
          onClick={() => (run.status === "open" ? setAskExit(true) : onExit())}
          aria-label="Leave the vault"
        >
          ←
        </button>
        <div className="run-title">
          <span className="vm-name">{vault.name}</span>
          <span className="vm-asset mono">{practice ? "PRACTICE" : vault.asset}</span>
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
          {practice && typeof botLoot === "number" && (
            <span className="bot mono">BOT · {formatLoot(botLoot)}</span>
          )}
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
            <button
              type="button"
              className="close"
              onClick={onClose}
              disabled={locked || busy}
            >
              {pending === "close" ? "…" : "CLOSE"}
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
                disabled={locked || busy}
              >
                {pending === "open" ? "…" : "LONG"}
              </button>
              <button
                type="button"
                className="side-btn short"
                onClick={() => onOpen(-1, leverage)}
                disabled={locked || busy}
              >
                {pending === "open" ? "…" : "SHORT"}
              </button>
            </div>
          </>
        )}

        <button
          type="button"
          className="extract"
          onClick={onExtract}
          disabled={locked || busy}
          aria-busy={pending === "extract" || undefined}
        >
          <span>{pending === "extract" ? "EXTRACTING…" : "EXTRACT"}</span>
          <span className="mono pay">
            {practice ? "FREE" : hidden ? "???" : formatSolExact(payout)}
          </span>
        </button>
      </section>

      {askExit && (
        <div className="leave" role="dialog" aria-modal="true" aria-label="Leave the vault">
          <div className="leave-card">
            <p className="leave-title">LEAVE THE VAULT?</p>
            <p className="leave-copy mono">
              {practice ? "PRACTICE: NOTHING AT STAKE." : "YOUR ENTRY STAYS WITH THE HOUSE."}
            </p>
            <div className="leave-actions">
              <button type="button" className="ghost" onClick={() => setAskExit(false)}>
                STAY
              </button>
              <button type="button" className="cta" onClick={onExit}>
                LEAVE
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
