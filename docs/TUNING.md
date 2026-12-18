# TUNING — how the vaults were calibrated (and what the numbers say)

Tools (Node 24, no new dependencies):

```bash
node scripts/sample-vol.mts 150      # measures real feed volatility on devnet
node scripts/tune.mts                # 10k runs per vault, 3 policies
node scripts/scan.mts                # leverage / clear-threshold sweep
```

- `lib/sim.ts` plays against the **real engine** (`lib/game.ts`: clock, PnL, drain, extract, lockdown) on a seeded price walk (GBM, no drift). Random side 50/50, the vault's leverage, hold 6–18 s (`active`), a single trade (`oneshot`), or bank when the target is touched (`target`).
- Volatility measured on Dec 17, 2026 (150 s, 1 sample/s, freshest of the 4 rollups + base): σ/s **SOL 0.0087%**, **BTC 0.0059%**, **ETH 0.0058%** (≈49%, 33%, 33% annualized). In a 90 s run that is **σ ≈ 0.08%**.

## Before the retune — original params (10k runs/vault)

| Vault | Max lev. | Clear | Clear rate | Liquidation | Median stake | p95 stake |
|---|---|---|---|---|---|---|
| The Till | 2× | 1.00× | 49.8% (coin flip) | 0% | 1.000× | 1.001× |
| The Fuse | 5× | 1.05× | **0.0%** | 0% | 1.000× | 1.002× |
| The Fog | 8× | 1.05× | **0.0%** | 0% | 1.000× | 1.004× |
| The Leak | 8× | 1.05× | **0.0%** | 0% | 1.000× | 1.003× |
| The Auditor | 20× | 1.10× | **0.0%** | 0% | 1.000× | 1.008× |
| The Forge | 20× | 1.00× | 50.2% | 0% | 1.000× | 1.009× |

EV per entry = **1.000×** everywhere (the house has no rake) and the bankruptcy threshold (adverse move of 1/lev) was unreachable: at 20× it needs a 5% move while σ in a run is 0.08%.

**Reading:** with those leverage caps, the payout caps (1.10×–3.00×), the Fuse/Fog/Leak/Auditor clear targets, the **first-clear bonus** and **The Forge unlock** (requires clearing The Auditor) were unreachable. The only real decision was heads-or-tails on ±0.1%.

## Where tension actually exists (sweep, `active` policy)

Clear / liquidation rate by max leverage (current threshold):

| Vault | 50× | 100× | 200× | 300× | 500× |
|---|---|---|---|---|---|
| The Fuse (1.05×) | 1.3% | 11.8% | 26.8% | 33.1% | 38.4% |
| The Fog (1.05×) | 0.8% | 11.9% | 27.3% | 33.3% | 38.5% |
| The Leak (1.05×) | 0.1% | 6.5% | 22.6% | 30.2% | 36.9% |
| The Auditor (1.10×) | 0.0% | 1.6% | 12.1% | 21.6% | 30.1% |

Total liquidations stay rare even at 1000× (0.2–0.4%): they need a 1/lev move and the window is 1–2 minutes. What grows with leverage is the **severity** of each move: at 200× a 0.1% price move is ±20% of the stake.

## Retune applied (Dec 17–18, 2026)

Program updated on devnet (`MAX_LEVERAGE` 20 → 250). Now **each campaign vault has one fixed leverage**, escalating with difficulty; the player no longer picks chips in RUN. Only **The Forge** (custom) lets the player pick leverage (50/100/200×) at the door, locked for the whole run (`start_run_custom` stores it in `run.max_leverage`).

| Vault | Fixed leverage | Clear | Clear (`target`) | Clear (`active`) | p95 stake | EV |
|---|---|---|---|---|---|---|
| The Till | 25× | 1.00× | 72.5% | 49.7% | 1.024× | 1.000× |
| The Fuse | 100× | 1.05× | 13.2% | 11.2% | 1.071× | 1.000× |
| The Fog | 150× | 1.05× | 28.7% | 20.7% | 1.104× | 1.001× |
| The Leak | 200× | 1.05× | 29.5% | 22.6% | 1.111× | 1.001× |
| The Auditor | 250× | 1.10× | ~21% | 17.0% | 1.185× | 1.000× |
| The Forge | 50/100/200× (pick) | 1.00× | ~50–70% | — | — | 1.000× |

Readings:

- **Risk ladder:** 25× (tutorial) → 100× → 150× → 200× → 250× (boss). Leverage is no longer a dial the player can leave "low" and get zero clears: every vault brings its own.
- **The boss is a boss:** The Auditor 17% (`active`) / ~21% (`target`) at 250×. Fuse is the most demanding after the tutorial (11–13%) because its 1.05× target at 100×.
- **Caps and the first-clear bonus are reachable:** p95 stake 1.07×–1.19×.
- **EV stays at 1.000×** (the house charges no rake; its edge is that the player pays the clock and greed). The house only loses the first-clear bonuses.
- Verified on devnet: `update_vault` ×6 with readback (`lev=25/100/150/200/250`, Forge `200`), Rust 9 + 29 tests, 20 JS tests, `tsc` and build green, `e2e-devnet.mts` OK.

### How it was verified

```bash
cargo test --manifest-path programs/the-vault/Cargo.toml   # 9 + 29 tests
cd web && npm test && npx tsc --noEmit                      # 20 tests, parity
node web/scripts/retune-vaults.mts                          # update_vault + readback
node scripts/tune.mts --runs 10000                           # post-change table
```

## Stake model and entries (Dec 18, 2026)

- The visible unit is **SOL**, not points: `bankroll = 1,000` credits is still the internal counter, but `1,000 = the entry`. Stake in SOL = `entry × equity / 1,000`; PnL % = `equity / 1,000 − 1` (uncapped; the cap only trims the payout).
- Entries escalate with difficulty: Till 0.01 · Fuse 0.02 · Fog 0.03 · Leak 0.04 · Auditor 0.05 SOL (Forge: 0.01/0.02/0.05). Faucet 0.1 SOL per account + 24h refill when the wallet drops below 0.01 SOL.
- `sweep_house(amount)` (authority) moves the house's net losses to the faucet wallet; the program pins the destination (`FAUCET`) and requires keeping the program-wide worst-case reserve (0.351 SOL) + the buffer (`--keep 0.5` in the script).
- A clear requires `trades > 0` in the program: entering and extracting without trading returns the entry but does not trigger the first-clear bonus.
- Price freshness on chain is `MAX_PRICE_AGE_SECS = 3` (the oracle refreshes every 50–200 ms; at 250× a 10 s stale price was ±7% of the stake).
