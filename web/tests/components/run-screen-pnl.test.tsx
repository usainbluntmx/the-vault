/**
 * Run screen PnL: the colour and the percentage come from the raw feed price
 * on the tick itself (not from the smoothed readout), and the readout keeps
 * converging on sub-cent moves instead of parking within a fixed epsilon.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

vi.mock("../../components/Chart", () => ({ default: () => <div data-testid="chart" /> }));

import RunScreen from "../../components/RunScreen";
import { createRun, openPosition, type Run } from "../../lib/game";
import { VAULTS } from "../../lib/vaults";

const NOW = 1_800_000_000_000;
const fuse = VAULTS[1]; // The Fuse: SOL, 100×, 0.02 SOL entry

function fuseRun(): Run {
  return openPosition(createRun(fuse, NOW), 1, fuse.leverage, 60, NOW + 1_000);
}

function el(run: Run, price: number) {
  return (
    <RunScreen
      vault={fuse}
      run={run}
      price={price}
      samples={[]}
      onOpen={() => {}}
      onClose={() => {}}
      onExtract={() => {}}
      onExpire={() => {}}
      onExit={() => {}}
      pending={null}
      clockSkew={0}
    />
  );
}

describe("RunScreen · PnL follows the raw price", () => {
  it("a sub-half-cent drop under a LONG entry flips the PnL to a loss at once", () => {
    // 100× at 60.00: −$0.004 = −0.67 %. The old code read PnL from the
    // smoothed price, whose 0.005 floor froze it at +0.22 % (green).
    const run = fuseRun();
    const { rerender } = render(el(run, 60.004));
    expect(screen.queryByText("−0.67%")).toBeNull();
    rerender(el(run, 59.996));
    const delta = screen.getByText("−0.67%");
    expect(delta.className).toContain("down");
    const stake = screen.getByText(/SOL$/, { selector: ".v" });
    expect(stake.className).toContain("down");
  });

  it("crossing the entry flips sign and colour immediately in both directions", () => {
    const run = fuseRun();
    const { rerender } = render(el(run, 60.1));
    expect(screen.getByText("+16.7%").className).toContain("up");
    rerender(el(run, 59.9));
    expect(screen.getByText("−16.7%").className).toContain("down");
    rerender(el(run, 60.03));
    expect(screen.getByText("+5.00%").className).toContain("up");
  });

  it("exactly at the entry there is no delta badge", () => {
    const { container } = render(el(fuseRun(), 60));
    expect(container.querySelector(".loot-delta")).toBeNull();
  });

  it("the price readout converges on a move smaller than half a cent", async () => {
    const run = fuseRun();
    const { rerender } = render(el(run, 60.004));
    expect(screen.getByText("60.00")).toBeTruthy();
    rerender(el(run, 60.006)); // +0.002 — inside the old 0.005 freeze
    await waitFor(() => expect(screen.getByText("60.01")).toBeTruthy(), { timeout: 1500 });
  });
});
