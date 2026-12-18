# THE VAULT — plan de implementación

**Programa:** `the_vault` · `99rXRBwxDR3PLFzWT4AoEM2xsoXEAtL75dgPz7ebU1k1` — **desplegado en devnet** (15 dic 21:47 CET; upgrade con `commit_run` a las 23:11 CET)
**Web:** https://the-vault.zerotwolabs.xyz (Dokploy, `docker-compose.yml`, `docs/DEPLOY.md`)
**Workspace:** `~/work/the-vault` — git inicializado el 15 dic
**Última actualización de este plan:** 17 dic 2026

**Objetivo en una frase:** un juego solo, de runs de 90 segundos, donde cada trade te cuesta reloj y tienes que extraer antes de que la bóveda se cierre; cinco bóvedas en un mapa, una por verbo, la última como boss.

---

## 0. Estado actual (17 dic 2026)

Verificado en devnet y en producción:

- **Motor y contrato:** reloj, posición LONG/SHORT con apalancamiento, PnL, equity floor, `extract`/`lockdown`, delegación ER, `commit_run`, `settle` con payout == fórmula (±0 lamparks) y `lockdown` pagando 0. `cargo test` verde (9 tests).
- **Instrucciones:** `init_vault`, `update_vault`, `start_run`, `start_run_custom` (The Forge), `delegate_run`, `open_position`, `close_position`, `extract`, `commit_run`, `lockdown`, `settle`.
- **Bóvedas:** 5 de campaña + **The Forge** (custom: eliges leverage, entrada y reloj; se desbloquea limpiando The Auditor) + **The Bell** (teaser bloqueado de temporada 2).
- **Web:** landing, MAP (5 nodos + Forge + candado; entrada en SOL por bóveda), DOOR, RUN (gráfica, reloj, **STAKE en SOL + PnL %**, LONG/SHORT, leverage fijo, EXTRACT), RESULT (PnL %, payout, ledger ENTRY/PAYOUT/NET, proof on-chain), **Perfil**, **Ranks** (leaderboard global por net SOL), **How to play**, **dock** flotante estilo iOS, **Daily Vault** con tablero del día, tarjeta de resultado compartible (PNG: PnL % de toda la ronda + leverage + VAULT CLEARED/EXTRACTED/BANKED; sin montos en SOL, sin precios ni badge de depósito), SFX sintetizados + haptics con mute, PWA instalable (iOS/Android), UI móvil verificada 320→844 px.
- **Cuentas:** custodiales con email+contraseña, faucet de 0.1 SOL por cuenta + refill cada 24 h si el wallet queda por debajo de la entrada mínima (0.01 SOL), sesión persistente, wallet chip; cuentas legacy descifrables (fallback sha256).
- **Backend:** API `/api/run/{start,extract,settle}`, `/api/leaderboard`, `/api/health` (marca `ok:false` si la house baja de 0.4 SOL, debajo de la reserva de peor caso 0.351 SOL + buffer), `/api/auth/*`, `/api/faucet`, `/api/time`; Postgres con `vault_results`; sweep de runs abandonadas; hardening de extracción (`extract-guard`) y de faucet (límite por IP + tope horas).
- **Cuentas y producto:** registro/login custodial, código de recuperación de un solo uso, cambio de correo desde PROFILE, PRACTICE gratis contra un bot off-chain desde cada puerta, analytics propio (`vault_events`, `POST /api/events`, `GET /api/analytics`, `npm run stats`).
- **Pruebas:** 20 tests JS (`npm test`, paridad motor local ↔ Rust), `tsc --noEmit` y `pnpm build` en verde, `e2e-devnet.mts` (payout ±0, lockdown 0), `rescue-run.mts`.

Pendiente / no hecho (detalle en §12):

- Simulador de tuning (probabilidad de clear por bóveda medida, no estimada).
- Bots de práctica (modo solo puro).
- Recuperación de contraseña / cambio de correo.
- Wallet connect (Phantom/Solflare) y cualquier camino no custodial.
- Video demo de 40–60 s.
- Monitoreo externo (uptime/errores/analytics).

