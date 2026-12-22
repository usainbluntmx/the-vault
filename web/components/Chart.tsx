"use client";

import { memo, useEffect, useRef } from "react";
import { blendRgb, rgbCss } from "@/lib/chartColor";

export type PriceSample = { t: number; p: number };

type Props = {
  samples: PriceSample[];
  entry?: number;
  side?: 0 | 1 | -1;
  /**
   * Position PnL sign, independent of the side: true = in profit (acid),
   * false = in loss (alarm), null/undefined = flat (acid, the default look).
   */
  inProfit?: boolean | null;
  /** Asset ticker shown on the chart (SOL, BTC, ETH). */
  asset?: string;
  /** Practice run: same live feed, no SOL at stake. */
  practice?: boolean;
};

type Point = { x: number; y: number };
type Trail = {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(a: number, b: number, c: number, d: number, e: number, f: number): void;
  closePath(): void;
};

/** Visible time window of the chart; older samples scroll off the left edge. */
const WINDOW_MS = 24_000;
/** Right gutter reserved for y-axis prices and the live price pill. */
const PAD_R = 52;
/** Top band for the LIVE / source pills. */
const PAD_T = 30;
/** Bottom band for the time axis. */
const PAD_B = 18;
const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

/** Catmull-Rom through the points, emitted as cubic beziers. */
function trace(path: Trail, pts: Point[]) {
  path.moveTo(pts[0].x, pts[0].y);
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    path.bezierCurveTo(
      p1.x + (p2.x - p0.x) / 6,
      p1.y + (p2.y - p0.y) / 6,
      p2.x - (p3.x - p1.x) / 6,
      p2.y - (p3.y - p1.y) / 6,
      p2.x,
      p2.y,
    );
  }
}

