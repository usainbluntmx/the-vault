# THE VAULT

**Play it live:** https://the-vault.zerotwolabs.xyz — devnet only, test funds, no real money.

A 90-second extraction game on live Pyth prices. Pay an entry, trade LONG/SHORT
against the real SOL/BTC/ETH price **inside a MagicBlock Ephemeral Rollup**; every
order burns seconds off the clock, and you only keep your stake if you hit
**EXTRACT** before the vault locks. Clock hits 0 or you get liquidated → LOCKDOWN,
payout 0.

## Try it in 60 seconds

1. Open https://the-vault.zerotwolabs.xyz and tap **TRY FREE · NO ACCOUNT**
   (one tap, no email; it creates a guest wallet, funds it with 0.1 SOL and
   drops you on the map — the guest credentials stay in this browser so you can
   sign back in), or use **PLAY WITH EMAIL** to sign up with email + password
   (any email works — same custodial devnet wallet and faucet).
2. Pick **The Till** (90 s, fixed 25× leverage, 0.01 SOL entry) and hit ENTER.
3. Tap **LONG**. Watch the clock drop by 5 s and the price tick live from
   the rollup.
4. Tap **EXTRACT** before the bar empties. The result screen shows the payout,
   the NET, and the on-chain proof (start + delegate tx, order tx, settle tx).
5. Want pain? **The Fog** hides your stake while a position is open; **The Leak**
   charges time for holding; **The Auditor** stacks both; **The Forge** (after
   clearing The Auditor) lets you pick leverage, entry and clock length.

## How the round works

```
BASE (Solana devnet)                      EPHEMERAL ROLLUP (MagicBlock)
─────────────────────                     ──────────────────────────────
start_run  ─┐  entry paid to House        open_position  ─┐ price from Pyth
            ├─ ONE tx (create + delegate) close_position ─┘ Lazer inside the ER;
delegate_run┘  → Run lives in the ER          extract / lockdown   each order burns clock
                                              │
                                              └─ commit_run (commit + undelegate)
                                                       │
settle  ←────────────────────────────────────────────────┘  permissionless crank:
pay from House to run.player, write PlayerProgress, close Run
```

## MagicBlock usage

| Product | How The Vault uses it |
|---|---|
| Ephemeral Rollups | `Run` is delegated to the ER before the first order; every game instruction (`open_position`, `close_position`, `extract`, `lockdown`) executes there (~10 ms, zero fees, no wallet popups). |
| Router | The ER endpoint is discovered at runtime from `devnet-router.magicblock.app` (`getDelegationStatus`), never hardcoded. |
| Pricing Oracle (Pyth Lazer) | SOL/BTC/ETH feeds are read **inside the ER** on every price-sensitive instruction; owner (`PriCems…`), address, freshness (≤ 3 s) and price > 0 are checked on chain. |
| Commit + undelegate | `commit_run` uses `MagicIntentBundleBuilder::commit_and_undelegate` as a separate instruction (the ER rejects a state write + magic-program CPI in the same ix: `ExternalAccountDataModified`). |
| Session keys | The browser holds an ephemeral session key per run that can open/close/lockdown that single run; it can never extract or receive the payout. |
| Private Ephemeral Rollup (TEE) | **The Fog** delegates its run to the TEE validator (`MTEWGuqx…`). `init_permission` creates a private `EphemeralPermission` on the rollup (the run PDA pays its rent and signs by seeds): members are the session key, the player and the faucet recovery key. Only they can read or write the run through `devnet-tee.magicblock.app?token=…`; the permission is ER-only (no account on base) and the final state is published when `commit_run` settles. |
| Permissionless lifecycle | `settle` (and `lockdown`/`commit_run` after the deadline) can be cranked by anyone; payouts always go to `run.player`. The server sweeps abandoned runs. |

## On-chain addresses (devnet)

