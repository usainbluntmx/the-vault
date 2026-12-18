# THE VAULT — UI contract

The complaint about The Pit was excess: text, screens and options. Here the UI is
part of the game, not documentation. **If you have to read to play, it is wrong.**

## Surfaces

### Landing (`/`)
- Brand, kicker (`SOLANA × MAGICBLOCK · DEVNET`), headline, one-line pitch that
  says what you risk: the vault's entry (from 0.01 SOL), moved by the market at
  the vault's leverage.
- Two CTAs: **TRY FREE · NO ACCOUNT** (guest, one tap → `/play?guest=1`) and
  **PLAY WITH EMAIL** (→ `/play`). Note: `0.1 SOL ON THE HOUSE · TEST FUNDS`.
- Three steps: ENTER (pay the entry — that stake is what you risk) / TRADE (long
  or short at the vault's leverage, 25×–250×; every order costs seconds) /
  EXTRACT (bank stake ± PnL before the clock hits zero).
- **SIX VAULTS** list: each row shows `0.01 SOL STAKE · 90s` and
  `25× LEV · MAX +10%` (Forge: `PICK 50–200× · MAX +100%`).
- PWA install section (iOS Safari / Android Chrome) and footer
  `SOLANA DEVNET · TEST FUNDS ONLY`.

### Auth (`/play` while signed out)
- Modes: sign up, sign in, reset with recovery code.
- **PLAY AS GUEST** (one tap, random credentials kept in `localStorage`); when
  guest credentials exist, **CONTINUE AS GUEST** is offered first.
- After signup: the one-time recovery code screen (`I SAVED IT — ENTER`).

### 1. MAP
- Daily Vault strip (vault name, rule, PLAY / RANK, reset countdown).
- Vertical path: 5 campaign nodes + The Forge + locked The Bell. Each node:
  number, name, one rule, difficulty skulls, **entry in SOL** (`CLEARED` once cleared).
- Floating bottom dock (MAP / PROFILE / RANKS / HOW TO PLAY): fixed glass pill,
  safe-area inset, active tab highlighted.
- **RESUME RUN · «vault»** banner when this wallet has a saved live run.
- No paragraphs, no stats, no menus.

### 2. DOOR
- Vault name, one rule in 3–5 words, dynamic brief (what the vault does, what
  your stake is, clear target and max payout).
- Stats: `TIME`, `ORDER`, `LEVERAGE`, `STAKE AT RISK`.
- Forge: lever picker (50/100/200×), entry (0.01/0.02/0.05 SOL) and clock
  (30–180 s); the chosen leverage is locked for the run.
- One primary button: `ENTER`; secondary `PRACTICE · FREE` (off-chain, no SOL).
- Footer: `BEST +x%` or `DEVNET · TEST FUNDS`.

### 3. RUN (the only screen that matters)
- Full-width price chart with entry line, side and asset badge.
- Large horizontal clock bar; every order cuts a visible segment.
- **STAKE** in SOL (mono, huge) with the round PnL % chip; in `HIDDEN_LOOT`
  vaults the stake reads `???` while a position is open (close to reveal).
- `LONG` / `SHORT`; the vault's fixed leverage is shown as a chip, not a
  selector.
- `EXTRACT` always visible with the payout preview (`0.0100 SOL`), disabled
  while a request is in flight.
- Leaving with ← asks `LEAVE THE VAULT?` and warns `YOUR STAKE STAYS WITH THE HOUSE.`
- No tabs, no modals, no settings, no chat, no history.

### 4. RESULT
- Verdict `EXTRACTED` / `VAULT LOCKED`, large **round PnL %** (uncapped, leverage
  included), payout in SOL, one line `BANKED · 25× LONG` (or `THE CLOCK RAN OUT`).
- `VAULT CLEARED` badge only when this run cleared the vault.
- Ledger: `ENTRY`, `PAYOUT`, optional `FIRST CLEAR BONUS`, `NET`.
- Collapsible `RUN PROOF ON-CHAIN` (start + delegate, orders, settle).
- `RETRY` / `MAP` / `SHARE RESULT` (canvas card), footer `BEST +x%`.

### Profile, Ranks, Guide
- **Profile:** NET RESULT in SOL, email + wallet, grid `BANKED / SPENT / ROUNDS /
  CLEARED / BEST / WALLET`, faucet button (`CLAIM 0.1 SOL` / `REFILL IN 24h` /
  `REFILL 0.1 SOL` / `FAUCET · BALANCE OK`), `RECOVERY CODE` (asks current
  password), `CHANGE EMAIL` (asks current password), `SIGN OUT`.
- **Ranks:** SEASON (net SOL) and TODAY (daily PnL %, top 20, own row pinned).
- **Guide:** four steps (pick a vault; long or short; the stake moves; extract to
  bank) plus one note on the first-clear bonus.

## Copy rules

- Label ≤ 4 words.
- Explanation ≤ 1 line, and only the first time.
- Numbers always in mono; SOL amounts with 4 decimals (6 under 0.001).
- No infrastructure jargon in game copy: no "commit", "delegate", "settle", "ER".
- System state is said in game language: `OPENING`, `LOCKED`, `EXTRACTING`, `RESUMING`.

## Share card

1080×1350 PNG drawn on canvas: brand, vault number + name, verdict, large
`ROUND PNL` %, leverage (`25× LONG`), reason line (`BANKED` / `THE CLOCK RAN
OUT` / `LIQUIDATED`), date, footer `the-vault.zerotwolabs.xyz · SOLANA DEVNET ·
TEST FUNDS`. **Never** SOL amounts and **never** entry/exit prices.

## Visual

- Abyss background (`#05070C`), surface (`#0B1018`), line (`#1A2230`).
- Acid accent (`#C6FF3D`) for stake, leverage and actions; red (`#FF4D3D`) only
  for alarm/lock.
- Type: Space Grotesk for display, IBM Plex Mono for numbers.
- One strong gesture: the clock bar. Everything else breathes.
- Animation: 120–200 ms ease-out, nothing bounces; all disabled under
  `prefers-reduced-motion`.
- Optional sound: tick in the last seconds, open/close hit, extract chime.

## Forbidden

- Lore paragraphs.
- More than one primary action per screen.
- Buttons that open another panel just to confirm.
- Showing the same mechanic twice (tutorial + tooltip + help).
- Copying Mario/Nintendo assets. The map format is borrowed; the art is original.
