"use client";

import { Component, useEffect, type ReactNode } from "react";
import { installErrorHandlers, reportError } from "@/lib/errors";

/** Registers window-level error handlers once on mount. */
export function ErrorWatch() {
  useEffect(() => {
    installErrorHandlers();
  }, []);
  return null;
}

/**
 * Catches render/lifecycle crashes, reports them, and offers a reload instead
 * of a blank screen. State lives on chain, so a reload loses nothing.
 */
export default class ErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    reportError("react.boundary", error, {
      componentStack: (info.componentStack ?? "").slice(0, 800),
    });
  }

  render() {
    if (this.state.failed) {
      return (
        <main className="door-screen">
          <section className="door-card auth-card">
            <div className="brand">
              THE <span>VAULT</span>
            </div>
            <p className="door-rule auth-rule">THE VAULT HIT A WALL</p>
            <p className="auth-note">
              The error was reported. Reload to get back in; your balance and progress stay on
              chain.
            </p>
            <button
              type="button"
              className="cta"
              onClick={() => {
                this.setState({ failed: false });
                window.location.reload();
              }}
            >
              RELOAD THE VAULT
            </button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}
