import Link from "next/link";
import { CUSTOM_LEVERAGES, VAULTS } from "@/lib/vaults";

const STEPS = [
  { n: "01", t: "ENTER", d: "Pick a vault and pay its entry. That stake is what you risk — from 0.01 SOL." },
  { n: "02", t: "TRADE", d: "Long or short at the vault's leverage (25×–250×). Every order costs seconds." },
  { n: "03", t: "EXTRACT", d: "Bank your stake ± PnL before the clock hits zero." },
];

const TECH = [
  { k: "EPHEMERAL ROLLUP", v: "Orders settle gasless and instant." },
  { k: "PRIVATE ER · TEE", v: "The Fog runs sealed inside Intel TDX." },
  { k: "PYTH LAZER", v: "Live prices inside the rollup." },
  { k: "SOLANA DEVNET", v: "Email wallet or your own. Test funds." },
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
          Every order burns clock. You risk the vault&apos;s entry (from 0.01 SOL); the market
          moves it at the vault&apos;s leverage. Bank it before the clock hits zero.
        </p>
        <div className="l-cta-row">
          <Link href="/play?guest=1" className="cta l-cta">
            TRY FREE · NO ACCOUNT
          </Link>
          <Link href="/play" className="ghost l-cta">
            PLAY WITH EMAIL
          </Link>
          <span className="l-note mono">0.1 SOL ON THE HOUSE · TEST FUNDS</span>
        </div>
        <p className="l-pwa-chip mono">
          INSTALLABLE PWA · ADD IT TO YOUR HOME SCREEN FOR THE BEST EXPERIENCE ↓
        </p>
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

      <section className="l-pwa" aria-label="Install as an app">
        <div className="l-section-head">
          <h2>INSTALL IT AS AN APP</h2>
          <span className="mono">PWA · NO APP STORE</span>
        </div>
        <p className="l-pwa-lead">
          The Vault is a <b>Progressive Web App (PWA)</b>. Save it to your home screen for the
          best experience: full screen, no browser bars, opens in one tap like a native app.
          No download, no app store.
        </p>
        <div className="l-pwa-grid">
          <article className="l-pwa-card">
            <span className="l-pwa-os mono">IPHONE · SAFARI</span>
            <ol>
              <li>
                Open <b>/play</b> in <b>Safari</b>.
              </li>
              <li>
                Tap the <b>Share</b> button (square with an up arrow).
              </li>
              <li>
                Scroll down and choose <b>Add to Home Screen</b>.
              </li>
              <li>
                Tap <b>Add</b>: The Vault opens like a native app.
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
                Tap the <b>⋮</b> menu (top right).
              </li>
              <li>
                Choose <b>Install app</b> (or <b>Add to Home screen</b>).
              </li>
              <li>
                Confirm: The Vault opens like a native app.
              </li>
            </ol>
          </article>
        </div>
        <p className="l-pwa-tip mono">
          ON DESKTOP: CLICK THE INSTALL ICON IN THE ADDRESS BAR (CHROME / EDGE) OR FILE → ADD TO DOCK
          (SAFARI).
        </p>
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
        <span className="mono">SOLANA DEVNET · TEST FUNDS ONLY</span>
        <Link href="/play" className="mono">
          PLAY →
        </Link>
      </footer>
    </main>
  );
}
