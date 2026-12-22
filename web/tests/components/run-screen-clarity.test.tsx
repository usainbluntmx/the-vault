/**
 * Run screen clarity: the player sees what to do on the first order, the clock
 * shows the cost of an order when it lands, and a missing price reads "—"
 * instead of a fake 0.00.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("../../components/Chart", () => ({
  default: (props: { practice?: boolean }) => (
    <div data-testid="chart" data-practice={String(props.practice ?? false)} />
  ),
}));

import RunScreen from "../../components/RunScreen";
import { createRun, openPosition, type Run } from "../../lib/game";
import { VAULTS } from "../../lib/vaults";

const NOW = 1_800_000_000_000;
const till = VAULTS[0]; // The Till: SOL, 25×, 5s per order

function el(run: Run, price: number, practice = false) {
  return (
    <RunScreen
      vault={till}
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
      practice={practice}
    />
  );
}

describe("RunScreen · clarity for a first-time player", () => {
  it("shows the first-order hint until an order lands", () => {
    const flat = createRun(till, NOW);
    const { rerender } = render(el(flat, 57.5));
    expect(screen.getByText("TAP LONG OR SHORT TO OPEN")).toBeTruthy();
    const opened = openPosition(flat, 1, till.leverage, till.cost, NOW + 500);
    rerender(el(opened, 57.5));
    expect(screen.queryByText("TAP LONG OR SHORT TO OPEN")).toBeNull();
  });

  it("flashes the clock cost next to the timer when a trade lands", () => {
    const flat = createRun(till, NOW);
    const { rerender } = render(el(flat, 57.5));
    expect(screen.queryByText("−5s")).toBeNull();
    const opened = openPosition(flat, 1, till.leverage, till.cost, NOW + 500);
    rerender(el(opened, 57.5));
    expect(screen.getByText("−5s")).toBeTruthy();
  });

  it("shows a dash instead of 0.00 while the price feed has no print", () => {
    render(el(createRun(till, NOW), 0));
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.queryByText("0.00")).toBeNull();
  });

  it("practice runs drop the first-order hint and mark the chart as practice", () => {
    const flat = createRun(till, NOW);
    render(el(flat, 57.5, true));
    expect(screen.queryByText("TAP LONG OR SHORT TO OPEN")).toBeNull();
    expect(screen.getByTestId("chart").getAttribute("data-practice")).toBe("true");
  });
});
