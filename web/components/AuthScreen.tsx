"use client";

import { useEffect, useRef, useState } from "react";
import { track } from "@/lib/analytics";

type Props = { onAuthed: () => void };

const ERROR: Record<string, string> = {
  bad_email: "WRITE A REAL EMAIL",
  weak_password: "8 CHARACTERS MINIMUM",
  email_taken: "EMAIL ALREADY IN USE",
  bad_credentials: "WRONG EMAIL OR PASSWORD",
  bad_recovery: "WRONG EMAIL OR CODE",
  no_db: "SERVER NOT READY",
  too_many: "TOO MANY TRIES, WAIT A BIT",
  server_error: "SERVER ERROR, TRY AGAIN",
};

type AuthData = { error?: string; recoveryCode?: string };

export default function AuthScreen({ onAuthed }: Props) {
  const [mode, setMode] = useState<"signup" | "login" | "recover">("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  /** Shown once after signup or a reset: the only way back in if the password is lost. */
  const [savedCode, setSavedCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  /** Player-as-guest credentials kept in localStorage: the only way back in after sign out. */
  const [guestCreds, setGuestCreds] = useState<{ email: string; password: string } | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("vault_guest_v1");
      if (!raw) return;
      const o = JSON.parse(raw) as { email?: unknown; password?: unknown };
      if (typeof o.email === "string" && typeof o.password === "string") {
        setGuestCreds({ email: o.email, password: o.password });
      }
    } catch {
      /* ignore malformed storage */
    }
  }, []);

  async function post(path: string, body: Record<string, string>): Promise<AuthData> {
    const res = await fetch(`/api/auth/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as AuthData;
    if (!res.ok) throw new Error(ERROR[data.error ?? ""] ?? "TRY AGAIN");
    return data;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      if (mode === "recover") {
        const data = await post("recover", { email, code, password });
        track("recover_used");
        setSavedCode(data.recoveryCode ?? null);
        setPassword("");
        setCode("");
        if (!data.recoveryCode) onAuthed();
      } else {
        const data = await post(mode, { email: email.trim(), password });
        setPassword("");
        if (email.trim().toLowerCase().endsWith("@guest.vault") || !data.recoveryCode) {
          onAuthed();
        } else {
          setSavedCode(data.recoveryCode);
        }
      }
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
      await post("signup", creds);
      track("guest_start");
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

  // Landing "TRY FREE · NO ACCOUNT" lands on /play?guest=1: create the guest
  // account right away instead of making the visitor press yet another button.
  const autoGuest = useRef(false);
  useEffect(() => {
    if (autoGuest.current) return;
    autoGuest.current = true;
    let wants = false;
    try {
      wants = new URLSearchParams(window.location.search).get("guest") === "1";
    } catch {
      /* ignore */
    }
    if (!wants) return;
    // Reuse the guest account kept in this browser; only create a new one if
    // there is none (a fresh one every tap would drain the faucet).
    let creds: { email: string; password: string } | null = null;
    try {
      const raw = localStorage.getItem("vault_guest_v1");
      if (raw) {
        const o = JSON.parse(raw) as { email?: unknown; password?: unknown };
        if (typeof o.email === "string" && typeof o.password === "string") {
          creds = { email: o.email, password: o.password };
        }
      }
    } catch {
      /* ignore malformed storage */
    }
    if (creds) void continueGuest(creds);
    else void guest();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function continueGuest(creds: { email: string; password: string } | null = guestCreds) {
    if (busy || !creds) return;
    setBusy(true);
    setErr(null);
    try {
      await post("login", creds);
      onAuthed();
    } catch (e) {
      // The guest account is gone or the password no longer matches: forget it.
      try {
        localStorage.removeItem("vault_guest_v1");
      } catch {
        /* ignore */
      }
      setGuestCreds(null);
      setErr(e instanceof Error ? e.message : "NO CONNECTION");
    } finally {
      setBusy(false);
    }
  }

  async function copyCode() {
    if (!savedCode) return;
    try {
      await navigator.clipboard.writeText(savedCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  if (savedCode) {
    return (
      <main className="door-screen">
        <section className="door-card auth-card">
          <div className="brand">
            THE <span>VAULT</span>
          </div>
          <p className="door-rule auth-rule">SAVE THIS RECOVERY CODE</p>
          <p className="auth-note">
            The only way back in if you forget your password. Shown once; we do not keep a copy.
          </p>
          <div className="auth-code mono" aria-label="Recovery code">
            {savedCode}
          </div>
          <button type="button" className="ghost" onClick={copyCode}>
            {copied ? "COPIED" : "COPY CODE"}
          </button>
          <button type="button" className="cta auth-continue" onClick={onAuthed}>
            I SAVED IT — ENTER
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className="door-screen">
      <section className="door-card auth-card">
        <div className="brand">
          THE <span>VAULT</span>
        </div>
        <p className="door-rule auth-rule">
          {mode === "signup"
            ? "ONE EMAIL. ONE WALLET."
            : mode === "login"
              ? "WELCOME BACK"
              : "RESET WITH YOUR CODE"}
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
          {mode === "recover" && (
            <label className="auth-field">
              <span>RECOVERY CODE</span>
              <input
                type="text"
                className="mono"
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                placeholder="XXXX-XXXX-XXXX"
                maxLength={16}
                required
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                disabled={busy}
              />
            </label>
          )}
          <label className="auth-field">
            <span>{mode === "recover" ? "NEW PASSWORD" : "PASSWORD"}</span>
            <input
              type="password"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              minLength={8}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
            />
          </label>

          <button type="submit" className="cta" disabled={busy}>
            {busy
              ? "OPENING…"
              : mode === "signup"
                ? "ENTER THE VAULT"
                : mode === "login"
                  ? "SIGN IN"
                  : "RESET PASSWORD"}
          </button>
        </form>

        {err && <p className="auth-error">{err}</p>}

        {mode !== "recover" && guestCreds && (
          <button type="button" className="cta" onClick={() => continueGuest()} disabled={busy}>
            {busy ? "OPENING…" : "CONTINUE AS GUEST"}
          </button>
        )}

        {mode !== "recover" && (
          <button type="button" className="ghost guest-btn" onClick={guest} disabled={busy}>
            {busy ? "OPENING…" : "PLAY AS GUEST"}
          </button>
        )}

        {mode === "login" && (
          <button
            type="button"
            className="auth-toggle"
            onClick={() => {
              setMode("recover");
              setErr(null);
            }}
          >
            FORGOT PASSWORD?
          </button>
        )}

        <button
          type="button"
          className="auth-toggle"
          onClick={() => {
            setMode(mode === "signup" ? "login" : "signup");
            setCode("");
            setErr(null);
          }}
        >
          {mode === "signup"
            ? "I HAVE AN ACCOUNT"
            : mode === "login"
              ? "NEW HERE? CREATE ONE"
              : "BACK TO SIGN IN"}
        </button>

        <p className="fine">DEVNET · DEMO WALLET · NO REAL FUNDS</p>
      </section>
    </main>
  );
}