function Chart({ samples, entry = 0, side = 0, inProfit, asset, practice }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dataRef = useRef<PriceSample[]>(samples);
  const scaleRef = useRef({ lo: 0, hi: 1, set: false });
  // Per-sample displayed value: each point glides toward its target, and the
  // newest one carries spring momentum so the head flows like a water wave.
  const dispRef = useRef<number[]>([]);
  const velRef = useRef(0);
  // 1 = acid (in profit), 0 = alarm (in loss); eased so a sign flip is a
  // short crossfade instead of a hard colour jump.
  const mixRef = useRef(inProfit === false ? 0 : 1);

  dataRef.current = samples;

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!wrap || !canvas || !ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const styles = getComputedStyle(document.documentElement);
    const acid = styles.getPropertyValue("--acid").trim() || "#c6ff3d";
    const alarm = styles.getPropertyValue("--alarm").trim() || "#ff4d3d";
    const lineColor = styles.getPropertyValue("--line").trim() || "#1a2230";
    const muted = styles.getPropertyValue("--muted").trim() || "#7c8b9e";
    // Flat (no position): keep the acid look. With a position open the line
    // follows the PnL sign (profit ↔ loss), whichever side it is on.
    const targetMix = inProfit === false ? 0 : 1;

    let w = 0;
    let h = 0;
    let dpr = 1;
    let raf = 0;

    const resize = () => {
      const r = wrap.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = Math.max(1, Math.floor(r.width));
      h = Math.max(1, Math.floor(r.height));
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    const draw = () => {
      raf = requestAnimationFrame(draw);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      mixRef.current += (targetMix - mixRef.current) * (reduced ? 1 : 0.18);
      const tone = blendRgb(alarm, acid, mixRef.current);
      const color = rgbCss(tone);

      const data = dataRef.current;
      if (!data.length) return;

      // Water-like motion: every displayed point chases its sample; the newest
      // one does it through a slightly underdamped spring so it ripples in.
      const disp = dispRef.current;
      if (disp.length > data.length) disp.length = data.length;
      if (!disp.length) {
        for (const s of data) disp.push(s.p);
        velRef.current = 0;
      }
      while (disp.length < data.length) {
        disp.push(disp.length ? disp[disp.length - 1] : data[disp.length].p);
      }
      const lastIdx = data.length - 1;
      if (reduced) {
        for (let i = 0; i <= lastIdx; i++) disp[i] = data[i].p;
        velRef.current = 0;
      } else {
        for (let i = 0; i < lastIdx; i++) {
          const target = data[i].p;
          const d = target - disp[i];
          // Snap exactly onto the sample instead of stopping 1e-5 relative
          // short of it ($0.9 on a BTC print).
          const near = Math.max(Math.abs(target) * 1e-9, 1e-12);
          disp[i] = Math.abs(d) <= near ? target : disp[i] + d * 0.3;
        }
        // Head spring: near-critical k=0.09/d=0.72 → 90 % of a tick in ~130 ms,
        // within ±5 % after ~300 ms with a small overshoot (~10 %) so the head
        // reads as a live feed (the old 33 % overshoot bounced past the print).
        const head = data[lastIdx].p;
        velRef.current = (velRef.current + (head - disp[lastIdx]) * 0.09) * 0.72;
        disp[lastIdx] += velRef.current;
        if (Math.abs(head - disp[lastIdx]) <= Math.max(Math.abs(head) * 1e-9, 1e-12)) {
          disp[lastIdx] = head;
          velRef.current = 0;
        }
      }

      // Time-based x axis: the whole line scrolls left every frame, even between ticks.
      const now = Date.now();
      // Grow the window from 9s to WINDOW_MS so a fresh run fills the chart, then scrolls.
      const span = Math.max(9_000, Math.min(WINDOW_MS, now - data[0].t + 800));
      // The plot leaves a right gutter for the price axis and the live pill so
      // the labels never sit on top of the line.
      const plotW = Math.max(1, w - PAD_R);
      const plotH = Math.max(1, h - PAD_T - PAD_B);
      const raw = data
        .map((s, i) => ({
          x: plotW - ((now - s.t) / span) * plotW,
          p: disp[i],
        }))
        .filter((q) => q.x > -40);
      if (!raw.length) return;

      const vals = raw.map((q) => q.p);
      if (entry > 0) vals.push(entry);
      let min = Math.min(...vals);
      let max = Math.max(...vals);
      if (max - min < 1e-9) max = min + Math.max(Math.abs(min) * 0.0005, 0.01);
      const pad = (max - min) * 0.22;
      const tLo = min - pad;
      const tHi = max + pad;
      const sc = scaleRef.current;
      if (!sc.set) {
        sc.lo = tLo;
        sc.hi = tHi;
        sc.set = true;
      } else if (reduced) {
        sc.lo = tLo;
        sc.hi = tHi;
      } else {
        sc.lo += (tLo - sc.lo) * 0.1;
        sc.hi += (tHi - sc.hi) * 0.1;
      }
      const range = sc.hi - sc.lo || 1;
      const yOf = (p: number) => PAD_T + (1 - (p - sc.lo) / range) * plotH;
      const pts: Point[] = raw.map((q) => ({
        x: Math.min(plotW, Math.max(0, q.x)),
        y: yOf(q.p),
      }));

      // Grid + price axis: the scale is auto-fitted to the window, so the y
      // labels are what tells the player a 0.1 % move is filling the screen.
      ctx.save();
      ctx.strokeStyle = lineColor;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 8]);
      for (const r of [0.25, 0.5, 0.75]) {
        const gy = PAD_T + plotH * r;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(plotW, gy);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.globalAlpha = 0.75;
      ctx.fillStyle = muted;
      ctx.font = `500 9px ${MONO}`;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      for (const frac of [0.08, 0.5, 0.92]) {
        const gy = PAD_T + plotH * frac;
        const val = sc.hi - ((gy - PAD_T) / plotH) * range;
        ctx.fillText(val.toFixed(2), w - 7, gy);
      }
      // Time axis: left = oldest visible sample, right = now.
      ctx.textBaseline = "alphabetic";
      ctx.globalAlpha = 0.55;
      ctx.font = `500 9px ${MONO}`;
      ctx.textAlign = "left";
      ctx.fillText(`−${Math.round(span / 1000)}s`, 2, h - 5);
      ctx.textAlign = "center";
      ctx.fillText(`−${Math.round(span / 2000)}s`, plotW / 2, h - 5);
      ctx.textAlign = "right";
      ctx.fillText("NOW", plotW - 2, h - 5);
      ctx.restore();

      // Entry line (label on the left, price pill on the right).
      if (entry > 0) {
        const ey = yOf(entry);
        ctx.save();
        ctx.strokeStyle = muted;
        ctx.globalAlpha = 0.85;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 5]);
        ctx.beginPath();
        ctx.moveTo(0, ey);
        ctx.lineTo(plotW, ey);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        ctx.fillStyle = muted;
        ctx.font = `600 10px ${MONO}`;
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        const ly = Math.min(h - PAD_B - 4, Math.max(PAD_T + 12, ey - 6));
        ctx.fillText(`ENTRY ${entry.toFixed(2)}`, 8, ly);
        ctx.restore();
      }

      if (pts.length > 1) {
        // Area
        const area = new Path2D();
        trace(area, pts);
        area.lineTo(pts[pts.length - 1].x, PAD_T + plotH);
        area.lineTo(pts[0].x, PAD_T + plotH);
        area.closePath();
        const breath = reduced ? 0 : Math.sin(performance.now() / 700) * 0.05;
        const grad = ctx.createLinearGradient(0, PAD_T, 0, PAD_T + plotH);
        grad.addColorStop(0, rgbCss(tone, 0.28 + breath));
        grad.addColorStop(1, rgbCss(tone, 0));
        ctx.fillStyle = grad;
        ctx.fill(area);

        // Line: soft glow pass, then crisp pass
        const line = new Path2D();
        trace(line, pts);
        ctx.save();
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.18;
        ctx.lineWidth = 6;
        ctx.stroke(line);
        ctx.globalAlpha = 1;
        ctx.lineWidth = 2;
        ctx.shadowColor = color;
        ctx.shadowBlur = 8;
        ctx.stroke(line);
        ctx.restore();
      }

      // Head: pulsing ring + glowing dot
      const head = pts[pts.length - 1];
      ctx.save();
      if (!reduced) {
        for (const offset of [0, 800]) {
          const phase = ((performance.now() + offset) % 1600) / 1600;
          ctx.globalAlpha = (1 - phase) * 0.5;
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(head.x, head.y, 4 + phase * 15, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 16;
      ctx.beginPath();
      ctx.arc(head.x, head.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Live price pill on the right axis, pinned to the head's row.
      const lastPrint = data[lastIdx].p;
      const pillText = lastPrint.toFixed(2);
      const pillY = Math.min(h - PAD_B - 10, Math.max(PAD_T + 10, head.y));
      ctx.save();
      ctx.font = `600 11px ${MONO}`;
      const tw = ctx.measureText(pillText).width;
      const bw = Math.min(PAD_R - 6, tw + 14);
      const bh = 18;
      const bx = plotW + 4;
      const by = pillY - bh / 2;
      ctx.fillStyle = "rgba(6, 10, 16, 0.92)";
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") ctx.roundRect(bx, by, bw, bh, 5);
      else ctx.rect(bx, by, bw, bh);
      ctx.fill();
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = color;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(pillText, bx + 6, pillY + 0.5);
      ctx.restore();
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [entry, side, inProfit]);

  const last = samples.length ? samples[samples.length - 1].p : 0;

  return (
    <div className="chart" ref={wrapRef} data-tone={inProfit === false ? "loss" : "profit"}>
      {asset && (
        <span className="chart-asset mono">
          <i aria-hidden="true" />
          {asset} · USD
        </span>
      )}
      <span className="chart-src mono">
        {practice ? "PRACTICE · LIVE PRICE" : "LIVE · PYTH LAZER"}
      </span>
      {!samples.length && (
        <span className="chart-wait mono">CONNECTING TO LIVE FEED…</span>
      )}
      <canvas
        ref={canvasRef}
        className="chart-svg"
        role="img"
        aria-label={
          last
            ? `Live ${asset ?? "price"} USD chart from Pyth Lazer, current ${last.toFixed(2)}`
            : `Live ${asset ?? "price"} price chart`
        }
      />
    </div>
  );
}

// Clock ticks re-render RunScreen 4x/s; keep the canvas out of those passes.
export default memo(Chart);
