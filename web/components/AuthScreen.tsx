"use client";

import { useState } from "react";

type Props = { onAuthed: () => void };

const ERROR: Record<string, string> = {
  bad_email: "WRITE A REAL EMAIL",
  weak_password: "8 CHARACTERS MINIMUM",
  email_taken: "EMAIL ALREADY IN USE",
  bad_credentials: "WRONG EMAIL OR PASSWORD",
  no_db: "SERVER NOT READY",
  too_many: "TOO MANY TRIES, WAIT A BIT",
  server_error: "SERVER ERROR, TRY AGAIN",
};

export default function AuthScreen({ onAuthed }: Props) {
  const [mode, setMode] = useState<"signup" | "login">("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function send(path: "signup" | "login", creds: { email: string; password: string }) {
    const res = await fetch(`/api/auth/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(creds),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new Error(ERROR[data.error ?? ""] ?? "TRY AGAIN");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      await send(mode, { email, password });
      onAuthed();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "NO CONNECTION");
    } finally {
      setBusy(false);
    }
  }

  /** One tap: random credentials kept in this browser (no email needed). */
  async function guest() {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const id = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
      const creds = {
        email: `guest-${id}@guest.vault`,
        password: `${crypto.randomUUID()}${crypto.randomUUID()}`,
      };
      await send("signup", creds);
      try {
        localStorage.setItem("vault_guest_v1", JSON.stringify(creds));
      } catch {
        /* private mode: the session cookie still works */
      }
      onAuthed();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "NO CONNECTION");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="door-screen">
      <section className="door-card auth-card">
        <div className="brand">
          THE <span>VAULT</span>
        </div>
        <p className="door-rule auth-rule">
          {mode === "signup" ? "ONE EMAIL. ONE WALLET." : "WELCOME BACK"}
        </p>

        <form className="auth-form" onSubmit={submit}>
          <label className="auth-field">
            <span>EMAIL</span>
            <input
              type="email"
              autoComplete="email"
              inputMode="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy}
            />
          </label>
          <label className="auth-field">
            <span>PASSWORD</span>
            <input
              type="password"
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              minLength={8}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
            />
          </label>

          <button type="submit" className="cta" disabled={busy}>
            {busy ? "OPENING…" : mode === "signup" ? "ENTER THE VAULT" : "SIGN IN"}
          </button>
        </form>

        {err && <p className="auth-error">{err}</p>}

        <button type="button" className="ghost guest-btn" onClick={guest} disabled={busy}>
          {busy ? "OPENING…" : "PLAY AS GUEST"}
        </button>

        <button
          type="button"
          className="auth-toggle"
          onClick={() => {
            setMode(mode === "signup" ? "login" : "signup");
            setErr(null);
          }}
        >
          {mode === "signup" ? "I HAVE AN ACCOUNT" : "NEW HERE? CREATE ONE"}
        </button>

        <p className="fine">DEVNET · DEMO WALLET · NO REAL FUNDS</p>
      </section>
    </main>
  );
}
