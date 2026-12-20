import { db, ensureSchema } from "./db";

export type ErrorReport = {
  source: "client" | "server";
  scope: string;
  message: string;
  stack?: string | null;
  route?: string | null;
  meta?: Record<string, unknown> | null;
  userId?: number | null;
};

const clip = (value: unknown, max: number): string | null =>
  typeof value === "string" ? value.slice(0, max) : null;

/** Persist one error report. Best-effort: tracking never breaks a request. */
export async function recordError(r: ErrorReport): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  try {
    await ensureSchema();
    const sql = db();
    await sql`
      insert into vault_errors (source, scope, message, stack, route, meta, user_id)
      values (
        ${clip(r.source, 16) ?? "server"},
        ${clip(r.scope, 64) ?? "unknown"},
        ${clip(r.message, 1000) ?? "unknown"},
        ${clip(r.stack, 6000)},
        ${clip(r.route, 200)},
        ${r.meta ? sql.json(r.meta as never) : null},
        ${r.userId ?? null}
      )
    `;
  } catch (e) {
    console.error("recordError", e);
  }
}

/** Server-side catch-all: console + persist. Never throws. */
export function logServerError(
  scope: string,
  e: unknown,
  extra?: { route?: string; userId?: number | null; meta?: Record<string, unknown> },
): void {
  const err = e instanceof Error ? e : new Error(String(e));
  console.error(scope, e);
  void recordError({
    source: "server",
    scope,
    message: err.message,
    stack: err.stack ?? null,
    route: extra?.route ?? null,
    meta: extra?.meta ?? null,
    userId: extra?.userId ?? null,
  });
}

export type ErrorSummary = {
  windowHours: number;
  total24h: number;
  byScope: { scope: string; source: string; count: number; lastAt: string }[];
  recent: {
    id: number;
    source: string;
    scope: string;
    message: string;
    stack: string | null;
    route: string | null;
    meta: unknown;
    createdAt: string;
  }[];
};

/** Aggregated view for operators (`GET /api/errors` with the analytics token). */
export async function errorsSummary(hours = 24): Promise<ErrorSummary> {
  await ensureSchema();
  const sql = db();
  const h = Math.min(Math.max(Math.floor(hours), 1), 24 * 30);
  const total = await sql<{ count: number }[]>`
    select count(*)::int as count from vault_errors
    where created_at > now() - (${h} * interval '1 hour')
  `;
  const byScope = await sql<
    { scope: string; source: string; count: number; last_at: string }[]
  >`
    select scope, source, count(*)::int as count, max(created_at) as last_at
    from vault_errors
    where created_at > now() - (${h} * interval '1 hour')
    group by scope, source
    order by count desc
    limit 50
  `;
  const recent = await sql<
    {
      id: number;
      source: string;
      scope: string;
      message: string;
      stack: string | null;
      route: string | null;
      meta: unknown;
      created_at: string;
    }[]
  >`
    select id, source, scope, message, stack, route, meta, created_at
    from vault_errors order by created_at desc limit 50
  `;
  return {
    windowHours: h,
    total24h: Number(total[0]?.count ?? 0),
    byScope: byScope.map((r) => ({
      scope: r.scope,
      source: r.source,
      count: Number(r.count),
      lastAt: r.last_at,
    })),
    recent: recent.map((r) => ({
      id: Number(r.id),
      source: r.source,
      scope: r.scope,
      message: r.message,
      stack: r.stack,
      route: r.route,
      meta: r.meta,
      createdAt: r.created_at,
    })),
  };
}

/** Count of errors in the last 24h (used by /api/health). */
export async function errorCount24h(): Promise<number> {
  await ensureSchema();
  const sql = db();
  const rows = await sql<{ count: number }[]>`
    select count(*)::int as count from vault_errors
    where created_at > now() - interval '24 hours'
  `;
  return Number(rows[0]?.count ?? 0);
}
