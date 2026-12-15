# THE VAULT

A solo extraction game on Solana + MagicBlock. Every order burns clock; the loot
is only yours if you extract before the vault closes.

**Status: program deployed to devnet (Dec 15, 21:47 CET), 5 vaults initialized,
house funded with 0.5 SOL. Git repo not created yet (kickoff was Dec 15 11:00 CET).**

## Layout

```
programs/the-vault/   Anchor program (engine + vault params)
web/                  Next.js client (map screen built, chain wiring next)
docs/PLAN.md          scope, vault table, schedule, cut list
docs/UI.md            four screens, copy rules, art direction
```

## Program

- ID: `99rXRBwxDR3PLFzWT4AoEM2xsoXEAtL75dgPz7ebU1k1` — **deployed to devnet**
  (ProgramData `EQtKpMeBsq8DfcdQtvCkJoVj6Nc1N1ZdhGXytNRZ3zXc`, authority
  `Dj9VvhrDUMtumbkiY9dZPZQczmJHAwDvrdLY6kHoUDNS`, 286 360 bytes).
- Engine: `Run` lives in the ER; `extract`/`lockdown` commit + undelegate;
  `settle` on base pays from the house and writes `PlayerProgress`.
- Vaults are data (`VaultConfig`), not code.

Commands:

```bash
cargo test                 # 19 unit tests (clock, pnl, payout, settle math)
anchor build               # .so + IDL
```

**Devnet runs agave 4.5.0 and SIMD-0500 is active: it rejects deployments of
SBPF v0/v1/v2.** The program must be built with SBPF v3, which needs
`cargo-build-sbf 4.5.0` (crate, installed at `~/.local/bin`) and the platform-tools
v1.57 SDK; the anchor deploy path doesn't produce a v3 binary.

```bash
cd programs/the-vault && cargo-build-sbf --arch v3 --sbf-out-dir ../../target/deploy
cd ../.. && solana program deploy target/deploy/the_vault.so \
  --program-id target/deploy/the_vault-keypair.json --url https://api.devnet.solana.com
```

Vaults + house are bootstrapped from the UI table:

```bash
cd web && node scripts/init-devnet.mts
```

## Web

```bash
cd web && pnpm install && pnpm dev   # http://localhost:3000
```

The map screen renders from `web/lib/vaults.ts`. Chain wiring is next:
session key, `start_run` + `delegate_run`, ER trades, `extract` → `settle`.

The client is **fully playable in mock mode** right now: map → door → run →
result, with the real clock/pnl/extract/lockdown math from `web/lib/game.ts`
and a seeded random-walk price. `pnpm build` and `tsc --noEmit` are green.
Wiring the chain swaps the price source and the handlers, not the screens.

### PWA

Installable as a standalone app (`app/manifest.ts` + `public/sw.js`):

- manifest: `THE VAULT`, `standalone`, `theme_color` / `background_color` `#05070c`,
  icons 192 / 512 + maskable 512 (`public/icons/`), apple-touch icon 180
  (`app/apple-icon.png`).
- service worker: precaches the shell, network-first for navigations with an
  offline fallback, cache-first for same-origin static assets. It **never**
  touches RPC, MagicBlock endpoints, feeds or `/api` (third-party and `/api` are
  skipped). Bump `VERSION` in `public/sw.js` to drop old caches.
- install chip under the map: native prompt on Chrome/Android
  (`beforeinstallprompt`), `SHARE → ADD TO HOME` hint on iOS Safari (the only
  place iOS installs from — in-app browsers can't install). Hidden in standalone.
- iOS: `appleWebApp` metadata (`black-translucent`) + `viewport-fit=cover` with
  `env(safe-area-inset-*)` padding on every screen.
- Needs HTTPS in production (Vercel or any host); `localhost` works for testing.

```bash
cd web && pnpm build && pnpm start   # then check /manifest.webmanifest and your DevTools > Application
```

## Rules

- No commits until the Blitz kickoff (Dec 15, 11:00 CET).
- Devnet only. Test funds. No real money.
