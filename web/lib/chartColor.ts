/**
 * Colour helpers for the price chart crossing between the acid (profit) and
 * alarm (loss) tones without an abrupt flip.
 */

export type RGB = [number, number, number];

/** Parse "#rgb", "#rgba", "#rrggbb" or "#rrggbbaa" into an RGB triple. */
export function parseHex(color: string): RGB | null {
  const m = /^#([0-9a-f]{3,8})$/i.exec(color.trim());
  if (!m) return null;
  let s = m[1];
  if (s.length === 3 || s.length === 4) {
    s = s
      .slice(0, 3)
      .split("")
      .map((c) => c + c)
      .join("");
  } else {
    s = s.slice(0, 6);
  }
  if (s.length !== 6) return null;
  return [
    parseInt(s.slice(0, 2), 16),
    parseInt(s.slice(2, 4), 16),
    parseInt(s.slice(4, 6), 16),
  ];
}

/** Linear RGB blend: t=0 → a, t=1 → b (hex inputs; falls back to b if unparsable). */
export function blendRgb(a: string, b: string, t: number): RGB {
  const pa = parseHex(a);
  const pb = parseHex(b);
  if (!pa) return pb ?? [255, 255, 255];
  if (!pb) return pa;
  const k = Math.max(0, Math.min(1, t));
  return [
    Math.round(pa[0] + (pb[0] - pa[0]) * k),
    Math.round(pa[1] + (pb[1] - pa[1]) * k),
    Math.round(pa[2] + (pb[2] - pa[2]) * k),
  ];
}

/** CSS colour string from an RGB triple ("rgb(...)" or "rgba(..., a)"). */
export function rgbCss(c: RGB, alpha?: number): string {
  return alpha === undefined
    ? `rgb(${c[0]}, ${c[1]}, ${c[2]})`
    : `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${alpha})`;
}
