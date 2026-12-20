# DEPLOY — THE VAULT web on Dokploy

Compose service: `web` (Next 15 standalone, port 3100) + `db` (postgres:17-alpine,
internal network only, volume `vault-db`). Traefik labels route `${VAULT_DOMAIN}`
with `letsencrypt`. The DB schema is created lazily by the app (`ensureSchema`)
on first query: no init scripts, no migration step.

## 0. One-time prerequisites

- GitHub repo with this project pushed (branch `main`).
- DNS `A` record for the chosen domain → homelab public IP; ports 80/443 reachable
  (Let's Encrypt HTTP-01). Behind CGNAT: use Dokploy's Cloudflare Tunnel guide.
- Env values: `~/.config/solana/the-vault-env.txt` (0600). Copy it into the
  Dokploy Environment tab and replace `VAULT_DOMAIN` / `NEXT_PUBLIC_SITE_URL`
  with the real domain.

| Variable | What | Notes |
|---|---|---|
| `VAULT_DOMAIN` | host for Traefik `Host()` | e.g. `vault.example.com` |
| `NEXT_PUBLIC_SITE_URL` | `https://<domain>` | baked at build (metadataBase, OG) |
| `POSTGRES_USER` / `POSTGRES_DB` | db creds | default `vault` |
| `POSTGRES_PASSWORD` | db password | long random; in the env file |
| `FAUCET_SECRET_KEY` | base64 of the 64-byte faucet secret | NOT the authority key; in the env file |
| `FAUCET_LAMPORTS` | lamports sent per new account | default `100000000` (0.1 SOL) |
| `FAUCET_MAX_PER_HOUR` | global hourly faucet budget | default `20` sends |
| `VAULT_MASTER_KEY` | base64 32 bytes | encrypts custodial wallets; never rotate without a migration |

Faucet wallet: `4GJEpywsWJm98jzaoKKViZxuXyLZMNxkhYmhemyGvdhB` (devnet, test funds).
House PDA: `EbSMvCR3UfxKTGgRMTmVSA8V7Q4XmPHJ2sMdwZKUPxmo` — keep it funded
(~4–5 SOL before a demo or judging; the program requires a 0.351 SOL worst-case
reserve on sweep, and concurrent winning runs need more headroom).

## 1. Dokploy

1. Project → Create Service → **Compose** → Provider GitHub → repo → branch `main`
   → Compose Path `./docker-compose.yml` → Save.
2. **Environment**: paste the env file lines (real domain). Save.
3. **Deploy**. The build downloads pnpm deps and the Google fonts; needs egress.
4. Wait for Traefik to issue the certificate (~10–30 s after the container is up).

If you prefer Dokploy's own Postgres (Database → Postgres, with backups/monitoring),
remove the `db` service and the `DATABASE_URL` from compose, create the database in
the panel and set `DATABASE_URL` to its **internal** URL.

## 2. Verification (in this order)

```bash
curl -s https://<domain>/api/health
# expect: {"ok":true,"db":"ok","house":"4.9 SOL","env":{"faucet":true,"master":true}}
# ok:false when the house drops below 0.4 SOL (worst-case reserve is 0.351 SOL)

curl -sI https://<domain>/manifest.webmanifest | head -3   # 200, application/manifest+json
curl -s https://<domain>/sw.js | head -3                   # service worker served
```

1. `GET /api/auth/me` → `{"signedIn":false}` before login.
2. Open the landing (`/`) → **TRY FREE · NO ACCOUNT** creates a guest wallet and
   drops you on the map with `0.100 SOL`; the guest credentials live in
   `localStorage` (`vault_guest_v1`) and **CONTINUE AS GUEST** resumes them later.
   Alternatively **PLAY WITH EMAIL** → sign up with any email + 8+ char password
   (API 201; shows a one-time recovery code).
3. Play The Till: ENTER (waits delegation) → LONG → CLOSE → EXTRACT.
   Expect the RESULT screen with `EXTRACTED`, a PnL % (e.g. `+0.23%`), the
   ENTRY/PAYOUT/BONUS/NET ledger, and `VAULT CLEARED` only when this run cleared.
4. Let a run time out: expect `VAULT LOCKED`, `−100%`, payout 0; the house keeps the entry.
5. Reload the page: progress (best / cleared) comes from `PlayerProgress` on-chain.
6. Guest / shared device: SIGN OUT removes the saved run; a saved run belonging
   to another wallet is discarded on resume.
7. Faucet refill: PROFILE shows `REFILL IN 24h` / `REFILL 0.1 SOL` (only when the
   wallet is under 0.01 SOL and 24h passed since the last grant).
8. Phone: open in Safari → Share → Add to Home Screen → launch standalone.
   Android Chrome: `INSTALL APP` chip under the map.
9. **The Fog (Private ER).** ENTER → the door shows `PRIVATE EPHEMERAL ROLLUP ·
   TEE`; the run is delegated to `MTEWGuqx…`, `init_permission` creates the
   private `EphemeralPermission` on the TEE and the browser reads/writes through
   `devnet-tee.magicblock.app?token=…`. Play it like any vault: LONG → EXTRACT →
   settle. `solana account <run>` on base during the run shows the Delegation
   Program as owner; the permission PDA (`["permission:", run]` under
   `ACLseoPoy…`) does not exist on base.
10. **Wallet connect.** With Phantom/Solflare installed, AUTH → `CONNECT PHANTOM ·
    NON-CUSTODIAL` → sign the challenge → the map shows your own wallet, the
    first sign-in funds it once from the faucet, ENTER asks the wallet to sign
    `start_run + delegate_run`, EXTRACT asks it to sign the extract tx, and the
    server cranks `settle`. PROFILE shows `NON-CUSTODIAL · YOUR WALLET SIGNS`.
11. **Error tracking.** `POST /api/errors` with `{"message":"probe","scope":"manual"}`
    → `{"ok":true}`; `/api/health` includes `errors24h`; with the token
    (`sha256("vault-analytics:" + VAULT_MASTER_KEY)` in `x-analytics-token`):
    `curl -H "x-analytics-token: …" https://<domain>/api/errors` lists scopes and
    the last 50 reports. Throw an error in the console to see `window.onerror`
    reported.
12. Check balances: `solana balance 4GJEpywsWJm98jzaoKKViZxuXyLZMNxkhYmhemyGvdhB --url devnet`
   and `solana balance EbSMvCR3UfxKTGgRMTmVSA8V7Q4XmPHJ2sMdwZKUPxmo --url devnet`.

If a run gets stuck delegated (browser closed mid-run):

```bash
cd web && RUN=<run pda> NONCE=<u64> node scripts/rescue-run.mts   # lockdown + commit + settle
```

(Usually not needed: the server sweep in `/api/auth/me` settles abandoned runs.)

## 2b. Tests before a deploy

```bash
cd web && npm test          # 58 Node unit + 16 component tests (no network, no DB)
cd .. && cargo test         # 9 unit + 36 LiteSVM (needs the v0 test artifact; see README)
cd web && RUN_DEVNET_E2E=1 npm run test:devnet   # real ER + PER runs on devnet (~0.04 SOL)
```

`test:devnet` uses `E2E_WALLET` (default `~/.config/solana/id.json`) and the
authority's SOL; it leaves nothing delegated when it passes. Run it before a
demo or a deploy that touches the program or the ER client.

## 3. Operations

```bash
export PATH="$HOME/.local/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"
# top up the faucet (from the deploy wallet)
solana transfer --url https://api.devnet.solana.com 4GJEpywsWJm98jzaoKKViZxuXyLZMNxkhYmhemyGvdhB 2
# top up the house (payouts) — house PDA; keep 4–5 SOL around demos/judging:
solana transfer --url https://api.devnet.solana.com EbSMvCR3UfxKTGgRMTmVSA8V7Q4XmPHJ2sMdwZKUPxmo 4.5
# retune live vaults after editing web/lib/vaults.ts
cd web && node scripts/retune-vaults.mts && cd ..
# upgrade the program (SBPF v3 build)
cd programs/the-vault && cargo-build-sbf --arch v3 --sbf-out-dir ../../target/deploy && cd ../..
anchor idl build -o target/idl/the_vault.json && cp target/idl/the_vault.json web/lib/idl/
solana program deploy target/deploy/the_vault.so --program-id target/deploy/the_vault-keypair.json --url https://api.devnet.solana.com

# sweep net losses from the house to the faucet (keeps the 0.351 SOL reserve + buffer)
cd web && node scripts/sweep_house.mts --keep 0.5
```

Postgres backup: the `db` service keeps data in the `vault-db` volume; with Dokploy's
own Postgres you additionally get scheduled backups to S3.

## 4. Private runs (PER) — operations

- The TEE endpoint is `https://devnet-tee.magicblock.app`; the router does not
  return an fqdn for a TEE-delegated account (`delegated to unknown ER node:
  MTEWGuqx…`), which the client maps to that endpoint automatically.
- Reading or sending to a private run needs the `?token=` of a permission
  member. Tokens come from `getAuthToken` (the member signs the challenge), are
  cached in process/browser memory and are never persisted or logged.
- Members of a private run: the session key (browser), the player wallet and
  the pinned faucet key (recovery). That lets the sweep lock down and settle an
  abandoned private run even for an external wallet.
- `init_permission` is idempotent; the permission lives only inside the TEE
  rollup and disappears with the undelegation — there is no permission account
  on base to clean up.
- If the TEE rollup is down, private runs fail at `init_permission` (the start
  tx already paid the entry): the run stays delegated and the sweep will settle
  it as locked once it is reachable again.

## 5. Known limits (devnet build)

- Custodial wallets: the server can sign for users; `VAULT_MASTER_KEY` compromise
  exposes every demo wallet. Devnet play money only.
- Password reset uses a one-time **recovery code** shown at signup (12 chars,
  sha256-hashed in `vault_users.recovery_hash`, rotated on use, sessions revoked).
  There is no email delivery: if the user lost both password and code, the account
  is unrecoverable without a DB intervention. Signed-in users can issue a fresh
  code from PROFILE (asks for the current password).
- Faucet has no email verification/captcha: 0.1 SOL per account, plus a 24h refill
  when the wallet is below the cheapest entry (0.01 SOL). Rate limits key on
  `CF-Connecting-IP` (or the proxy-appended X-Forwarded-For hop), and a global
  hourly budget (`FAUCET_MAX_PER_HOUR`, default 20 sends) caps total exposure.
  Keep the faucet wallet ~2 SOL, not more.
- `init_vault` / `update_vault` / `sweep_house` are restricted to the deployment
  authority (`ADMIN`), vaults may only point at the three known Pyth feeds
  (`is_allowed_feed`), and `sweep_house` can only send to the pinned `FAUCET`.
- Price freshness on chain: `MAX_PRICE_AGE_SECS = 3`.
- The extract API validates the client-built tx before co-signing
  (`lib/server/extract-guard.ts`): single instruction on our program, `extract`
  discriminator + matching nonce, payer == run's session (also fee payer),
  player == custodial wallet, run == its PDA, exactly two signers. The program
  still enforces ownership, clock and single-use.
- Guest mode stores the random guest email/password in `localStorage`; treating
  that key as sensitive matters only on shared devices (acceptable on devnet).
- Non-custodial accounts (`custodial = false`) have no email, password or
  `secret_enc`; the server can only crank `settle`/rescue for them. Signing in
  requires the same wallet extension (Phantom/Solflare).
- Error tracking is self-hosted (Postgres): no external alerting. `VAULT_MASTER_KEY`
  also derives the `/api/errors` and `/api/analytics` operator token.
- The private permission includes the faucet key as a recovery member (operator
  can read a private run to lock it down); the browser's session key and the
  player wallet are the only player-side members.
