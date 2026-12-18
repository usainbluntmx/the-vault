# TUNING — cómo se calibraron (y qué muestran) las bóvedas

Herramientas (Node 24, sin dependencias nuevas):

```bash
node scripts/sample-vol.mts 150      # mide volatilidad real de los feeds devnet
node scripts/tune.mts                # 10k runs por bóveda, 3 políticas
node scripts/scan.mts                # barrido de leverage / umbral de clear
```

- `lib/sim.ts` juega contra el **motor real** (`lib/game.ts`: reloj, PnL, drain, extract, lockdown) sobre un paseo de precios sembrado (GBM, sin drift). Lado aleatorio 50/50, leverage de los chips de la bóveda, hold 6–18 s (`active`), un solo trade (`oneshot`), o banco al tocar el umbral (`target`).
- Volatilidad medida el 17 dic 2026 (150 s, 1 muestra/s, freshest de los 4 rollups + base): σ/s **SOL 0.0087 %**, **BTC 0.0059 %**, **ETH 0.0058 %** (≈49 %, 33 %, 33 % anualizado). En una run de 90 s eso es **σ ≈ 0.08 %**.

## Antes del retune — params originales (10k runs/bóveda)

| Bóveda | Lev. máx | Clear | Tasa de clear | Liquidación | Mediana loot | p95 loot |
|---|---|---|---|---|---|---|
| The Till | 2× | 1.00× | 49.8 % (moneda al aire) | 0 % | 1.000× | 1.001× |
| The Fuse | 5× | 1.05× | **0.0 %** | 0 % | 1.000× | 1.002× |
| The Fog | 8× | 1.05× | **0.0 %** | 0 % | 1.000× | 1.004× |
| The Leak | 8× | 1.05× | **0.0 %** | 0 % | 1.000× | 1.003× |
| The Auditor | 20× | 1.10× | **0.0 %** | 0 % | 1.000× | 1.008× |
| The Forge | 20× | 1.00× | 50.2 % | 0 % | 1.000× | 1.009× |

EV por entrada = **1.000×** en todas (la casa no tiene edge) y el umbral de quiebra (precio en contra 1/lev) es inalcanzable: a 20× hace falta un movimiento de 5 % y σ en la run es 0.08 %.

**Lectura:** con los topes de leverage actuales, los topes de payout (1.10×–3.00×), el clear de Fuse/Fog/Leak/Auditor, el **first-clear bonus** y el **desbloqueo de The Forge** (requiere limpiar The Auditor) son inalcanzables. La única decisión real hoy es cara o cruz sobre ±0.1 %.

## Dónde sí hay tensión (barrido, política `active`)

Tasa de clear / liquidación por leverage máximo (umbral actual):

| Bóveda | 50× | 100× | 200× | 300× | 500× |
|---|---|---|---|---|---|
| The Fuse (1.05×) | 1.3 % | 11.8 % | 26.8 % | 33.1 % | 38.4 % |
| The Fog (1.05×) | 0.8 % | 11.9 % | 27.3 % | 33.3 % | 38.5 % |
| The Leak (1.05×) | 0.1 % | 6.5 % | 22.6 % | 30.2 % | 36.9 % |
| The Auditor (1.10×) | 0.0 % | 1.6 % | 12.1 % | 21.6 % | 30.1 % |

Las liquidaciones totales siguen siendo raras incluso a 1000× (0.2–0.4 %): hacen falta movimientos de 1/lev y la ventana es de 1–2 minutos. Lo que sí crece con el leverage es la **severidad** de cada movimiento: a 200× un 0.1 % de precio mueve ±20 % del loot.

## Retune aplicado (17–18 dic 2026)

Programa actualizado en devnet (`MAX_LEVERAGE` 20 → 250, upgrade `5iXkNwLn…`). Ahora **cada bóveda de campaña tiene un solo apalancamiento fijo**, creciente con la dificultad; el jugador ya no elige chips en RUN. Solo **The Forge** (custom) deja elegir leverage (50/100/200×) en la puerta, y el elegido queda fijo para toda la ronda (`start_run_custom` lo guarda en `run.max_leverage`).

| Bóveda | Leverage fijo | Clear | Clear (`target`) | Clear (`active`) | p95 loot | EV |
|---|---|---|---|---|---|---|
| The Till | 25× | 1.00× | 72.5 % | 49.7 % | 1.024× | 1.000× |
| The Fuse | 100× | 1.05× | 13.2 % | 11.2 % | 1.071× | 1.000× |
| The Fog | 150× | 1.05× | 28.7 % | 20.7 % | 1.104× | 1.001× |
| The Leak | 200× | 1.05× | 29.5 % | 22.6 % | 1.111× | 1.001× |
| The Auditor | 250× | 1.10× | ~21 % | 17.0 % | 1.185× | 1.000× |
| The Forge | 50/100/200× (elige) | 1.00× | ~50–70 % | — | — | 1.000× |

Lecturas:

- **Escala de riesgo**: 25× (tutorial) → 100× → 150× → 200× → 250× (boss). El leverage ya no es una decisión que el jugador pueda dejar "en bajo" y quedarse sin clears: cada bóveda trae el suyo.
- **El boss es boss**: The Auditor 17 % (`active`) / ~21 % (`target`) a 250×. Fuse es el más exigente después del tutorial (11–13 %) por su umbral 1.05× con 100×.
- **Los caps y el first-clear bonus se tocan**: p95 del loot 1.07×–1.19×.
- **EV sigue en 1.000×** (la casa no cobra rake; su edge es que el jugador paga el reloj y la avaricia).
- Verificado en devnet: `update_vault` ×5 (readback `lev=25/100/150/200/250`, Forge `200`), tests Rust 9 + 29, 20 tests JS, `tsc` y build en verde, `e2e-devnet.mts` a 25× OK.

### Cómo se verificó

```bash
cargo test --manifest-path programs/the-vault/Cargo.toml   # 9 + 29 tests
cd web && npm test && npx tsc --noEmit                      # 20 tests, paridad
node web/scripts/retune-vaults.mts                          # update_vault + readback
node scripts/tune.mts --runs 10000                           # tabla post-cambio
```

## Modelo de stake y entradas (18 dic 2026)

- La unidad visible es **SOL**, no puntos: `bankroll = 1,000` créditos sigue siendo el contador interno, pero `1,000 = la entrada`. Stake en SOL = `entry × equity / 1,000`; el PnL % = `equity / 1,000 − 1` (sin tope; el tope solo recorta el payout).
- Entradas escalonadas con la dificultad: Till 0.01 · Fuse 0.02 · Fog 0.03 · Leak 0.04 · Auditor 0.05 SOL (Forge: 0.01/0.02/0.05). Faucet 0.1 SOL por cuenta + refill cada 24 h si el wallet queda < 0.01 SOL.
- `sweep_house(amount)` (autoridad) mueve las pérdidas netas del `house` al wallet del faucet; deja `house_reserve` de la bóveda de referencia + buffer (`--keep 0.5`).
- Clear ya exige `trades > 0` en el programa: entrar y extraer sin operar devuelve la entrada pero no dispara el bonus de primer clear.
