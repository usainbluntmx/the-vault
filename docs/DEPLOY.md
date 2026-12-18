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
| `VAULT_MASTER_KEY` | base64 32 bytes | encrypts custodial wallets; never rotate without a migration |

Faucet wallet: `4GJEpywsWJm98jzaoKKViZxuXyLZMNxkhYmhemyGvdhB` (2 SOL devnet at handoff).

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
# expect: {"ok":true,"db":"ok","house":"0.x SOL","env":{"faucet":true,"master":true}}

curl -sI https://<domain>/manifest.webmanifest | head -3   # 200, application/manifest+json
curl -s https://<domain>/sw.js | head -3                   # service worker served
```

1. `GET /api/auth/me` → `{"signedIn":false}` before login.
2. Open the app (`/` is the landing) → `PLAY NOW` → auth screen → sign up with a
   real email + 8+ char password.
   Expect: API 201, faucet transfer visible on the account, map shows `0.10 SOL` entry lines.
3. Play The Till: ENTER (waits delegation) → LONG → CLOSE → EXTRACT.
   Expect RESULT screen with `EXTRACTED`, payout ≈ 0.01 SOL × equity/1000 (cap 1.10×),
   and `VAULT CLEARED` when equity ≥ 1000.
4. Let The Fuse run out: expect `VAULT LOCKED`, `0.000 SOL`, house keeps the entry.
5. Reload the page: progress (best/cleared) comes from `PlayerProgress` on-chain.
6. Phone: open in Safari → Share → Add to Home Screen → launch standalone.
   Android Chrome: `INSTALL APP` chip under the map.
7. Check the faucet: `solana balance 4GJEpywsWJm98jzaoKKViZxuXyLZMNxkhYmhemyGvdhB --url devnet`.

If a run gets stuck delegated (browser closed mid-run):

```bash
cd web && RUN=<run pda> NONCE=<u64> node scripts/rescue-run.mts   # lockdown + commit + settle
```

## 3. Operations

```bash
export PATH="$HOME/.local/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"
# top up the faucet (from the deploy wallet)
solana transfer --url https://api.devnet.solana.com 4GJEpywsWJm98jzaoKKViZxuXyLZMNxkhYmhemyGvdhB 2
# top up the house (payouts) — house PDA:
solana transfer --url https://api.devnet.solana.com EbSMvCR3UfxKTGgRMTmVSA8V7Q4XmPHJ2sMdwZKUPxmo 0.5
# retune live vaults after editing web/lib/vaults.ts
cd web && node scripts/retune-vaults.mts && cd ..
# upgrade the program (SBPF v3 build)
cd programs/the-vault && cargo-build-sbf --arch v3 --sbf-out-dir ../../target/deploy && cd ../..
solana program deploy target/deploy/the_vault.so --program-id target/deploy/the_vault-keypair.json --url https://api.devnet.solana.com

# sweep net losses from the house to the faucet (keeps the worst-case reserve + buffer)
cd web && node scripts/sweep_house.mts --keep 0.5
```

Postgres backup: the `db` service keeps data in the `vault-db` volume; with Dokploy's
own Postgres you additionally get scheduled backups to S3.

## 4. Known limits (devnet build)

- Custodial wallets: the server can sign for users; `VAULT_MASTER_KEY` compromise
  exposes every demo wallet. Devnet play money only.
- Password reset uses a one-time **recovery code** shown at signup (12 chars, sha256-hashed in `vault_users.recovery_hash`, rotated on use, sessions revoked). There is no email delivery: if the user lost both password and code, the account is unrecoverable without a DB intervention. Signed-in users can issue a fresh code from PROFILE.
- Faucet has no email verification/captcha: one 0.1 SOL transfer per account.
  Rate limits key on `CF-Connecting-IP` (or the proxy-appended X-Forwarded-For
  hop), and a global hourly budget (`FAUCET_MAX_PER_HOUR`, default 20 grants)
  caps total exposure. Keep the faucet wallet ~2 SOL, not more.
- `init_vault`/`update_vault` are restricted to the deployment authority and to
  the known Pyth feeds (`ADMIN`/`is_allowed_feed` in `constants.rs`).
- The extract API validates the client-built tx before co-signing
  (`lib/server/extract-guard.ts`): single instruction on our program, `extract`
  discriminator + matching nonce, payer == run's session (also fee payer),
  player == custodial wallet, run == its PDA, exactly two signers. The program
  still enforces ownership, clock and single-use.
