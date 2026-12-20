import postgres from "postgres";

export type UserRow = {
  id: number;
  /** Null for an external (non-custodial) wallet account. */
  email: string | null;
  password_hash: string | null;
  recovery_hash?: string | null;
  wallet: string;
  /** Custodial wallets only. Null for an external wallet account. */
  secret_enc: string | null;
  /** false = the user signs with their own wallet (Phantom/Solflare). */
  custodial: boolean;
  faucet_sig: string | null;
  faucet_at?: string | null;
  faucet_pending?: boolean;
  upfront_lamports: number;
  banked: number;
  spent: number;
  runs: number;
  created_at: string;
};

let _sql: postgres.Sql | null = null;
let _schema: Promise<void> | null = null;

export function db(): postgres.Sql {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  if (!_sql) _sql = postgres(url, { max: 5, prepare: false, onnotice: () => {} });
  return _sql;
}

/** Idempotent schema. Runs once per server process. */
export function ensureSchema(): Promise<void> {
  if (!_schema) {
    _schema = (async () => {
      const sql = db();
      await sql`
        create table if not exists vault_users (
          id bigserial primary key,
          email text not null unique,
          password_hash text not null,
          wallet text not null unique,
          secret_enc text not null,
          faucet_sig text,
          upfront_lamports bigint not null default 0,
          banked bigint not null default 0,
          spent bigint not null default 0,
          runs bigint not null default 0,
          created_at timestamptz not null default now()
        )
      `;
      await sql`alter table vault_users add column if not exists banked bigint not null default 0`;
      await sql`alter table vault_users add column if not exists spent bigint not null default 0`;
      await sql`alter table vault_users add column if not exists runs bigint not null default 0`;
      await sql`alter table vault_users add column if not exists recovery_hash text`;
      await sql`alter table vault_users add column if not exists faucet_at timestamptz`;
      await sql`alter table vault_users add column if not exists faucet_pending boolean not null default false`;
      // Non-custodial (external wallet) accounts: no email, no password, no
      // server-held key. Custodial stays the default for every existing row.
      await sql`alter table vault_users add column if not exists custodial boolean not null default true`;
      await sql`alter table vault_users alter column email drop not null`;
      await sql`alter table vault_users alter column password_hash drop not null`;
      await sql`alter table vault_users alter column secret_enc drop not null`;
      await sql`
        create table if not exists vault_sessions (
          token_hash text primary key,
          user_id bigint not null references vault_users(id) on delete cascade,
          expires_at timestamptz not null
        )
      `;
      await sql`create index if not exists vault_sessions_user on vault_sessions(user_id)`;
      await sql`
        create table if not exists vault_runs (
          id bigserial primary key,
          user_id bigint not null references vault_users(id) on delete cascade,
          nonce text not null,
          settled boolean not null default false,
          created_at timestamptz not null default now(),
          unique (user_id, nonce)
        )
      `;
      await sql`create index if not exists vault_runs_pending on vault_runs(user_id) where settled = false`;
      await sql`alter table vault_runs add column if not exists spent boolean not null default false`;
      await sql`
        create table if not exists vault_results (
          id bigserial primary key,
          user_id bigint not null references vault_users(id) on delete cascade,
          vault_id smallint not null,
          equity bigint not null,
          paid bigint not null default 0,
          entry_fee bigint not null default 0,
          cleared boolean not null default false,
          created_at timestamptz not null default now()
        )
      `;
      await sql`create index if not exists vault_results_daily on vault_results(vault_id, created_at desc)`;
      await sql`alter table vault_results add column if not exists nonce text`;
      await sql`alter table vault_results add column if not exists bonus bigint not null default 0`;
      await sql`alter table vault_results add column if not exists sig text`;
      await sql`create index if not exists vault_results_nonce on vault_results(user_id, nonce)`;
      await sql`
        create table if not exists vault_events (
          id bigserial primary key,
          user_id bigint references vault_users(id) on delete set null,
          name text not null,
          props jsonb,
          created_at timestamptz not null default now()
        )
      `;
      await sql`create index if not exists vault_events_name_time on vault_events(name, created_at desc)`;
      await sql`
        create table if not exists vault_errors (
          id bigserial primary key,
          source text not null,
          scope text not null,
          message text not null,
          stack text,
          route text,
          meta jsonb,
          user_id bigint references vault_users(id) on delete set null,
          created_at timestamptz not null default now()
        )
      `;
      await sql`create index if not exists vault_errors_time on vault_errors(created_at desc)`;
      await sql`create index if not exists vault_errors_scope_time on vault_errors(scope, created_at desc)`;
    })().catch((e) => {
      _schema = null;
      throw e;
    });
  }
  return _schema;
}
