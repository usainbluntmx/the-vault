/**
 * Vault doors: a private vault (The Fog) announces the Private Ephemeral
 * Rollup; the public vaults do not.
 */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import DoorScreen from "../../components/DoorScreen";
import { VAULTS } from "../../lib/vaults";

const renderDoor = (id: number) =>
  render(
    <DoorScreen
      vault={VAULTS[id]}
      best={0}
      address="8qHTTKeaaUgcLd72gi8QJi4BQRKiYhNf3kiMkwVVgfCT"
      lamports={100_000_000}
      onEnter={() => {}}
      onPractice={() => {}}
      onBack={() => {}}
    />,
  );

describe("DoorScreen · private rollup", () => {
  it("The Fog shows the private TEE label and the private-E R dynamics", () => {
    renderDoor(2);
    expect(screen.getByText(/PRIVATE EPHEMERAL ROLLUP · TEE · ONLY YOU CAN READ IT/i)).toBeTruthy();
    expect(screen.getByText(/Private Ephemeral Rollup \(TEE, Intel TDX\)/i)).toBeTruthy();
    expect(VAULTS[2].privateRun).toBe(true);
    expect(VAULTS[2].hiddenLoot).toBe(true);
  });

  it("a public vault (The Till) has no private label", () => {
    renderDoor(0);
    expect(screen.queryByText(/PRIVATE EPHEMERAL ROLLUP/i)).toBeNull();
    expect(screen.getByText("EVERY ORDER COSTS 5s")).toBeTruthy();
  });

  it("only The Fog is private in the campaign table", () => {
    const priv = VAULTS.filter((v) => !v.locked && v.privateRun).map((v) => v.name);
    expect(priv).toEqual(["The Fog"]);
  });
});
