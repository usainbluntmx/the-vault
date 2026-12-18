"use client";

import { formatPnl } from "@/lib/game";
import { useEffect, useState } from "react";
import { formatSolExact } from "@/lib/game";
import { dailyInfo, formatCountdown } from "@/lib/daily";
import Dock from "./Dock";

type SeasonRow = {
  rank: number;
  tag: string;
  net: number;
  runs: number;
  cleared: number;
  you: boolean;
};

type SeasonData = {
  rows: SeasonRow[];
  total: number;
  you: { rank: number; net: number; runs: number; cleared: number } | null;
};

type DayRow = {
  rank: number;
  tag: string;
  multiplier: number;
  runs: number;
  you: boolean;
};

type DayData = {
  period: "day";
  vaultId: number;
  vaultName: string;
  dayKey: string;
  resetsAt: number;
  rows: DayRow[];
  total: number;
  you: { rank: number; multiplier: number; runs: number } | null;
};

type Tab = "season" | "day";

type Props = {
  onBack: () => void;
  onProfile?: () => void;
  onGuide?: () => void;
  /** Optional preloaded standings (used for previews/tests). */
  initial?: SeasonData;
};

const signed = (lamports: number) =>
  `${lamports >= 0 ? "+" : "−"}${formatSolExact(Math.abs(lamports) / 1e9)}`;

export default function LeaderboardScreen({ onBack, onProfile, onGuide, initial }: Props) {
  const [tab, setTab] = useState<Tab>("season");
  const [season, setSeason] = useState<SeasonData | null>(initial ?? null);
  const [day, setDay] = useState<DayData | null>(null);
  const [err, setErr] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (tab === "season" && (initial || season)) return;
    if (tab === "day" && day) return;
    let alive = true;
    setErr(false);
    fetch(tab === "day" ? "/api/leaderboard?period=day" : "/api/leaderboard", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("http"))))
      .then((d) => {
        if (!alive) return;
        if (tab === "day") setDay(d as DayData);
        else setSeason(d as SeasonData);
      })
      .catch(() => {
        if (alive) setErr(true);
      });
    return () => {
      alive = false;
    };
  }, [tab, initial, season, day]);

  const loading = tab === "season" ? !season && !err : !day && !err;
  const daily = dailyInfo(now);
  const resetsIn = formatCountdown((day?.resetsAt ?? daily.resetsAt) - now);

  return (
    <main className="board">
      <header className="board-top">
        <button type="button" className="back" onClick={onBack} aria-label="Back to the map">
          ←
        </button>
        <div className="run-title">
          <span className="vm-name">{tab === "season" ? "GLOBAL RANKS" : "DAILY RANK"}</span>
          <span className="vm-asset mono">
            {tab === "season" ? "SEASON 1" : `TODAY · ${day?.vaultName ?? daily.vault.name}`}
          </span>
        </div>
      </header>

      <div className="board-tabs" role="tablist" aria-label="Ranking period">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "season"}
          className={`chip compact ${tab === "season" ? "on" : ""}`}
          onClick={() => setTab("season")}
        >
          SEASON
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "day"}
          className={`chip compact ${tab === "day" ? "on" : ""}`}
          onClick={() => setTab("day")}
        >
          TODAY
        </button>
      </div>

      {loading && <p className="board-state mono">LOADING…</p>}
      {err && <p className="board-state mono">NO SIGNAL · TRY AGAIN</p>}

      {tab === "season" && season && season.rows.length === 0 && (
        <p className="board-state mono">NO RUNS YET · BE THE FIRST</p>
      )}
      {tab === "day" && day && day.rows.length === 0 && (
        <p className="board-state mono">
          NO RUNS ON {day.vaultName.toUpperCase()} YET · SET TODAY&apos;S MARK
        </p>
      )}

      {tab === "season" && season && season.rows.length > 0 && (
        <ol className="board-list">
          {season.rows.map((r) => (
            <li key={r.rank} className={r.you ? "you" : ""}>
              <span className="board-rank mono">{String(r.rank).padStart(2, "0")}</span>
              <span className="board-who">
                <span className="board-tag mono">
                  {r.tag}
                  {r.you ? " · YOU" : ""}
                </span>
                <span className="board-sub mono">
                  {r.runs} RUNS · {r.cleared} CLEARED
                </span>
              </span>
              <span className={`board-net mono ${r.net >= 0 ? "up" : "down"}`}>
                {signed(r.net)}
              </span>
            </li>
          ))}
        </ol>
      )}

      {tab === "day" && day && day.rows.length > 0 && (
        <ol className="board-list">
          {day.rows.map((r) => (
            <li key={r.rank} className={r.you ? "you" : ""}>
              <span className="board-rank mono">{String(r.rank).padStart(2, "0")}</span>
              <span className="board-who">
                <span className="board-tag mono">
                  {r.tag}
                  {r.you ? " · YOU" : ""}
                </span>
                <span className="board-sub mono">{r.runs} RUNS TODAY</span>
              </span>
              <span className={`board-net mono ${r.multiplier >= 1 ? "up" : "down"}`}>
                {formatPnl(r.multiplier - 1)}
              </span>
            </li>
          ))}
        </ol>
      )}

      {tab === "season" && season?.you && !season.rows.some((r) => r.you) && (
        <div className="board-you">
          <span className="board-rank mono">{String(season.you.rank).padStart(2, "0")}</span>
          <span className="board-who">
            <span className="board-tag mono">YOU</span>
            <span className="board-sub mono">
              {season.you.runs} RUNS · {season.you.cleared} CLEARED
            </span>
          </span>
          <span className={`board-net mono ${season.you.net >= 0 ? "up" : "down"}`}>
            {signed(season.you.net)}
          </span>
        </div>
      )}

      {tab === "day" && day?.you && !day.rows.some((r) => r.you) && (
        <div className="board-you">
          <span className="board-rank mono">{String(day.you.rank).padStart(2, "0")}</span>
          <span className="board-who">
            <span className="board-tag mono">YOU</span>
            <span className="board-sub mono">{day.you.runs} RUNS TODAY</span>
          </span>
          <span className={`board-net mono ${day.you.multiplier >= 1 ? "up" : "down"}`}>
            {formatPnl(day.you.multiplier - 1)}
          </span>
        </div>
      )}

      {tab === "season" && season && !season.you && (
        <p className="board-state mono">PLAY A RUN TO ENTER THE RANKS</p>
      )}
      {tab === "day" && day && !day.you && (
        <p className="board-state mono">PLAY TODAY&apos;S VAULT TO ENTER THE DAILY RANK</p>
      )}
      {tab === "season" && season?.you && (
        <p className="fine">
          YOUR POSITION · #{season.you.rank} OF {season.total}
        </p>
      )}
      {tab === "day" && day && (
        <p className="fine">
          {day.you ? `YOUR POSITION · #${day.you.rank} OF ${day.total} · ` : ""}DAILY RESETS IN{" "}
          {resetsIn}
        </p>
      )}
      <Dock active="board" onMap={onBack} onProfile={onProfile} onGuide={onGuide} />
    </main>
  );
}
