"use client";

import { useEffect, useState } from "react";
import { formatSolExact } from "@/lib/game";
import Dock from "./Dock";

type Row = {
  rank: number;
  tag: string;
  net: number;
  runs: number;
  cleared: number;
  you: boolean;
};

type Data = {
  rows: Row[];
  total: number;
  you: { rank: number; net: number; runs: number; cleared: number } | null;
};

type Props = {
  onBack: () => void;
  onProfile?: () => void;
  onGuide?: () => void;
  /** Optional preloaded standings (used for previews/tests). */
  initial?: Data;
};

const signed = (lamports: number) =>
  `${lamports >= 0 ? "+" : "−"}${formatSolExact(Math.abs(lamports) / 1e9)}`;

export default function LeaderboardScreen({ onBack, onProfile, onGuide, initial }: Props) {
  const [data, setData] = useState<Data | null>(initial ?? null);
  const [err, setErr] = useState(false);

  useEffect(() => {
    if (initial) return;
    let alive = true;
    fetch("/api/leaderboard", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("http"))))
      .then((d: Data) => {
        if (alive) setData(d);
      })
      .catch(() => {
        if (alive) setErr(true);
      });
    return () => {
      alive = false;
    };
  }, [initial]);

  const rows = data?.rows ?? [];
  const you = data?.you ?? null;
  const youShown = rows.some((r) => r.you);

  return (
    <main className="board">
      <header className="board-top">
        <button type="button" className="back" onClick={onBack} aria-label="Back to the map">
          ←
        </button>
        <div className="run-title">
          <span className="vm-name">GLOBAL RANKS</span>
          <span className="vm-asset mono">SEASON 1</span>
        </div>
      </header>

      {!data && !err && <p className="board-state mono">LOADING…</p>}
      {err && <p className="board-state mono">NO SIGNAL · TRY AGAIN</p>}
      {data && rows.length === 0 && <p className="board-state mono">NO RUNS YET · BE THE FIRST</p>}

      {rows.length > 0 && (
        <ol className="board-list">
          {rows.map((r) => (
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

      {data && you && !youShown && (
        <div className="board-you">
          <span className="board-rank mono">{String(you.rank).padStart(2, "0")}</span>
          <span className="board-who">
            <span className="board-tag mono">YOU</span>
            <span className="board-sub mono">
              {you.runs} RUNS · {you.cleared} CLEARED
            </span>
          </span>
          <span className={`board-net mono ${you.net >= 0 ? "up" : "down"}`}>
            {signed(you.net)}
          </span>
        </div>
      )}

      {data && !you && <p className="board-state mono">PLAY A RUN TO ENTER THE RANKS</p>}
      {data && you && (
        <p className="fine">
          YOUR POSITION · #{you.rank} OF {data.total}
        </p>
      )}
      <Dock active="board" onProfile={onProfile} onBoard={undefined} onGuide={onGuide} />
    </main>
  );
}
