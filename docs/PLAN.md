# THE VAULT — implementation plan

**Program:** `the_vault` · `99rXRBwxDR3PLFzWT4AoEM2xsoXEAtL75dgPz7ebU1k1` — **deployed on devnet**
**Web:** https://the-vault.zerotwolabs.xyz (Dokploy, `docker-compose.yml`, `docs/DEPLOY.md`)
**Workspace:** `~/work/the-vault` — git initialized Dec 15, 2026
**Last updated:** Dec 22, 2026

**One-sentence goal:** a solo 90-second run game where every trade costs clock and you must extract before the vault closes; five campaign vaults on a map, one per verb, the last one a boss, plus a custom vault.

---

## 0. Current state (Dec 22, 2026)

Verified on devnet and in production:

- **Engine and contract:** clock, LONG/SHORT position with leverage, PnL, equity floor, `extract`/`lockdown`, ER delegation, `commit_run`, `settle` with payout == formula (±0 lamports) and `lockdown` paying 0. Rust tests green (9 unit + 36 LiteSVM).
- **Instructions:** `init_vault`, `update_vault`, `sweep_house`, `start_run`, `start_run_custom` (The Forge), `delegate_run`, `init_permission` (private rollup), `open_position`, `close_position`, `extract`, `commit_run`, `lockdown`, `settle`.
- **Private ER (The Fog):** `M_PRIVATE` delegates the run to the TEE validator; `init_permission` creates the private `EphemeralPermission` on the TEE (run PDA pays its prefunded rent; members = session key, player, faucet recovery key). The client reads/writes through `devnet-tee.magicblock.app?token=…`; a stranger or tokenless reader gets `null`. Verified on devnet: member read ok, stranger blocked, permission absent on base, full run settles with payout == formula ±0.
- **Non-custodial wallets:** CONNECT PHANTOM / SOLFLARE signs a challenge; the account has no email/password/secret; the start tx is built by the server and signed in the browser, `extract` is signed in the browser, `settle` is cranked by the faucet key (permissionless).
- **Error tracking:** `vault_errors` table + `POST/GET /api/errors` (token-gated summary), window error handlers + React error boundary, `logServerError` in API catches, `/api/health` reports `errors24h`.
- **Vaults:** 5 campaign + **The Forge** (custom: you pick leverage, entry and clock; unlocked by clearing The Auditor) + **The Bell** (locked season-two teaser).
- **Web:** landing (with **TRY FREE · NO ACCOUNT** and **PLAY WITH EMAIL**), MAP (5 nodes + Forge + locked Bell; entry in SOL per vault), DOOR (STAKE AT RISK, fixed leverage, brief), RUN (chart, clock, **STAKE in SOL + PnL %**, LONG/SHORT, fixed vault leverage, EXTRACT), RESULT (PnL %, payout, ENTRY/PAYOUT/NET ledger, on-chain proof), **Profile**, **Ranks** (global leaderboard by net SOL; daily board by PnL %), **How to play**, floating iOS-style **dock**, **Daily Vault**, share card (PNG: round PnL % + leverage + traded asset (SOL/BTC/ETH / USD) + VAULT CLEARED/EXTRACTED/BANKED; no SOL amounts, no entry/exit prices), synthesized SFX + haptics with mute, installable PWA (iOS/Android), mobile UI verified 320→844 px.
- **Accounts:** custodial email+password, **guest mode** (one tap, resumable from the same browser), faucet of 0.1 SOL per account + 24h refill when the wallet is below the cheapest entry (0.01 SOL), persistent session, wallet chip, one-time recovery code, email change from PROFILE.
- **Backend:** API `/api/run/{start,extract,settle}`, `/api/leaderboard`, `/api/health` (marks `ok:false` if the house drops below 0.4 SOL, under the 0.351 SOL worst-case reserve + buffer), `/api/auth/*`, `/api/faucet`, `/api/time`; Postgres with `vault_results` and `vault_runs`; abandoned-run sweep; extract guard (`extract-guard`); faucet hardening (per-IP limit, hourly global budget, atomic claims).
- **Economics:** the entry is the stake; payout = stake ± PnL, capped per vault; first clear of each vault pays a 2× entry bonus (requires at least one order). Entries 0.01–0.05 SOL; fixed leverage 25×–250×. House funded with **4.93 SOL** ahead of judging; `sweep_house` sends net losses to the faucet and keeps a 0.351 SOL program-wide reserve.
- **Oracle:** Pyth Lazer price read inside the ER; owner, feed address, price > 0 and **freshness ≤ 3 s** checked on chain.
- **Feedback pass (Dec 22):** landing trimmed to hero + 3 steps + vault table + one-line tech strip (PWA install inside a collapsed `details`, ~1575 px tall on desktop vs 2365 px, 227 visible words vs 395); game states that it is live on devnet with test SOL (`LIVE · SOL` / `PRACTICE · NO STAKE` header, `LIVE · PYTH LAZER` chart pill, status line in HOW IT WORKS, `DEVNET · TEST SOL` on map/result); chart now has a labelled price axis, time axis, entry label on the left, live price pill, and opens seeded with the last live print (the door warms the feed, so no blank chart or `0.00` while the clock ticks); a `−5s` flash by the clock and a first-order hint explain the pacing. Verified in production on 1440, 390 and 320 px.
- **Tests:** 62 Node unit tests + 27 component tests (`npm test` = `node --test` + `vitest`), 9 Rust unit + 36 LiteSVM, plus devnet-gated `npm run test:devnet` (public ER lifecycle and Private ER lifecycle on The Fog) and the manual `e2e-devnet.mts` / `rescue-run.mts`. `tsc --noEmit` and `pnpm build` green. ER/PER coverage: TEE token flow (stub server), router TEE mapping, permission PDA, prefund rent, `init_permission` guards, member vs stranger reads, delegation invariant, hidden-loot HUD, wallet connect UI.

