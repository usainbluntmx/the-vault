"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { buzz, play as sfx, unlockAudio } from "@/lib/sfx";
import AuthScreen from "./AuthScreen";
import DoorScreen from "./DoorScreen";
import Guide from "./Guide";
import LeaderboardScreen from "./LeaderboardScreen";
import MapScreen from "./MapScreen";
import PracticeResult from "./PracticeResult";
import ProfileScreen from "./ProfileScreen";
import ResultScreen from "./ResultScreen";
import RunScreen from "./RunScreen";
import type { PriceSample } from "./Chart";
import { PracticeBot } from "@/lib/bot";
import { track } from "@/lib/analytics";
import {
  BANKROLL,
  closePosition,
  createRun,
  equityOf,
  extractRun,
  lockdownRun,
  openPosition,
  type Run,
  type Side,
} from "@/lib/game";
import type { Progress } from "@/lib/progress";
import { VAULTS, type CustomConfig, type Vault } from "@/lib/vaults";
import { ApiError, claimFaucet, getMe, serverNow, type Me } from "@/lib/api";
import type { RunView, SettleResult } from "@/lib/runClient";

/** Chain client is imported on demand so /play's first load skips Anchor + web3.js. */
const rc = () => import("@/lib/runClient");

type Screen =
  | { kind: "map" }
  | { kind: "profile" }
  | { kind: "board" }
  | { kind: "door"; vault: Vault }
  | { kind: "run"; vault: Vault; ctx: RunView }
  | { kind: "practice"; vault: Vault; custom?: CustomConfig }
  | { kind: "practiceResult"; vault: Vault; mine: Run; bot: Run; custom?: CustomConfig }
  | {
      kind: "result";
      vault: Vault;
      run: Run;
      cleared: boolean;
      best: number;
      paid: number;
      bonus: number;
      entry: number;
      leverage?: number;
      sideUsed?: 1 | -1;
      links: { start?: string; settle?: string; orders: string[] };
    };

const ERROR_TEXT: Record<string, string> = {
  unauth: "SESSION EXPIRED",
  house_low: "THE HOUSE IS LOW",
  faucet_low: "FAUCET EMPTY",
  delegation_timeout: "THE VAULT WAS SLOW",
  settle_timeout: "SETTLE TIMED OUT",
  not_delegated: "RUN NOT LIVE",
  tx_failed: "TRANSACTION FAILED",
  vault_missing: "VAULT NOT FOUND",
  bad_session: "BAD SESSION KEY",
  locked: "CLEAR THE AUDITOR FIRST",
  already_settled: "ALREADY SETTLED",
  run_not_open: "RUN CLOSED",
  bad_custom: "PICK VALID TERMS",
  low_balance: "NOT ENOUGH SOL",
  faucet_failed: "FAUCET FAILED",
  already_funded: "ALREADY FUNDED",
  cooldown: "FAUCET COOLDOWN",
  balance_ok: "BALANCE ABOVE ENTRY",
  not_eligible: "NOT ELIGIBLE",
  network: "NO SIGNAL",
  tx_unconfirmed: "NOT CONFIRMED",
  too_many: "SLOW DOWN",
  bad_tx: "BAD EXTRACT REQUEST",
  wallet_missing: "WALLET DISCONNECTED",
  wallet_signed: "WALLET SIGNS THIS RUN",
  tx_not_found: "TX NOT FOUND",
  server_error: "SERVER ERROR, TRY AGAIN",
};

function progressFrom(me: Me): Progress {
  const p: Progress = { best: {}, cleared: [] };
  const raw = me.progress;
  if (!raw) return p;
  raw.best.forEach((v, i) => {
    if (v > 0) p.best[i] = v / 1e9;
  });
  for (let i = 0; i < 8; i++) if ((raw.cleared >> i) & 1) p.cleared.push(i);
  return p;
}

