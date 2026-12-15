# THE VAULT × Solana Blitz v11 — plan de implementación

**Evento:** Solana Blitz v11 · "Play the Market" (MagicBlock)
**Kickoff:** mar 15 dic 2026, 11:00 CET (10:00 UTC) — **pasado**
**Deadline:** mar 22 dic 2026, 11:00 CET — **6 días desde el 15 dic, 23:40 CET**
**Programa:** `the_vault` · `99rXRBwxDR3PLFzWT4AoEM2xsoXEAtL75dgPz7ebU1k1` — **desplegado en devnet** (15 dic 21:47 CET; upgrade con `commit_run` a las 23:11 CET)
**Workspace:** `~/work/the-vault` — git inicializado el 15 dic

> **Estado real al 15 dic, 23:40 CET (manda sobre las fechas de abajo):** motor, deploy, `init_vault`×5, house 0.5 SOL y E2E `start_run → delegate_run → open → close → extract → commit_run → settle` verificados en devnet (payout == fórmula ±0 lamparks; `lockdown` paga 0). `extract`/`lockdown` ya no commitean: el ER rechaza escritura de estado + CPI al magic program en la misma instrucción (`ExternalAccountDataModified`), así que se añadió `commit_run`. Web con UI móvil, PWA instalable, cuentas custodiales email+contraseña con faucet 0.1 SOL, API `/api/run/*` y cliente con session key (sin popups). Pendiente: prueba HTTP/DB post-deploy, simulador de tuning, bots, video y submit. Deploy: Dokploy (`docker-compose.yml`, `docs/DEPLOY.md`), secretos en `~/.config/solana/the-vault-env.txt` (0600).

**Objetivo en una frase:** un juego solo, de runs de 90 segundos, donde cada trade te cuesta reloj y tienes que extraer antes de que la bóveda se cierre; cinco bóvedas en un mapa, una por verbo, la última como boss.

---

## 0. Alcance cerrado

| # | Feature | Por qué queda | Estado |
|---|---|---|---|
| A | Motor de run (reloj, posición, PnL, extract, lockdown) | Es el juego | en curso |
| B | 5 bóvedas data-driven (`VaultConfig`) | Contenido sin código nuevo | params definidos |
| C | Mapa de campaña (5 nodos + 2 bloqueados) | Progresión y demo | pendiente |
| D | Modo solo vs. bots de práctica | El juez juega sin segunda wallet | pendiente |
| E | Payout de house + progreso on-chain | Propiedad real y perfil | en curso |
| F | Perfil: bóvedas limpias, mejor loot | Retención y leaderboard | pendiente |

**Fuera de alcance, sin discusión:** multiplayer, lobbies, PvP, torneos, marketplace, token propio, mainnet, app móvil, SDK, VRF en la v1, cuenta de creador, analytics.

**Regla de oro:** cada bóveda nueva es una fila de `VaultConfig`, no una instrucción nueva. Si pide código, se corta.

---

## 1. Estado de partida verificado

- Toolchain: `solana-cli 3.1.9`, `anchor-cli 1.0.2`, `rustc 1.89.0`, `node 24.21.0`, `pnpm 12.15.0`.
- `cargo test` en verde: **9 tests** (normalización de precio, PnL simétrico, equity floor, burn del reloj, clamp de pérdida).
- Motor de referencia ya probado en `~/work/the-pit/programs/the-pit` (mismo SDK, misma versión de Anchor, mismo patrón ER + precio + commit).
- Precio: feeds Pyth Lazer de devnet — SOL id 6, BTC id 1, ETH id 2. Solo publican **dentro del ER**; la lectura en base da cero/viejo.
- Programa NO desplegado todavía: faltan **0.575 SOL** para el rent del deploy (programa + buffer).
- **Cliente jugable en modo mock** (sin cadena): mapa, puerta, corrida con reloj/PnL/extract/lockdown y resultado. Motor local en `web/lib/game.ts` espeja la matemática del programa; el precio es un random walk sembrado en `web/lib/price.ts`. `pnpm build` y `tsc --noEmit` en verde.
- El modo mock es el banco de pruebas de UX: cuando se conecte la cadena, se cambia la fuente de precio y los handlers por instrucciones, sin tocar las pantallas.

---