Not done (see §12): demo video, real-device (iOS/Android) pass. Mainnet is **out of scope** — this is a devnet build.

---

## 1. Closed scope

| # | Feature | Why it stays | Status |
|---|---|---|---|
| A | Run engine (clock, position, PnL, extract, lockdown) | It is the game | **done** |
| B | 5 data-driven vaults (`VaultConfig`) + custom Forge | Content without new code | **done** |
| C | Campaign map (5 nodes + Forge + teaser) | Progression and demo | **done** |
| D | Solo mode vs. practice bot | Try without risking SOL | **done** (PRACTICE vs bot, off-chain) |
| E | House payout + on-chain progress | Real ownership and profile | **done** |
| F | Profile: cleared vaults, best run, leaderboard, email change, recovery code | Retention | **done** |

**Out of scope, no discussion:** multiplayer, lobbies, PvP, tournaments, marketplace, own token, mainnet, native mobile app, SDK, VRF in v1, creator accounts.

**Golden rule:** every new vault is a row of `VaultConfig`, not a new instruction. If it needs code, it is cut.

---

## 2. Account model

| Account | Seeds | Layer | Owner | Notes |
|---|---|---|---|---|
| `VaultConfig` | `["vault", id]` | base | program | vault params |
| `Run` | `["run", player, nonce_le]` | base → ER | Delegation Program (base) / program (ER) | one run, ephemeral |
| `PlayerProgress` | `["progress", player]` | base | program | bitmask of cleared vaults + best equity |
| `House` | `["house"]` | base | system | entries and payouts |

**Debug invariant:** a properly delegated `Run` is owned by the Delegation Program on base, owned by the program at the router `fqdn`, and cloned with `delegated=true`.

Off-chain (Postgres): `users` (encrypted custodial wallet, password hash), `sessions`, `vault_runs` (started/settled runs, `spent` flag), `vault_results` (equity, paid, entry_fee, cleared, bonus, settle sig, nonce) for profile, leaderboard and daily board. The **Daily Vault** is presentation/ranking only: it rotates one campaign vault per UTC day; it does not change on-chain rules.

---

## 3. Instructions

| Ix | Layer | Signer | What it does |
|---|---|---|---|
| `init_vault(id, params)` | base | authority (`ADMIN`) | creates a vault (known Pyth feeds only) |
| `update_vault(params)` | base | authority | retunes a vault |
| `sweep_house(amount)` | base | authority (`ADMIN`) | moves house net losses to the pinned `FAUCET`; must keep the 0.351 SOL worst-case reserve |
| `start_run(vault_id, nonce)` | base | player | pays entry, funds session, creates `Run` |
| `start_run_custom(lev, dur, entry, nonce)` | base | player | same, for The Forge (bounded ranges, requires clearing The Auditor) |
| `delegate_run(nonce)` | base | player | delegates `Run` to the ER (same tx as `start_run`); remaining account #0 pins the validator (TEE validator for a private vault) |
| `init_permission(nonce)` | ER (TEE) | session | creates the run's private `EphemeralPermission` via the permission program (payer/authority = run PDA; idempotent; `M_PRIVATE` only) |
| `open_position(nonce, side, leverage)` | ER | session | opens long/short and burns clock |
| `close_position(nonce)` | ER | session | realizes PnL and burns clock (+ `HOLD_DRAIN` if set) |
| `extract(nonce)` | ER | player + session | closes any open position (charging cost + drain), marks `Extracted` |
| `commit_run(nonce)` | ER | player | commit + undelegate (the ER rejects state + CPI in the same ix) |
| `lockdown(nonce)` | ER | session | clock at 0 or equity 0: `Locked`, commit + undelegate |
| `settle(nonce)` | base | player (permissionless) | pays from the house, writes progress, closes `Run` |

