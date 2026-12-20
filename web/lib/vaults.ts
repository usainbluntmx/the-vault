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
  /** What the player must know before entering: one short line per idea. */
  brief?: string[];
  hiddenLoot?: boolean;
  holdDrain?: boolean;
  /** PRIVATE: the run lives in MagicBlock's Private Ephemeral Rollup (TEE) with a private EphemeralPermission. */
  privateRun?: boolean;
  /** CUSTOM: the player picks leverage, entry fee and clock length per run. */
  custom?: boolean;
  /** Vault id that must be cleared before this one unlocks (client gate; the program checks it too). */
  requires?: number;
  locked?: boolean;
};

const LAMPORTS_PER_SOL = 1_000_000_000;

/** Must mirror CLEAR_BONUS_MULT in the program: first clear pays entry × this. */
export const CLEAR_BONUS_MULT = 2;
export function clearBonusLamports(v: Pick<Vault, "entryLamports">): number {
  return v.entryLamports * CLEAR_BONUS_MULT;
}

/** Modifier bits, same values as `constants.rs`. */
export const MOD_HIDDEN_LOOT = 1 << 0;
export const MOD_HOLD_DRAIN = 1 << 1;
export const MOD_CUSTOM = 1 << 2;
export const MOD_PRIVATE = 1 << 3;

/** CUSTOM vault (id 5) choices. The program bounds these ranges too. */
export const CUSTOM_LEVERAGES = [50, 100, 200] as const;
export const CUSTOM_ENTRIES = [10_000_000, 20_000_000, 50_000_000] as const;
export const CUSTOM_DURATIONS = [30, 60, 90, 120, 180] as const;

export type CustomConfig = {
  leverage: number;
  durationSecs: number;
  entryLamports: number;
};

/** Extra seconds burnt per second held in a `HOLD_DRAIN` vault (matches `hold_drain_secs`). */
export const HOLD_DRAIN_SECS = 1;

/** On-chain `modifiers` byte for a vault row. */
export function modifiersOf(
  vault: Pick<Vault, "hiddenLoot" | "holdDrain" | "custom" | "privateRun">,
): number {
  return (
    (vault.hiddenLoot ? MOD_HIDDEN_LOOT : 0) |
    (vault.holdDrain ? MOD_HOLD_DRAIN : 0) |
    (vault.custom ? MOD_CUSTOM : 0) |
    (vault.privateRun ? MOD_PRIVATE : 0)
  );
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
    duration: 90,
    cost: 5,
    leverage: 25,
    entryLamports: 10_000_000,
    capBps: 11_000,
    clearBps: 10_000,
    brief: [
      "Tutorial vault: cheap orders, no tricks.",
      "Every order (open or close) burns 5 seconds.",
      "Your stake is the {ENTRY} SOL entry; it moves with SOL's price at {LEV}×.",
      "Extract for your stake ± PnL. Clear at break-even; max +10%.",
    ],
  },
  {
    id: 1,
    name: "The Fuse",
    asset: "SOL",
    rule: "FEW ORDERS. MAKE THEM COUNT",
    skulls: 1,
    duration: 70,
    cost: 10,
    leverage: 100,
    entryLamports: 20_000_000,
    capBps: 15_000,
    clearBps: 10_500,
    brief: [
      "Few orders fit before the clock dies.",
      "Each order burns 10 seconds. The vault trades at {LEV}×.",
      "Your stake is the {ENTRY} SOL entry; while you hold it follows the price.",
      "Extract for your stake ± PnL. Target +5%; max +50%.",
    ],
  },
  {
    id: 2,
    name: "The Fog",
    asset: "BTC",
    rule: "YOU CANNOT SEE YOUR STAKE",
    skulls: 2,
    duration: 100,
    cost: 6,
    leverage: 150,
    entryLamports: 30_000_000,
    capBps: 20_000,
    clearBps: 10_500,
    hiddenLoot: true,
    privateRun: true,
    brief: [
      "Trades BTC inside a Private Ephemeral Rollup (TEE, Intel TDX).",
      "Your stake reads ??? while a position is open; the run state is readable only by you (the TEE blocks everyone else).",
      "Trades at {LEV}× leverage.",
      "Extract for your stake ± PnL. Target +5%; max +100%.",
    ],
  },
  {
    id: 3,
    name: "The Leak",
    asset: "ETH",
    rule: "HOLDING COSTS TIME",
    skulls: 2,
    duration: 90,
    cost: 5,
    leverage: 200,
    entryLamports: 40_000_000,
    capBps: 20_000,
    clearBps: 10_500,
    holdDrain: true,
    brief: [
      "Trades ETH. Every second holding a position burns 1 extra second.",
      "Close early to stop the bleed. Trades at {LEV}×.",
      "Your stake is the {ENTRY} SOL entry: it moves with the price while you hold.",
      "Extract for your stake ± PnL. Target +5%; max +100%.",
    ],
  },
  {
    id: 4,
    name: "The Auditor",
    asset: "SOL",
    rule: "EVERYTHING AT ONCE",
    skulls: 3,
    duration: 80,
    cost: 8,
    leverage: 250,
    entryLamports: 50_000_000,
    capBps: 30_000,
    clearBps: 11_000,
    hiddenLoot: true,
    holdDrain: true,
    brief: [
      "Everything at once: hidden stake and holding drain.",
      "Orders burn 8s; each second held burns 1 more. Trades at {LEV}×.",
      "Your stake is the {ENTRY} SOL entry; it follows SOL's price while you hold.",
      "Extract for your stake ± PnL. Target +10%; max +200%.",
    ],
  },
  {
    id: 5,
    name: "The Forge",
    asset: "SOL",
    rule: "YOU SET THE TERMS",
    skulls: 3,
    duration: 60,
    cost: 5,
    leverage: 200,
    entryLamports: 10_000_000,
    capBps: 20_000,
    clearBps: 10_000,
    custom: true,
    requires: 4,
    brief: [
      "You choose the leverage, the entry and the clock.",
      "Your leverage is locked for the whole run. The entry is your stake.",
      "Extract for your stake ± PnL. Max +100% (2× the stake).",
      "Clear at break-even: the first clear pays a bonus of 2× the entry.",
    ],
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
  // Keep leverage copy in sync with the table instead of hardcoding it.
  brief: seed.brief?.map((line) =>
    line.replace("{LEV}", String(seed.leverage)).replace("{ENTRY}", (seed.entryLamports / LAMPORTS_PER_SOL).toFixed(2)),
  ),
}));


