import Link from "next/link";
import { CUSTOM_LEVERAGES, VAULTS } from "@/lib/vaults";

const STEPS = [
  { n: "01", t: "ENTER", d: "Pick a vault. Its entry is your stake." },
  { n: "02", t: "TRADE", d: "Long or short the live price. Each order burns clock." },
  { n: "03", t: "EXTRACT", d: "Bank your stake ± PnL before time runs out." },
];

const TECH = ["MAGICBLOCK EPHEMERAL ROLLUP", "PRIVATE ER · TEE", "PYTH LAZER FEED", "SOLANA DEVNET"];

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
        <p className="l-kicker mono">SOLANA × MAGICBLOCK · LIVE ON DEVNET</p>
        <h1 className="l-title">
          EXTRACT BEFORE
          <br />
          THE <span>VAULT</span> CLOSES.
        </h1>
        <p className="l-sub">
          A real-time vault game on Solana. Long or short the live SOL, BTC or ETH price and bank
          your stake before the clock runs out.
        </p>
        <div className="l-cta-row">
          <Link href="/play?guest=1" className="cta l-cta">
            PLAY FREE · NO ACCOUNT
          </Link>
          <Link href="/play" className="ghost l-cta">
            SIGN IN
          </Link>
        </div>
        <p className="l-note mono">0.1 SOL TEST FUNDS ON THE HOUSE · NO REAL MONEY</p>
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
                <span>
                  {v.custom ? `${v.entry.toFixed(2)}+` : v.entry.toFixed(2)} SOL STAKE ·{" "}
                  {v.custom ? "30–180s" : `${v.duration}s`}
                </span>
                <span>
                  {v.custom
                    ? `PICK ${CUSTOM_LEVERAGES[0]}–${CUSTOM_LEVERAGES[CUSTOM_LEVERAGES.length - 1]}× · MAX +${((v.capBps - 10_000) / 100).toFixed(0)}%`
                    : `${v.leverage}× LEV · MAX +${((v.capBps - 10_000) / 100).toFixed(0)}%`}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <p className="l-tech-strip mono" aria-label="Built with">
        {TECH.map((t) => (
          <span key={t}>{t}</span>
        ))}
      </p>

      <details className="l-install">
        <summary className="mono">INSTALL AS AN APP · PWA</summary>
        <div className="l-pwa-grid">
          <article className="l-pwa-card">
            <span className="l-pwa-os mono">IPHONE · SAFARI</span>
            <ol>
              <li>
                Open <b>/play</b> in <b>Safari</b>.
              </li>
              <li>
                Tap <b>Share</b> → <b>Add to Home Screen</b>.
              </li>
            </ol>
          </article>
          <article className="l-pwa-card">
            <span className="l-pwa-os mono">ANDROID · CHROME</span>
            <ol>
              <li>
                Open <b>/play</b> in <b>Chrome</b>.
              </li>
              <li>
                Tap <b>⋮</b> → <b>Install app</b>.
              </li>
            </ol>
          </article>
        </div>
      </details>

      <footer className="l-foot">
        <span className="mono">DEVNET · TEST SOL ONLY · NO REAL MONEY</span>
        <Link href="/play" className="mono">
          PLAY →
        </Link>
      </footer>
    </main>
  );
}