**Routing:** `delegate` → base; instructions on `Run` → ER; `commit`/`undelegate` → ER; `settle` → base. The ER endpoint is never guessed: it is the `fqdn` from `getDelegationStatus`.

**First clear:** `CLEAR_BONUS_MULT = 2` — the first clear of each vault pays entry × 2 (on top of the payout), in lamports. A clear requires `run.trades > 0`.

**Price freshness:** `MAX_PRICE_AGE_SECS = 3`.

---

## 4. Clock economy

- `deadline = now + duration` when the run is created.
- Every `open_position` and every `close_position` subtracts `trade_cost_secs`.
- With `HOLD_DRAIN`, closing also subtracts `seconds_held × hold_drain_secs`; `extract` with an open position charges the same cost + drain, and locks the run if that exhausts the clock.
- Once `now >= deadline`: cannot open, close or extract. Only `lockdown` (payout 0).
- The clock and the stake are the only protagonists: there is no passive timer you can ignore.
- **Extract without trading** returns the entry exactly (0% PnL) but does not clear the vault and does not pay leverage.

**Payout:** the model is *the entry is the stake*. `equity` is tracked in credits with `bankroll = 1,000 = the entry`, so the stake in SOL is `entry_fee × equity / 1,000` (equity 1,000 = exact entry). Payout = `entry_fee × equity / bankroll`, capped by `payout_cap_bps`; if `Locked`, 0. `cleared` if `run.trades > 0` and `equity × 10000 >= bankroll × clear_bps`. The share card shows the uncapped round PnL % (`equity / 1,000 − 1`); the cap only trims the payout.

**Faucet = bank, house = till.** Entries go to the `house`, winners are paid from it, and the authority sweeps net losses to the faucet wallet with `sweep_house(amount)` (`scripts/sweep_house.mts`). The program pins the destination (`FAUCET` in `constants.rs`) and requires keeping the program-wide worst-case reserve above rent (0.05 SOL × 5× + 2× bonus + rent = 0.351 SOL).

---

## 5. The vaults

| id | Name | Asset | Duration | Order cost | Leverage | Modifier | Entry | Max payout | Clear at | Trader-facing |
|---|---|---|---|---|---|---|---|---|---|---|
| 0 | **The Till** | SOL | 90 s | 5 s | 25× | — | 0.01 SOL | 1.10× | 1.00× | break-even · max +10% |
| 1 | **The Fuse** | SOL | 70 s | 10 s | 100× | — | 0.02 SOL | 1.50× | 1.05× | +5% · max +50% |
| 2 | **The Fog** | BTC | 100 s | 6 s | 150× | `HIDDEN_LOOT + PRIVATE` (TEE) | 0.03 SOL | 2.00× | 1.05× | +5% · max +100% |
| 3 | **The Leak** | ETH | 90 s | 5 s | 200× | `HOLD_DRAIN` | 0.04 SOL | 2.00× | 1.05× | +5% · max +100% |
| 4 | **The Auditor** | SOL | 80 s | 8 s | 250× | `HIDDEN_LOOT + HOLD_DRAIN` | 0.05 SOL | 3.00× | 1.10× | +10% · max +200% |
| 5 | **The Forge** | SOL | 30–180 s (pick) | 5 s | 50/100/200× (pick, locked per run) | `CUSTOM` (entry 0.01/0.02/0.05) | pick | 2.00× | 1.00× | break-even · max +100% |
| 6 | **The Bell** | — | — | — | — | locked teaser | — | — | — | season two |

Each vault teaches one verb: trading burns clock → few decisions → estimate without seeing → get out → everything at once → you set the terms.

---

## 6. UI contract (not a suggestion)

Four game screens, one primary action each:

1. **MAP** — path with 5 campaign nodes + Forge + locked Bell, difficulty skulls, **entry amount in SOL**; Daily Vault and Ranks. Tap a node. No paragraphs.
2. **DOOR** — name, **one** rule in 3–5 words, dynamic rules brief, `STAKE AT RISK` + `LEVERAGE`, a single `ENTER`.
3. **RUN** — price chart, clock bar, `STAKE` in SOL with PnL %, `LONG` / `SHORT`, the vault's fixed leverage, `EXTRACT` with payout preview. Nothing else. Leverage is only chosen on The Forge door, locked for the run.
4. **RESULT** — large PnL % (uncapped, leverage included), payout, ENTRY/PAYOUT/BONUS/NET ledger, leverage used, on-chain proof, `RETRY` / `MAP` / share card.

