"use client";

import { useEffect, useState } from "react";
import DoorScreen from "./DoorScreen";
import MapScreen from "./MapScreen";
import ResultScreen from "./ResultScreen";
import RunScreen from "./RunScreen";
import {
  createRun,
  closePosition,
  extractRun,
  isCleared,
  lockdownRun,
  openPosition,
  outcomeOf,
  type Run,
  type Side,
} from "@/lib/game";
import { useMockMarket } from "@/lib/price";
import {
  EMPTY_PROGRESS,
  loadProgress,
  saveResult,
  type Progress,
} from "@/lib/progress";
import type { Vault } from "@/lib/vaults";

type Screen =
  | { kind: "map" }
  | { kind: "door"; vault: Vault }
  | { kind: "run"; vault: Vault; run: Run }
  | { kind: "result"; vault: Vault; run: Run };

export default function Game() {
  const [screen, setScreen] = useState<Screen>({ kind: "map" });
  const [progress, setProgress] = useState<Progress>(EMPTY_PROGRESS);
  const [seed, setSeed] = useState(1);

  useEffect(() => {
    setProgress(loadProgress());
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen.kind]);

  const activeVault = screen.kind === "map" ? null : screen.vault;
  const { price, series } = useMockMarket(
    activeVault?.asset ?? "SOL",
    seed,
    screen.kind === "run",
  );

  function finish(vault: Vault, run: Run) {
    const outcome = outcomeOf(run, vault);
    setProgress(saveResult(vault.id, outcome.equity, isCleared(run)));
    setScreen({ kind: "result", vault, run });
  }

  function start(vault: Vault) {
    const nextSeed = Date.now();
    setSeed(nextSeed);
    setScreen({ kind: "run", vault, run: createRun(vault, nextSeed) });
  }

  function open(side: Side, leverage: number) {
    if (screen.kind !== "run") return;
    const next = openPosition(screen.run, side, leverage, price);
    if (next !== screen.run) setScreen({ ...screen, run: next });
  }

  function close() {
    if (screen.kind !== "run") return;
    const next = closePosition(screen.run, price);
    if (next.status === "locked") finish(screen.vault, next);
    else setScreen({ ...screen, run: next });
  }

  function extract() {
    if (screen.kind !== "run") return;
    finish(screen.vault, extractRun(screen.run, price));
  }

  function expire() {
    if (screen.kind !== "run") return;
    finish(screen.vault, lockdownRun(screen.run, "time"));
  }

  if (screen.kind === "map") {
    return <MapScreen progress={progress} onPick={(vault) => setScreen({ kind: "door", vault })} />;
  }

  if (screen.kind === "door") {
    return (
      <DoorScreen
        vault={screen.vault}
        best={progress.best[screen.vault.id] ?? 0}
        onEnter={() => start(screen.vault)}
        onBack={() => setScreen({ kind: "map" })}
      />
    );
  }

  if (screen.kind === "run") {
    return (
      <RunScreen
        key={`${screen.vault.id}-${seed}`}
        vault={screen.vault}
        run={screen.run}
        price={price}
        series={series}
        onOpen={open}
        onClose={close}
        onExtract={extract}
        onExpire={expire}
        onExit={() => setScreen({ kind: "map" })}
      />
    );
  }

  return (
    <ResultScreen
      vault={screen.vault}
      run={screen.run}
      cleared={isCleared(screen.run)}
      best={progress.best[screen.vault.id] ?? 0}
      onRetry={() => start(screen.vault)}
      onMap={() => setScreen({ kind: "map" })}
    />
  );
}