- **Program:** `99rXRBwxDR3PLFzWT4AoEM2xsoXEAtL75dgPz7ebU1k1`
- **House PDA:** `EbSMvCR3UfxKTGgRMTmVSA8V7Q4XmPHJ2sMdwZKUPxmo`
- **TEE validator:** `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo` · **Permission program:** `ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1`
- **Vault PDAs:** The Till `EfVJgiRcuPMAeJk9ztpM2E92oc1ztUYxS2oocSpoVFMx` · The Fuse `91dJmYziwM1Z27sMUjiqweXVJZE7wMDfC6VnoYCb8oS2` · The Fog `3TsnhCkQgb8jaJ8pqiZBTtPwhPaLkuwZmpC2HtDhN9mg` · The Leak `BNQYiWFVa1f1KQVoWokqdp5u93PiJrmBGPBAiv6Wne3p` · The Auditor `151BJ7Y1nD1ZKQF4spHQb9uLniSWHrFEXhaXnhNqhsR` · The Forge `4uJ38sSCzBNogfpiTnav1AdhJcuQvf9kRAvH74LojLzs`

**Example complete run (The Till, 17 Dec 2026):**
- start_run + delegate_run (base): `3YfS2r9YYM6eJuoh74JbMP5KLELW7B6963eE6UkD9RMMb86uCTMqcM1pxHVF566JNiASaM36JnYjz9D51cyRTrND`
- open_position (ER): `3nzzBqgcRGce95vAsabriXSVm7rs6xZTcv7Bv8wiTqG8bo1yzMYjyLsuBJraro3rzPbLUyeSrwQ3hopmLHPV2LhY`
- close_position (ER): `3RGytiZ6AMajV2BvKmYXtkAgLHu3q2FEXtKLR1cJqpyaoyUEtRf9ofFFDNDscqfnHVsmKaJgksqgsryMyYLp4dub`
- extract (ER): `3croaQTBF4BaYHZw9hjogkPBMzfxj8JgkTLRh6QebPzrri8ZdKgQ9FpusTcxLSfHsNDwWSXXeb5BXiSXmXy839tK`
- commit_run (ER): `XDBCeNirXLg9F6f97xFUnA9PVWtNxDu8XNs7AUq98jdcBCRVcGwFuP2Tcg33HHY1ufNPPJc1RUUANYMa7F6TSLH`
- settle (base): `VsxRuSoCaVyNxwhQqGozTmkMqdUbNQRqHNLvcRWZrcfQidnYdfStpY6UvdA6uu8GjT2QGPr7Q5Zr8JofmNVCAd4`
- base txs are on [explorer.solana.com (devnet)](https://explorer.solana.com/address/99rXRBwxDR3PLFzWT4AoEM2xsoXEAtL75dgPz7ebU1k1?cluster=devnet); ER txs are executed by the MagicBlock validator (the ER endpoint for an account is returned by the router).

**Status (Dec 22, 2026): playable end-to-end on devnet, including a private run on The Fog.** The lifecycle
`start_run → delegate_run → ER open/close → extract → commit_run → settle` is
verified on devnet and the payout matches the formula to the lamport; `lockdown`
pays 0. The web client creates a custodial devnet wallet from email + password
(and shows a one-time recovery code; `POST /api/auth/recover` resets the password
with it, `POST /api/auth/recovery` rotates it from the profile — it asks for the
current password, `POST /api/auth/email` changes the email after re-checking the
password), funds it from a faucet (0.1 SOL, plus a 24h refill when the wallet
drops below the cheapest entry), and plays through the API + a browser-held
session key. Visitors can also play without an account: **TRY FREE · NO ACCOUNT**
on the landing creates a guest wallet in one tap (`/play?guest=1`), and the guest
credentials stay in that browser so the account can be resumed later. Each vault
door also offers **PRACTICE**: a free off-chain run on the real engine against a
bot (`lib/bot.ts`) with no entry and no payout. `npm run stats` prints the
analytics summary (`vault_events` + `POST /api/events` + `GET /api/analytics`,
token derived from `VAULT_MASTER_KEY`).

Sign-in has three doors: email + password (custodial demo wallet), one-tap
guest, and **CONNECT PHANTOM / SOLFLARE** (non-custodial). A wallet account signs
a one-time challenge to sign in, the server builds `start_run + delegate_run`
and the browser signs and sends it, `extract` is signed in the browser, and the
permissionless `settle` is cranked by the server — no key of yours is ever held
server-side. Client and server errors land in Postgres (`vault_errors`): the
browser reports through `POST /api/errors` (window handlers + a React error
boundary) and API routes through `logServerError`; `GET /api/errors` (same
`x-analytics-token` as `/api/analytics`) returns counts by scope and the last
50 reports, and `/api/health` includes `errors24h`.

Deploy target: Dokploy (homelab) via `docker-compose.yml` — see `docs/DEPLOY.md`.

## Layout

```
programs/the-vault/   Anchor program (engine + vault params)
web/                  Next.js app: game screens, auth + faucet API, PWA
web/scripts/          devnet ops: bootstrap, full E2E, rescue a stuck run
docs/PLAN.md          scope, vault table, schedule, cut list
docs/UI.md            four screens, copy rules, art direction
docs/DEPLOY.md        Dokploy deploy + env + verification checklist
docker-compose.yml    web + postgres, Traefik labels for Dokploy
```

## Program

- ID: `99rXRBwxDR3PLFzWT4AoEM2xsoXEAtL75dgPz7ebU1k1` — deployed to devnet
  (upgrade authority `Dj9VvhrDUMtumbkiY9dZPZQczmJHAwDvrdLY6kHoUDNS`).
- Engine: `Run` lives in the ER; `open_position` / `close_position` trade against
  the Pyth Lazer feed inside the rollup; `extract` / `lockdown` only write state;
  `commit_run` commits + undelegates (separate instruction: the ER rejects a
  state write and the magic-program CPI in the same instruction with
  `ExternalAccountDataModified`); `settle` on base pays from the house and
  writes `PlayerProgress`.
- **Price on screen:** during a run the client polls the run's rollup feed
  account every 140 ms at a fixed rate (the feed itself updates at 1 Hz), so a
  new print lands on screen ~0.2 s (public ER) to ~0.36 s (TEE) after its
  `publish_time`; the number and chart glide to it in ~135–350 ms.
- **The entry is the stake.** Runs keep equity in credits where `1,000 = the
  entry`: it starts at the entry and moves with the price at the vault's
  leverage. Extract pays `stake ± PnL` (equity ÷ 1,000 × entry, capped by the
  vault); a locked run pays 0. Entries escalate with difficulty: The Till
  0.01 · The Fuse 0.02 · The Fog 0.03 · The Leak 0.04 · The Auditor 0.05 SOL.
- First clear of each vault pays a one-time bonus of `2 × entry_fee` from the
  house on top of the payout (program `CLEAR_BONUS_MULT`, once per vault per
  player). A clear needs at least one order (`trades > 0`); extracting flat
  does not clear.
- **One fixed leverage per vault**, escalating with difficulty: The Till 25×,
  The Fuse 100×, The Fog 150×, The Leak 200×, The Auditor 250× (program bound
  `MAX_LEVERAGE = 250`). There is no leverage selector in a run: `open_position`
  always uses the run's `max_leverage`.
- **The Fog (vault 2) is private.** Its `modifiers` carry `M_PRIVATE`; `start_run`
  pre-funds the run PDA with the ~7k lamports of permission rent, the run is
  delegated to the TEE validator, and `init_permission` (ER only) creates the
  private `EphemeralPermission` through the permission program via CPI.
- **The Forge (vault 5, `M_CUSTOM`)** unlocks after clearing The Auditor. Its
  `start_run_custom` lets the player pick leverage (50/100/200×, locked for the
  whole run), entry fee
  (0.01/0.02/0.05 SOL) and duration (30–180s); the program bounds the ranges,
  mirrors the unlock check from `PlayerProgress`, and the API only accepts the
  listed values.
- Vaults are data (`VaultConfig`), not code: `init_vault` creates a row and
  `update_vault` (authority only) retunes it; live runs keep the numbers they
  started with. Both are restricted to the deployment authority (`ADMIN`) and
  to the three known Pyth Lazer feeds, so nobody can mint a vault with a feed
  they control.
- `settle` is permissionless (any signer cranks it, pays only the fee/rent) and
  always pays `run.player`; `lockdown` + `commit_run` are permissionless after
  the deadline. Orphaned runs can therefore be closed by the operator or by the
  player, forever.

```bash
# LiteSVM tests. The `testing` feature lets them use random keys (authority and
# feed whitelist are enforced in the deployed build, built WITHOUT the feature).
# LiteSVM 0.10 only loads SBPF v0:
cd programs/the-vault && cargo-build-sbf --arch v0 --features testing --sbf-out-dir ../../target/deploy-local
cd ../.. && cargo test
```

**Devnet runs agave 4.5.0 and SIMD-0500 is active: it rejects deployments of
SBPF v0/v1/v2.** Build with SBPF v3 (`cargo-build-sbf 4.5.0` from crates.io,
platform-tools v1.57):

```bash
cd programs/the-vault && cargo-build-sbf --arch v3 --sbf-out-dir ../../target/deploy
cd ../.. && anchor idl build -o target/idl/the_vault.json && cp target/idl/the_vault.json web/lib/idl/
solana program deploy target/deploy/the_vault.so \
  --program-id target/deploy/the_vault-keypair.json --url https://api.devnet.solana.com
```

Vaults, house and the full lifecycle:

```bash
cd web && node scripts/init-devnet.mts        # init_vault x6 + fund house (idempotent)
node scripts/retune-vaults.mts                 # push duration/cost/cap table onto live vaults
node scripts/e2e-devnet.mts                    # extract path: payout == formula
node scripts/e2e-devnet.mts --lockdown         # clock runs out: payout 0
RUN=<run> NONCE=<u64> node scripts/rescue-run.mts   # lockdown + commit + settle a stuck run
```

## Tests

```bash
cd web
npm test                 # 62 Node unit tests + 27 component tests (vitest + jsdom)
npm run test:unit        # Node only: engine parity, extract guard, bot, TEE/PER, routing, wallet, errors
npm run test:ui          # vitest only: wallet connect UI, Profile/Door/RunScreen rules, ErrorBoundary
RUN_DEVNET_E2E=1 npm run test:devnet   # real ER + Private ER runs on devnet (~0.04 SOL from E2E_WALLET)
cd .. && cargo test      # 9 unit + 36 LiteSVM (PER rent prefund + init_permission guards)
```

What the ER / Private ER suites cover:

- `lib/__tests__/tee.test.ts` — TEE endpoint detection, the `getAuthToken` challenge
  flow against a local stub (signature verified by the stub, token cached per
  wallet+endpoint, refreshed near expiry, failures not cached), `permissionPda`,
  and the TEE validator / permission program / ephemeral vault addresses.
- `lib/__tests__/erRouting.test.ts` — Magic Router `getDelegationStatus`: public
  fqdn passes through, not-delegated, and `unknown ER node: MTEW…` maps to the
  TEE endpoint (any other validator error still throws).
- `lib/__tests__/walletAuth.test.ts` + `wallet.test.ts` — ed25519 challenge
  verification (tampered text, wrong wallet, malformed signatures) and the
  injected wallet bridge (Phantom/Solflare priority, `hasWallet`).
- `lib/__tests__/errors.test.ts`, `errors-handlers.test.ts`, `errorIntake.test.ts` —
  client error payload, per-page cap, window handlers, server sanitisation.
- `lib/__tests__/sharecard.test.ts` — the share card names the traded asset
  (`assetPair("BTC")` → `BTC / USD`, caption with PnL · leverage/side · asset).
- `lib/__tests__/chartColor.test.ts` — hex parsing, RGB blend and CSS colour
  strings for the chart's profit/loss crossfade.
- `tests/components/*.test.tsx` (vitest + jsdom) — AuthScreen wallet connect
  (challenge → wallet signature → session, rejection paths), Profile
  non-custodial vs custodial sections, The Fog door private label, hidden-loot
  HUD (`???` while a position is open), ResultScreen passing the traded asset
  to the share card, RunScreen PnL/colour following the raw feed price (a
  sub-half-cent drop flips it at once; readout converges on tiny moves), the
  chart tone (acid in profit, alarm in loss, either side; acid when flat),
  run-screen clarity (first-order hint, `−Ns` clock flash, `—` before the first
  print, practice marker), error boundary reporting.
- `tests/devnet/er.test.mts` — public ER on The Till: start+delegate in one tx,
  delegation invariant (the account is owned by the Delegation Program on base
  while it lives on the rollup), open/close/extract on the ER, commit, base
  settle paying exactly the formula.
- `tests/devnet/per.test.mts` — The Fog on the TEE: delegation resolves to
  `devnet-tee`, `init_permission` creates a private permission (byte 34 = 1,
  owned by the permission program, absent on base), the session reads the run,
  a stranger or a tokenless call gets nothing, and settle pays the formula.
- `programs/the-vault/tests/flow.rs` — private runs prefund exactly
  `rent(EphemeralPermission::size_of(3))` on top of their rent (also for custom
  runs), public runs do not; `init_permission` rejects public runs, foreign
  signers and a wrong permission PDA.

## Web

```bash
cd web && pnpm install && pnpm dev   # http://localhost:3000
```

- `lib/vaults.ts` — the campaign table (ids, fees, caps, modifiers).
- `app/page.tsx` — landing at `/` (hero, 3 steps, vault table from
  `lib/vaults.ts`, one-line tech strip, PWA install steps inside a collapsed `details`). The game lives at `/play`; the manifest
  `start_url` points there so an installed PWA boots straight into play.
- `lib/tee.ts` — Private ER wiring: TEE validator/endpoint, `EphemeralPermission`
  PDA, auth tokens (`getAuthToken`) cached in memory, tokenized TEE URLs.
- `lib/wallet.ts` — injected Phantom/Solflare bridge (sign in, sign tx).
- `lib/errors.ts` + `components/ErrorBoundary.tsx` — client error tracker and
  crash screen.
- `lib/program.ts` — PDAs, delegation status via the MagicBlock router (a TEE
  delegation answers "unknown ER node: MTEW…" and maps to the TEE endpoint), ER
  connection, tx helpers, Pyth Lazer price decode (`price i64 @73`, `exp i32 @89`,
  `publish_time i64 @93`). Feeds only publish inside the rollups: base reads are
  stale (measured: price 0, ~590 days old); the four ER endpoints are 0–1 s fresh.
- `lib/server/*` — Postgres (lazy `ensureSchema`), scrypt password hashes,
  AES-256-GCM encrypted custodial wallets, session cookies, chain signer.
- `app/api/auth/*` — signup (creates wallet + faucet transfer), login, logout, me.
- `app/api/run/*` — `start` (start_run + delegate_run, returns ER endpoint; for
  a wallet account it returns the unsigned tx instead), `confirm` (wallet path:
  the signed start landed, wait for delegation), `extract` (adds the player
  signature to the client-built ER tx — custodial only), `settle` (waits
  undelegation, settles on base, returns payout + progress; cranks with the
  faucet key for external wallets).
- `app/api/auth/wallet` — challenge + signature login for Phantom/Solflare.
- `app/api/errors` — client error intake + operator summary.
- `app/api/health` — DB ping, house balance, env presence (no secrets).
- `components/Game.tsx` — live price from the ER feed (420 ms poll in a run),
  session key held in the browser for `open_position` / `close_position` /
  `commit_run`, no wallet popup.
- `components/DoorScreen.tsx` — vault door: `TRADES <asset> · USD`, a DYNAMICS
  block with the vault's own rules (`brief` in `lib/vaults.ts`) and the
  first-clear bonus line.
- `components/ResultScreen.tsx` — ledger: ENTRY / PAYOUT / FIRST CLEAR BONUS /
  NET, using the amounts the house actually paid on chain.
- `components/ProfileScreen.tsx` — NET result, BANKED / SPENT / ROUNDS / CLEARED
  / BEST / wallet balance (from `vault_users.banked/spent/runs` + on-chain
  `PlayerProgress`).
- `components/LeaderboardScreen.tsx` + `GET /api/leaderboard` — global rankings
  ordered by net SOL (paid out − entries), with runs and cleared vaults merged
  from the chain; the signed-in player's row is pinned if outside the top 20.
- `components/Game.tsx` — if EXTRACT loses the clock race on chain (tapped with
  ~1 s left), it falls back to `lockdown` + `settle` so the run ends as LOCKED
  with its result screen instead of a dead-end error.
- `components/Guide.tsx` — first-run how-to-play sheet (`localStorage`
  `vault_guide_v1`), reopenable from `HOW TO PLAY` in the dock.
- `components/Dock.tsx` — floating bottom dock (PROFILE / RANKS / HOW TO PLAY):
  fixed, glass pill with safe-area inset, active tab highlighted; replaces the
  old in-page footer buttons on the map, profile and ranks screens.
- `components/WalletChip.tsx` — wallet address (truncated, tap to copy) + SOL
  balance, shown on the map top bar and on the vault door.
- `components/Chart.tsx` — canvas chart: rAF loop, time-based x axis that
  scrolls continuously, per-point easing + spring head (water-like motion),
  smoothed y scale, labelled price axis (3 ticks) and time axis (`−24s / −12s / NOW`),
  entry line labelled on the left, live price pill on the right axis, asset badge
  (`SOL · USD`) + source pill (`LIVE · PYTH LAZER` / `PRACTICE · LIVE PRICE`), and a
  `CONNECTING TO LIVE FEED…` state while the first print lands.
- `globals.css` — screen/stagger entrances, button press and hover feedback,
  price tick flash, result stamp; all disabled under `prefers-reduced-motion`.
- `lib/game.ts` — the same clock/pnl/payout math the program uses, for display;
  `lib/__tests__/parity.test.ts` locks it against the Rust vectors.

**Custodial demo wallet.** Signup creates a random Solana keypair, keeps the
secret encrypted (AES-256-GCM, `VAULT_MASTER_KEY`) and sends `FAUCET_LAMPORTS`
(0.1 SOL) from the faucet wallet once. After that, a refill is allowed every
24h when the wallet is below the cheapest entry (0.01 SOL) — `POST /api/faucet`
checks both client-side and server-side, and the button lives in PROFILE.
Devnet only, test funds, no real money. The faucet secret is NOT the program
authority key.
- **Non-custodial wallets.** `vault_users.custodial = false` rows have no email,
  password or `secret_enc`: `POST /api/auth/wallet` verifies an ed25519
  signature over a server challenge, `/api/run/start` returns the start tx for
  the browser to sign, `/api/run/extract` refuses (the browser signs in place),
  and `settle` is cranked by the faucet key (permissionless, pays `run.player`).
- **Error tracking.** `vault_errors(source, scope, message, stack, route, meta,
  user_id)`; client intake rate-limited per IP, recent + 24h counts exposed at
  `GET /api/errors`. No external service or DSN is required.
- **Losses accumulate in the house, the faucet is the bank.** Entries go to the
  house PDA, winners are paid from it, and the authority sweeps net losses to
  the faucet wallet with `sweep_house` (`scripts/sweep_house.mts --keep 0.5`).
  The faucet wallet is pinned in the program (`FAUCET`) and the sweep must
  leave the program-wide worst-case reserve (0.351 SOL) plus the buffer.

### PWA

Installable as a standalone app (`app/manifest.ts` + `public/sw.js`):
manifest `standalone` + `#05070c`, icons 192/512 + maskable, apple-touch 180;
SW precaches the shell, network-first navigations, cache-first same-origin
static assets, never touches RPC/MagicBlock/`/api`. Install chip under the map
(native prompt on Android, `SHARE → ADD TO HOME` on iOS Safari). iOS metadata
`appleWebApp` + `viewport-fit=cover` + `env(safe-area-inset-*)` everywhere, and
mobile layouts verified at 320×568, 375×667, 390×844 and 844×390 landscape.

## Deploy

Dokploy (Docker Compose) — env values live in `~/.config/solana/the-vault-env.txt`
(mode 0600, never committed). Full steps and verification: `docs/DEPLOY.md`.

## Rules

- Devnet only. Test funds. No real money.
- No commit ever includes a keypair, a secret, or the env file.
