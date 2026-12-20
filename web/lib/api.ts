/** Tiny client/server API helpers with no chain deps (keeps /play's first load lean). */

export class ApiError extends Error {
  code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.code = code;
  }
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string } & T;
  if (!res.ok) throw new ApiError(data.error ?? `http_${res.status}`, data.message);
  return data;
}

export type Me = {
  signedIn: boolean;
  address?: string;
  balance?: number;
  funded?: boolean;
  faucetAt?: string | null;
  email?: string | null;
  /** true = Phantom/Solflare account: the user signs, the server holds no key. */
  external?: boolean;
  stats?: { banked: number; spent: number; runs: number };
  progress?: { best: number[]; cleared: number; runs: number };
};

export const getMe = () => api<Me>("/api/auth/me");

export async function claimFaucet(): Promise<void> {
  const res = await fetch("/api/faucet", { method: "POST" });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(data.error ?? `http_${res.status}`);
  }
}

/** Server clock in ms (used to correct device clock skew for the run timer). */
export async function serverNow(): Promise<number | null> {
  try {
    const r = await fetch("/api/time", { cache: "no-store" });
    if (!r.ok) return null;
    const d = (await r.json()) as { now?: number };
    return typeof d.now === "number" ? d.now : null;
  } catch {
    return null;
  }
}