Also: landing (TRY FREE · NO ACCOUNT, PLAY WITH EMAIL, six-vault list showing stake · leverage · max %), auth (sign up / sign in / recover / guest), Profile (NET, BANKED/SPENT/ROUNDS/CLEARED/BEST/WALLET, faucet, recovery code, email change, sign out), Ranks, How to play, floating dock.

Hard copy rules: no label longer than 4 words; no explanation longer than one line; the vault rule is a chip, not a paragraph.

Art direction: abyss/vault, blue-black, one acid accent, red only for alarm. Numbers in mono, large. Clock and stake are the protagonists.

Full detail in `docs/UI.md`.

---

## 7. Milestones

| Date | Milestone |
|---|---|
| Dec 9–14 | Local prototype of the engine (state, clock, PnL, ER delegation) |
| Dec 15 | Repo, devnet deploy, `init_vault`, house, E2E ±0, `commit_run` |
| Dec 15–17 | Full web (map, vaults, Forge, profile, ranks, daily, PWA, SFX, share card), custodial accounts + faucet, Dokploy deploy, extract/faucet hardening, security review |
| Dec 17–18 | Stake model (entries 0.01–0.05 SOL, PnL % everywhere), `sweep_house`, faucet refill, guest mode, back/front reviews hardened, price age 3 s, house funded 4.93 SOL |

**Next milestone:** handoff (demo + submission checklist, see §9 and §12).

---

## 8. Cut list (in order)

1. Season-two teasers (stay as static art).
2. Global leaderboard → local best only.
3. Personality bots → one simple bot.
4. Sound → mute.
5. Boss with margin call → boss only with Fog + Leak.
6. The Forge → 5 vaults.

**Never cut:** clock, extract, lockdown, payout, map, the first three vaults.

---

## 9. Acceptance criteria (binary)

- [x] Rust tests green (9 unit + 36 LiteSVM).
- [x] SBPF v3 build produces `.so` + IDL without errors.
- [x] Program deployed on devnet; `getAccountInfo` returns `executable=true`.
- [x] Devnet: `start_run → delegate → open → close → extract → commit_run → settle` pays the formula (±1 lamport). (`web/scripts/e2e-devnet.mts`, ±0)
- [x] `lockdown` with clock at 0 pays 0 and closes the run. (`e2e-devnet.mts --lockdown` + `rescue-run.mts`)
- [x] A complete run in a browser in < 90 s, one wallet, no popup per trade (validated in production: signup / guest, faucet, run, extract, settle, profile/ranks).
- [x] RUN has no more than 8 words of copy outside numbers.
- [x] The map shows 5 campaign nodes + Forge + 1 locked.
- [x] `pnpm build`, `tsc --noEmit` and `npm test` green (62 unit + 27 component tests).
- [x] Landing reads in one viewport: 227 visible words, install steps collapsed; chart has price/time axes, entry label, live source and price pills; run opens with a live print; devnet/test-SOL shown on map, run, guide and result (verified at 1440, 390 and 320 px, Dec 22).
- [x] Clear probability per vault measured with the simulator and retune applied (see `docs/TUNING.md`).
- [x] The Fog runs on the Private Ephemeral Rollup: member reads the run, a stranger is blocked, payout ±0 (`per-e2e` probe, Dec 20).
- [x] Non-custodial wallet connect (Phantom/Solflare) plays a full run with the user's own key.
- [x] Error tracking live: client + server errors in `vault_errors`, visible at `GET /api/errors`.
- [ ] 40–60 s demo video with one winning and one losing run.
- [ ] Real-device pass (iOS Safari PWA + Android Chrome), share card, safe areas.

---

## 10. Risks

| Risk | Signal | Mitigation |
|---|---|---|
| Feed does not publish in the ER | `StalePrice` / price 0 | check `read_price` against the ER before the UI; 3 s freshness window |
| Commit does not return to base | `settle` fails on owner | wait for `getDelegationStatus` with timeout and retry |
| Clock economy feels wrong | 10 s runs or trivial clears | 10k-run simulator per vault (`docs/TUNING.md`) |
| Boss is impossible | < 5% clears | adjust `trade_cost` / `duration` on the boss only |
| House out of lamports | `HouseUnderfunded` | keep 4–5 SOL on devnet; `/api/health` marks `ok:false` under 0.4 SOL; `sweep_house` floor 0.351 SOL |
| Concurrent winning runs | second `settle` fails | house sized for ~19 worst-case Auditor runs; `outstanding` counter is a background improvement |
| Lost account | user without password | one-time recovery code (rotated from PROFILE with password) |
| Stale price at high leverage | moves on old price | `MAX_PRICE_AGE_SECS = 3` |

