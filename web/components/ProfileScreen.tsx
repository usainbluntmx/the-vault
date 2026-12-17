"use client";

import { useState } from "react";
import { track } from "@/lib/analytics";
import { bestMultiplier, formatSolExact } from "@/lib/game";
import type { Progress } from "@/lib/progress";
import Dock from "./Dock";
import WalletChip from "./WalletChip";

type Props = {
  email?: string;
  address?: string;
  lamports?: number;
  stats?: { banked: number; spent: number };
  runs: number;
  progress: Progress;
  onBack: () => void;
  onRanks: () => void;
  onGuide?: () => void;
  /** Lets the parent refresh `me` after the email changes. */
  onEmailChanged?: () => void;
};

export default function ProfileScreen({
  email,
  address,
  lamports,
  stats,
  runs,
  progress,
  onBack,
  onRanks,
  onGuide,
  onEmailChanged,
}: Props) {
  const banked = stats?.banked ?? 0;
  const spent = stats?.spent ?? 0;
  const net = banked - spent;
  const cleared = progress.cleared.length;
  const best = Math.max(0, ...Object.values(progress.best));
  const sign = net > 0 ? "+" : net < 0 ? "−" : "";
  const [recovery, setRecovery] = useState<string | null>(null);
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeErr, setCodeErr] = useState<string | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [emailPw, setEmailPw] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailErr, setEmailErr] = useState<string | null>(null);
  const [emailDone, setEmailDone] = useState(false);

  async function changeEmail(e: React.FormEvent) {
    e.preventDefault();
    if (emailBusy) return;
    setEmailBusy(true);
    setEmailErr(null);
    try {
      const res = await fetch("/api/auth/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: newEmail, password: emailPw }),
      });
      const data = (await res.json().catch(() => ({}))) as { email?: string; error?: string };
      if (!res.ok) {
        const msg: Record<string, string> = {
          bad_email: "WRITE A REAL EMAIL",
          email_taken: "EMAIL ALREADY IN USE",
          bad_credentials: "WRONG PASSWORD",
          too_many: "TOO MANY TRIES, WAIT A BIT",
        };
        throw new Error(msg[data.error ?? ""] ?? "COULD NOT CHANGE EMAIL");
      }
      setEmailDone(true);
      setEmailOpen(false);
      track("email_change");
      setNewEmail("");
      setEmailPw("");
      onEmailChanged?.();
    } catch (err) {
      setEmailErr(err instanceof Error ? err.message : "NO CONNECTION");
    } finally {
      setEmailBusy(false);
    }
  }

  async function issueRecovery() {
    if (codeBusy) return;
    setCodeBusy(true);
    setCodeErr(null);
    try {
      const res = await fetch("/api/auth/recovery", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { recoveryCode?: string; error?: string };
      if (!res.ok || !data.recoveryCode) throw new Error(data.error ?? "error");
      setRecovery(data.recoveryCode);
    } catch {
      setCodeErr("COULD NOT ISSUE A CODE, TRY AGAIN");
    } finally {
      setCodeBusy(false);
    }
  }

  return (
    <main className="profile">
      <header className="profile-top">
        <button type="button" className="back" onClick={onBack} aria-label="Back to the map">
          ←
        </button>
        <div className="run-title">
          <span className="vm-name">PROFILE</span>
          <span className="vm-asset mono">SEASON 1</span>
        </div>
      </header>

      <section className="profile-hero">
        <span className="profile-k mono">NET RESULT</span>
        <span className={`profile-net mono ${net > 0 ? "up" : net < 0 ? "down" : ""}`}>
          {sign}
          {formatSolExact(Math.abs(net) / 1e9)}
        </span>
        {email && <span className="profile-email mono">{email}</span>}
        <WalletChip address={address} lamports={lamports} />
      </section>

      <section className="p-grid">
        <div>
          <span className="k mono">BANKED</span>
          <b className="mono">{formatSolExact(banked / 1e9)}</b>
          <span className="p-sub mono">PAID BY THE HOUSE</span>
        </div>
        <div>
          <span className="k mono">SPENT</span>
          <b className="mono">{formatSolExact(spent / 1e9)}</b>
          <span className="p-sub mono">ENTRIES PAID</span>
        </div>
        <div>
          <span className="k mono">ROUNDS</span>
          <b className="mono">{runs}</b>
          <span className="p-sub mono">SETTLED RUNS</span>
        </div>
        <div>
          <span className="k mono">CLEARED</span>
          <b className="mono">{cleared}/5</b>
          <span className="p-sub mono">VAULTS</span>
        </div>
        <div>
          <span className="k mono">BEST</span>
          <b className="mono">{best > 0 ? `${bestMultiplier(best).toFixed(2)}×` : "—"}</b>
          <span className="p-sub mono">TOP RUN</span>
        </div>
        <div>
          <span className="k mono">WALLET</span>
          <b className="mono">
            {typeof lamports === "number" ? (lamports / 1e9).toFixed(3) : "—"} SOL
          </b>
          <span className="p-sub mono">AVAILABLE</span>
        </div>
      </section>

      <section className="p-recovery">
        <button
          type="button"
          className="ghost"
          onClick={issueRecovery}
          disabled={codeBusy}
        >
          {codeBusy ? "GENERATING…" : recovery ? "NEW RECOVERY CODE" : "RECOVERY CODE"}
        </button>
        {recovery && (
          <div className="p-code">
            <span className="k mono">SAVE IT — SHOWN ONCE, REPLACES THE OLD ONE</span>
            <b className="mono auth-code">{recovery}</b>
          </div>
        )}
        {codeErr && <p className="auth-error">{codeErr}</p>}
      </section>

      <section className="p-recovery">
        {emailOpen ? (
          <form className="auth-form" onSubmit={changeEmail}>
            <label className="auth-field">
              <span>NEW EMAIL</span>
              <input
                type="email"
                autoComplete="email"
                inputMode="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                disabled={emailBusy}
              />
            </label>
            <label className="auth-field">
              <span>CURRENT PASSWORD</span>
              <input
                type="password"
                autoComplete="current-password"
                required
                value={emailPw}
                onChange={(e) => setEmailPw(e.target.value)}
                disabled={emailBusy}
              />
            </label>
            <button type="submit" className="cta" disabled={emailBusy}>
              {emailBusy ? "SAVING…" : "SAVE EMAIL"}
            </button>
            <button
              type="button"
              className="auth-toggle"
              onClick={() => {
                setEmailOpen(false);
                setEmailErr(null);
              }}
            >
              CANCEL
            </button>
            {emailErr && <p className="auth-error">{emailErr}</p>}
          </form>
        ) : (
          <button
            type="button"
            className="ghost"
            onClick={() => {
              setEmailOpen(true);
              setEmailDone(false);
              setEmailErr(null);
            }}
          >
            CHANGE EMAIL
          </button>
        )}
        {emailDone && !emailOpen && <p className="p-ok mono">EMAIL UPDATED</p>}
      </section>

      <button
        type="button"
        className="ghost profile-out"
        onClick={async () => {
          await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
          window.location.reload();
        }}
      >
        SIGN OUT
      </button>

      <Dock active="profile" onMap={onBack} onBoard={onRanks} onGuide={onGuide ?? onBack} />
    </main>
  );
}
