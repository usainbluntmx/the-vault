/**
 * Profile: an external-wallet account has no email, password or recovery
 * code — those sections disappear; a custodial account keeps them.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import ProfileScreen from "../../components/ProfileScreen";
import type { Progress } from "../../lib/progress";

const base = {
  address: "8qHTTKeaaUgcLd72gi8QJi4BQRKiYhNf3kiMkwVVgfCT",
  lamports: 100_000_000,
  stats: { banked: 30_000_000, spent: 10_000_000 },
  runs: 1,
  progress: { best: { 0: 1.02 }, cleared: [0] } as Progress,
  onBack: vi.fn(),
  onRanks: vi.fn(),
  onGuide: vi.fn(),
  onEmailChanged: vi.fn(),
  onFaucet: vi.fn(),
  funded: true,
  faucetAt: null,
};

describe("ProfileScreen", () => {
  it("wallet account: non-custodial note, no email / password / recovery sections", () => {
    render(<ProfileScreen {...base} external email={null} />);
    expect(screen.getByText(/NON-CUSTODIAL · YOUR WALLET SIGNS/i)).toBeTruthy();
    expect(screen.queryByText(/RECOVERY CODE/)).toBeNull();
    expect(screen.queryByText(/CHANGE EMAIL/)).toBeNull();
    // Faucet stays available for every account type.
    expect(screen.getByRole("button", { name: /FAUCET/i })).toBeTruthy();
    // Wallet chip shows the address (truncated) and the balance.
    expect(screen.getAllByText(/0\.100 SOL/).length).toBeGreaterThan(0);
  });

  it("custodial account: shows email, recovery code and email change", () => {
    render(<ProfileScreen {...base} email="richi@example.com" external={false} />);
    expect(screen.getByText("richi@example.com")).toBeTruthy();
    expect(screen.getByRole("button", { name: /RECOVERY CODE/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /CHANGE EMAIL/ })).toBeTruthy();
    expect(screen.queryByText(/NON-CUSTODIAL/i)).toBeNull();
  });
});
