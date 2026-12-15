"use client";

import { useEffect, useRef, useState } from "react";

const BASE: Record<string, number> = {
  SOL: 74.2,
  BTC: 68_200,
  ETH: 2_540,
};

/** Deterministic PRNG so a run's chart is the same if we ever replay it. */
function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function history(asset: string, seed: number, points = 140): number[] {
  const rnd = mulberry32(seed);
  const base = BASE[asset] ?? BASE.SOL;
  let p = base * (0.995 + rnd() * 0.01);
  let v = 0;
  const out: number[] = [];
  for (let i = 0; i < points; i++) {
    v = v * 0.9 + (rnd() - 0.5) * p * 0.0011;
    p = Math.max(1, p + v);
    out.push(p);
  }
  // nudge the last point back to the live base so the run starts near it
  const drift = base / out[out.length - 1];
  return out.map((x, i) => x * (1 + (drift - 1) * (i / (points - 1))));
}

/**
 * Mock market used until the program is live. The shape is the same the real
 * feed will feed into the chart: a rolling series + the last price.
 */
export function useMockMarket(asset: string, seed: number, active: boolean) {
  const [series, setSeries] = useState<number[]>(() => history(asset, seed));
  const last = useRef(series[series.length - 1] ?? BASE[asset] ?? 1);
  const velocity = useRef(0);

  useEffect(() => {
    const next = history(asset, seed);
    last.current = next[next.length - 1];
    velocity.current = 0;
    setSeries(next);
  }, [asset, seed]);

  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => {
      const p = last.current;
      velocity.current = velocity.current * 0.9 + (Math.random() - 0.5) * p * 0.0013;
      const next = Math.max(1, p + velocity.current);
      last.current = next;
      setSeries((s) => [...s.slice(-179), next]);
    }, 250);
    return () => clearInterval(id);
  }, [active]);

  return { price: last.current, series };
}