---

## 1. Alcance cerrado

| # | Feature | Por qué queda | Estado |
|---|---|---|---|
| A | Motor de run (reloj, posición, PnL, extract, lockdown) | Es el juego | **hecho** |
| B | 5 bóvedas data-driven (`VaultConfig`) + Forge custom | Contenido sin código nuevo | **hecho** |
| C | Mapa de campaña (5 nodos + Forge + teaser) | Progresión y demo | **hecho** |
| D | Modo solo vs. bots de práctica | El jugador puede probar sin segunda wallet | **hecho** (PRACTICE vs bot, off-chain) |
| E | Payout de house + progreso on-chain | Propiedad real y perfil | **hecho** |
| F | Perfil: bóvedas limpias, mejor loot, leaderboard, cambiar email, código de recuperación | Retención | **hecho** |

**Fuera de alcance, sin discusión:** multiplayer, lobbies, PvP, torneos, marketplace, token propio, mainnet, app móvil nativa, SDK, VRF en la v1, cuenta de creador, analytics.

**Regla de oro:** cada bóveda nueva es una fila de `VaultConfig`, no una instrucción nueva. Si pide código, se corta.

---

## 2. Modelo de cuentas

| Cuenta | Seeds | Capa | Dueño | Notas |
|---|---|---|---|---|
| `VaultConfig` | `["vault", id]` | base | programa | params de la bóveda |
| `Run` | `["run", player, nonce_le]` | base → ER | Delegation Program (base) / programa (ER) | una corrida, efímera |
| `PlayerProgress` | `["progress", player]` | base | programa | bitmask de bóvedas limpias + mejor equity |
| `House` | `["house"]` | base | system | entradas y pagos |

**Invariante de debug:** `Run` bien delegada se ve owned por el Delegation Program en base, owned por el programa en el `fqdn` del router, y clonada con `delegated=true`.

Off-chain (Postgres): `users` (wallet custodial cifrada, password hash), `sessions`, `vault_results` (equity, paid, entry_fee, cleared) para perfil, leaderboard y tablero diario. El **Daily Vault** es solo presentación/ranking: rota un vault de campaña por día UTC; no cambia reglas on-chain.

---

## 3. Instrucciones

| Ix | Capa | Firma | Qué hace |
|---|---|---|---|
| `init_vault(id, params)` | base | authority | crea una bóveda |
| `update_vault(params)` | base | authority | ajusta params de una bóveda |
| `start_run(vault_id, nonce)` | base | player | paga entrada, fondea sesión, crea `Run` |
| `start_run_custom(lev, dur, entry, nonce)` | base | player | igual, para The Forge (rangos acotados) |
| `delegate_run(nonce)` | base | player | delega `Run` al ER |
| `open_position(nonce, side, leverage)` | ER | session | abre long/short y quema reloj |
| `close_position(nonce)` | ER | session | realiza PnL y quema reloj (más si `HOLD_DRAIN`) |
| `extract(nonce)` | ER | player + session | cierra posición, marca `Extracted` |
| `commit_run(nonce)` | ER | player | commit + undelegate (el ER rechaza estado+CPI en la misma ix) |
| `lockdown(nonce)` | ER | session | reloj en 0 o equity 0: `Locked`, commit+undelegate |
| `settle(nonce)` | base | player (permissionless) | paga desde house, escribe progreso, cierra `Run` |

**Enrutamiento:** `delegate` → base; operaciones sobre `Run` → ER; `commit`/`undelegate` → ER; `settle` → base. El endpoint del ER **no se adivina**: es el `fqdn` de `getDelegationStatus`.

**Primer clear:** `CLEAR_BONUS_MULT = 2` — el primer clear de cada bóveda paga entrada × 2 (además del payout), en lamports.

---

## 4. Economía del reloj

