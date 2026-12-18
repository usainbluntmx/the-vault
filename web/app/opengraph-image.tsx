import { ImageResponse } from "next/og";

export const alt = "THE VAULT — Every trade costs time. Extract before the vault closes.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          background: "linear-gradient(160deg, #0d1522 0%, #05070c 62%)",
          color: "#e8eef6",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", fontSize: 26, letterSpacing: 6, color: "#7c8b9e" }}>
          SEASON 1 · DEVNET
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <div
            style={{
              display: "flex",
              gap: 22,
              fontSize: 136,
              fontWeight: 700,
              letterSpacing: -4,
              lineHeight: 1,
            }}
          >
            <span>THE</span>
            <span style={{ color: "#c6ff3d" }}>VAULT</span>
          </div>
          <div style={{ display: "flex", fontSize: 36, color: "#7c8b9e" }}>
            Every trade costs time. Extract before the vault closes.
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          {["01", "02", "03", "04", "05", "06"].map((n, i) => (
            <div
              key={n}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: 76,
                height: 76,
                borderRadius: 22,
                border: `2px solid ${i === 0 ? "#c6ff3d" : "#1a2230"}`,
                color: i === 0 ? "#c6ff3d" : "#7c8b9e",
                fontSize: 30,
                fontWeight: 600,
              }}
            >
              {n}
            </div>
          ))}
          <div style={{ display: "flex", marginLeft: 10, fontSize: 22, letterSpacing: 3, color: "#7c8b9e" }}>
            SIX VAULTS · ONE CLOCK
          </div>
        </div>
      </div>
    ),
    size,
  );
}