## 2. Modelo de cuentas

| Cuenta | Seeds | Capa | Dueño | Notas |
|---|---|---|---|---|
| `VaultConfig` | `["vault", id]` | base | programa | params de la bóveda, inmutables |
| `Run` | `["run", player, nonce_le]` | base → ER | Delegation Program (base) / programa (ER) | una corrida, efímera |
| `PlayerProgress` | `["progress", player]` | base | programa | bitmask de bóvedas limpias + mejor equity |
| `House` | `["house"]` | base | system | entradas y pagos |

**Invariante de debug:** `Run` bien delegada se ve owned por el Delegation Program en base, owned por el programa en el `fqdn` del router, y clonada con `delegated=true`.

---

## 3. Instrucciones

| Ix | Capa | Firma | Qué hace |
|---|---|---|---|
| `init_vault(id, params)` | base | authority | crea una bóveda |
| `start_run(vault_id, nonce)` | base | player | paga entrada, fondea sesión, crea `Run` |
| `delegate_run(nonce)` | base | player | delega `Run` al ER |
| `open_position(nonce, side, leverage)` | ER | session | abre long/short y quema reloj |
| `close_position(nonce)` | ER | session | realiza PnL y quema reloj (más si `HOLD_DRAIN`) |
| `extract(nonce)` | ER | player + session | cierra posición, marca `Extracted`, commit+undelegate |
| `lockdown(nonce)` | ER | session | reloj en 0 o equity 0: `Locked`, commit+undelegate |
| `settle(nonce)` | base | player | paga desde house, escribe progreso, cierra `Run` |

**Enrutamiento:** `delegate` → base; operaciones sobre `Run` → ER; `commit`/`undelegate` → ER; `settle` → base. El endpoint del ER **no se adivina**: es el `fqdn` de `getDelegationStatus`.

---

## 4. Economía del reloj

- `deadline = now + duration` al crear la run.
- Cada `open_position` y cada `close_position` restan `trade_cost_secs`.
- Si `HOLD_DRAIN`, al cerrar se restan además `segundos_en_posición × hold_drain_secs`.
- Con `now >= deadline`: no se puede abrir, cerrar ni extraer. Solo `lockdown` (loot = 0).
- La UI muestra el reloj como una barra; cada orden le arranca un segmento visible.
- La codicia es el reloj: no hay timer pasivo que puedas ignorar, cada decisión lo acerca.

**Payout:** `entry_fee × equity / bankroll`, con tope `payout_cap_bps`. Si `Locked`, 0. `cleared` si `equity × 10000 >= bankroll × clear_bps`.

---

## 5. Las cinco bóvedas

| id | Nombre | Activo | Duración | Costo/orden | Lev. máx | Modificador | Entrada | Tope | Clear |
|---|---|---|---|---|---|---|---|---|---|
| 0 | **The Till** | SOL | 60 s | 5 s | 1× | — | 0.01 SOL | 1.10× | 1.00× |
| 1 | **The Fuse** | SOL | 45 s | 10 s | 3× | — | 0.01 SOL | 1.50× | 1.05× |
| 2 | **The Fog** | BTC | 75 s | 6 s | 5× | `HIDDEN_LOOT` | 0.01 SOL | 2.00× | 1.05× |
| 3 | **The Leak** | ETH | 60 s | 5 s | 5× | `HOLD_DRAIN` | 0.02 SOL | 2.00× | 1.05× |
| 4 | **The Auditor** | SOL | 45 s | 8 s | 10× | `HIDDEN_LOOT + HOLD_DRAIN` | 0.02 SOL | 3.00× | 1.10× |

Cada una enseña un verbo: operar gasta reloj → pocas decisiones → estimar sin ver → salir → todo junto.
Mundo 2 (solo arte, bloqueado): **The Dark Pool**, **The Bell**.

---

## 6. UI (contrato, no sugerencia)

Cuatro pantallas, una acción primaria cada una:

1. **MAP** — camino con 5 nodos + 2 candados, avatar, calaveras de dificultad, mejor loot. Tocar un nodo. Cero párrafos.
2. **DOOR** — nombre, **una** regla en 3–5 palabras, entrada, un botón `ENTER`.
3. **RUN** — gráfica de precio, barra de reloj, loot, `LONG` / `SHORT`, selector de 3 niveles de leverage, `EXTRACT`. Nada más. Sin tabs, sin modales, sin settings.
4. **RESULT** — loot, multiplicador, `RETRY` / `MAP`. Una frase como máximo.

