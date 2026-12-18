/**
 * Share card: renders a run result into a 1080×1350 PNG on a canvas and hands
 * it to the native share sheet (iOS/Android) or downloads it (desktop).
 *
 * Trading-card format: round return %, leverage used, and the entry/exit price
 * of the last position. Never the player's SOL amounts (those stay private).
 */

export type RunCard = {
  vaultName: string;
  vaultNum: string;
  extracted: boolean;
  reason: string;
  /** Payout ratio of the run (1.001 = +0.1%). */
  multiplier: number;
  leverage?: number;
  sideUsed?: 1 | -1;
  /** Entry price of the last position. */
  entryPrice?: number;
  /** Exit price of the last position. */
  exitPrice?: number;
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

function pctOf(multiplier: number): number {
  return (multiplier - 1) * 100;
}

/** "+0.10%" / "−3.2%" / "−100%". */
export function formatPct(multiplier: number): string {
  const p = pctOf(multiplier);
  const abs = Math.abs(p);
  const digits = abs >= 100 ? 0 : abs < 10 ? 2 : 1;
  return `${p >= 0 ? "+" : "−"}${abs.toFixed(digits)}%`;
}

function priceFmt(p: number): string {
  return `$${p.toFixed(p < 1 ? 4 : 2)}`;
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

export function drawRunCard(d: RunCard): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");

  background(ctx);
  brand(ctx);

  const accent = d.extracted ? ACID : ALARM;
  const pct = pctOf(d.multiplier);
  const pctColor = !d.extracted || pct < 0 ? ALARM : ACID;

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

  // main number: return of the round (leverage already baked in)
  ctx.font = `500 22px ${MONO}`;
  ctx.fillStyle = MUTED;
  ctx.fillText("ROUND RETURN", 116, 512);
  ctx.font = `700 210px ${SANS}`;
  ctx.fillStyle = pctColor;
  ctx.fillText(formatPct(d.multiplier), 108, 712);

  // leverage, loud
  const hasLev = Boolean(d.leverage && d.leverage > 0);
  if (hasLev) {
    ctx.font = `500 22px ${MONO}`;
    ctx.fillStyle = MUTED;
    ctx.fillText("LEVERAGE", 116, 790);
    ctx.font = `700 78px ${MONO}`;
    ctx.fillStyle = ACID;
    ctx.fillText(
      `${d.leverage}× ${d.sideUsed === -1 ? "SHORT" : "LONG"}`,
      110,
      870,
    );
  }

  // entry / exit of the last position (market prices only, no SOL amounts)
  const hasPrices =
    typeof d.entryPrice === "number" &&
    d.entryPrice > 0 &&
    typeof d.exitPrice === "number" &&
    d.exitPrice > 0;
  if (hasPrices) {
    const yLab = hasLev ? 950 : 790;
    const yVal = hasLev ? 1008 : 850;
    ctx.font = `500 22px ${MONO}`;
    ctx.fillStyle = MUTED;
    ctx.textAlign = "left";
    ctx.fillText("ENTRY", 116, yLab);
    ctx.fillText("EXIT", 580, yLab);
    ctx.font = `600 56px ${MONO}`;
    ctx.fillStyle = INK;
    ctx.fillText(priceFmt(d.entryPrice as number), 112, yVal);
    ctx.fillText(priceFmt(d.exitPrice as number), 576, yVal);
  }

  // divider
  ctx.strokeStyle = "#1a2230";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(120, 1064);
  ctx.lineTo(W - 120, 1064);
  ctx.stroke();

  // reason + date
  ctx.textAlign = "left";
  ctx.font = `500 26px ${MONO}`;
  ctx.fillStyle = MUTED;
  ctx.fillText(d.reason, 114, 1124);
  ctx.textAlign = "right";
  ctx.fillText(d.dateLabel.toUpperCase(), W - 120, 1124);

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
    const lev =
      d.leverage && d.leverage > 0 ? ` · ${d.leverage}× ${d.sideUsed === -1 ? "SHORT" : "LONG"}` : "";
    const text = d.extracted
      ? `${formatPct(d.multiplier)}${lev} on ${d.vaultName} in THE VAULT. Extract before the clock hits zero.`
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
