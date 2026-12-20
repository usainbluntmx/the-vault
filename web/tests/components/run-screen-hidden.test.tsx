/**
 * Run screen: hidden-loot vaults (The Fog) mask the stake and the payout
 * preview while a position is open, and reveal them flat or closed.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// The canvas chart needs ResizeObserver/matchMedia that jsdom does not ship;
// the test is about the HUD rules, not the chart.
vi.mock("../../components/Chart", () => ({ default: () => <div data-testid="chart" /> }));

import RunScreen from "../../components/RunScreen";
import { createRun, openPosition, type Run } from "../../lib/game";
import { VAULTS } from "../../lib/vaults";

const NOW = 1_800_000_000_000;

function fogRun(open: boolean): Run {
  const v = VAULTS[2];
  const base = createRun(v, NOW);
  return open ? openPosition(base, 1, v.leverage, 60_000, NOW + 1_000) : base;
}

function renderRun(run: Run, vaultId = 2) {
  const vault = VAULTS[vaultId];
  return render(
    <RunScreen
      vault={vault}
      run={run}
      price={60_000}
      samples={[]}
      onOpen={() => {}}
      onClose={() => {}}
      onExtract={() => {}}
      onExpire={() => {}}
      onExit={() => {}}
      pending={null}
      clockSkew={0}
    />,
  );
}

describe("RunScreen · hidden loot (The Fog)", () => {
  it("flat: the stake and the payout preview are visible; a position can be opened", () => {
    renderRun(fogRun(false));
    expect(screen.queryAllByText("???").length).toBe(0);
    expect(screen.getByRole("button", { name: /LONG/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /EXTRACT/i })).toBeTruthy();
  });

  it("position open: stake and payout preview read ??? and only CLOSE/EXTRACT remain", () => {
    renderRun(fogRun(true));
    const masked = screen.getAllByText("???");
    expect(masked.length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByRole("button", { name: /^LONG/i })).toBeNull();
    expect(screen.getByRole("button", { name: /CLOSE/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /EXTRACT/i })).toBeTruthy();
  });

  it("a non-hidden vault keeps the stake visible with a position open", () => {
    const v = VAULTS[0]; // The Till (no HIDDEN_LOOT)
    const run = openPosition(createRun(v, NOW), 1, v.leverage, 60_000, NOW + 1_000);
    renderRun(run, 0);
    expect(screen.queryAllByText("???").length).toBe(0);
    // Stake and payout preview both show the real amount (no masking).
    expect(screen.getAllByText("0.0100 SOL").length).toBeGreaterThanOrEqual(1);
  });
});
