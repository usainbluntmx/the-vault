/**
 * Share card: renders a run result into a 1080×1350 PNG on a canvas and hands
 * it to the native share sheet (iOS/Android) or downloads it (desktop).
 *
 * Trading-card format: round PnL % (every operation in the vault, leverage
 * included), the vault's leverage and the asset that was traded — never the
 * SOL amounts, never entry/exit prices (the vault trades at market).
 */

import { formatPnl } from "./game.ts";

export type RunCard = {
  vaultName: string;
  vaultNum: string;
  /** Asset pair traded, e.g. "SOL / USD" (The Fog → "BTC / USD"). */
  asset?: string;
  extracted: boolean;
  reason: string;
  /** PnL of the run's operations as a fraction: (equity − 1,000) ÷ 1,000. */
  pnl: number;
  leverage?: number;
  sideUsed?: 1 | -1;
  cleared: boolean;
  dateLabel: string;
};

/** Pair label for a vault asset code: "BTC" → "BTC / USD"; empty for the locked teaser ("?"). */
export function assetPair(asset: string | undefined): string {
  if (!asset || asset === "?") return "";
  return `${asset} / USD`;
}

/**
 * Caption handed to the native share sheet (and used as the clipboard text):
 * result, leverage/side, the asset traded and the vault.
 */
export function shareCaption(
  d: Pick<RunCard, "vaultName" | "extracted" | "pnl" | "leverage" | "sideUsed" | "asset">,
): string {
  const lev =
    d.leverage && d.leverage > 0
      ? ` · ${d.leverage}× ${d.sideUsed === -1 ? "SHORT" : "LONG"}`
      : "";
  const asset = d.asset ? ` · ${d.asset}` : "";
  return d.extracted
    ? `${formatPnl(d.pnl)}${lev}${asset} on ${d.vaultName} in THE VAULT. Extract before the clock hits zero.`
    : `The vault locked on me in ${d.vaultName}${asset ? ` (${d.asset})` : ""}. Extract before the clock hits zero.`;
}

const W = 1080;
const H = 1350;
const INK = "#e8eef6";
const MUTED = "#7c8b9e";
const ACID = "#c6ff3d";
const ALARM = "#ff4d3d";
const MONO = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';
const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';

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

export function drawRunCard(d: RunCard): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");

  background(ctx);
  brand(ctx);

  const accent = d.extracted ? ACID : ALARM;
  const pnlColor = !d.extracted || d.pnl < 0 ? ALARM : ACID;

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

  // main number: PnL of every operation in the vault (leverage already baked in)
  ctx.font = `500 22px ${MONO}`;
  ctx.fillStyle = MUTED;
  ctx.fillText("ROUND PNL", 116, 520);
  ctx.font = `700 210px ${SANS}`;
  ctx.fillStyle = pnlColor;
  ctx.fillText(formatPnl(d.pnl), 108, 725);

  // leverage (left) and the asset traded (right)
  const showLev = Boolean(d.leverage && d.leverage > 0);
  const asset = d.asset ?? "";
  const levText = showLev ? `${d.leverage}× ${d.sideUsed === -1 ? "SHORT" : "LONG"}` : "";
  let levEnd = 0;
  if (showLev) {
    ctx.font = `500 22px ${MONO}`;
    ctx.fillStyle = MUTED;
    ctx.fillText("LEVERAGE", 116, 815);
    ctx.font = `700 86px ${MONO}`;
    ctx.fillStyle = ACID;
    ctx.fillText(levText, 110, 905);
    levEnd = 110 + ctx.measureText(levText).width;
  }
  if (asset) {
    // Right-aligned next to the leverage block; falls into the left slot when
    // the run never opened a position. Shrinks (down to 36px) if the leverage
    // text would leave less than 36px of gap, so "250× SHORT" + "SOL / USD"
    // never touch.
    let size = 56;
    ctx.font = `700 ${size}px ${MONO}`;
    if (showLev) {
      const avail = W - 120 - levEnd - 36;
      while (size > 36 && ctx.measureText(asset).width > avail) {
        size -= 4;
        ctx.font = `700 ${size}px ${MONO}`;
      }
    }
    ctx.textAlign = showLev ? "right" : "left";
    const x = showLev ? W - 120 : 116;
    ctx.font = `500 22px ${MONO}`;
    ctx.fillStyle = MUTED;
    ctx.fillText("ASSET", x, 815);
    ctx.font = `700 ${size}px ${MONO}`;
    ctx.fillStyle = INK;
    ctx.fillText(asset, showLev ? W - 120 : 110, 900);
    ctx.textAlign = "left";
  }

  // divider
  ctx.strokeStyle = "#1a2230";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(120, 1020);
  ctx.lineTo(W - 120, 1020);
  ctx.stroke();

  // reason + date
  ctx.textAlign = "left";
  ctx.font = `500 26px ${MONO}`;
  ctx.fillStyle = MUTED;
  ctx.fillText(d.reason, 114, 1080);
  ctx.textAlign = "right";
  ctx.fillText(d.dateLabel.toUpperCase(), W - 120, 1080);

  // footer
  ctx.textAlign = "left";
  ctx.font = `500 24px ${MONO}`;
  ctx.fillStyle = MUTED;
  ctx.fillText("the-vault.zerotwolabs.xyz", 120, H - 150);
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
    const text = shareCaption(d);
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
