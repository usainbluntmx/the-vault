export type Vault = {
  id: number;
  name: string;
  asset: string;
  rule: string;
  skulls: number;
  duration: number;
  cost: number;
  leverage: number;
  /** Entry fee in lamports: the exact number `start_run` charges. */
  entryLamports: number;
  /** Entry fee in SOL, derived from `entryLamports` for display only. */
  entry: number;
  /** Payout cap as bps of the entry (11000 = 1.10x). Mirrors `VaultConfig.payout_cap_bps`. */
  capBps: number;
  clearBps: number;
  hiddenLoot?: boolean;
  holdDrain?: boolean;
  locked?: boolean;
};

const LAMPORTS_PER_SOL = 1_000_000_000;

/** Modifier bits, same values as `constants.rs`. */
export const MOD_HIDDEN_LOOT = 1 << 0;
export const MOD_HOLD_DRAIN = 1 << 1;

/** Extra seconds burnt per second held in a `HOLD_DRAIN` vault (matches `hold_drain_secs`). */
export const HOLD_DRAIN_SECS = 1;

/** On-chain `modifiers` byte for a vault row. */
export function modifiersOf(vault: Pick<Vault, "hiddenLoot" | "holdDrain">): number {
  return (vault.hiddenLoot ? MOD_HIDDEN_LOOT : 0) | (vault.holdDrain ? MOD_HOLD_DRAIN : 0);
}

/**
 * Client mirror of the on-chain VaultConfig table. The program stores the
 * numbers; the name, rule and art live here. Every numeric field here is the
 * exact value `init_vault` receives; `lib/__tests__/parity.test.ts` locks the
 * table against the Rust constants so the mock and the chain cannot drift.
 */
const SEEDS: Omit<Vault, "entry">[] = [
  {
    id: 0,
    name: "The Till",
    asset: "SOL",
    rule: "EVERY ORDER COSTS 5s",
    skulls: 1,
    duration: 60,
    cost: 5,
    leverage: 1,
    entryLamports: 10_000_000,
    capBps: 11_000,
    clearBps: 10_000,
  },
  {
    id: 1,
    name: "The Fuse",
    asset: "SOL",
    rule: "FEW ORDERS. MAKE THEM COUNT",
    skulls: 1,
    duration: 45,
    cost: 10,
    leverage: 3,
    entryLamports: 10_000_000,
    capBps: 15_000,
    clearBps: 10_500,
  },
  {
    id: 2,
    name: "The Fog",
    asset: "BTC",
    rule: "YOU CANNOT SEE YOUR LOOT",
    skulls: 2,
    duration: 75,
    cost: 6,
    leverage: 5,
    entryLamports: 10_000_000,
    capBps: 20_000,
    clearBps: 10_500,
    hiddenLoot: true,
  },
  {
    id: 3,
    name: "The Leak",
    asset: "ETH",
    rule: "HOLDING COSTS TIME",
    skulls: 2,
    duration: 60,
    cost: 5,
    leverage: 5,
    entryLamports: 20_000_000,
    capBps: 20_000,
    clearBps: 10_500,
    holdDrain: true,
  },
  {
    id: 4,
    name: "The Auditor",
    asset: "SOL",
    rule: "EVERYTHING AT ONCE",
    skulls: 3,
    duration: 45,
    cost: 8,
    leverage: 10,
    entryLamports: 20_000_000,
    capBps: 30_000,
    clearBps: 11_000,
    hiddenLoot: true,
    holdDrain: true,
  },
  {
    id: 5,
    name: "The Dark Pool",
    asset: "?",
    rule: "SEASON TWO",
    skulls: 3,
    duration: 0,
    cost: 0,
    leverage: 0,
    entryLamports: 0,
    capBps: 0,
    clearBps: 0,
    locked: true,
  },
  {
    id: 6,
    name: "The Bell",
    asset: "?",
    rule: "SEASON TWO",
    skulls: 3,
    duration: 0,
    cost: 0,
    leverage: 0,
    entryLamports: 0,
    capBps: 0,
    clearBps: 0,
    locked: true,
  },
];

export const VAULTS: Vault[] = SEEDS.map((seed) => ({
  ...seed,
  entry: seed.entryLamports / LAMPORTS_PER_SOL,
}));

export function leverageOptions(vault: Vault): number[] {
  const max = vault.leverage;
  if (max <= 1) return [1];
  if (max <= 3) return [1, 2, 3];
  if (max <= 5) return [1, 3, 5];
  return [2, 5, 10];
}
