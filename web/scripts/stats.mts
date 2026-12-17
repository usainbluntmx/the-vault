/**
 * Print the analytics summary from the deployed app.
 *
 *   node scripts/stats.mts                       # production
 *   node scripts/stats.mts http://localhost:3000 # local
 *
 * The token is derived from VAULT_MASTER_KEY (read from env or from
 * ~/.config/solana/the-vault-env.txt), so no extra secret has to be deployed.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

type Summary = {
  generatedAt: string;
  totals: Record<string, number>;
  funnel: { stage: string; users: number }[];
  events24h: { name: string; count: number }[];
  days: { day: string; signups: number; runs: number; players: number; cleared: number }[];
};

function masterKey(): string {
  let master = process.env.VAULT_MASTER_KEY?.trim() ?? "";
  if (master) return master;
  const file = path.join(process.env.HOME ?? "", ".config/solana/the-vault-env.txt");
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      const m = /^\s*VAULT_MASTER_KEY\s*=\s*(.*)$/.exec(line);
      if (m) master = m[1].replace(/^["']|["']$/g, "").trim();
    }
  }
  return master;
}

const master = masterKey();
if (!master) {
  console.error("VAULT_MASTER_KEY not found (env or ~/.config/solana/the-vault-env.txt)");
  process.exit(1);
}
const token = createHash("sha256").update(`vault-analytics:${master}`).digest("hex");
const base = (process.argv[2] ?? "https://the-vault.zerotwolabs.xyz").replace(/\/$/, "");

const res = await fetch(`${base}/api/analytics`, { headers: { "x-analytics-token": token } });
if (!res.ok) {
  console.error(`analytics HTTP ${res.status}: ${await res.text()}`);
  process.exit(1);
}
const s = (await res.json()) as Summary;

const pad = (v: string | number, n: number) => String(v).padStart(n);
const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(0)}%` : "—");

console.log(`THE VAULT · analytics @ ${base} · ${s.generatedAt}\n`);
console.log("TOTALS");
for (const [k, v] of Object.entries(s.totals)) console.log(`  ${k.padEnd(16)} ${v}`);

console.log("\nFUNNEL (unique users)");
const top = s.funnel[0]?.users ?? 0;
for (const f of s.funnel) {
  console.log(`  ${f.stage.padEnd(14)} ${pad(f.users, 5)}  ${pct(f.users, top)}`);
}

console.log("\nEVENTS (last 24h)");
if (!s.events24h.length) console.log("  (none)");
for (const e of s.events24h) console.log(`  ${e.name.padEnd(16)} ${e.count}`);

console.log("\nLAST 14 DAYS (UTC)");
console.log("  day         signups  runs  players  cleared");
for (const d of s.days) {
  console.log(
    `  ${d.day}  ${pad(d.signups, 7)}  ${pad(d.runs, 4)}  ${pad(d.players, 7)}  ${pad(d.cleared, 7)}`,
  );
}
