/**
 * Client error tracking: shipped to `/api/errors` (Postgres `vault_errors`).
 * Bounded so a broken render loop cannot flood the network, and silent by
 * design — tracking must never break the UI.
 */
const MAX_PER_PAGE = 8;
let sent = 0;

export type ErrorMeta = Record<string, string | number | boolean>;

export function reportError(scope: string, err: unknown, meta?: ErrorMeta): void {
  if (typeof window === "undefined" || sent >= MAX_PER_PAGE) return;
  sent += 1;
  try {
    const e = err instanceof Error ? err : new Error(typeof err === "string" ? err : JSON.stringify(err));
    void fetch("/api/errors", {
      method: "POST",
      headers: { "content-type": "application/json" },
      keepalive: true,
      body: JSON.stringify({
        scope: scope.slice(0, 64),
        message: (e.message || "unknown error").slice(0, 1000),
        stack: (e.stack ?? "").slice(0, 4000),
        route: (window.location.pathname || "/").slice(0, 200),
        meta,
      }),
    }).catch(() => null);
  } catch {
    /* never throw from the reporter */
  }
}

let installed = false;

/** Global handlers: uncaught errors and unhandled promise rejections. */
export function installErrorHandlers(): void {
  if (typeof window === "undefined" || installed) return;
  installed = true;
  window.addEventListener("error", (ev) => {
    reportError("window.onerror", ev.error ?? ev.message, {
      file: String(ev.filename ?? "").slice(0, 200),
      line: Number(ev.lineno ?? 0),
    });
  });
  window.addEventListener("unhandledrejection", (ev) => {
    reportError("unhandledrejection", ev.reason);
  });
}
