"use client";

import { useEffect, useState } from "react";

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let deferred: InstallPrompt | null = null;
const listeners = new Set<(p: InstallPrompt | null) => void>();
const emit = () => listeners.forEach((l) => l(deferred));

function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIosSafari() {
  const ua = navigator.userAgent;
  const ios = /iphone|ipad|ipod/i.test(ua);
  const webview = /Telegram|FBAV|Instagram|Line\//i.test(ua) || /CriOS|FxiOS/i.test(ua);
  return ios && !webview;
}

/** Mounted once in the layout: registers the SW and captures the install prompt. */
export function PwaBoot() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    const t = setTimeout(() => {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }, 1500);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      deferred = e as InstallPrompt;
      emit();
    };
    const onInstalled = () => {
      deferred = null;
      emit();
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  return null;
}

/** Small chip under the map: installs on Android/Chrome, instructs on iOS. */
export function InstallChip() {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [ios, setIos] = useState(false);
  const [hint, setHint] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (isStandalone()) {
      setDone(true);
      return;
    }
    setPrompt(deferred);
    setIos(isIosSafari());
    const l = (p: InstallPrompt | null) => setPrompt(p);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);

  if (done) return null;
  if (hint) return <p className="install-hint">SHARE → ADD TO HOME</p>;
  if (!prompt && !ios) return null;

  const onClick = async () => {
    if (prompt) {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      deferred = null;
      setPrompt(null);
      if (choice.outcome === "accepted") setDone(true);
      return;
    }
    setHint(true);
    setTimeout(() => setHint(false), 4500);
  };

  return (
    <button type="button" className="install" onClick={onClick}>
      INSTALL APP
    </button>
  );
}