- `deadline = now + duration` al crear la run.
- Cada `open_position` y cada `close_position` restan `trade_cost_secs`.
- Si `HOLD_DRAIN`, al cerrar se restan además `segundos_en_posición × hold_drain_secs`.
- Con `now >= deadline`: no se puede abrir, cerrar ni extraer. Solo `lockdown` (loot = 0).
- La UI muestra el reloj como una barra; cada orden le arranca un segmento visible.
- La codicia es el reloj: no hay timer pasivo que puedas ignorar, cada decisión lo acerca.

**Payout:** el modelo es *la entrada es el stake*: `equity` se mide en créditos con `bankroll = 1,000` = la entrada, así que el stake en SOL es `entry_fee × equity / bankroll` (equity 1,000 = entrada exacta). Payout = `entry_fee × equity / bankroll`, con tope `payout_cap_bps`; si `Locked`, 0. `cleared` si `run.trades > 0` y `equity × 10000 >= bankroll × clear_bps`.

**Faucet = banco, house = caja:** las entradas entran al `house`, los premios salen de ahí, y la autoridad barre las pérdidas netas al wallet del faucet con `sweep_house(amount)` (`scripts/sweep_house.mts --keep 0.5`). El programa fija el destino (`FAUCET` en `constants.rs`) y exige dejar la reserva de peor caso program-wide (0.05 SOL × 5× + 2× bonus + rent = 0.351 SOL) + el buffer.

---

## 5. Las bóvedas

| id | Nombre | Activo | Duración | Costo/orden | Lev. máx | Modificador | Entrada | Tope | Clear |
|---|---|---|---|---|---|---|---|---|---|
| 0 | **The Till** | SOL | 90 s | 5 s | 25× | — | 0.01 SOL | 1.10× | 1.00× |
| 1 | **The Fuse** | SOL | 70 s | 10 s | 100× | — | 0.02 SOL | 1.50× | 1.05× |
| 2 | **The Fog** | BTC | 100 s | 6 s | 150× | `HIDDEN_LOOT` | 0.03 SOL | 2.00× | 1.05× |
| 3 | **The Leak** | ETH | 90 s | 5 s | 200× | `HOLD_DRAIN` | 0.04 SOL | 2.00× | 1.05× |
| 4 | **The Auditor** | SOL | 80 s | 8 s | 250× | `HIDDEN_LOOT + HOLD_DRAIN` | 0.05 SOL | 3.00× | 1.10× |
| 5 | **The Forge** | SOL | 30–180 s (eliges) | 5 s | 50/100/200× (elige, fijo por ronda) | `CUSTOM` (entrada 0.01/0.02/0.05) | eliges | 2.00× | 1.00× |
| 6 | **The Bell** | — | — | — | — | teaser | — | — | — |

Cada una enseña un verbo: operar gasta reloj → pocas decisiones → estimar sin ver → salir → todo junto → tú decides.
Segunda temporada (solo arte, bloqueado): **The Bell**.

---

## 6. UI (contrato, no sugerencia)

Cuatro pantallas de juego, una acción primaria cada una:

1. **MAP** — camino con 5 nodos + Forge + candado, avatar, calaveras de dificultad, **monto de entrada en SOL**; Daily Vault y acceso a Ranks. Tocar un nodo. Cero párrafos.
2. **DOOR** — nombre, **una** regla en 3–5 palabras, entrada, un botón `ENTER`.
3. **RUN** — gráfica de precio, barra de reloj, `STAKE` en SOL con PnL %, `LONG` / `SHORT`, leverage fijo de la bóveda, `EXTRACT` con payout. Nada más. El leverage no se elige en la ronda (solo en The Forge, en la puerta).
4. **RESULT** — PnL % grande (sin tope, con leverage dentro), payout, ledger ENTRY/PAYOUT/NET, leverage usado, proof on-chain, `RETRY` / `MAP` / compartir tarjeta.

Además: landing, auth, Perfil, Ranks, How to play, dock flotante.

Reglas duras de copy: ningún label de más de 4 palabras; ninguna explicación de más de una línea; la regla de la bóveda se muestra como chip, no como texto.

Dirección de arte: abismo/vault, negro azulado, un acento ácido, rojo solo para alarma. Números en mono, grandes. El reloj y el loot son los protagonistas.

