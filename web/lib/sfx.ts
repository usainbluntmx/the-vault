/**
 * Tiny synthesized sound + haptic layer (no audio assets, no deps).
 * Everything is best-effort: if Web Audio or vibrate are unavailable the game
 * just stays silent. Sound can be muted from the map (persisted in localStorage).
 */

const STORE_KEY = "vault_sound_v1";

let ctx: AudioContext | null = null;
let enabled = true;
let loaded = false;

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    if (localStorage.getItem(STORE_KEY) === "off") enabled = false;
  } catch {
    /* private mode */
  }
}

export function soundOn(): boolean {
  load();
  return enabled;
}

export function setSound(on: boolean): void {
  load();
  enabled = on;
  try {
    localStorage.setItem(STORE_KEY, on ? "on" : "off");
  } catch {
    /* ignore */
  }
  if (on) {
    unlockAudio();
    play("tap");
  }
}

/** Must run inside a user gesture at least once (iOS/Chrome autoplay rules). */
export function unlockAudio(): void {
  if (typeof window === "undefined") return;
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    if (!ctx) ctx = new AC();
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    /* ignore */
  }
}

export function buzz(pattern: number | number[]): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* iOS has no vibrate API */
  }
}

function tone(
  freq: number,
  at: number,
  dur: number,
  type: OscillatorType,
  gain: number,
  slideTo?: number,
): void {
  if (!ctx) return;
  try {
    const t0 = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + Math.min(0.015, dur / 3));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  } catch {
    /* ignore */
  }
}

export type Sfx = "tap" | "open" | "close" | "tick" | "extract" | "lockdown";

/**
 * One-shots for the game. `arg` is used by `tick` (0..4, rising pitch) so the
 * last seconds feel more urgent.
 */
export function play(kind: Sfx, arg = 0): void {
  load();
  if (!enabled || typeof window === "undefined") return;
  if (!ctx) unlockAudio();
  if (!ctx) return;
  switch (kind) {
    case "tap":
      tone(660, 0, 0.035, "triangle", 0.03, 520);
      break;
    case "tick": {
      const f = 760 + arg * 70;
      tone(f, 0, 0.05, "square", 0.032);
      break;
    }
    case "open":
      tone(330, 0, 0.09, "triangle", 0.05, 520);
      tone(520, 0.07, 0.08, "triangle", 0.04);
      break;
    case "close":
      tone(520, 0, 0.08, "triangle", 0.05, 330);
      tone(330, 0.07, 0.07, "triangle", 0.03);
      break;
    case "extract":
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
        tone(f, i * 0.07, 0.14, "square", 0.045),
      );
      break;
    case "lockdown":
      tone(180, 0, 0.32, "sawtooth", 0.05, 55);
      tone(90, 0.05, 0.42, "sine", 0.06, 45);
      break;
  }
}
