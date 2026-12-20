/**
 * Chart line tone: acid in profit, alarm in loss, whichever side the position
 * is on; the flat run keeps the default acid look.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("../../components/Chart", () => ({
  default: (props: { inProfit?: boolean | null }) => (
    <div data-testid="chart" data-profit={String(props.inProfit ?? null)} />
  ),
}));

import RunScreen from "../../components/RunScreen";
import { createRun, openPosition, type Run, type Side } from "../../lib/game";
import { VAULTS } from "../../lib/vaults";

const NOW = 1_800_000_000_000;
const fuse = VAULTS[1]; // SOL, 100×

function fuseRun(side?: Side): Run {
  const base = createRun(fuse, NOW);
  return side === undefined ? base : openPosition(base, side, fuse.leverage, 60, NOW + 1_000);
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

const profitOf = () => screen.getByTestId("chart").getAttribute("data-profit");

describe("RunScreen · chart tone follows the position PnL", () => {
  it("LONG: green above the entry, red below it", () => {
    const run = fuseRun(1);
    const { rerender } = render(el(run, 60.1));
    expect(profitOf()).toBe("true");
    rerender(el(run, 59.9));
    expect(profitOf()).toBe("false");
    rerender(el(run, 60));
    expect(profitOf()).toBe("true"); // breakeven reads green
  });

  it("SHORT: green below the entry, red above it", () => {
    const run = fuseRun(-1);
    const { rerender } = render(el(run, 59.9));
    expect(profitOf()).toBe("true");
    rerender(el(run, 60.1));
    expect(profitOf()).toBe("false");
  });

  it("flat: no position, default acid tone (null)", () => {
    render(el(fuseRun(), 60.1));
    expect(profitOf()).toBe("null");
  });
});
