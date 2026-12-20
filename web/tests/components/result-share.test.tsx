/**
 * Result screen → share card: the traded asset is passed to the card and
 * shown on screen next to the run reason.
 */
import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { createRun, extractRun, openPosition, type Run } from "../../lib/game";
import { VAULTS } from "../../lib/vaults";

const shareRunCard = vi.fn(async (_d: unknown): Promise<"saved"> => "saved");
vi.mock("../../lib/sharecard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/sharecard")>();
  return { ...actual, shareRunCard: (d: unknown) => shareRunCard(d) };
});

import ResultScreen from "../../components/ResultScreen";

const NOW = 1_800_000_000_000;

function tradedRun(vaultId: number): Run {
  const v = VAULTS[vaultId];
  const open = openPosition(createRun(v, NOW), 1, v.leverage, 60_000, NOW + 1_000);
  return extractRun(open, 60_120, NOW + 2_000);
}

function renderResult(vaultId: number) {
  const vault = VAULTS[vaultId];
  return render(
    <ResultScreen
      vault={vault}
      run={tradedRun(vaultId)}
      cleared={false}
      best={0}
      paid={vault.entryLamports}
      bonus={0}
      entry={vault.entryLamports}
      leverage={vault.leverage}
      sideUsed={1}
      links={{ orders: [] }}
      onRetry={() => {}}
      onMap={() => {}}
    />,
  );
}

afterEach(() => {
  shareRunCard.mockClear();
});

describe("ResultScreen · share card asset", () => {
  it("The Fog: shows BTC / USD on screen and passes it to the share card", async () => {
    renderResult(2);
    expect(screen.getByText(/BTC \/ USD/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /SHARE RESULT/i }));
    await waitFor(() => expect(shareRunCard).toHaveBeenCalledTimes(1));
    const card = shareRunCard.mock.calls[0][0] as Record<string, unknown>;
    expect(card.asset).toBe("BTC / USD");
    expect(card.vaultName).toBe("The Fog");
    expect(card.vaultNum).toBe("03");
    expect(card.leverage).toBe(150);
    expect(card.sideUsed).toBe(1);
    expect(card.extracted).toBe(true);
    await waitFor(() => expect(screen.getByRole("button", { name: /CARD SAVED/i })).toBeTruthy());
  });

  it("The Till: passes SOL / USD", async () => {
    renderResult(0);
    fireEvent.click(screen.getByRole("button", { name: /SHARE RESULT/i }));
    await waitFor(() => expect(shareRunCard).toHaveBeenCalledTimes(1));
    const card = shareRunCard.mock.calls[0][0] as Record<string, unknown>;
    expect(card.asset).toBe("SOL / USD");
    expect(card.vaultName).toBe("The Till");
  });
});
