"use client";

export type Progress = {
  /** Best extracted equity per vault id, in credits (`equity_at_end`), same as on-chain `PlayerProgress.best`. */
  best: Record<number, number>;
  cleared: number[];
};

// v2: `best` stores equity in credits (was the multiplier in v1).
const KEY = "vault:progress:v2";

export const EMPTY_PROGRESS: Progress = { best: {}, cleared: [] };

export function loadProgress(): Progress {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return EMPTY_PROGRESS;
    const data = JSON.parse(raw) as Progress;
    return {
      best: data.best ?? {},
      cleared: Array.isArray(data.cleared) ? data.cleared : [],
    };
  } catch {
    return EMPTY_PROGRESS;
  }
}

export function saveResult(
  vaultId: number,
  equity: number,
  cleared: boolean,
): Progress {
  const current = loadProgress();
  const best = { ...current.best };
  if (equity > (best[vaultId] ?? 0)) best[vaultId] = equity;
  const clearedSet = new Set(current.cleared);
  if (cleared) clearedSet.add(vaultId);
  const next: Progress = { best, cleared: [...clearedSet].sort((a, b) => a - b) };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode: the run still counts for this session */
  }
  return next;
}