function toRun(vault: Vault, ctx: RunView): Run {
  return {
    vaultId: vault.id,
    status: ctx.status,
    bankroll: ctx.bankroll || BANKROLL,
    realized: ctx.realized,
    side: ctx.side,
    notional: ctx.notional,
    entryPrice: ctx.entryPrice,
    entryAt: ctx.startTs,
    deadline: ctx.deadline,
    totalMs: Math.max(1, ctx.deadline - ctx.startTs),
    costMs: ctx.costSecs * 1000,
    drain: ctx.drainSecs,
    capBps: ctx.capBps,
    clearBps: ctx.clearBps,
    maxLeverage: ctx.maxLeverage,
    trades: ctx.trades,
    equityAtEnd: 0,
  };
}

function useLivePrice(
  asset: string,
  fast: boolean,
  epoch: number,
  enabled: boolean,
  erUrl?: string,
) {
  const [price, setPrice] = useState(0);
  const [samples, setSamples] = useState<PriceSample[]>([]);
  const lastEpoch = useRef(epoch);
  const lastSeen = useRef(0);

  // New run: keep one seed point with the live print we already have so the
  // chart never opens blank while the first rollup read lands (the run clock
  // is already ticking by then).
  useEffect(() => {
    if (lastEpoch.current !== epoch) {
      lastEpoch.current = epoch;
      const p = lastSeen.current;
      setSamples(p > 0 ? [{ t: Date.now(), p }] : []);
    }
  }, [epoch]);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // The on-chain feed updates once per second and lands ~150 ms after its
    // publish_time; the poll only needs to be fast enough not to add a visible
    // delay on top (140 ms fixed-rate ≈ 70 ms average wait).
    const interval = fast ? 140 : 2500;
    const tick = async () => {
      const started = Date.now();
      const { readLivePrice } = await rc();
      const p = await readLivePrice(asset, erUrl).catch(() => null);
      if (alive && p && p > 0 && p !== last) {
        last = p;
        lastSeen.current = p;
        setPrice(p);
        setSamples((s) => [...s.slice(-420), { t: Date.now(), p }]);
      }
      // Chained timeout at a fixed rate: subtract the read's own duration so
      // a slow round trip does not stretch the period (and never poll faster
      // than the read itself when the endpoint is slow).
      if (alive) timer = setTimeout(tick, Math.max(0, interval - (Date.now() - started)));
    };
    tick();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [asset, fast, enabled, erUrl]);

  return { price, samples };
}