---

## 11. Provenance

The engine (clock, PnL, extract/lockdown, ER delegation) was prototyped locally before opening the repo to validate the stack; the code was ported from that prototype. Since the first commit: devnet deploy, `commit_run`, verified E2E, map, vaults, mobile UI, PWA, custodial accounts with faucet, and the Dokploy deploy pipeline.

---

## 12. Backlog

### P0 — before handoff
1. ~~**Tuning simulator**~~ — done (`lib/sim.ts`, `scripts/tune.mts`, `docs/TUNING.md`).
2. ~~**House verification**~~ — done; house funded to 4.93 SOL; e2e pays without `HouseUnderfunded`.
3. **Real-device test (iOS + Android):** installed PWA, native share card, safe areas, auth keyboard.
4. **Demo video 40–60 s** (one winning and one losing run; include The Fog private run).

### P1 — product (post-demo, devnet)
5. ~~**Password recovery**~~ — done: one-time recovery code (12 chars, sha256, rotated on use, revokes sessions); shown at signup; `POST /api/auth/recover`; rotation from PROFILE requires the current password.
6. ~~**Email change**~~ — done: `POST /api/auth/email` (session + current password), form in PROFILE.
7. ~~**Practice bots**~~ — done: free off-chain PRACTICE from each vault door; runs the real engine against a bot (`lib/bot.ts`); Forge practice mirrors the chosen leverage/duration.
8. ~~**Minimal analytics**~~ — done: `vault_events` table (allow-list), `POST /api/events`, `GET /api/analytics` (token derived from `VAULT_MASTER_KEY`, header only), `npm run stats` funnel.
9. ~~**Non-custodial wallet connect**~~ — done: challenge sign-in, wallet accounts, browser-signed start/extract, server cranker settle.
10. ~~**External error tracking**~~ — done: `vault_errors` + `/api/errors` + client handlers/boundary + health `errors24h`.

### P2 — out of scope today
11. Program audit, multisig upgrade authority, legal review for real money, house liquidity with real SOL, email verification/captcha on faucet, managed Postgres backups, external uptime monitoring.
12. Private ER on other vaults (The Auditor), operator-alerting on `vault_errors` (e.g. webhook when a scope spikes).

---

## 13. Review & hardening log (all in English, chronological)

