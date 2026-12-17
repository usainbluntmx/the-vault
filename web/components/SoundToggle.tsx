"use client";

import { useEffect, useState } from "react";
import { setSound, soundOn } from "@/lib/sfx";

/** Mute/unmute the synthesized SFX (persisted in localStorage). */
export default function SoundToggle() {
  const [on, setOn] = useState(true);

  useEffect(() => {
    setOn(soundOn());
  }, []);

  return (
    <button
      type="button"
      className={`sound-toggle${on ? " on" : ""}`}
      aria-pressed={on}
      aria-label={on ? "Mute sound" : "Enable sound"}
      onClick={() => {
        const next = !on;
        setSound(next);
        setOn(next);
      }}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <path d="M2 6h2.4L7.5 3.2v9.6L4.4 10H2z" fill="currentColor" />
        {on ? (
          <>
            <path d="M9.6 5.2c1 .8 1 4.8 0 5.6" stroke="currentColor" strokeWidth="1.1" fill="none" strokeLinecap="round" />
            <path d="M11.4 3.6c2 1.6 2 7.2 0 8.8" stroke="currentColor" strokeWidth="1.1" fill="none" strokeLinecap="round" />
          </>
        ) : (
          <path d="M10 5.6l3.2 4.8M13.2 5.6L10 10.4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        )}
      </svg>
      <span>{on ? "SOUND ON" : "SOUND OFF"}</span>
    </button>
  );
}
