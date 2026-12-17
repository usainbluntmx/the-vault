/**
 * Sample the live devnet feeds to calibrate the tuning simulator's volatility.
 *
 *   node scripts/sample-vol.mts [seconds]
 *
 * Reads the freshest price across the rollups + base every second, keeps
 * distinct publish times, and reports per-second log-return sigma per asset.
 */
import { Connection, PublicKey } from "@solana/web3.js";

const SECS = Number(process.argv[2] ?? 180);
const URLS = [
  "https://devnet-as.magicblock.app",
  "https://devnet-eu.magicblock.app",
  "https://devnet-us.magicblock.app",
  "https://devnet-tee.magicblock.app",
  "https://rpc.magicblock.app/devnet",
];
const FEEDS: Record<string, string> = {
  SOL: "ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu",
  BTC: "71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr",
  ETH: "5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG",
};

const conns = URLS.map((u) => new Connection(u, "confirmed"));

type Pt = { t: number; price: number };

async function freshest(feed: PublicKey): Promise<Pt | null> {
  const res = await Promise.allSettled(
    conns.map(async (c) => {
      const info = await c.getAccountInfo(feed);
      if (!info || info.data.length < 101) return null;
      const buf = info.data;
      const raw = buf.readBigInt64LE(73);
      const exp = buf.readInt32LE(89);
      const pub = Number(buf.readBigInt64LE(93));
      if (raw <= 0n || pub <= 0) return null;
      const mag = Math.abs(exp);
      const p1e9 = mag <= 9 ? raw * 10n ** BigInt(9 - mag) : raw / 10n ** BigInt(mag - 9);
      return { t: pub, price: Number(p1e9) / 1e9 };
    }),
  );
  let best: Pt | null = null;
  for (const r of res) {
    if (r.status === "fulfilled" && r.value && (!best || r.value.t > best.t)) best = r.value;
  }
  return best;
}

const series: Record<string, Pt[]> = { SOL: [], BTC: [], ETH: [] };
const start = Date.now();
while ((Date.now() - start) / 1000 < SECS) {
  await Promise.all(
    Object.entries(FEEDS).map(async ([name, addr]) => {
      const p = await freshest(new PublicKey(addr));
      if (!p) return;
      const s = series[name];
      if (!s.length || p.t !== s[s.length - 1].t) s.push(p);
    }),
  );
  await new Promise((r) => setTimeout(r, 1000));
}

for (const [name, s] of Object.entries(series)) {
  const rs: { dt: number; r: number }[] = [];
  for (let i = 1; i < s.length; i++) {
    const dt = s[i].t - s[i - 1].t;
    if (dt <= 0 || dt > 120) continue;
    rs.push({ dt, r: Math.log(s[i].price / s[i - 1].price) });
  }
  if (!rs.length) {
    console.log(`${name}: no samples`);
    continue;
  }
  // Per-second sigma: r^2 / dt, averaged.
  const varPerSec = rs.reduce((a, x) => a + (x.r * x.r) / x.dt, 0) / rs.length;
  const sigmaSec = Math.sqrt(varPerSec);
  const meanStep = rs.reduce((a, x) => a + x.dt, 0) / rs.length;
  const span = s[s.length - 1].t - s[0].t;
  console.log(
    `${name}: samples=${s.length} span=${span}s updates≈${meanStep.toFixed(1)}s ` +
      `last=${s[s.length - 1].price} sigma/s=${(sigmaSec * 100).toFixed(4)}% ` +
      `sigma/60s=${(sigmaSec * Math.sqrt(60) * 100).toFixed(3)}% ` +
      `sigma/90s=${(sigmaSec * Math.sqrt(90) * 100).toFixed(3)}% ` +
      `ann=${(sigmaSec * Math.sqrt(31_536_000) * 100).toFixed(0)}%`,
  );
}