export default function Game() {
  const [me, setMe] = useState<Me | null>(null);
  const [screen, setScreen] = useState<Screen>({ kind: "map" });
  const [progress, setProgress] = useState<Progress>({ best: {}, cleared: [] });
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<"enter" | "open" | "close" | "extract" | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [guide, setGuide] = useState(false);
  /** Run saved in sessionStorage that belongs to this wallet (RESUME banner on the map). */
  const [savedRun, setSavedRun] = useState<RunView | null>(null);
  const [skew, setSkew] = useState(0);
  const lastCustom = useRef<CustomConfig | undefined>(undefined);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Practice mode (off-chain, vs bot): the live run lives in a ref so the
  // 250 ms tick and the button handlers always act on the latest state.
  const [pRun, setPRun] = useState<Run | null>(null);
  const [pBot, setPBot] = useState<Run | null>(null);
  const pRunRef = useRef<Run | null>(null);
  const pBotRef = useRef<PracticeBot | null>(null);
  const priceRef = useRef(0);

  const flash = useCallback((msg: string) => {
    setNotice(msg);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 4000);
  }, []);

  const refresh = useCallback(async () => {
    const m = await getMe().catch(() => null);
    setMe(m ?? { signedIn: false });
    if (m?.signedIn) setProgress(progressFrom(m));
    return m;
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Correct the device clock against the server so the run timer matches the
  // chain deadline even on a phone with drifting time.
  const syncClock = useCallback(async () => {
    const n = await serverNow();
    if (n !== null) setSkew(n - Date.now());
  }, []);
  useEffect(() => {
    syncClock();
  }, [syncClock]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen.kind]);

  // First visit after sign-in: show the how-to-play sheet once.
  useEffect(() => {
    if (!me?.signedIn) return;
    try {
      if (!localStorage.getItem("vault_guide_v1")) {
        setGuide(true);
        track("guide_open");
      }
    } catch {
      /* private mode: skip the guide flag */
    }
  }, [me?.signedIn]);

  // Keep the wallet chip fresh when coming back to the map or a vault door.
  useEffect(() => {
    if (screen.kind !== "run" && screen.kind !== "result") refresh();
  }, [screen.kind, refresh]);

  const closeGuide = useCallback(() => {
    setGuide(false);
    try {
      localStorage.setItem("vault_guide_v1", "1");
    } catch {
      /* ignore */
    }
  }, []);

  const asset =
    screen.kind === "map" || screen.kind === "profile" || screen.kind === "board"
      ? "SOL"
      : screen.vault.asset;
  const inRun = screen.kind === "run" || screen.kind === "practice";
  // Warm the live feed on the vault door too, so the run opens with a price
  // already on screen instead of a blank chart and a ticking clock.
  const feedOn = inRun || screen.kind === "door";
  const { price, samples } = useLivePrice(
    asset,
    inRun,
    epoch,
    feedOn,
    screen.kind === "run" ? screen.ctx.erUrl : undefined,
  );
  priceRef.current = price || (screen.kind === "run" ? screen.ctx.entryPrice : 0);

  // Web Audio needs a user gesture on mobile; the first tap anywhere unlocks it.
  useEffect(() => {
    const on = () => unlockAudio();
    window.addEventListener("pointerdown", on, { once: true, passive: true });
    return () => window.removeEventListener("pointerdown", on);
  }, []);

  const fail = useCallback(
    (e: unknown) => {
      const code = e instanceof ApiError ? e.code : "";
      flash(ERROR_TEXT[code] ?? "NO SIGNAL");
    },
    [flash],
  );

  async function enter(vault: Vault, custom?: CustomConfig) {
    if (!me?.address || busy) return;
    setBusy(true);
    setPending("enter");
    lastCustom.current = custom;
    try {
      setEpoch((x) => x + 1);
      syncClock();
      const ctx = await (await rc()).startLiveRun(vault, me.address, custom, Boolean(me.external));
      sfx("open");
      buzz(12);
      setScreen({ kind: "run", vault, ctx });
      track("run_start", { vault: vault.id });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  async function open(side: Side, leverage: number) {
    if (screen.kind !== "run" || busy) return;
    setBusy(true);
    setPending("open");
    try {
      const ctx = await (await rc()).liveOpen(screen.ctx, side, leverage);
      sfx("open");
      buzz(12);
      setScreen({ ...screen, ctx });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  async function finish(call: () => Promise<SettleResult>, vault: Vault, ctx: RunView) {
    const s = await call();
    const extracted = s.status === "extracted";
    track(extracted ? "run_extract" : "run_lock", { vault: vault.id });
    if (extracted) {
      sfx("extract");
      buzz([15, 40, 25]);
    } else {
      sfx("lockdown");
      buzz([70, 50, 70]);
    }
    const run: Run = {
      ...toRun(vault, ctx),
      status: extracted ? "extracted" : "locked",
      equityAtEnd: s.equity / 1e9,
      endReason: extracted ? "manual" : ctx.deadline <= Date.now() + skew ? "time" : "liquidation",
    };
    const best = s.best / 1e9;
    setScreen({
      kind: "result",
      vault,
      run,
      cleared: s.cleared,
      best,
      paid: s.paid ?? s.payout ?? 0,
      bonus: s.bonus ?? 0,
      entry: s.entryFee ?? vault.entryLamports,
      leverage: ctx.leverage,
      sideUsed: ctx.sideUsed,
      links: {
        start: ctx.startSig,
        settle: s.sig,
        orders: [...(ctx.orderSigs ?? []), ...(s.erSigs ?? [])],
      },
    });
    setProgress((p) => ({
      best: { ...p.best, [vault.id]: Math.max(p.best[vault.id] ?? 0, best) },
      cleared:
        s.cleared && !p.cleared.includes(vault.id) ? [...p.cleared, vault.id] : p.cleared,
    }));
    refresh();
  }

  async function close() {
    if (screen.kind !== "run" || busy) return;
    setBusy(true);
    setPending("close");
    const { vault, ctx } = screen;
    try {
      const next = await (await rc()).liveClose(ctx);
      sfx("close");
      buzz(8);
      setScreen({ ...screen, ctx: next });
      if (next.status === "locked") {
        await finish(async () => (await rc()).liveLockdown(next), vault, next);
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  async function extract() {
    if (screen.kind !== "run" || busy) return;
    setBusy(true);
    setPending("extract");
    const { vault, ctx } = screen;
    try {
      await finish(async () => (await rc()).liveExtract(ctx), vault, ctx);
    } catch (e) {
      // Recover from the run's real on-chain state instead of blindly locking
      // down: if the extract landed but commit/settle failed we finish it as
      // EXTRACTED; only an actually expired open run is locked.
      try {
        const res = await (await rc()).liveResume(ctx);
        if (res) {
          await finish(async () => res, vault, ctx);
        } else {
          fail(e);
        }
      } catch {
        fail(e);
      }
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  /* ------------------------------ practice ------------------------------ */

  function startPractice(vault: Vault, custom?: CustomConfig) {
    // Forge practice mirrors the terms chosen at the door (leverage + clock).
    const eff: Vault = custom
      ? { ...vault, leverage: custom.leverage, duration: custom.durationSecs }
      : vault;
    const now = Date.now();
    const mine = createRun(eff, now);
    const bot = new PracticeBot(eff, createRun(eff, now), now, (now ^ (vault.id * 7919)) >>> 0);
    pRunRef.current = mine;
    pBotRef.current = bot;
    setPRun(mine);
    setPBot(bot.run);
    setEpoch((x) => x + 1);
    setScreen({ kind: "practice", vault, custom });
    track("practice_start", { vault: vault.id });
  }

  function setPracticeRun(next: Run) {
    pRunRef.current = next;
    setPRun(next);
  }

  function practiceOpen(side: Side, leverage: number) {
    const run = pRunRef.current;
    const p = priceRef.current;
    if (!run || run.status !== "open" || !p) return;
    const next = openPosition(run, side, leverage, p, Date.now());
    if (next !== run) {
      sfx("open");
      buzz(12);
      setPracticeRun(next);
    }
  }

  function practiceClose() {
    const run = pRunRef.current;
    const p = priceRef.current;
    if (!run || run.status !== "open" || !p) return;
    const next = closePosition(run, p, Date.now());
    if (next !== run) {
      sfx("close");
      buzz(8);
      setPracticeRun(next);
    }
  }

  function practiceExtract() {
    const run = pRunRef.current;
    const p = priceRef.current;
    if (!run || run.status !== "open" || !p) return;
    const next = extractRun(run, p, Date.now());
    sfx(next.status === "extracted" ? "extract" : "lockdown");
    buzz(next.status === "extracted" ? [15, 40, 25] : [70, 50, 70]);
    setPracticeRun(next);
  }

  function practiceExpire() {
    const run = pRunRef.current;
    if (!run || run.status !== "open") return;
    if (run.deadline <= Date.now()) setPracticeRun(lockdownRun(run, "time"));
  }

  // Advance the practice bot and lock the player's run when the clock runs out.
  useEffect(() => {
    if (screen.kind !== "practice") return;
    const id = setInterval(() => {
      const run = pRunRef.current;
      if (!run || run.status !== "open") return;
      const now = Date.now();
      const p = priceRef.current;
      const bot = pBotRef.current;
      if (bot && p > 0) {
        const nextBot = bot.onPrice(p, now);
        if (nextBot !== pBot) setPBot(nextBot);
      }
      if (run.deadline <= now) setPracticeRun(lockdownRun(run, "time"));
    }, 250);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen.kind]);

  // Move to the practice result once the player's run closes.
  useEffect(() => {
    if (screen.kind !== "practice") return;
    if (!pRun || pRun.status === "open") return;
    const bot = pBotRef.current;
    if (!bot) return;
    bot.finish(priceRef.current, Date.now());
    const botRun = bot.run;
    setPBot(botRun);
    const win = pRun.equityAtEnd > (botRun.equityAtEnd || 0);
    track("practice_finish", { vault: screen.vault.id, win });
    setScreen({ kind: "practiceResult", vault: screen.vault, mine: pRun, bot: botRun, custom: screen.custom });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pRun, screen]);

  async function retryFaucet() {
    if (busy) return;
    setBusy(true);
    try {
      await claimFaucet();
      await refresh();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function expire() {
    if (screen.kind !== "run" || busy) return;
    setBusy(true);
    setPending("extract");
    try {
      await finish(async () => (await rc()).liveLockdown(screen.ctx), screen.vault, screen.ctx);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  // Resume a run left behind by a reload/tab restore (session key lives in
  // sessionStorage). If time is up, settle it as locked so it isn't orphaned.
  const resumed = useRef(false);
  useEffect(() => {
    if (!me?.signedIn || resumed.current) return;
    resumed.current = true;
    (async () => {
      const c = await rc();
      const saved = c.loadRun();
      if (!saved) return;
      // A saved run belongs to the wallet that started it: never resume
      // someone else's run on a shared device.
      if (saved.player !== me.address) {
        c.clearRun();
        return;
      }
      const vault = VAULTS.find((v) => v.id === saved.vaultId);
      if (!vault) {
        c.clearRun();
        return;
      }
      try {
        const view = await c.refreshRunView(saved);
        if (view.status === "open" && Date.now() + skew < view.deadline) {
          setEpoch((x) => x + 1);
          setScreen({ kind: "run", vault, ctx: view });
          return;
        }
        const res = await c.liveResume(view);
        if (!res) return;
        await finish(async () => res, vault, view);
      } catch {
        // Run already settled (e.g. by the sweep) or the read failed: ask the
        // settle API — it returns the stored result when the run is gone.
        try {
          const res = await c.liveResume(saved);
          if (res) {
            c.clearRun();
            await finish(async () => res, vault, saved);
          }
        } catch {
          // Leave the saved run in place: the server sweep will settle it.
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.signedIn]);

  // Surface a saved live run on the map: leaving with ← is not a dead end.
  useEffect(() => {
    if (!me?.signedIn || !me.address) {
      setSavedRun(null);
      return;
    }
    if (screen.kind !== "map") return;
    let alive = true;
    rc()
      .then((c) => {
        if (!alive) return;
        const s = c.loadRun();
        if (s && s.player !== me.address) {
          c.clearRun();
          setSavedRun(null);
          return;
        }
        setSavedRun(s);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [screen.kind, me?.signedIn, me?.address]);

  async function resumeSaved(saved: RunView) {
    if (busy) return;
    const vault = VAULTS.find((v) => v.id === saved.vaultId);
    if (!vault) {
      (await rc()).clearRun();
      setSavedRun(null);
      return;
    }
    setBusy(true);
    try {
      const c = await rc();
      const view = await c.refreshRunView(saved);
      if (view.status === "open" && Date.now() + skew < view.deadline) {
        setEpoch((x) => x + 1);
        setSavedRun(null);
        setScreen({ kind: "run", vault, ctx: view });
        return;
      }
      const res = await c.liveResume(view);
      setSavedRun(null);
      if (res) await finish(async () => res, vault, view);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  if (!me) {
    return <main className="shell" />;
  }

  if (!me.signedIn) {
    return (
      <>
        <AuthScreen
          onAuthed={async () => {
            await refresh();
            setScreen({ kind: "map" });
          }}
        />
        {notice && <div className="notice">{notice}</div>}
      </>
    );
  }

  let view: React.ReactNode = null;

  if (screen.kind === "map") {
    view = (
      <MapScreen
        progress={progress}
        address={me.address}
        lamports={me.balance}
        stats={me.stats}
        runs={me.progress?.runs}
        onPick={(vault) => setScreen({ kind: "door", vault })}
        onGuide={() => setGuide(true)}
        onProfile={() => setScreen({ kind: "profile" })}
        onBoard={() => setScreen({ kind: "board" })}
      />
    );
  } else if (screen.kind === "profile") {
    view = (
      <ProfileScreen
        email={me.email}
        external={me.external}
        address={me.address}
        lamports={me.balance}
        stats={me.stats}
        runs={Math.max(me.stats?.runs ?? 0, me.progress?.runs ?? 0)}
        progress={progress}
        onBack={() => setScreen({ kind: "map" })}
        onRanks={() => setScreen({ kind: "board" })}
        onGuide={() => setGuide(true)}
        onEmailChanged={refresh}
        funded={me.funded}
        faucetAt={me.faucetAt}
        onFaucet={refresh}
      />
    );
  } else if (screen.kind === "board") {
    view = (
      <LeaderboardScreen
        onBack={() => setScreen({ kind: "map" })}
        onProfile={() => setScreen({ kind: "profile" })}
        onGuide={() => setGuide(true)}
      />
    );
  } else if (screen.kind === "door") {
    view = (
      <DoorScreen
        vault={screen.vault}
        best={progress.best[screen.vault.id] ?? 0}
        address={me.address}
        lamports={me.balance}
        onEnter={(custom) => enter(screen.vault, custom)}
        onPractice={(custom) => startPractice(screen.vault, custom)}
        onBack={() => setScreen({ kind: "map" })}
        busy={pending === "enter"}
      />
    );
  } else if (screen.kind === "run") {
    const run = toRun(screen.vault, screen.ctx);
    view = (
      <RunScreen
        key={`${screen.vault.id}-${screen.ctx.nonce}`}
        vault={screen.vault}
        run={run}
        price={price || screen.ctx.entryPrice}
        samples={samples}
        onOpen={open}
        onClose={close}
        onExtract={extract}
        onExpire={expire}
        onExit={() => {
          // Keep the saved nonce: the run is still live on chain and the sweep
          // (or a reload) can still settle it. The stake dialog already warned.
          setScreen({ kind: "map" });
        }}
        pending={pending === "enter" ? null : pending}
        clockSkew={skew}
      />
    );
  } else if (screen.kind === "practice") {
    const run = pRun;
    if (run) {
      view = (
        <RunScreen
          key={`practice-${screen.vault.id}-${run.deadline}`}
          vault={screen.vault}
          run={run}
          price={price}
          samples={samples}
          onOpen={practiceOpen}
          onClose={practiceClose}
          onExtract={practiceExtract}
          onExpire={practiceExpire}
          onExit={() => setScreen({ kind: "door", vault: screen.vault })}
          pending={null}
          clockSkew={0}
          practice
          botLoot={pBot ? equityOf(pBot, price) : undefined}
        />
      );
    }
  } else if (screen.kind === "practiceResult") {
    view = (
      <PracticeResult
        vault={screen.vault}
        mine={screen.mine}
        bot={screen.bot}
        onRetry={() => startPractice(screen.vault, screen.custom)}
        onMap={() => setScreen({ kind: "map" })}
      />
    );
  } else {
    view = (
      <ResultScreen
        vault={screen.vault}
        run={screen.run}
        cleared={screen.cleared}
        best={screen.best}
        paid={screen.paid}
        bonus={screen.bonus}
        entry={screen.entry}
        leverage={screen.leverage}
        sideUsed={screen.sideUsed}
        links={screen.links}
        onRetry={() => enter(screen.vault, lastCustom.current)}
        onMap={() => setScreen({ kind: "map" })}
      />
    );
  }

  const needsFunds = Boolean(me.signedIn && me.balance === 0 && !me.funded);

  return (
    <>
      {view}
      <Guide open={guide} onClose={closeGuide} />
      {needsFunds ? (
        <button type="button" className="notice notice-btn" onClick={retryFaucet} disabled={busy}>
          {busy ? "FUNDING…" : "RETRY FAUCET"}
        </button>
      ) : screen.kind === "map" && savedRun ? (
        <button
          type="button"
          className="notice notice-btn"
          style={{ borderColor: "rgba(198, 255, 61, 0.6)", color: "#c6ff3d" }}
          onClick={() => resumeSaved(savedRun)}
          disabled={busy}
        >
          {busy
            ? "RESUMING…"
            : `RESUME RUN · ${(VAULTS.find((v) => v.id === savedRun.vaultId)?.name ?? "THE VAULT").toUpperCase()}`}
        </button>
      ) : (
        notice && <div className="notice">{notice}</div>
      )}
    </>
  );
}
