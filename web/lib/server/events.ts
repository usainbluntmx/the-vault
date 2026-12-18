import { db, ensureSchema } from "./db";

/** Client events the API accepts (anything else is dropped). */
export const EVENT_NAMES = [
  "guest_start",
  "guide_open",
  "run_start",
  "run_extract",
  "run_lock",
  "share_click",
  "share_done",
  "practice_start",
  "practice_finish",
  "email_change",
  "faucet_claim",
  "recovery_rotate",
  "recover_used",
] as const;

export async function recordEvent(
  name: string,
  userId: number | null,
  props?: Record<string, unknown> | null,
): Promise<void> {
  await ensureSchema();
  const sql = db();
  const payload = props && Object.keys(props).length ? JSON.stringify(props) : null;
  await sql`
    insert into vault_events (user_id, name, props)
    values (${userId}, ${name}, ${payload}::jsonb)
  `;
}

export type FunnelStage = { stage: string; users: number };

export type AnalyticsSummary = {
  generatedAt: string;
  totals: {
    signups: number;
    signups24h: number;
    funded: number;
    runsStarted: number;
    runsSettled: number;
    runsExtracted: number;
    runsCleared: number;
    players: number;
    players24h: number;
    newPlayers24h: number;
  };
  funnel: FunnelStage[];
  events24h: { name: string; count: number }[];
  days: { day: string; signups: number; runs: number; players: number; cleared: number }[];
};

const num = (v: unknown) => Number(v ?? 0);

export async function analyticsSummary(): Promise<AnalyticsSummary> {
  await ensureSchema();
  const sql = db();

  const [totalsRow] = await sql<
    {
      signups: string;
      signups24h: string;
      funded: string;
      runsStarted: string;
      runsSettled: string;
      runsExtracted: string;
      runsCleared: string;
      players: string;
      players24h: string;
      newPlayers24h: string;
    }[]
  >`
    select
      (select count(*) from vault_users) as signups,
      (select count(*) from vault_users where created_at > now() - interval '24 hours') as "signups24h",
      (select count(*) from vault_users where faucet_sig is not null and faucet_sig <> 'pending') as funded,
      (select count(*) from vault_runs) as "runsStarted",
      (select count(*) from vault_results) as "runsSettled",
      (select count(*) from vault_results where equity > 0) as "runsExtracted",
      (select count(*) from vault_results where cleared) as "runsCleared",
      (select count(distinct user_id) from vault_results) as players,
      (select count(distinct user_id) from vault_results where created_at > now() - interval '24 hours') as "players24h",
      (select count(distinct id) from vault_users where created_at > now() - interval '24 hours') as "newPlayers24h"
  `;

  const funnelRows = await sql<
    { signup: string; first_run: string; first_extract: string; first_clear: string; repeat: string }[]
  >`
    select
      (select count(*) from vault_users) as signup,
      (select count(distinct user_id) from vault_runs) as first_run,
      (select count(distinct user_id) from vault_results where equity > 0) as first_extract,
      (select count(distinct user_id) from vault_results where cleared) as first_clear,
      (select count(*) from (select user_id from vault_runs group by user_id having count(*) >= 2) t) as repeat
  `;

  const eventRows = await sql<{ name: string; count: string }[]>`
    select name, count(*) as count from vault_events
    where created_at > now() - interval '24 hours'
    group by name order by count(*) desc
  `;

  const dayRows = await sql<
    { day: string; signups: string; runs: string; players: string; cleared: string }[]
  >`
    with days as (
      select generate_series(
        (now() at time zone 'utc')::date - 13,
        (now() at time zone 'utc')::date,
        interval '1 day'
      )::date as day
    )
    select
      d.day::text as day,
      coalesce((select count(*) from vault_users u where (u.created_at at time zone 'utc')::date = d.day), 0) as signups,
      coalesce((select count(*) from vault_results r where (r.created_at at time zone 'utc')::date = d.day), 0) as runs,
      coalesce((select count(distinct r.user_id) from vault_results r where (r.created_at at time zone 'utc')::date = d.day), 0) as players,
      coalesce((select count(*) from vault_results r where (r.created_at at time zone 'utc')::date = d.day and r.cleared), 0) as cleared
    from days d order by d.day asc
  `;

  const f = funnelRows[0];
  const t = totalsRow;

  return {
    generatedAt: new Date().toISOString(),
    totals: {
      signups: num(t?.signups),
      signups24h: num(t?.signups24h),
      funded: num(t?.funded),
      runsStarted: num(t?.runsStarted),
      runsSettled: num(t?.runsSettled),
      runsExtracted: num(t?.runsExtracted),
      runsCleared: num(t?.runsCleared),
      players: num(t?.players),
      players24h: num(t?.players24h),
      newPlayers24h: num(t?.newPlayers24h),
    },
    funnel: [
      { stage: "signup", users: num(f?.signup) },
      { stage: "first_run", users: num(f?.first_run) },
      { stage: "first_extract", users: num(f?.first_extract) },
      { stage: "first_clear", users: num(f?.first_clear) },
      { stage: "2+ runs", users: num(f?.repeat) },
    ],
    events24h: eventRows.map((r) => ({ name: r.name, count: num(r.count) })),
    days: dayRows.map((r) => ({
      day: String(r.day),
      signups: num(r.signups),
      runs: num(r.runs),
      players: num(r.players),
      cleared: num(r.cleared),
    })),
  };
}
