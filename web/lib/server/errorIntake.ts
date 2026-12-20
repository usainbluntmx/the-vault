/**
 * Validation for untrusted client error payloads (`POST /api/errors`).
 * Zero imports so both the route and the Node test runner can load it.
 */
export type ClientErrorReport = {
  scope: string;
  message: string;
  stack: string | null;
  route: string | null;
  meta: Record<string, unknown> | null;
};

/**
 * Validate and clip an untrusted client error payload (`POST /api/errors`).
 * Allow-listed string/number/boolean meta only, bounded sizes; returns null
 * when there is no usable message.
 */
export function sanitizeErrorReport(body: unknown): ClientErrorReport | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const raw = body as Record<string, unknown>;
  const message = typeof raw.message === "string" ? raw.message.trim().slice(0, 1000) : "";
  if (!message) return null;
  const scope =
    typeof raw.scope === "string" && raw.scope.trim() ? raw.scope.trim().slice(0, 64) : "client";
  const stack = typeof raw.stack === "string" ? raw.stack.slice(0, 4000) : null;
  const route = typeof raw.route === "string" ? raw.route.slice(0, 200) : null;
  let meta: Record<string, unknown> | null = null;
  if (raw.meta && typeof raw.meta === "object" && !Array.isArray(raw.meta)) {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw.meta as Record<string, unknown>).slice(0, 8)) {
      if (["string", "number", "boolean"].includes(typeof v)) {
        clean[k.slice(0, 40)] = typeof v === "string" ? v.slice(0, 200) : v;
      }
    }
    meta = Object.keys(clean).length ? clean : null;
  }
  return { scope, message, stack, route, meta };
}
