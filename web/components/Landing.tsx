import Link from "next/link";
import { VAULTS } from "@/lib/vaults";

const STEPS = [
  { n: "01", t: "ENTER", d: "Pick a vault. Pay the entry." },
  { n: "02", t: "TRADE", d: "Long or short. Every order costs seconds." },
  { n: "03", t: "EXTRACT", d: "Bank the loot before the clock hits zero." },
];

const TECH = [
  { k: "EPHEMERAL ROLLUP", v: "Orders settle gasless and instant." },
  { k: "PYTH LAZER", v: "Live prices inside the rollup." },
  { k: "SOLANA DEVNET", v: "Custodial demo wallet. Test funds." },
];

export default function Landing() {
  const playable = VAULTS.filter((v) => !v.locked);

  return (
    <main className="landing">
      <header className="l-nav">
        <div className="brand">
          THE <span>VAULT</span>
        </div>
        <Link href="/play" className="l-nav-cta mono">
          PLAY
        </Link>
      </header>

      <section className="l-hero">
        <p className="l-kicker mono">SOLANA × MAGICBLOCK · DEVNET</p>
        <h1 className="l-title">
          EXTRACT BEFORE
          <br />
          THE <span>VAULT</span> CLOSES.
        </h1>
        <p className="l-sub">
          Every order burns clock. The loot is yours only if you bank it in time.
        </p>
        <div className="l-cta-row">
          <Link href="/play" className="cta l-cta">
            PLAY NOW
          </Link>
          <span className="l-note mono">EMAIL + PASSWORD · 0.1 SOL ON THE HOUSE</span>
        </div>
      </section>

      <section className="l-steps" aria-label="How to play">
        {STEPS.map((s) => (
          <article key={s.n} className="l-step">
            <span className="l-step-n mono">{s.n}</span>
            <h2 className="l-step-t">{s.t}</h2>
            <p className="l-step-d">{s.d}</p>
          </article>
        ))}
      </section>

      <section className="l-vaults" aria-label="The vaults">
        <div className="l-section-head">
          <h2>SIX VAULTS</h2>
          <span className="mono">ONE VERB EACH</span>
        </div>
        <ul className="l-vault-list">
          {playable.map((v) => (
            <li key={v.id} className="l-vault">
              <span className="l-vault-n mono">{String(v.id + 1).padStart(2, "0")}</span>
              <span className="l-vault-copy">
                <span className="l-vault-name">{v.name}</span>
                <span className="l-vault-rule mono">{v.rule}</span>
              </span>
              <span className="l-vault-meta mono">
                <span>{v.custom ? `FROM ${v.entry.toFixed(2)} SOL` : `${v.entry.toFixed(2)} SOL`}</span>
                <span>
                  {v.custom
                    ? `UP TO ${v.leverage}× · 30–180s`
                    : `${(v.capBps / 10_000).toFixed(2)}× · ${v.duration}s`}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="l-tech" aria-label="How it runs">
        <div className="l-section-head">
          <h2>HOW IT RUNS</h2>
        </div>
        <div className="l-tech-grid">
          {TECH.map((t) => (
            <article key={t.k} className="l-tech-item">
              <span className="l-tech-k mono">{t.k}</span>
              <p>{t.v}</p>
            </article>
          ))}
        </div>
      </section>

      <footer className="l-foot">
        <span className="mono">BUILT AT SOLANA BLITZ V11 · TEST FUNDS ONLY</span>
        <Link href="/play" className="mono">
          PLAY →
        </Link>
      </footer>
    </main>
  );
}
