"use client";

import { useEffect, useRef, useState } from "react";
import Chart, { type PriceSample } from "./Chart";
import {
  BANKROLL,
  equityOf,
  formatPnl,
  formatSol,
  formatSolExact,
  pnlOfEquity,
  stakeOf,
  timeLeftOf,
  type Run,
  type Side,
} from "@/lib/game";
import type { Vault } from "@/lib/vaults";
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
      // Relative-only epsilon: an absolute floor (0.005 for SOL, 0.9 for BTC)
      // used to freeze the number (and anything derived from it) while the
      // price still moved — a $60 asset could sit half a cent stale forever.
      const eps = Math.max(1e-9, Math.abs(t) * 1e-7);
      const gap = Math.abs(t - c);
      if (gap > eps) {
        // 0.32/frame at 60 fps → ~95 % of the move in ~135 ms (was 0.16: ~290 ms),
        // still a glide between 1 Hz feed ticks without feeling delayed. The
        // last step snaps exactly onto the target so it never parks near it.
        const next = c + (t - c) * 0.32;
        cur.current = Math.abs(t - next) <= eps ? t : next;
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
  // Flash the clock cost next to the timer every time an order lands so a
  // sudden drop in the countdown has a visible cause.
  const [costFlash, setCostFlash] = useState(0);
  const seenTrades = useRef(run.trades);
  useEffect(() => {
    if (run.trades !== seenTrades.current) {
      seenTrades.current = run.trades;
      setCostFlash((n) => n + 1);
    }
  }, [run.trades]);

  const shownPrice = useSmoothValue(price);
  const prevPrice = useRef(price);
  const tickDir = price > prevPrice.current ? "up" : price < prevPrice.current ? "down" : "";
  useEffect(() => {
    prevPrice.current = price;
  }, [price]);

  const left = timeLeftOf(run, now);
  const pct = Math.max(0, Math.min(1, left / run.totalMs));
  // Money (equity, PnL, stake, payout) always comes from the raw feed price so
  // the colour and the numbers flip on the tick itself; the glide below is
  // only for the price readout text.
  const equity = equityOf(run, price);
  const open = run.side !== 0;
  // Chart line tone: the open position's own PnL sign (not realized), so a
  // LONG under its entry and a SHORT above its entry both read red.
  const inProfit = open && run.entryPrice > 0 ? run.side * (price - run.entryPrice) >= 0 : null;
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
  const stake = stakeOf(vault, equity);
  const pnl = pnlOfEquity(equity);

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
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    // Retry quickly at first, then back off: a dead ER must not hammer the API.
    const delays = [700, 2000, 5000];
    let attempt = 0;
    const tick = () => {
      if (cancelled) return;
      onExpireRef.current();
      timer = setTimeout(tick, delays[Math.min(attempt, delays.length - 1)]);
      attempt += 1;
    };
    timer = setTimeout(tick, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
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
          <span className="vm-asset mono">
            {practice ? "PRACTICE" : "LIVE"}
            <span className="vm-asset-long">
              {practice ? " · NO STAKE" : ` · ${vault.asset}`}
            </span>
          </span>
        </div>
        {costFlash > 0 && (
          <span key={costFlash} className="run-cost-flash mono" aria-hidden="true">
            −{vault.cost}s
          </span>
        )}
        <div className="run-clock mono" data-danger={pct < 0.25 || undefined}>
          {Math.ceil(left / 1000)}s
        </div>
      </header>

      <Chart
        samples={samples}
        entry={open ? run.entryPrice : 0}
        side={run.side}
        inProfit={inProfit}
        asset={vault.asset}
        practice={practice}
      />

      <section className="readout">
        <div className="loot">
          <span className="loot-top">
            <span className="k">STAKE</span>
            {!hidden && pnl !== 0 && (
              <span
                key={Math.round(pnl * 10000)}
                className={`loot-delta mono ${pnl > 0 ? "up" : "down"}`}
              >
                {formatPnl(pnl)}
              </span>
            )}
          </span>
          <span
            className={`v mono ${hidden ? "hidden" : pnl > 0 ? "up" : pnl < 0 ? "down" : ""}`}
          >
            {hidden ? "???" : formatSol(stake)}
          </span>
        </div>
        <div className="readout-right">
          <span key={price} className={`price mono ${tickDir}`}>
            {price > 0 ? shownPrice.toFixed(2) : "—"}
          </span>
          <span className="burn mono">−{vault.cost}s / order</span>
          {practice && typeof botLoot === "number" && (
            <span className="bot mono">BOT · {formatPnl(pnlOfEquity(botLoot))}</span>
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
            {/* One fixed leverage per vault: no dial to fiddle with mid-run. */}
            <div className="lev" aria-label="Leverage">
              <span className="chip on">{run.maxLeverage}×</span>
              {run.trades === 0 && !practice && (
                <span className="run-hint mono">TAP LONG OR SHORT TO OPEN</span>
              )}
            </div>
            <div className="sides">
              <button
                type="button"
                className="side-btn long"
                onClick={() => onOpen(1, run.maxLeverage)}
                disabled={locked || busy}
              >
                {pending === "open" ? "…" : "LONG"}
              </button>
              <button
                type="button"
                className="side-btn short"
                onClick={() => onOpen(-1, run.maxLeverage)}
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
              {practice ? "PRACTICE: NOTHING AT STAKE." : "YOUR STAKE STAYS WITH THE HOUSE."}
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