### Backend / on-chain review (Dec 18, over `0ceb784`)
- **N1** `rescueRun` never marks a run closed on an unknown state: router failure, still delegated, missing `fqdn`, ER unreachable, or account still owned by the Delegation Program all return `active` and retry on the next sweep. `gone` only when the router confirms not-delegated and the account no longer exists.
- **N2** `startRun` accepts `onPrepared` / `onSent`: the run is recorded in `vault_runs` **before** the tx is sent and the entry is booked as spent as soon as the tx confirms, even if delegation times out.
- **N3** `/api/run/settle` returns the stored result (`vault_results.nonce`) when the sweep already settled the run, including `status`, `equity`, `paid`, `entryFee`, `cleared`, `bonus`, `sig`, `best`, `runs`.
- **Back arrow in RUN** no longer deletes the local nonce; the run stays registered and the sweep (or a reload) can settle it.
- **N4** `sweep_house` takes no `vault` account: authority is checked against `ADMIN`, destination is pinned to `FAUCET`, and the minimum reserve is the program-wide worst case (0.351 SOL).
- **N6** The hourly faucet budget only counts real sends (`faucetBudgetAvailable/Take/Refund`).
- **Extra** `settleRun` decodes the `Settled` event case-insensitively (Anchor's coder returns `settled` lowercase) and the fallback computes this run's `cleared` from the `Run` account rather than the historical `PlayerProgress` bit; `addRunStats` no longer counts `runs` twice per run.

### Frontend review (second pass, Dec 18)
- **N1** Guest: `vault_guest_v1` (localStorage) is read when AUTH opens; with no session, **CONTINUE AS GUEST** signs back in (and forgets the key if the credentials fail).
- **N2** Saved run in `sessionStorage` is validated against `me.address` (`saved.player`); SIGN OUT removes `vault_run_v1`.
- **N5 / N6** **RESUME RUN · «vault»** banner on the map while a saved live run exists.
- **N3** `vault_results` also stores `bonus` and the settle `sig`; sweep-settled results return them.
- **N4** Expire retry backs off (700 ms → 2 s → 5 s).
- **N7** Forge practice uses the leverage and duration picked at the door.
- **Security** `POST /api/auth/recovery` requires the current password; `/api/analytics` accepts the token only via `x-analytics-token`.

### Full review 3 (Dec 18, over `34dec2d`)
- **N1 (High, ops)** House funded with **+4.5 SOL** from the authority → **4.93 SOL** before judging (~19 worst-case Auditor runs). Do not sweep until after judging; `sweep_house` keeps its 0.351 SOL floor. `e2e-devnet.mts` re-passed after the upgrade.
- **N2 (Medium)** `MAX_PRICE_AGE_SECS` 10 → **3 s**. Program upgraded (`99rX…U1k1`); Rust 9 + 29 and JS 20 tests green.
- **N4 (Low)** If the start confirmation drops, the sweep books the entry as spent exactly once via `vault_runs.spent` + `claimRunSpent()`.
- **N5 (Low)** Landing mentions guest mode (**TRY FREE · NO ACCOUNT**); README explains guest mode and 3 s freshness.

Accepted / out of code: daily leaderboard ranks by best equity (volume); Turnstile on signup; demo video; VRF / Private ER / crank / Magic Action; on-chain `outstanding` counter for concurrent house exposure.

### Real-user feedback round (Dec 18)
- **Try without an account:** landing primary CTA **TRY FREE · NO ACCOUNT** → `/play?guest=1` creates/reuses a guest wallet and lands on the map. **PLAY WITH EMAIL** stays as the secondary CTA.
- **Clearer numbers:** landing hero and steps state what you risk (the entry, from 0.01 SOL) and that leverage (25×–250×) multiplies the move; vault rows show `stake · duration` and `leverage · max +%` instead of mimicking an "up to 200×" return; DOOR shows **STAKE AT RISK**; OG image says SIX VAULTS.
- **Design points already fixed after their test:** price freshness is 3 s (was 10 s); first-clear bonus requires `trades > 0`; the house has zero rake by design (EV 1.000×, and pays bonuses) — left as is for devnet.
- **Mainnet:** explicitly out of scope.

### PER + non-custodial + error tracking (Dec 20)
- **Program** (`7a467a2`, upgraded in place on devnet; `.so` sha256 matches the dump): `M_PRIVATE` (bit 3), `TEE_VALIDATOR`, `init_permission` (create the private `EphemeralPermission` on the ER with `CreateEphemeralPermissionCpi`; run PDA is payer/authority and signs by seeds; members = session, player, faucet recovery key), and the permission rent pre-funded by `start_run`/`start_run_custom` only for `M_PRIVATE` vaults (~7.3k lamports). Gotcha: the ephemeral vault account must be writable in the context or the CPI fails with `PrivilegeEscalation`.
- **TEE delegation:** the router answers `account has been delegated to unknown ER node: MTEW…` for TEE-delegated accounts; `getDelegationStatus` maps that to `devnet-tee.magicblock.app`. Tokens (`getAuthToken`, challenge signed by the member) are cached in memory and never persisted or logged; `lib/tee.ts` is shared by browser and server.
- **The Fog** is `PRIVATE` on chain (modifiers 9) with copy that states the TEE truthfully; the door shows `PRIVATE EPHEMERAL ROLLUP · TEE`.
- **Non-custodial:** `vault_users.custodial`; `POST /api/auth/wallet` (challenge → ed25519 verify → session + first-claim faucet), `/api/run/start` returns the unsigned start+delegate tx for external users, `POST /api/run/confirm` checks the landed tx and waits for delegation, `/api/run/extract` refuses external users (browser signs), `/api/run/settle` cranks with the faucet key; sweep rescues abandoned wallet runs with the same crank key.
- **Error tracking:** `vault_errors`, `/api/errors` (POST intake rate-limited; GET with `x-analytics-token`), `window.onerror` / `unhandledrejection`, React error boundary, `logServerError` in API catches, `/api/health.errors24h`.
- Verified: `pnpm test` 20/20, `tsc`, `pnpm build`, Rust 9 + 29 tests, PER e2e on devnet (stranger read null, no-token read null, permission null on base, payout == formula ±0).

### Test suite for ER / Private ER (Dec 20)
- **Rust (LiteSVM, 36 tests):** `setup_with_params` fixture; private run prefunds exactly `rent(EphemeralPermission::size_of(PERMISSION_MEMBERS))` over the public baseline (also on `start_run_custom`); public vaults add nothing; `init_permission` rejects a public run (`InvalidParam`), a foreign signer (`WrongSession`) and a wrong permission PDA; a private run still plays and settles flat on base.
- **Node unit (53 tests, `npm run test:unit`):** new `tee.test.ts` (TEE endpoint detection, `getAuthToken` challenge flow against a local stub with signature verification, cache, near-expiry refresh, failure not cached, `permissionPda`, constants), `erRouting.test.ts` (router `unknown ER node: MTEW…` → TEE endpoint), `walletAuth.test.ts`, `wallet.test.ts`, `errors.test.ts`, `errors-handlers.test.ts`, `errorIntake.test.ts`. Refactors: `lib/erRouting.ts`, `lib/server/walletAuth.ts`, `lib/server/errorIntake.ts`.
- **Frontend component (23 tests, vitest + jsdom):** AuthScreen wallet connect (no wallet, Phantom challenge→session, user rejection, API rejection), Profile external vs custodial sections, Fog door private label, hidden-loot `???` HUD, ErrorBoundary reporting, ResultScreen → share card carrying the traded asset, RunScreen PnL/colour from the raw feed price (a −$0.004 move at 100× flips green→red at once; readout converges past the old 0.005 floor), chart tone acid in profit / alarm in loss for LONG and SHORT (acid when flat, crossfaded).
- **Share card copy (5 Node tests, `sharecard.test.ts`):** `assetPair` (`BTC` → `BTC / USD`, `?` → empty) and `shareCaption` (asset + leverage/side in the native caption, locked wording).
- **Devnet integration (gated by `RUN_DEVNET_E2E=1`, ~0.04 SOL from `E2E_WALLET`):** public ER run on The Till with delegation invariant + payout == formula; Private ER run on The Fog (TEE fqdn, private permission, member read, stranger/tokenless blocked, permission absent on base, payout == formula).
- Dev deps added: `vitest`, `jsdom`, `@testing-library/react`, `@vitejs/plugin-react` (lockfile updated; Next build unaffected). `npm test` now runs both Node and vitest suites.

### Share card shows the traded asset (Dec 20)
- `lib/sharecard.ts`: `RunCard.asset`; the card draws an `ASSET  SOL / USD` block on the right of the leverage row (or in the left slot when the run never opened a position); it shrinks down to 36px so `250× SHORT` + `SOL / USD` keep a 36px gap. Caption (`shareCaption`) now reads `+1.98% · 150× LONG · BTC / USD on The Fog in THE VAULT…`.
- `ResultScreen`: passes `assetPair(vault.asset)` to the card and appends the pair to the on-screen reason line (`BANKED · 150× LONG · BTC / USD`).
- Verified by rendering the real `drawRunCard` in Chromium for `150× LONG` (The Fog, BTC), `250× SHORT` (The Auditor, SOL) and a locked run without leverage (The Leak, ETH).

### Price feed latency (Dec 20)
- Measured against the live devnet feeds (`.probe/feed-latency.mts`, `feed-ws.mts`, `poll-compare.mts`): the MagicBlock Lazer price account on every ER endpoint updates exactly **1 Hz** (`publish_time` quantised to whole seconds) and is readable **~0.13–0.18 s** after `publish_time`; WebSocket `onAccountChange` fires with the same floor (no gain over polling for this feed; it also pushes ~19 events/s per subscription).
- Client polling during a run (`useLivePrice` fast mode) went from a chained 420 ms gap to a **fixed 140 ms rate** (subtracts the read's own duration, never polls faster than a slow RTT). Measured lag from `publish_time` to receipt, same run, 25 s: TEE `devnet-tee` avg 0.50 s → 0.36 s (max 0.80 → 0.37 s); public `devnet-us` avg 0.39 s → 0.20 s (max 0.64 → 0.26 s).
- Display smoothing retuned so it no longer adds half a second: `RunScreen` number glide 0.16 → 0.32 per frame (95 % of a move in ~135 ms, was ~290 ms); `Chart` head spring k 0.055/d 0.86 → 0.065/0.80 (within ±5 % in ~350 ms, was ~570 ms; overshoot 33 % → 20 %) and per-point chase 0.22 → 0.30.
- Not changed: the 1 Hz cadence is the oracle's own write rate, and the order still fills against the on-chain feed at execution time.

### PnL froze on sub-cent moves + chart feel (Dec 20)
- Root cause found from a player screenshot (LONG 100× @ 60.00, chart below entry, readout stuck at +0.22 % green): `useSmoothValue` in `RunScreen` stopped animating at an **absolute** epsilon `max(0.005, |price|·1e-5)` — 0.005 for SOL (≈ ±0.8 % PnL at 100×, ±1.2 % at 250×) and 0.9 for BTC — and `equity` / `pnl` / `stake` / `payout` were computed from that smoothed value. A small drop left the glide parked at target±0.005, so the PnL sign and colour stayed stale for seconds.
- Fix: money math (`equityOf`, `pnlOfEquity`, `stakeOf`, payout, colour) now uses the raw `price` tick; `shownPrice` only feeds the price readout text, and its epsilon is relative-only (`max(1e-9, |target|·1e-7)`) with an exact snap on the last step.
- Chart: head spring k 0.065/d 0.80 → **0.09/0.72** (90 % of a tick in ~130 ms, ±5 % after ~300 ms, overshoot 20 % → ~10 %), per-point chase 0.30, points snap exactly onto samples (old cutoff was 1e-5 relative ≈ $0.9 on BTC).
- Tests: `tests/components/run-screen-pnl.test.tsx` (4) — −$0.004 drop at 100× flips to `−0.67 %`/down at once, sign flip both ways, no badge exactly at entry, readout converges on a +$0.002 move (old floor froze it).

### Chart line follows PnL, not side (Dec 20)
- `Chart` gained `inProfit` (true = acid, false = alarm, null = flat): the line, glow, area gradient, head and the asset-pill dot follow the **open position's own PnL sign** (`side × (price − entry)`), so a LONG under its entry and a SHORT above it both read red; flat keeps the acid look. Colour flips crossfade (0.18/frame ≈ 180 ms) via `lib/chartColor.ts` (`parseHex`, `blendRgb`, `rgbCss`), instant under `prefers-reduced-motion`.
- `RunScreen` computes `inProfit` from the raw price tick and passes it to `Chart`; `data-tone="profit|loss"` drives the asset dot in CSS.
- Tests: `tests/components/run-screen-chart-tone.test.tsx` (3: LONG, SHORT, flat) and `lib/__tests__/chartColor.test.ts` (4).

### Last-minute feedback pass (Dec 22)

A developer reviewed the live build and raised three points; all three checked out against the running app and were fixed.

- **Landing was too loaded** (verified: 2365 px tall at 1440 px, 395 words, 5 sections). Trimmed to hero + 3 steps + 6-vault table + one-line tech strip; the PWA install steps now live inside a collapsed `details` (`INSTALL AS AN APP · PWA`); copy cut to 227 visible words, 1575 px tall. No vault numbers, CTAs or the TRY FREE guest path changed.
- **“Is this a game, a demo, a beta or the real thing?”** → The build is live on devnet with test SOL. Now stated where the player looks: map top bar `SEASON 1 · DEVNET · TEST SOL`, run header `LIVE · SOL` / `PRACTICE · NO STAKE`, chart pill `LIVE · PYTH LAZER` / `PRACTICE · LIVE PRICE`, HOW IT WORKS status line (`LIVE ON SOLANA DEVNET · REAL ON-CHAIN RUNS · TEST SOL ONLY, NO REAL MONEY · PRACTICE HAS NO STAKE`), result fine print `DEVNET · TEST SOL`.
- **“Why does the chart move like that? Is it demo or real SOL?”** → Prices are the real Pyth Lazer feed read from the MagicBlock devnet rollups (measured: `publish_time` 0–4 s old, SOL ≈ $57.4 matching the market; README has the account addresses). The chart was auto-scaled to a tight window with **no axis labels**, so a 0.1 % move filled the screen; it also opened **blank with `0.00`** for the first several seconds of a run while the ER read landed. Fixes: price axis (3 ticks), time axis (`−24s / −12s / NOW`), entry label moved to the left, live price pill on the right axis, `CONNECTING TO LIVE FEED…` empty state; the vault door now warms the feed and a new run is seeded with the last live print (no blank chart, `—` instead of `0.00`).
- **“Things move too fast to react.”** Every order already burns clock; now the clock shows it: a `−Ns` flash appears next to the timer when an order lands, and a flat run shows `TAP LONG OR SHORT TO OPEN` next to the leverage chip until the first trade.
- **Short-phone fit (found while verifying at 320×568):** the `max-height:700px` rule let `.run` flex the chart to 1255 px and push the pad off screen. The run stays locked to `100dvh` with a `90 px` chart floor; only portrait screens ≤460 px tall fall back to scrolling with a fixed 220 px chart. Under 380 px the header hides the asset/no-stake suffix and the chart pills shrink so they do not collide.
- Verified in production at 1440×900, 390×844 and 320×568 (chart harness screenshots for profit/loss/flat/empty, live run on request, practice run on mobile). `tsc --noEmit`, `pnpm build`, 62 Node + 27 component tests green; new `tests/components/run-screen-clarity.test.tsx` (4).
