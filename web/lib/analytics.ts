/**
 * Fire-and-forget client analytics: one small POST per event, keepalive so a
 * page unload does not drop it. Never throws and never blocks the UI.
 */
export type EventName =
  | "guest_start"
  | "guide_open"
  | "run_start"
  | "run_extract"
  | "run_lock"
  | "share_click"
  | "share_done"
  | "practice_start"
  | "practice_finish"
  | "email_change"
  | "faucet_claim"
  | "recovery_rotate"
  | "recover_used";

export function track(name: EventName, props?: Record<string, string | number | boolean>): void {
  if (typeof window === "undefined") return;
  try {
    void fetch("/api/events", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, props }),
      keepalive: true,
    }).catch(() => null);
  } catch {
    /* never break the UI for analytics */
  }
}