Reglas duras de copy: ningún label de más de 4 palabras; ninguna explicación de más de una línea; la regla de la bóveda se muestra como chip, no como texto. Si una pantalla necesita leerse dos veces, está mal.

Dirección de arte: abismo/vault, negro azulado, un acento ácido, rojo solo para alarma. Números en mono, grandes. El reloj y el loot son los protagonistas.

Detalle completo en `docs/UI.md`.

---

## 7. Orden de implementación y calendario

| Fecha | Bloque | Entregable |
|---|---|---|
| 9–10 dic | Motor: estado, reloj, PnL, extract/lockdown | `cargo test` verde |
| 11 dic | Deploy devnet + `init_vault` x5 + house funding | programa vivo |
| 12 dic | Cliente: conexión, `start_run`, delegate, trade, extract, settle | flujo completo en consola |
| 13 dic | UI RUN + DOOR | una bóveda jugable en browser |
| 14 dic | MAP + RESULT + arte + sonido | campaña completa local |
| **15 dic** | Kickoff, registro, `git init`, primer commit | repo del evento |
| 16–18 dic | Fog, Leak, Auditor + tuning con simulador | 5 bóvedas |
| 19–20 dic | Bots de práctica, perfil, leaderboard simple, pulido | producto |
| 21 dic | Congelar features, grabar video, README | paquete |
| 22 dic 11:00 | Submit en BUILD | enviado |

**Hoy–14 dic es prototipo local, sin git.** El 15 se crea el repo del evento y se porta el motor ya probado; la autoría previa se declara en el README.

---

## 8. Lista de corte (en orden)

1. Mundo 2 teasers (quedan como arte estático).
2. Leaderboard global → solo récord local.
3. Bots con personalidad → un bot simple.
4. Sonido → mute.
5. Boss con margin call → boss solo con Fog + Leak.
6. The Leak → 4 bóvedas.

**Nunca se corta:** reloj, extract, lockdown, payout, mapa, las 3 primeras bóvedas.

---

## 9. Criterios de aceptación (binarios)

- [x] `cargo test` en verde.
- [x] `anchor build` produce `.so` + IDL sin errores.
- [x] Programa desplegado en devnet; `getAccountInfo` devuelve `executable=true`.
- [x] Localnet/devnet: `start_run → delegate → open → close → extract → settle` produce un payout igual a la fórmula (±1 lamport). (script `web/scripts/e2e-devnet.mts`, ±0)
- [x] `lockdown` con reloj en 0 paga 0 y cierra la run. (`e2e-devnet.mts --lockdown` + `rescue-run.mts`)
- [ ] Una run completa en browser en < 90 s, con una sola wallet y sin popup por trade. (cliente cableado; falta la prueba HTTP/DB tras el deploy)
- [x] La pantalla RUN no tiene más de 8 palabras de copy fuera de números.
- [x] El mapa muestra 5 nodos jugables + 2 bloqueados.
- [ ] Video de 40–60 s con una run ganada y una perdida.

---

## 10. Riesgos

| Riesgo | Señal | Mitigación |
|---|---|---|
| El feed no publica en el ER | `StalePrice` / precio 0 | probar `read_price` contra `devnet-tee` antes de la UI |
| El commit no vuelve a base | `settle` falla por owner | esperar `getDelegationStatus` con timeout y reintento |
| La economía del reloj no se siente | runs de 10 s o infinitas | simulador de 10k runs por bóveda antes de la UI |
| El boss es imposible | < 5% de clears | bajar `trade_cost` o subir `duration` solo en el boss |
| House sin lamports | `HouseUnderfunded` | fondear 10 SOL devnet y alertar en la UI |

---

## 11. Atribución honesta (para el README)

```md
## Built at Solana Blitz v11

El motor (reloj, PnL, extract/lockdown, delegación ER) se prototipó localmente
antes del evento para validar el stack. El repo del evento se creó el 15 dic y
el código se portó desde ese prototipo. Lo construido durante la semana:
mapa, cinco bóvedas, UI, bots, payout y video.
```