Detalle completo en `docs/UI.md`.

---

## 7. Hitos

| Fecha | Hito |
|---|---|
| 9–14 dic | Prototipo local del motor (estado, reloj, PnL, delegación ER) |
| 15 dic | Repo, deploy en devnet, `init_vault` ×7, house, E2E ±0, `commit_run` |
| 15–17 dic | Web completa (mapa, 5 bóvedas, Forge, perfil, ranks, daily, PWA, SFX, tarjeta), cuentas custodiales + faucet, deploy Dokploy, hardening de extracción/faucet, revisión de seguridad |

**Próximo hito:** devnet cerrada y demo (ver §9 y §12).

---

## 8. Lista de corte (en orden)

1. Mundo 2 teasers (quedan como arte estático).
2. Leaderboard global → solo récord local.
3. Bots con personalidad → un bot simple.
4. Sonido → mute.
5. Boss con margin call → boss solo con Fog + Leak.
6. The Forge → 5 bóvedas.

**Nunca se corta:** reloj, extract, lockdown, payout, mapa, las 3 primeras bóvedas.

---

## 9. Criterios de aceptación (binarios)

- [x] `cargo test` en verde.
- [x] `anchor build` produce `.so` + IDL sin errores.
- [x] Programa desplegado en devnet; `getAccountInfo` devuelve `executable=true`.
- [x] Localnet/devnet: `start_run → delegate → open → close → extract → commit_run → settle` produce un payout igual a la fórmula (±1 lamport). (`web/scripts/e2e-devnet.mts`, ±0)
- [x] `lockdown` con reloj en 0 paga 0 y cierra la run. (`e2e-devnet.mts --lockdown` + `rescue-run.mts`)
- [x] Una run completa en browser en < 90 s, con una sola wallet y sin popup por trade (validado en producción: alta, faucet, run, extract, settle, perfil/ranks).
- [x] La pantalla RUN no tiene más de 8 palabras de copy fuera de números.
- [x] El mapa muestra 5 nodos jugables + Forge + 1 bloqueado.
- [x] `pnpm build`, `tsc --noEmit` y `npm test` en verde (18 tests).
- [x] Probabilidad de clear por bóveda medida con simulador y retune aplicado (ver `docs/TUNING.md`: boss 12–14 %, Fuse/Fog/Leak 23–33 %, Till 50–72 % a chip máximo).
- [ ] Video de 40–60 s con una run ganada y una perdida.

---

## 10. Riesgos

| Riesgo | Señal | Mitigación |
|---|---|---|
| El feed no publica en el ER | `StalePrice` / precio 0 | probar `read_price` contra `devnet-tee` antes de la UI |
| El commit no vuelve a base | `settle` falla por owner | esperar `getDelegationStatus` con timeout y reintento |
| La economía del reloj no se siente | runs de 10 s o infinitas / clears triviales | **simulador de 10k runs por bóveda** (pendiente, §12 P0) |
| El boss es imposible | < 5% de clears | bajar `trade_cost` o subir `duration` solo en el boss |
| House sin lamports | `HouseUnderfunded` | mantener ≥ 2 SOL en devnet; `/api/health` marca `ok:false` < 1 SOL y la UI avisa |
| Cuenta perdida por contraseña | usuario sin recuperación | pendiente §12 P1 (hoy: soporte manual vía DB) |

---

## 11. Procedencia

El motor (reloj, PnL, extract/lockdown, delegación ER) se prototipó localmente
antes de abrir el repo para validar el stack; el código se portó desde ese
prototipo. Desde el primer commit: deploy en devnet, `commit_run`, E2E
verificado, mapa, cinco bóvedas, UI móvil, PWA, cuentas custodiales con faucet
y el pipeline de deploy en Dokploy.

---

## 12. Pendientes (backlog priorizado)

