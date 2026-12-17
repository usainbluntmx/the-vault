"use client";

type Props = {
  /** Which tab is the current screen. */
  active?: "map" | "profile" | "board" | null;
  onMap?: () => void;
  onProfile?: () => void;
  onBoard?: () => void;
  onGuide?: () => void;
};

function Icon({ name }: { name: "map" | "profile" | "ranks" | "guide" }) {
  return (
    <svg
      className="dock-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {name === "map" && (
        <>
          <path d="M4 6.5 9 4.5l6 2 5-2v13l-5 2-6-2-5 2v-13Z" />
          <path d="M9 4.5v13" />
          <path d="M15 6.5v13" />
        </>
      )}
      {name === "profile" && (
        <>
          <circle cx="12" cy="8" r="3.8" />
          <path d="M4.6 20c1.1-3.5 4-5.4 7.4-5.4s6.3 1.9 7.4 5.4" />
        </>
      )}
      {name === "ranks" && (
        <>
          <path d="M8 4h8v4.4a4 4 0 0 1-8 0V4Z" />
          <path d="M8 5.6H5.6V7A3 3 0 0 0 8 9.9" />
          <path d="M16 5.6h2.4V7A3 3 0 0 1 16 9.9" />
          <path d="M12 12.4V16" />
          <path d="M9 20h6" />
          <path d="M10 20c0-1.8.9-3.2 2-3.2s2 1.4 2 3.2" />
        </>
      )}
      {name === "guide" && (
        <>
          <circle cx="12" cy="12" r="8.6" />
          <path d="M9.7 9.5a2.4 2.4 0 1 1 3.4 2.2c-.7.4-1.1.9-1.1 1.7" />
          <circle cx="12" cy="16.7" r="0.9" fill="currentColor" stroke="none" />
        </>
      )}
    </svg>
  );
}

export default function Dock({ active = null, onMap, onProfile, onBoard, onGuide }: Props) {
  return (
    <nav className="dock" aria-label="Sections">
      <div className="dock-inner">
        <button
          type="button"
          className="dock-item"
          aria-current={active === "map" ? "page" : undefined}
          onClick={() => active !== "map" && onMap?.()}
        >
          <Icon name="map" />
          <span>MAP</span>
        </button>
        <button
          type="button"
          className="dock-item"
          aria-current={active === "profile" ? "page" : undefined}
          onClick={() => active !== "profile" && onProfile?.()}
        >
          <Icon name="profile" />
          <span>PROFILE</span>
        </button>
        <button
          type="button"
          className="dock-item"
          aria-current={active === "board" ? "page" : undefined}
          onClick={() => active !== "board" && onBoard?.()}
        >
          <Icon name="ranks" />
          <span>RANKS</span>
        </button>
        <button type="button" className="dock-item" onClick={onGuide}>
          <Icon name="guide" />
          <span>HOW TO PLAY</span>
        </button>
      </div>
    </nav>
  );
}
