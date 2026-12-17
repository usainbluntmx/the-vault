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

## Retune aplicado (17 dic 2026)

Programa actualizado en devnet (`MAX_LEVERAGE` 20 → 250, upgrade `5iXkNwLn…`) y `update_vault` en las 6 bóvedas (readback verificado). Tabla cliente, chips, briefs, `parity.test.ts` y docs actualizados. El chip por defecto en RUN ahora es el máximo de la bóveda: con vol real, los chips bajos no mueven el loot lo suficiente y un jugador que no toca el selector se quedaría en 0 % de clears.

| Bóveda | Lev. máx | Clear | Clear (chip máximo, `target`) | Clear (chip aleatorio, `active`) | p95 loot | EV |
|---|---|---|---|---|---|---|
| The Till | 50× (chips 10/25/50) | 1.00× | 72.4 % | 49.6 % | 1.033× | 1.000× |
| The Fuse | 200× (chips 50/100/200) | 1.05× | 33.0 % | 12.9 % | 1.092× | 1.000× |
| The Fog | 200× (chips 50/100/200) | 1.05× | 37.3 % | 12.7 % | 1.087× | 1.000× |
| The Leak | 200× (chips 50/100/200) | 1.05× | 29.5 % | 9.5 % | 1.072× | 1.000× |
| The Auditor | 200× (chips 50/100/200) | 1.10× | 14.2 % | 4.6 % | 1.096× | 1.000× |
| The Forge | 200× (chips 50/100/200) | 1.00× | ~50–70 % | ~50 % | — | 1.000× |

Lecturas:

- **El boss ya es un boss**: 12–14 % de clears a 200× fijo (4.6 % si se elige leverage al azar). Fuse/Fog/Leak ~23–27 % a chip máximo. Till ~50–72 % (es cara o cruz más banco del clear, tutorial).
- **Los caps y el first-clear bonus ya se tocan**: p95 del loot entre 1.07× y 1.15×, con 200× un movimiento de 0.1 % de precio mueve ±20 % del loot. Las liquidaciones totales siguen raras (hace falta 1/lev = 0.5 % de precio en 1–2 min); la tensión viene de la severidad de cada movimiento y del reloj (`greedy` = 100 % locked).
- **EV sigue en 1.000×** (la casa no cobra rake; su edge es que el jugador paga el reloj y la avaricia).
- Verificado end-to-end en devnet con el nuevo binario: `e2e-devnet.mts` abrió The Till a 50×, cerró en 57.2450, equity 1034.22, payout 0.010342 SOL == fórmula (±0) y `cleared=true`.

### Cómo se verificó

```bash
cargo test --manifest-path programs/the-vault/Cargo.toml   # 9 + 29 tests
cd web && npm test && npx tsc --noEmit                      # 18 tests, paridad
node scripts/e2e-devnet.mts                                  # run real a 50×, payout ±0
node scripts/tune.mts --runs 10000                           # tabla post-cambio
```
