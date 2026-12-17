/**
 * Share card: renders a run result into a 1080×1350 PNG on a canvas and hands
 * it to the native share sheet (iOS/Android) or downloads it (desktop).
 */

import { formatMultiplier } from "./game";

export type RunCard = {
  vaultName: string;
  vaultNum: string;
  extracted: boolean;
  reason: string;
  multiplier: number;
  equity: number;
  leverage?: number;
  sideUsed?: 1 | -1;
  paidSol: number;
  entrySol: number;
  bonusSol: number;
  netSol: number;
  cleared: boolean;
  dateLabel: string;
};

const W = 1080;
const H = 1350;
const INK = "#e8eef6";
const MUTED = "#7c8b9e";
const ACID = "#c6ff3d";
const ALARM = "#ff4d3d";
const MONO = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';
const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';

function sol(n: number): string {
  const abs = Math.abs(n);
  const digits = abs > 0 && abs < 0.001 ? 6 : 4;
  return `${n.toFixed(digits)} SOL`;
}

function background(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = "#05070c";
  ctx.fillRect(0, 0, W, H);
  // faint acid glow top-left
  const g = ctx.createRadialGradient(160, 140, 0, 160, 140, 760);
  g.addColorStop(0, "rgba(198, 255, 61, 0.10)");
  g.addColorStop(1, "rgba(198, 255, 61, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // frame
  ctx.strokeStyle = "#1a2230";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(48, 48, W - 96, H - 96, 36);
  ctx.stroke();
}

function brand(ctx: CanvasRenderingContext2D) {
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.font = `700 44px ${SANS}`;
  ctx.fillStyle = INK;
  ctx.fillText("THE ", 110, 150);
  const w = ctx.measureText("THE ").width;
  ctx.fillStyle = ACID;
  ctx.fillText("VAULT", 110 + w, 150);
  ctx.textAlign = "right";
  ctx.font = `500 22px ${MONO}`;
  ctx.fillStyle = MUTED;
  ctx.fillText("SOLANA × MAGICBLOCK", W - 110, 146);
}

function ledgerRow(
  ctx: CanvasRenderingContext2D,
  label: string,
  value: string,
  y: number,
  color = INK,
) {
  ctx.textAlign = "left";
  ctx.font = `500 30px ${MONO}`;
  ctx.fillStyle = MUTED;
  ctx.fillText(label, 120, y);
  ctx.textAlign = "right";
  ctx.font = `600 32px ${MONO}`;
  ctx.fillStyle = color;
  ctx.fillText(value, W - 120, y);
}

export function drawRunCard(d: RunCard): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");

  background(ctx);
  brand(ctx);

  const accent = d.extracted ? ACID : ALARM;

  // vault line
  ctx.textAlign = "left";
  ctx.font = `500 30px ${MONO}`;
  ctx.fillStyle = MUTED;
  ctx.fillText(`${d.vaultNum} · ${d.vaultName.toUpperCase()}`, 120, 300);
  if (d.cleared) {
    ctx.textAlign = "right";
    ctx.font = `700 24px ${MONO}`;
    ctx.fillStyle = ACID;
    ctx.fillText("VAULT CLEARED", W - 120, 300);
    ctx.textAlign = "left";
  }

  // verdict
  ctx.font = `700 92px ${SANS}`;
  ctx.fillStyle = accent;
  ctx.fillText(d.extracted ? "EXTRACTED" : "VAULT LOCKED", 112, 430);

  // multiplier (loot ratio, not leverage)
  ctx.font = `500 22px ${MONO}`;
  ctx.fillStyle = MUTED;
  ctx.fillText("LOOT MULTIPLIER", 116, 508);
  ctx.font = `700 220px ${SANS}`;
  ctx.fillStyle = d.extracted ? INK : ALARM;
  ctx.fillText(`${formatMultiplier(d.multiplier)}×`, 108, 690);

  // payout
  ctx.font = `600 56px ${MONO}`;
  ctx.fillStyle = d.extracted ? ACID : MUTED;
  ctx.fillText(d.extracted ? `+${sol(d.paidSol)}` : "PAYOUT 0.0000 SOL", 114, 790);

  // reason + position
  ctx.font = `500 26px ${MONO}`;
  ctx.fillStyle = MUTED;
  const pos = d.leverage && d.leverage > 0 ? ` · ${d.leverage}× ${d.sideUsed === -1 ? "SHORT" : "LONG"}` : "";
  ctx.fillText(`${d.reason} · ${Math.round(d.equity)} LOOT${pos}`, 114, 848);

  // divider
  ctx.strokeStyle = "#1a2230";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(120, 900);
  ctx.lineTo(W - 120, 900);
  ctx.stroke();

  // ledger
  let y = 965;
  ledgerRow(ctx, "ENTRY", `−${sol(d.entrySol)}`, y);
  y += 62;
  ledgerRow(ctx, "PAYOUT", `+${sol(Math.max(0, d.paidSol - d.bonusSol))}`, y);
  y += 62;
  if (d.bonusSol > 0) {
    ledgerRow(ctx, "FIRST CLEAR BONUS", `+${sol(d.bonusSol)}`, y, ACID);
    y += 62;
  }
  ledgerRow(ctx, "NET", `${d.netSol >= 0 ? "+" : "−"}${sol(Math.abs(d.netSol))}`, y, d.netSol >= 0 ? ACID : ALARM);

  // footer
  ctx.textAlign = "left";
  ctx.font = `500 24px ${MONO}`;
  ctx.fillStyle = MUTED;
  ctx.fillText("the-vault.zerotwolabs.xyz", 120, H - 150);
  ctx.textAlign = "right";
  ctx.fillText(d.dateLabel.toUpperCase(), W - 120, H - 150);
  ctx.textAlign = "center";
  ctx.font = `600 24px ${MONO}`;
  ctx.fillStyle = ACID;
  ctx.fillText("SOLANA DEVNET · TEST FUNDS", W / 2, H - 96);

  return canvas;
}

export async function shareRunCard(d: RunCard): Promise<"shared" | "saved" | "cancelled" | "error"> {
  try {
    const canvas = drawRunCard(d);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return "error";
    const slug = d.vaultName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const file = new File([blob], `the-vault-${slug}.png`, { type: "image/png" });
    const text = d.extracted
      ? `${formatMultiplier(d.multiplier)}× on ${d.vaultName} in THE VAULT. Extract before the clock hits zero.`
      : `The vault locked on me in ${d.vaultName}. Extract before the clock hits zero.`;
    const share = navigator as Navigator & {
      canShare?: (data: { files: File[] }) => boolean;
      share?: (data: { files?: File[]; text?: string; title?: string }) => Promise<void>;
    };
    if (share.share && share.canShare?.({ files: [file] })) {
      try {
        await share.share({ files: [file], text, title: "THE VAULT" });
        return "shared";
      } catch (e) {
        if ((e as Error)?.name === "AbortError") return "cancelled";
        // fall through to download
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return "saved";
  } catch {
    return "error";
  }
}