### P0 — para cerrar devnet / demo
1. ~~**Simulador de tuning**~~ — hecho (`lib/sim.ts`, `scripts/tune.mts`, `docs/TUNING.md`); retune aplicado: leverage fijo 25× Till / 100× Fuse / 150× Fog / 200× Leak / 250× Auditor, Forge elige 50/100/200×, `MAX_LEVERAGE` 250.
2. ~~**Verificación de la house**~~ — hecha: 4.09 SOL en devnet y el peor caso reservado por `start_run` (cap 3× + bonus 2× de 0.02 SOL = 0.10 SOL) sobra; `e2e-devnet.mts` pagó sin `HouseUnderfunded`.
3. **Prueba en device real (iOS + Android):** PWA instalada, share card nativa, safe areas, teclado en auth.
4. **Video demo 40–60 s** (una run ganada y una perdida).

### P1 — producto (post-demo, devnet)
5. ~~**Recuperación de contraseña**~~ — hecho: código de recuperación de un solo uso (12 chars, hash sha256, rotado al usarse, revoca sesiones); pantalla en signup, `POST /api/auth/recover` con "FORGOT PASSWORD?" y rotación desde PROFILE.
6. ~~**Cambio de correo**~~ — hecho: `POST /api/auth/email` (sesión + contraseña actual), formulario en PROFILE.
7. ~~**Bots de práctica**~~ — hecho: PRACTICE gratis y off-chain desde la puerta de cada bóveda; corre el motor real contra un bot (`lib/bot.ts`, leverage máximo, 2–4 trades) y compara loot (YOU vs BOT). Ítem D del alcance.
8. ~~**Analytics mínimo**~~ — hecho: tabla `vault_events` (allow-list de 11 eventos), `POST /api/events`, `GET /api/analytics` (token derivado de `VAULT_MASTER_KEY`) y `npm run stats` con embudo signup → primer run → extract → clear, eventos 24 h y 14 días.
9. **Wallet connect no custodial** (Phantom/Solflare) para quien ya tiene wallet; mantiene custodial como opción rápida.
10. **Error tracking externo** (hoy solo `/api/health` y contadores propios).

### P2 — antes de mainnet (fuera de alcance hoy)
11. Auditoría del programa, autoridad de upgrade en multisig, revisión legal de dinero real, liquidez/economía de la house con SOL real, verificación de correo/captcha en faucet (si existiera), backups gestionados de Postgres y monitoreo/uptime externo.

## Hardening post-revisión (18 dic 2026)

Revisión backend/on-chain sobre `0ceb784`; corregido y desplegado en `d9ca0d6` + `fc76a56`:

- **N1** `rescueRun` ya no da por cerrada una run con estado incierto: si el router no responde, sigue delegada, falta `fqdn`, el ER no responde o la cuenta sigue en el Delegation Program, devuelve `active` y se reintenta en el siguiente sweep. Solo devuelve `gone` cuando el router confirma que no está delegada y la cuenta ya no existe.
- **N2** `startRun` acepta `onPrepared` / `onSent`: la run se registra en `vault_runs` **antes** de enviar la tx y la entrada se anota como gastada en cuanto la tx confirma, aunque la delegación dé `delegation_timeout`. El sweep la encuentra.
- **N3** `/api/run/settle` devuelve el resultado guardado (`vault_results.nonce`) si la run ya la liquidó el sweep, con `status`, `equity`, `paid`, `entryFee`, `cleared`, `best` y `runs`.
- **← en RUN**: ya no borra el nonce local; la run queda registrada y el sweep (o un reload) puede liquidarla. Al salir, el diálogo sigue avisando que el stake queda con el house.
- **N4** `sweep_house` sin cuenta `vault`: la autoridad se valida contra `ADMIN`, el destino está fijo en `FAUCET` (`constants.rs`) y la reserva mínima es la de peor caso program-wide (`CUSTOM_MAX_ENTRY` × `MAX_PAYOUT_CAP_BPS` + bonus + rent = 0.351 SOL). Script `scripts/sweep_house.mts` actualizado.
- **N6** El presupuesto horario del faucet solo cuenta envíos reales (`faucetBudgetAvailable/Take/Refund`): se reserva tras `claimFaucet` y se devuelve si la transferencia falla.
- **Extra** `settleRun` decodifica el evento `Settled` (el coder de Anchor devuelve `settled` en minúsculas; antes siempre caía al fallback por delta de saldo) y el fallback calcula `cleared` de esta run desde la cuenta `Run` en vez del bit histórico de `PlayerProgress`. `addRunStats` ya no cuenta `runs` dos veces por run (una al iniciar y otra al liquidar).

Queda abierto / aceptado a propósito:

- **N5** La recarga del faucet cada 24 h se puede usar moviendo el SOL a otra wallet (limitación del modelo; el presupuesto global y el cooldown lo acotan).
- **N7** `/api/events` sigue aceptando eventos sin sesión (rate limit 120/min por IP); `/api/analytics` acepta token por query.
- **N8** El código de recuperación se guarda con SHA-256 sin salt (~59 bits).
- **N10** La reserva de la house cubre una run en el peor caso, no varias simultáneas (el sweep deja 0.4 SOL, ~1 run de Auditor + margen).
- Progresión de campaña: Till–Auditor son bóvedas paralelas por diseño; solo The Forge exige limpiar The Auditor.
- Deseables: VRF / Private Ephemeral Rollups, WebSocket para el precio, overrides de `toml`, video demo 40–60 s.

### Revisión frontend (segunda pasada, 18 dic 2026)

- **N1** Invitado: `vault_guest_v1` (localStorage) ahora se lee al abrir AUTH; con sesión cerrada aparece **CONTINUE AS GUEST** y vuelve a entrar con esas credenciales (si fallan, se olvida la clave).
- **N2** El run guardado en `sessionStorage` se valida contra `me.address` (`saved.player`): si no es del usuario actual se descarta. SIGN OUT borra `vault_run_v1`.
- **N5 / N6** Banner **RESUME RUN · «bóveda»** en el mapa cuando hay una run guardada abierta del usuario; al pulsarlo refresca el estado y reanuda o liquida (misma lógica que la reanudación al recargar).
- **N3** `vault_results` guarda también `bonus` y `sig` (firma del settle); cuando el sweep ya liquidó, `/api/run/settle` devuelve el bonus y la prueba on-chain.
- **N4** El reintento de cierre por tiempo tiene backoff (700 ms → 2 s → 5 s) en vez de cada 700 ms para siempre.
- **N7** La práctica en The Forge usa el leverage y la duración elegidos en la puerta (bot y run con los mismos términos).
- **Seguridad** `POST /api/auth/recovery` exige la contraseña actual (la UI la pide en un formulario); `/api/analytics` acepta el token solo por header `x-analytics-token`.

### Revisión completa 3 (18 dic 2026, sobre `34dec2d`)

- **N1 (Alto, operación)** La house se fondeó con **+4.5 SOL** desde la autoridad → **4.93 SOL** antes del juicio (cubre ~19 runs de peor caso de The Auditor a 0.25 SOL). No barrer hasta después de la evaluación; `sweep_house` sigue disponible con su piso de 0.351 SOL. El test `e2e-devnet.mts` (Till, extract + clear) volvió a pasar tras el upgrade.
- **N2 (Medio)** `MAX_PRICE_AGE_SECS` 10 → **3 s** (el oráculo actualiza cada 50–200 ms; a 250×, 10 s valen ±7 % del stake). Programa upgraded (`99rX…U1k1`), tests Rust 9 + 29 y JS 20 en verde.
- **N4 (Bajo)** Si la confirmación del start se cae, el sweep ahora anota la entrada como gastada: `vault_runs.spent` + `claimRunSpent()` asegura que se cobre exactamente una vez (start `onSent` o barrido).
- **N5 (Bajo)** El landing menciona el modo invitado ("PLAY AS GUEST OR WITH EMAIL") y el README explica PLAY AS GUEST y la frescura de 3 s.
- Aceptado / fuera de código: N3 (leaderboard diario por mejor equity: se queda como está), M5 (Turnstile, no hay tiempo), video, VRF/PER, y el piso de la house por run simultánea (se resuelve con el fondeo; el contador `outstanding` queda como mejora de fondo).
